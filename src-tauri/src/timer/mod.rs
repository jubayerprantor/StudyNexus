//! Monotonic Rust timer service with periodic SQLite checkpointing and recovery.

use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use studynexus_core::timer::{
    TimerConfig, TimerEvent, TimerMode, TimerPhase, TimerState,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::db::models::{LogSessionInput, SessionRecord};
use crate::db::timer_repo::{
    checkpoint_to_recovered_state, clear_checkpoint, load_checkpoint, mode_to_str, save_checkpoint,
};
use crate::db::{session_repo, settings_repo, Database, DbError};

/// Checkpointing cadence while a session is actively running.
pub const CHECKPOINT_INTERVAL_MS: u64 = 10_000;

/// Payload synchronized to the UI whenever timer state transitions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerSyncPayload {
    pub mode: TimerMode,
    pub phase: TimerPhase,
    pub is_running: bool,
    pub recovered: bool,
    pub focus_duration_secs: u64,
    pub break_duration_secs: u64,
    pub auto_start_pomodoro: bool,
    pub phase_target_secs: u64,
    pub phase_elapsed_ms: u64,
    pub session_focus_ms: u64,
    pub interruptions: u32,
    pub title: String,
    pub roadmap_id: Option<String>,
    pub topic_id: Option<String>,
    pub server_mono_ms: u64,
}

/// Outcome returned by mutating timer commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerActionResult {
    pub timer: TimerSyncPayload,
    pub logged_session: Option<SessionRecord>,
    pub discarded_short_secs: Option<u64>,
}

/// Optional session context set by the UI before or during a session.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigureTimerSessionInput {
    pub title: Option<String>,
    #[serde(default, deserialize_with = "crate::db::models::deserialize_double_option")]
    pub roadmap_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "crate::db::models::deserialize_double_option")]
    pub topic_id: Option<Option<String>>,
}

struct TimerRuntime {
    state: TimerState,
    recovered: bool,
    last_checkpoint_ms: u64,
    last_local_date: Option<chrono::NaiveDate>,
    shutdown: bool,
}

/// Shared monotonic timer service managed in Tauri state.
#[derive(Clone)]
pub struct TimerService {
    origin: Instant,
    inner: Arc<Mutex<TimerRuntime>>,
    notify: Arc<Condvar>,
}

impl TimerService {
    /// Initializes the timer service from persisted settings and restores any
    /// interrupted session checkpoint as a paused recoverable session (Option A).
    pub fn initialize(db: &Arc<Mutex<Database>>) -> Result<Self, DbError> {
        let guard = db
            .lock()
            .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
        let settings = settings_repo::get_settings(guard.conn())?;
        let default_mode = crate::db::timer_repo::str_to_mode(&settings.default_timer_style)
            .unwrap_or(TimerMode::Focus);
        let default_config = TimerConfig {
            mode: default_mode,
            focus_duration_secs: (settings.focus_duration_mins.max(1) as u64) * 60,
            break_duration_secs: (settings.break_duration_mins.max(1) as u64) * 60,
            auto_start_pomodoro: settings.auto_start_pomodoro,
        };

        let (state, recovered) = match load_checkpoint(guard.conn())? {
            Some(cp) => (checkpoint_to_recovered_state(&cp)?, true),
            None => (TimerState::new(default_config), false),
        };

        let last_local_date =
            crate::db::today_repo::current_local_date(guard.conn(), chrono::Utc::now()).ok();

        Ok(Self {
            origin: Instant::now(),
            inner: Arc::new(Mutex::new(TimerRuntime {
                state,
                recovered,
                last_checkpoint_ms: 0,
                last_local_date,
                shutdown: false,
            })),
            notify: Arc::new(Condvar::new()),
        })
    }

    pub fn now_ms(&self) -> u64 {
        self.origin.elapsed().as_millis() as u64
    }

    /// Spawns the background monotonic worker that handles phase boundaries and
    /// 10-second SQLite checkpoints without emitting 1-second IPC ticks.
    pub fn spawn_worker<R: Runtime>(
        &self,
        app: AppHandle<R>,
        db: Arc<Mutex<Database>>,
    ) -> JoinHandle<()> {
        let service = self.clone();
        thread::spawn(move || loop {
            let wait_duration = {
                let mut guard = match service.inner.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                if guard.shutdown {
                    return;
                }
                if !guard.state.is_running {
                    let (g, _) = match service.notify.wait_timeout(guard, Duration::from_secs(60)) {
                        Ok(res) => res,
                        Err(_) => return,
                    };
                    guard = g;
                    if guard.shutdown {
                        return;
                    }
                    drop(guard);
                    service.check_day_rollover(&app, &db);
                    continue;
                }

                let now_ms = service.now_ms();
                let until_checkpoint = CHECKPOINT_INTERVAL_MS
                    .saturating_sub(now_ms.saturating_sub(guard.last_checkpoint_ms))
                    .max(100);

                let until_phase_end = match guard.state.config.mode {
                    TimerMode::Continuous => u64::MAX,
                    TimerMode::Focus | TimerMode::Pomodoro => {
                        let snap = guard.state.snapshot_at(now_ms);
                        let target_ms = guard.state.phase_target_secs.saturating_mul(1000);
                        let elapsed_ms = if let Some(started) = guard.state.last_started_ms {
                            guard
                                .state
                                .phase_elapsed_ms
                                .saturating_add(now_ms.saturating_sub(started))
                        } else {
                            snap.phase_elapsed_secs * 1000
                        };
                        target_ms.saturating_sub(elapsed_ms).saturating_add(15)
                    }
                };

                Duration::from_millis(until_checkpoint.min(until_phase_end))
            };

            let guard = match service.inner.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            if guard.shutdown {
                return;
            }
            let _ = service.notify.wait_timeout(guard, wait_duration);

            if let Err(err) = service.tick_background(&app, &db) {
                eprintln!("timer background tick error: {err}");
            }
            service.check_day_rollover(&app, &db);
        })
    }

    fn check_day_rollover<R: Runtime>(&self, app: &AppHandle<R>, db: &Arc<Mutex<Database>>) {
        let now = chrono::Utc::now();
        let today = {
            let Ok(guard) = db.lock() else {
                return;
            };
            crate::db::today_repo::current_local_date(guard.conn(), now).ok()
        };
        let Some(today) = today else {
            return;
        };
        let rolled_over = {
            let Ok(mut rt) = self.inner.lock() else {
                return;
            };
            if rt.last_local_date != Some(today) {
                let was_set = rt.last_local_date.is_some();
                rt.last_local_date = Some(today);
                was_set
            } else {
                false
            }
        };
        if rolled_over {
            if let Ok(guard) = db.lock() {
                let _ = crate::db::today_repo::cleanup_completed_one_off_tasks(guard.conn(), now);
            }
            let _ = app.emit("data:changed", ());
        }
    }

    fn tick_background<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        db: &Arc<Mutex<Database>>,
    ) -> Result<(), DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload, should_checkpoint, should_emit) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            if rt.shutdown {
                return Ok(());
            }
            let events = rt.state.advance_to(now_ms);
            let due_checkpoint = rt.state.is_running
                && now_ms.saturating_sub(rt.last_checkpoint_ms) >= CHECKPOINT_INTERVAL_MS;
            let should_emit = !events.is_empty();
            let should_checkpoint = due_checkpoint || should_emit;
            if should_checkpoint {
                rt.last_checkpoint_ms = now_ms;
            }
            let payload = payload_from_runtime(&rt, now_ms);
            (
                events,
                rt.state.clone(),
                payload,
                should_checkpoint,
                should_emit,
            )
        };

        if !should_checkpoint && !should_emit {
            return Ok(());
        }

        let (logged, _) = apply_events_and_checkpoint(db, &state_snapshot, &events)?;

        let notify = crate::desktop::should_notify_completion(app);
        if let Some(ref session) = logged {
            tauri_plugin_log::log::info!(
                "Timer session logged: '{}' ({}m)",
                session.title,
                session.duration_minutes
            );
            let _ = app.emit("timer:session-logged", session);
            if notify {
                crate::desktop::send_native_notification(
                    app,
                    "Session logged",
                    &format!("{} ({} min)", session.title, session.duration_minutes),
                );
            }
            // Daily automatic snapshot backup after a completed session (if configured).
            if let Ok(app_data_dir) = app.path().app_data_dir() {
                let mut cfg = crate::backup_sync::load_sync_config(&app_data_dir);
                let run_local = cfg.local_sync_enabled && cfg.local_sync_dir.is_some();
                let run_gdrive = cfg.gdrive_connected
                    && crate::backup_sync::gdrive_client_credentials().is_some();
                if (run_local || run_gdrive)
                    && cfg.last_daily_auto_sync_date.as_deref() != Some(session.local_date.as_str())
                {
                    let (themes, active) = match app.path().app_config_dir() {
                        Ok(cfg_dir) => {
                            crate::desktop::collect_themes_for_backup(&app_data_dir, &cfg_dir)
                        }
                        Err(_) => (None, None),
                    };
                    let snap = db.lock().ok().and_then(|guard| {
                        crate::backup_sync::build_compressed_snapshot_with_themes(
                            guard.conn(),
                            chrono::Utc::now(),
                            themes,
                            active,
                        )
                        .ok()
                    });
                    if let Some((filename, gz_bytes)) = snap {
                        cfg.last_daily_auto_sync_date = Some(session.local_date.clone());
                        let _ = crate::backup_sync::save_sync_config(&app_data_dir, &cfg);
                        let app_handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let mut latest_cfg =
                                crate::backup_sync::load_sync_config(&app_data_dir);
                            if run_local {
                                if let Some(ref dir) = latest_cfg.local_sync_dir {
                                    if crate::backup_sync::write_local_snapshot_and_rotate(
                                        std::path::Path::new(dir),
                                        &filename,
                                        &gz_bytes,
                                    )
                                    .is_ok()
                                    {
                                        latest_cfg.last_local_synced_at =
                                            Some(chrono::Utc::now().to_rfc3339());
                                        let _ = crate::backup_sync::save_sync_config(
                                            &app_data_dir,
                                            &latest_cfg,
                                        );
                                    }
                                }
                            }
                            if run_gdrive {
                                let _ = crate::backup_sync::upload_snapshot_to_gdrive(
                                    &app_data_dir,
                                    &filename,
                                    &gz_bytes,
                                )
                                .await;
                            }
                            let _ = app_handle.emit("backup-sync:changed", ());
                        });
                    }
                }
            }
        }
        for ev in &events {
            if let TimerEvent::PhaseChanged { from, to, .. } = ev {
                if notify {
                    match (from, to) {
                        (TimerPhase::Focus, TimerPhase::Break) => {
                            crate::desktop::send_native_notification(
                                app,
                                "Focus complete",
                                "Time for a break.",
                            );
                        }
                        (TimerPhase::Break, TimerPhase::Focus) => {
                            crate::desktop::send_native_notification(
                                app,
                                "Break complete",
                                "Ready for the next focus block.",
                            );
                        }
                        _ => {}
                    }
                }
            }
        }
        if should_emit {
            let _ = app.emit("timer:state", &payload);
            crate::desktop::update_tray_tooltip(app, &payload);
        }
        Ok(())
    }

    /// Returns true while a timer session is active (running or paused).
    pub fn is_active(&self) -> bool {
        self.inner
            .lock()
            .map(|rt| rt.state.phase != TimerPhase::Idle)
            .unwrap_or(false)
    }

    /// Returns the live timer state evaluated at `now_ms`.
    pub fn get_state(&self, db: &Arc<Mutex<Database>>) -> Result<TimerSyncPayload, DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.advance_to(now_ms);
            if !events.is_empty() {
                rt.last_checkpoint_ms = now_ms;
            }
            let payload = payload_from_runtime(&rt, now_ms);
            (events, rt.state.clone(), payload)
        };
        if !events.is_empty() {
            let _ = apply_events_and_checkpoint(db, &state_snapshot, &events)?;
        }
        Ok(payload)
    }

    /// Syncs updated focus/break durations and auto-start settings into the timer runtime
    /// immediately (updating idle target display without disrupting an active session).
    pub fn sync_from_settings(
        &self,
        settings: &crate::db::models::SettingsRecord,
    ) -> Result<TimerSyncPayload, DbError> {
        let now_ms = self.now_ms();
        let mut rt = self
            .inner
            .lock()
            .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
        rt.state.config.auto_start_pomodoro = settings.auto_start_pomodoro;
        let focus_secs = (settings.focus_duration_mins.max(1) as u64) * 60;
        let break_secs = (settings.break_duration_mins.max(1) as u64) * 60;
        rt.state.config.focus_duration_secs = focus_secs;
        rt.state.config.break_duration_secs = break_secs;
        if rt.state.phase == TimerPhase::Idle && rt.state.config.mode != TimerMode::Continuous {
            rt.state.phase_target_secs = focus_secs;
        }
        Ok(payload_from_runtime(&rt, now_ms))
    }

    /// Starts or resumes the timer, loading current duration settings when starting from idle.
    pub fn start(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let settings = {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            settings_repo::get_settings(guard.conn())?
        };

        let now_ms = self.now_ms();
        let (state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            rt.state.config.auto_start_pomodoro = settings.auto_start_pomodoro;
            if rt.state.phase == TimerPhase::Idle {
                rt.state.config.focus_duration_secs =
                    (settings.focus_duration_mins.max(1) as u64) * 60;
                rt.state.config.break_duration_secs =
                    (settings.break_duration_mins.max(1) as u64) * 60;
            }
            rt.state.start(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (rt.state.clone(), payload)
        };

        {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            save_checkpoint(guard.conn(), &state_snapshot)?;
        }

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Pauses an active timer and checkpoints the paused state.
    pub fn pause(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.pause(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (events, rt.state.clone(), payload)
        };

        let (logged_session, discarded_short_secs) =
            apply_events_and_checkpoint(db, &state_snapshot, &events)?;

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Stops the active or recovered timer, logs any session >= 60s, and clears the checkpoint.
    pub fn stop(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.stop(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (events, rt.state.clone(), payload)
        };

        let (logged_session, discarded_short_secs) =
            apply_events_and_checkpoint(db, &state_snapshot, &events)?;

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Resets or discards a recovered/paused session back to idle without logging.
    pub fn reset(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let payload = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            rt.state.reset();
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            payload
        };

        {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            clear_checkpoint(guard.conn())?;
        }

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Adds `minutes` to the current countdown target (ignored in continuous mode).
    pub fn add_time(
        &self,
        db: &Arc<Mutex<Database>>,
        minutes: u64,
    ) -> Result<TimerActionResult, DbError> {
        if minutes == 0 {
            return Err(DbError::Validation("minutes must be > 0".into()));
        }
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.add_time(minutes, now_ms);
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (events, rt.state.clone(), payload)
        };

        let (logged_session, discarded_short_secs) =
            apply_events_and_checkpoint(db, &state_snapshot, &events)?;

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Switches timer mode when not running.
    pub fn set_mode(
        &self,
        db: &Arc<Mutex<Database>>,
        mode: TimerMode,
    ) -> Result<TimerActionResult, DbError> {
        let settings = {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            settings_repo::get_settings(guard.conn())?
        };

        let now_ms = self.now_ms();
        let payload = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            if rt.state.is_running {
                return Err(DbError::Validation(
                    "pause or stop the timer before changing mode".into(),
                ));
            }
            rt.state.config.focus_duration_secs =
                (settings.focus_duration_mins.max(1) as u64) * 60;
            rt.state.config.break_duration_secs =
                (settings.break_duration_mins.max(1) as u64) * 60;
            rt.state.config.auto_start_pomodoro = settings.auto_start_pomodoro;
            rt.state.set_mode(mode);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            payload
        };

        {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            clear_checkpoint(guard.conn())?;
        }

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Updates session title, linked roadmap, or linked topic.
    pub fn configure_session(
        &self,
        db: &Arc<Mutex<Database>>,
        input: ConfigureTimerSessionInput,
    ) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let (state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            if let Some(title) = input.title {
                let trimmed = title.trim();
                rt.state.title = if trimmed.is_empty() {
                    "Personal study session".to_string()
                } else {
                    trimmed.to_string()
                };
            }
            if let Some(roadmap_id) = input.roadmap_id {
                rt.state.roadmap_id = roadmap_id;
            }
            if let Some(topic_id) = input.topic_id {
                rt.state.topic_id = topic_id;
            }
            let payload = payload_from_runtime(&rt, now_ms);
            (rt.state.clone(), payload)
        };

        if state_snapshot.phase != TimerPhase::Idle {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            save_checkpoint(guard.conn(), &state_snapshot)?;
        }

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Records a strict-focus interruption when the user leaves the active window.
    pub fn record_interruption(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let (state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            rt.state.record_interruption();
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (rt.state.clone(), payload)
        };

        if state_snapshot.phase != TimerPhase::Idle {
            let guard = db
                .lock()
                .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
            save_checkpoint(guard.conn(), &state_snapshot)?;
        }

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Skips an active Pomodoro break and starts the next focus phase.
    pub fn skip_break(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.skip_break(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (events, rt.state.clone(), payload)
        };

        let (logged_session, discarded_short_secs) =
            apply_events_and_checkpoint(db, &state_snapshot, &events)?;

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Saves exact in-flight progress to SQLite on exit and stops the worker thread.
    pub fn checkpoint_and_shutdown(&self, db: &Arc<Mutex<Database>>) -> Result<(), DbError> {
        let now_ms = self.now_ms();
        let (events, state_snapshot) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.advance_to(now_ms);
            rt.shutdown = true;
            self.notify.notify_all();
            (events, rt.state.clone())
        };

        let _ = apply_events_and_checkpoint(db, &state_snapshot, &events)?;
        Ok(())
    }

    /// Forces a checkpoint snapshot immediately using current monotonic time (used in tests).
    pub fn force_checkpoint(&self, db: &Arc<Mutex<Database>>) -> Result<(), DbError> {
        let now_ms = self.now_ms();
        let state_snapshot = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let _ = rt.state.advance_to(now_ms);
            rt.last_checkpoint_ms = now_ms;
            rt.state.clone()
        };
        let guard = db
            .lock()
            .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
        save_checkpoint(guard.conn(), &state_snapshot)
    }
}

fn payload_from_runtime(rt: &TimerRuntime, now_ms: u64) -> TimerSyncPayload {
    let snap = rt.state.snapshot_at(now_ms);
    let phase_elapsed_ms = if rt.state.is_running {
        match rt.state.last_started_ms {
            Some(started) => rt
                .state
                .phase_elapsed_ms
                .saturating_add(now_ms.saturating_sub(started)),
            None => rt.state.phase_elapsed_ms,
        }
    } else {
        rt.state.phase_elapsed_ms
    };

    TimerSyncPayload {
        mode: snap.mode,
        phase: snap.phase,
        is_running: snap.is_running,
        recovered: rt.recovered,
        focus_duration_secs: rt.state.config.focus_duration_secs,
        break_duration_secs: rt.state.config.break_duration_secs,
        auto_start_pomodoro: rt.state.config.auto_start_pomodoro,
        phase_target_secs: rt.state.phase_target_secs,
        phase_elapsed_ms,
        session_focus_ms: rt.state.session_focus_ms,
        interruptions: snap.interruptions,
        title: snap.title,
        roadmap_id: snap.roadmap_id,
        topic_id: snap.topic_id,
        server_mono_ms: now_ms,
    }
}

fn apply_events_and_checkpoint(
    db: &Arc<Mutex<Database>>,
    state_snapshot: &TimerState,
    events: &[TimerEvent],
) -> Result<(Option<SessionRecord>, Option<u64>), DbError> {
    let mut guard = db
        .lock()
        .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
    let mut logged = None;
    let mut discarded = None;

    for ev in events {
        match ev {
            TimerEvent::SessionCompleted(completed) => {
                // Fall back to unlinked session if the linked roadmap/topic was permanently deleted mid-timer.
                let valid_roadmap = completed.roadmap_id.as_ref().and_then(|rid| {
                    guard
                        .conn()
                        .query_row("SELECT id FROM roadmap WHERE id = ?1", [rid], |r| {
                            r.get::<_, String>(0)
                        })
                        .ok()
                });
                let valid_topic = completed.topic_id.as_ref().and_then(|tid| {
                    guard
                        .conn()
                        .query_row("SELECT id FROM topic WHERE id = ?1", [tid], |r| {
                            r.get::<_, String>(0)
                        })
                        .ok()
                });

                let session = session_repo::log_session(
                    guard.conn_mut(),
                    LogSessionInput {
                        roadmap_id: valid_roadmap,
                        subject_id: None,
                        topic_id: valid_topic,
                        title: completed.title.clone(),
                        mode: Some(mode_to_str(completed.mode).to_string()),
                        duration_minutes: i64::from(completed.duration_minutes),
                        interruptions: i64::from(completed.interruptions),
                        notes: None,
                        occurred_at: None,
                    },
                )?;
                logged = Some(session);
            }
            TimerEvent::SessionDiscarded { elapsed_secs } => {
                discarded = Some(*elapsed_secs);
            }
            TimerEvent::PhaseChanged { .. } => {}
        }
    }

    if state_snapshot.phase == TimerPhase::Idle {
        clear_checkpoint(guard.conn())?;
    } else {
        save_checkpoint(guard.conn(), state_snapshot)?;
    }

    Ok((logged, discarded))
}
