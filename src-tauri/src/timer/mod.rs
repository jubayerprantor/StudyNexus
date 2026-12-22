//! Monotonic Rust timer service with periodic SQLite checkpointing and recovery.

use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use studynexus_core::timer::{TimerConfig, TimerEvent, TimerMode, TimerPhase, TimerState};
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
    #[serde(
        default,
        deserialize_with = "crate::db::models::deserialize_double_option"
    )]
    pub roadmap_id: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "crate::db::models::deserialize_double_option"
    )]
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
    persist_lock: Arc<Mutex<()>>,
    worker_handle: Arc<Mutex<Option<JoinHandle<()>>>>,
    shutdown_started: Arc<std::sync::atomic::AtomicBool>,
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

        let (state, recovered) = match load_checkpoint(guard.conn()) {
            Ok(Some(cp)) => match checkpoint_to_recovered_state(&cp) {
                Ok(s) => (s, true),
                Err(err) => {
                    tauri_plugin_log::log::warn!(
                        "Corrupt timer_checkpoint cleared on startup: {err}"
                    );
                    let _ = clear_checkpoint(guard.conn());
                    (TimerState::new(default_config), false)
                }
            },
            Ok(None) => (TimerState::new(default_config), false),
            Err(err) => {
                tauri_plugin_log::log::warn!(
                    "Unreadable timer_checkpoint cleared on startup: {err}"
                );
                let _ = clear_checkpoint(guard.conn());
                (TimerState::new(default_config), false)
            }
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
            persist_lock: Arc::new(Mutex::new(())),
            worker_handle: Arc::new(Mutex::new(None)),
            shutdown_started: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            notify: Arc::new(Condvar::new()),
        })
    }

    pub fn now_ms(&self) -> u64 {
        self.origin.elapsed().as_millis() as u64
    }

    /// Spawns the background monotonic worker that handles phase boundaries and
    /// 10-second SQLite checkpoints without emitting 1-second IPC ticks.
    pub fn spawn_worker<R: Runtime>(&self, app: AppHandle<R>, db: Arc<Mutex<Database>>) {
        let service = self.clone();
        let handle = thread::spawn(move || loop {
            let guard = match service.inner.lock() {
                Ok(g) => g,
                Err(_) => {
                    tauri_plugin_log::log::error!("Timer worker mutex poisoned; stopping worker");
                    return;
                }
            };
            if guard.shutdown {
                return;
            }
            if !guard.state.is_running {
                let (g, _) = match service.notify.wait_timeout(guard, Duration::from_secs(60)) {
                    Ok(res) => res,
                    Err(_) => {
                        tauri_plugin_log::log::error!(
                            "Timer worker condvar poisoned; stopping worker"
                        );
                        return;
                    }
                };
                if g.shutdown {
                    return;
                }
                drop(g);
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

            let wait_duration = Duration::from_millis(until_checkpoint.min(until_phase_end));
            // Hold the same lock guard directly into wait_timeout so no wakeup is missed.
            match service.notify.wait_timeout(guard, wait_duration) {
                Ok((g, _)) => {
                    if g.shutdown {
                        return;
                    }
                }
                Err(_) => {
                    tauri_plugin_log::log::error!("Timer worker condvar poisoned; stopping worker");
                    return;
                }
            }

            if let Err(err) = service.tick_background(&app, &db) {
                tauri_plugin_log::log::error!("timer background tick error: {err}");
            }
            service.check_day_rollover(&app, &db);
        });
        if let Ok(mut guard) = self.worker_handle.lock() {
            *guard = Some(handle);
        }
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
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (
            prev_state,
            prev_checkpoint_ms,
            events,
            state_snapshot,
            payload,
            should_checkpoint,
            should_emit,
        ) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            if rt.shutdown {
                return Ok(());
            }
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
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
                prev_state,
                prev_checkpoint_ms,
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

        let (logged, _) = match apply_events_and_checkpoint(db, &state_snapshot, &events) {
            Ok(res) => res,
            Err(err) => {
                tauri_plugin_log::log::error!(
                    "Failed persisting background timer transition: {err}"
                );
                if let Ok(mut rt) = self.inner.lock() {
                    rt.state = prev_state;
                    rt.last_checkpoint_ms = prev_checkpoint_ms;
                }
                return Err(err);
            }
        };

        if state_snapshot.phase == TimerPhase::Idle || !state_snapshot.is_running {
            let _ = crate::desktop::set_display_awake(false);
        }

        let notify = crate::desktop::should_notify_completion(app);
        if let Some(ref session) = logged {
            tauri_plugin_log::log::info!("Timer session logged ({}m)", session.duration_minutes);
            let _ = app.emit("timer:session-logged", session);
            if notify {
                crate::desktop::send_native_notification(
                    app,
                    "Session logged",
                    &format!("{} ({} min)", session.title, session.duration_minutes),
                );
            }
            trigger_daily_auto_backup_if_due(app, db, session);
        }
        let mut last_transition: Option<(&'static str, &'static str, &'static str)> = None;
        for ev in &events {
            if let TimerEvent::PhaseChanged { from, to, .. } = ev {
                let transition = match (from, to) {
                    (TimerPhase::Focus, TimerPhase::Break) => {
                        Some(("focus_to_break", "Focus complete", "Time for a break."))
                    }
                    (TimerPhase::Break, TimerPhase::Focus) => Some((
                        "break_to_focus",
                        "Break complete",
                        "Ready for the next focus block.",
                    )),
                    _ => None,
                };
                if let Some((kind, title, body)) = transition {
                    let _ = app.emit(
                        "timer:phase-transition",
                        serde_json::json!({
                            "kind": kind,
                            "title": title,
                            "body": body,
                        }),
                    );
                    last_transition = Some((kind, title, body));
                }
            }
        }
        if let Some((_, title, body)) = last_transition {
            if crate::desktop::should_notify_pomodoro(app) {
                crate::desktop::send_native_notification(app, title, body);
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
        Ok(self.get_state_with_events(db)?.timer)
    }

    /// Returns the live timer state evaluated at `now_ms` along with any newly completed session.
    pub fn get_state_with_events(
        &self,
        db: &Arc<Mutex<Database>>,
    ) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (prev_state, prev_checkpoint_ms, events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
            let events = rt.state.advance_to(now_ms);
            if !events.is_empty() {
                rt.last_checkpoint_ms = now_ms;
            }
            let payload = payload_from_runtime(&rt, now_ms);
            (
                prev_state,
                prev_checkpoint_ms,
                events,
                rt.state.clone(),
                payload,
            )
        };
        let (logged_session, discarded_short_secs) = if !events.is_empty() {
            match apply_events_and_checkpoint(db, &state_snapshot, &events) {
                Ok(res) => res,
                Err(err) => {
                    tauri_plugin_log::log::error!(
                        "Failed persisting get_state timer transition: {err}"
                    );
                    if let Ok(mut rt) = self.inner.lock() {
                        rt.state = prev_state;
                        rt.last_checkpoint_ms = prev_checkpoint_ms;
                    }
                    return Err(err);
                }
            }
        } else {
            (None, None)
        };
        if state_snapshot.phase == TimerPhase::Idle || !state_snapshot.is_running {
            let _ = crate::desktop::set_display_awake(false);
        }
        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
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
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (prev_state, prev_checkpoint_ms, prev_recovered, events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
            let prev_recovered = rt.recovered;
            let events = rt.state.pause(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (
                prev_state,
                prev_checkpoint_ms,
                prev_recovered,
                events,
                rt.state.clone(),
                payload,
            )
        };

        let (logged_session, discarded_short_secs) =
            match apply_events_and_checkpoint(db, &state_snapshot, &events) {
                Ok(res) => res,
                Err(err) => {
                    tauri_plugin_log::log::error!("Failed persisting timer pause: {err}");
                    if let Ok(mut rt) = self.inner.lock() {
                        rt.state = prev_state;
                        rt.last_checkpoint_ms = prev_checkpoint_ms;
                        rt.recovered = prev_recovered;
                    }
                    return Err(err);
                }
            };
        let _ = crate::desktop::set_display_awake(false);

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Stops the active or recovered timer, logs any session >= 60s, and clears the checkpoint.
    pub fn stop(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (prev_state, prev_checkpoint_ms, prev_recovered, events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
            let prev_recovered = rt.recovered;
            let events = rt.state.stop(now_ms);
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (
                prev_state,
                prev_checkpoint_ms,
                prev_recovered,
                events,
                rt.state.clone(),
                payload,
            )
        };

        let (logged_session, discarded_short_secs) =
            match apply_events_and_checkpoint(db, &state_snapshot, &events) {
                Ok(res) => res,
                Err(err) => {
                    tauri_plugin_log::log::error!("Failed persisting timer stop: {err}");
                    if let Ok(mut rt) = self.inner.lock() {
                        rt.state = prev_state;
                        rt.last_checkpoint_ms = prev_checkpoint_ms;
                        rt.recovered = prev_recovered;
                    }
                    return Err(err);
                }
            };
        let _ = crate::desktop::set_display_awake(false);

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Resets the timer back to idle, automatically logging any active/paused focus session >= 60s
    /// (including a focus session whose countdown just elapsed).
    /// Sessions under 60s or in a Pomodoro break phase are reset cleanly without logging.
    pub fn reset(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (prev_state, prev_checkpoint_ms, prev_recovered, events, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
            let prev_recovered = rt.recovered;
            let mut events = rt.state.advance_to(now_ms);
            let focus_secs = if rt.state.phase == TimerPhase::Focus {
                rt.state
                    .session_focus_ms
                    .saturating_add(rt.state.phase_elapsed_ms)
                    / 1000
            } else if rt.state.phase == TimerPhase::Break {
                rt.state.session_focus_ms / 1000
            } else {
                0
            };
            if (rt.state.phase == TimerPhase::Focus || rt.state.phase == TimerPhase::Break)
                && focus_secs >= studynexus_core::timer::MIN_LOGGABLE_SECS
            {
                events.extend(rt.state.stop(now_ms));
            } else {
                rt.state.reset();
            }
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (
                prev_state,
                prev_checkpoint_ms,
                prev_recovered,
                events,
                rt.state.clone(),
                payload,
            )
        };

        let (logged_session, discarded_short_secs) =
            match apply_events_and_checkpoint(db, &state_snapshot, &events) {
                Ok(res) => res,
                Err(err) => {
                    tauri_plugin_log::log::error!("Failed persisting timer reset: {err}");
                    if let Ok(mut rt) = self.inner.lock() {
                        rt.state = prev_state;
                        rt.last_checkpoint_ms = prev_checkpoint_ms;
                        rt.recovered = prev_recovered;
                    }
                    return Err(err);
                }
            };
        let _ = crate::desktop::set_display_awake(false);

        Ok(TimerActionResult {
            timer: payload,
            logged_session,
            discarded_short_secs,
        })
    }

    /// Discards the active/paused session unconditionally without logging it to SQLite.
    pub fn discard(&self, db: &Arc<Mutex<Database>>) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (prev_state, prev_checkpoint_ms, prev_recovered, state_snapshot, payload) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let prev_state = rt.state.clone();
            let prev_checkpoint_ms = rt.last_checkpoint_ms;
            let prev_recovered = rt.recovered;
            rt.state.reset();
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            let payload = payload_from_runtime(&rt, now_ms);
            self.notify.notify_all();
            (
                prev_state,
                prev_checkpoint_ms,
                prev_recovered,
                rt.state.clone(),
                payload,
            )
        };

        if let Err(err) = apply_events_and_checkpoint(db, &state_snapshot, &[]) {
            tauri_plugin_log::log::error!("Failed persisting timer discard: {err}");
            if let Ok(mut rt) = self.inner.lock() {
                rt.state = prev_state;
                rt.last_checkpoint_ms = prev_checkpoint_ms;
                rt.recovered = prev_recovered;
            }
            return Err(err);
        }
        let _ = crate::desktop::set_display_awake(false);

        Ok(TimerActionResult {
            timer: payload,
            logged_session: None,
            discarded_short_secs: None,
        })
    }

    /// Adds `minutes` to the current countdown target (ignored in continuous mode, max 480m).
    pub fn add_time(
        &self,
        db: &Arc<Mutex<Database>>,
        minutes: u64,
    ) -> Result<TimerActionResult, DbError> {
        if minutes == 0 || minutes > 480 {
            return Err(DbError::Validation(
                "minutes must be between 1 and 480".into(),
            ));
        }
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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
            rt.state.config.focus_duration_secs = (settings.focus_duration_mins.max(1) as u64) * 60;
            rt.state.config.break_duration_secs = (settings.break_duration_mins.max(1) as u64) * 60;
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

    /// Updates session title, linked roadmap, or linked topic (clearing nonexistent IDs).
    pub fn configure_session(
        &self,
        db: &Arc<Mutex<Database>>,
        input: ConfigureTimerSessionInput,
    ) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;

        let validated_roadmap = match input.roadmap_id {
            Some(Some(rid)) => {
                let guard = db
                    .lock()
                    .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
                let found = guard
                    .conn()
                    .query_row("SELECT id FROM roadmap WHERE id = ?1", [&rid], |r| {
                        r.get::<_, String>(0)
                    })
                    .ok();
                Some(found)
            }
            other => other,
        };
        let validated_topic = match input.topic_id {
            Some(Some(tid)) => {
                let guard = db
                    .lock()
                    .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
                let found = guard
                    .conn()
                    .query_row("SELECT id FROM topic WHERE id = ?1", [&tid], |r| {
                        r.get::<_, String>(0)
                    })
                    .ok();
                Some(found)
            }
            other => other,
        };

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
            if let Some(roadmap_id) = validated_roadmap {
                rt.state.roadmap_id = roadmap_id;
            }
            if let Some(topic_id) = validated_topic {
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
    pub fn record_interruption(
        &self,
        db: &Arc<Mutex<Database>>,
    ) -> Result<TimerActionResult, DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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

    /// Discards the in-memory timer state back to idle without logging (used by Clear All Data).
    pub fn discard_to_idle(&self, db: &Arc<Mutex<Database>>) -> Result<(), DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            rt.state.reset();
            rt.recovered = false;
            rt.last_checkpoint_ms = now_ms;
            self.notify.notify_all();
        }
        let guard = db
            .lock()
            .map_err(|_| DbError::Validation("database mutex poisoned".into()))?;
        clear_checkpoint(guard.conn())?;
        let _ = crate::desktop::set_display_awake(false);
        Ok(())
    }

    /// Saves exact in-flight progress to SQLite on exit and stops the worker thread.
    pub fn checkpoint_and_shutdown(&self, db: &Arc<Mutex<Database>>) -> Result<(), DbError> {
        if self
            .shutdown_started
            .swap(true, std::sync::atomic::Ordering::SeqCst)
        {
            return Ok(());
        }
        {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            rt.shutdown = true;
            self.notify.notify_all();
        }
        if let Ok(mut guard) = self.worker_handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }

        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
        let now_ms = self.now_ms();
        let (events, state_snapshot) = {
            let mut rt = self
                .inner
                .lock()
                .map_err(|_| DbError::Validation("timer mutex poisoned".into()))?;
            let events = rt.state.advance_to(now_ms);
            (events, rt.state.clone())
        };

        if let Err(err) = apply_events_and_checkpoint(db, &state_snapshot, &events) {
            tauri_plugin_log::log::error!("Failed persisting shutdown timer checkpoint: {err}");
            return Err(err);
        }
        Ok(())
    }

    /// Forces a checkpoint snapshot immediately using current monotonic time (used in tests).
    pub fn force_checkpoint(&self, db: &Arc<Mutex<Database>>) -> Result<(), DbError> {
        let _persist = self
            .persist_lock
            .lock()
            .map_err(|_| DbError::Validation("timer persist mutex poisoned".into()))?;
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
    let mut preview = rt.state.clone();
    let _ = preview.advance_to(now_ms);
    let phase_elapsed_ms = if preview.is_running {
        match preview.last_started_ms {
            Some(started) => preview
                .phase_elapsed_ms
                .saturating_add(now_ms.saturating_sub(started)),
            None => preview.phase_elapsed_ms,
        }
    } else {
        preview.phase_elapsed_ms
    };

    TimerSyncPayload {
        mode: preview.config.mode,
        phase: preview.phase,
        is_running: preview.is_running,
        recovered: rt.recovered,
        focus_duration_secs: preview.config.focus_duration_secs,
        break_duration_secs: preview.config.break_duration_secs,
        auto_start_pomodoro: preview.config.auto_start_pomodoro,
        phase_target_secs: preview.phase_target_secs,
        phase_elapsed_ms,
        session_focus_ms: preview.session_focus_ms,
        interruptions: preview.interruptions,
        title: preview.title,
        roadmap_id: preview.roadmap_id,
        topic_id: preview.topic_id,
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

/// Triggers a daily automatic snapshot backup (local folder and/or Google Drive)
/// if enabled and not yet completed for `session.local_date`.
/// Marks `last_daily_auto_sync_date` only after at least one destination succeeds.
pub fn trigger_daily_auto_backup_if_due<R: Runtime>(
    app: &AppHandle<R>,
    db: &Arc<Mutex<Database>>,
    session: &SessionRecord,
) {
    let Ok(app_data_dir) = app.path().app_data_dir() else {
        return;
    };
    let cfg = crate::backup_sync::load_sync_config(&app_data_dir);
    let run_local = cfg.local_sync_enabled && cfg.local_sync_dir.is_some();
    let run_gdrive =
        cfg.gdrive_connected && crate::backup_sync::gdrive_client_credentials().is_some();
    if (!run_local && !run_gdrive)
        || cfg.last_daily_auto_sync_date.as_deref() == Some(session.local_date.as_str())
    {
        return;
    }

    let (themes, active) = match app.path().app_config_dir() {
        Ok(cfg_dir) => crate::desktop::collect_themes_for_backup(&app_data_dir, &cfg_dir),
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
    let Some((filename, gz_bytes)) = snap else {
        return;
    };

    let local_date = session.local_date.clone();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let latest_cfg = crate::backup_sync::load_sync_config(&app_data_dir);
        let mut local_ok = false;
        let mut gdrive_ok = false;

        if run_local {
            if let Some(ref dir) = latest_cfg.local_sync_dir {
                match crate::backup_sync::write_local_snapshot_and_rotate(
                    std::path::Path::new(dir),
                    &filename,
                    &gz_bytes,
                ) {
                    Ok(_) => {
                        local_ok = true;
                    }
                    Err(err) => {
                        tauri_plugin_log::log::warn!("Daily local auto-backup failed: {err}");
                    }
                }
            }
        }
        if run_gdrive {
            match crate::backup_sync::upload_snapshot_to_gdrive(&app_data_dir, &filename, &gz_bytes)
                .await
            {
                Ok(_) => {
                    gdrive_ok = true;
                }
                Err(err) => {
                    tauri_plugin_log::log::warn!("Daily Google Drive auto-backup failed: {err}");
                }
            }
        }

        if local_ok || gdrive_ok {
            let now_rfc = chrono::Utc::now().to_rfc3339();
            let _ = crate::backup_sync::update_sync_config(&app_data_dir, |c| {
                c.last_daily_auto_sync_date = Some(local_date.clone());
                if local_ok {
                    c.last_local_synced_at = Some(now_rfc.clone());
                }
            });
        }
        let _ = app_handle.emit("backup-sync:changed", ());
    });
}
