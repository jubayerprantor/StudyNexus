use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::json;
use studynexus_core::timer::{TimerMode, TimerPhase};
use studynexus_desktop_lib::commands;
use studynexus_desktop_lib::db::models::{CreateRoadmapInput, RoadmapDetail};
use studynexus_desktop_lib::db::{roadmap_repo, session_repo, timer_repo, Database};
use studynexus_desktop_lib::state::AppState;
use studynexus_desktop_lib::timer::{ConfigureTimerSessionInput, TimerService};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::Manager;
use tempfile::tempdir;

#[test]
fn timer_checkpoint_persists_across_restart_and_recovers_paused() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    let roadmap_id: String;

    // Session 1: start timer, run briefly, simulate crash/shutdown checkpoint.
    {
        let mut db = Database::open_at(&db_path, &backup_dir).unwrap();
        let detail: RoadmapDetail = roadmap_repo::create_roadmap(
            db.conn_mut(),
            CreateRoadmapInput {
                subject_id: None,
                name: "Rust Systems".into(),
                description: None,
                color: Some("#4A7C59".into()),
                icon: None,
                status: None,
                target_days: None,
                default_timer_style: None,
                scratchpad: None,
                is_pinned: false,
                milestones: vec![],
                markdown: None,
            },
        )
        .unwrap();
        roadmap_id = detail.roadmap.id;

        let db_arc = Arc::new(Mutex::new(db));
        let timer = TimerService::initialize(&db_arc).unwrap();
        timer
            .configure_session(
                &db_arc,
                ConfigureTimerSessionInput {
                    title: Some("Checkpoint test".into()),
                    roadmap_id: Some(Some(roadmap_id.clone())),
                    topic_id: None,
                },
            )
            .unwrap();
        timer.set_mode(&db_arc, TimerMode::Continuous).unwrap();
        timer.start(&db_arc).unwrap();

        // Simulate elapsed time, then force a checkpoint + shutdown as on exit/crash.
        thread::sleep(Duration::from_millis(80));
        timer.checkpoint_and_shutdown(&db_arc).unwrap();

        let guard = db_arc.lock().unwrap();
        let cp = timer_repo::load_checkpoint(guard.conn())
            .unwrap()
            .expect("checkpoint should exist in SQLite");
        assert_eq!(cp.mode, "continuous");
        assert_eq!(cp.phase, "focus");
        assert_eq!(cp.roadmap_id.as_deref(), Some(roadmap_id.as_str()));
        assert!(cp.phase_elapsed_ms >= 50);
    }

    // Session 2: reopen the same database file and recover mid-session (Option A: paused).
    {
        let db2 = Database::open_at(&db_path, &backup_dir).unwrap();
        let db2_arc = Arc::new(Mutex::new(db2));
        let recovered_timer = TimerService::initialize(&db2_arc).unwrap();

        let state = recovered_timer.get_state(&db2_arc).unwrap();
        assert!(state.recovered);
        assert!(!state.is_running);
        assert_eq!(state.mode, TimerMode::Continuous);
        assert_eq!(state.phase, TimerPhase::Focus);
        assert_eq!(state.title, "Checkpoint test");
        assert_eq!(state.roadmap_id.as_deref(), Some(roadmap_id.as_str()));
        assert!(state.phase_elapsed_ms >= 50);

        // Resuming clears recovered flag, and stopping clears the checkpoint.
        let resumed = recovered_timer.start(&db2_arc).unwrap();
        assert!(!resumed.timer.recovered);
        assert!(resumed.timer.is_running);

        let stopped = recovered_timer.stop(&db2_arc).unwrap();
        assert_eq!(stopped.timer.phase, TimerPhase::Idle);
        assert!(stopped.discarded_short_secs.is_some()); // < 60s discarded

        let guard = db2_arc.lock().unwrap();
        assert!(timer_repo::load_checkpoint(guard.conn()).unwrap().is_none());
    }
}

#[test]
fn timer_checkpoint_handles_60s_plus_session_recovery_and_logs_on_stop() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    // Seed an interrupted 125-second session directly via checkpoint to simulate a 2-minute run.
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let mut seeded = studynexus_core::timer::TimerState::new(Default::default());
        seeded.title = "Deep Focus Recovery".into();
        seeded.start(0);
        seeded.advance_to(125_000);
        seeded.pause(125_000);
        timer_repo::save_checkpoint(db.conn(), &seeded).unwrap();
    }

    // Restart into a Tauri mock app, inspect recovered state via IPC, and stop to log.
    let db = Database::open_at(&db_path, &backup_dir).unwrap();
    let state = AppState::new(db).unwrap();
    let app = mock_builder()
        .manage(state)
        .invoke_handler(commands::invoke_handler())
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    let origin = if cfg!(target_os = "windows") {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };
    let call = |cmd: &str, args: serde_json::Value| {
        get_ipc_response(
            &webview,
            InvokeRequest {
                cmd: cmd.to_string(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: origin.parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .unwrap()
        .deserialize::<serde_json::Value>()
        .unwrap()
    };

    let current = call("timer_get_state", json!({}));
    assert_eq!(current["recovered"], true);
    assert_eq!(current["isRunning"], false);
    assert_eq!(current["phaseElapsedMs"], 125_000);

    let stop_res = call("timer_stop", json!({}));
    assert_eq!(stop_res["timer"]["phase"], "idle");
    assert_eq!(stop_res["loggedSession"]["durationMinutes"], 2);
    assert_eq!(stop_res["loggedSession"]["interruptions"], 1);

    let stats = call("get_stats", json!({}));
    assert_eq!(stats["totalMinutes"], 2);
    assert_eq!(stats["displayStreak"], 0);
    assert_eq!(stats["todayQualified"], false);

    let app_state = webview.state::<AppState>();
    let guard = app_state.lock_db().unwrap();
    assert!(timer_repo::load_checkpoint(guard.conn()).unwrap().is_none());
    assert_eq!(
        session_repo::list_sessions(guard.conn(), Default::default())
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn timer_reset_auto_logs_60s_plus_and_skips_under_60s() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    // 1. Seed a 90s focus session -> reset should auto-log (2 min) and return to idle.
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let mut seeded = studynexus_core::timer::TimerState::new(Default::default());
        seeded.title = "Reset Auto Log".into();
        seeded.start(0);
        seeded.advance_to(90_000);
        seeded.pause(90_000);
        timer_repo::save_checkpoint(db.conn(), &seeded).unwrap();
    }

    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let db_arc = Arc::new(Mutex::new(db));
        let timer = TimerService::initialize(&db_arc).unwrap();

        let res = timer.reset(&db_arc).unwrap();
        assert_eq!(res.timer.phase, TimerPhase::Idle);
        assert_eq!(res.timer.phase_elapsed_ms, 0);
        let logged = res
            .logged_session
            .expect("reset with >= 60s focus elapsed should auto-log");
        assert_eq!(logged.duration_minutes, 2);
        assert_eq!(logged.title, "Reset Auto Log");
        assert!(res.discarded_short_secs.is_none());

        let guard = db_arc.lock().unwrap();
        assert!(timer_repo::load_checkpoint(guard.conn()).unwrap().is_none());
        assert_eq!(
            session_repo::list_sessions(guard.conn(), Default::default())
                .unwrap()
                .len(),
            1
        );
    }

    // 2. Seed a 30s focus session -> reset should NOT create a log entry.
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let mut seeded = studynexus_core::timer::TimerState::new(Default::default());
        seeded.title = "Reset Short No Log".into();
        seeded.start(0);
        seeded.advance_to(30_000);
        seeded.pause(30_000);
        timer_repo::save_checkpoint(db.conn(), &seeded).unwrap();
    }

    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let db_arc = Arc::new(Mutex::new(db));
        let timer = TimerService::initialize(&db_arc).unwrap();

        let res = timer.reset(&db_arc).unwrap();
        assert_eq!(res.timer.phase, TimerPhase::Idle);
        assert!(res.logged_session.is_none());
        assert!(res.discarded_short_secs.is_none());

        let guard = db_arc.lock().unwrap();
        assert!(timer_repo::load_checkpoint(guard.conn()).unwrap().is_none());
        assert_eq!(
            session_repo::list_sessions(guard.conn(), Default::default())
                .unwrap()
                .len(),
            1 // Still only the 1st session from the >= 60s reset
        );
    }
}

#[test]
fn timer_reset_after_focus_target_elapsed_still_logs_completed_session() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    // Seed a Focus session whose 1500s (25m) target has already elapsed without being finalized yet.
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let mut seeded = studynexus_core::timer::TimerState::new(Default::default());
        seeded.title = "Elapsed Target Reset".into();
        seeded.start(0);
        seeded.advance_to(1_495_000);
        seeded.pause(1_495_000);
        // Simulate remaining 5s elapsing via phase_elapsed_ms >= phase_target_secs * 1000
        // by advancing to 1_505_000 while running and saving before advance_to runs.
        seeded.start(1_495_000);
        seeded.phase_elapsed_ms = 1_505_000;
        seeded.last_started_ms = Some(1_495_000);
        seeded.is_running = false;
        timer_repo::save_checkpoint(db.conn(), &seeded).unwrap();
    }

    let db = Database::open_at(&db_path, &backup_dir).unwrap();
    let db_arc = Arc::new(Mutex::new(db));
    let timer = TimerService::initialize(&db_arc).unwrap();

    let res = timer.reset(&db_arc).unwrap();
    assert_eq!(res.timer.phase, TimerPhase::Idle);
    let logged = res
        .logged_session
        .expect("resetting right after Focus target elapsed must still log the session");
    assert_eq!(logged.duration_minutes, 25);
    assert_eq!(logged.title, "Elapsed Target Reset");
}

#[test]
fn timer_corrupt_checkpoint_recovers_cleanly_add_time_caps_and_break_no_interruption() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    // 1. Seed a corrupt checkpoint row (invalid mode/phase) -> initialize must recover cleanly and clear it.
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        db.conn()
            .execute(
                "INSERT INTO timer_checkpoint (
                    id, mode, phase, is_running, focus_duration_secs, break_duration_secs,
                    auto_start_pomodoro, phase_target_secs, phase_elapsed_ms, session_focus_ms,
                    interruptions, title, checkpointed_at, created_at, updated_at
                 ) VALUES (
                    'bad-cp', 'focus', 'focus', 0, 'corrupt_int', 300,
                    0, 1500, 1000, 0,
                    0, 'Corrupt', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
    }

    let db = Database::open_at(&db_path, &backup_dir).unwrap();
    let db_arc = Arc::new(Mutex::new(db));
    let timer = TimerService::initialize(&db_arc).unwrap();
    let st = timer.get_state(&db_arc).unwrap();
    assert_eq!(st.phase, TimerPhase::Idle);
    assert!(!st.recovered);

    // 2. add_time caps at 480 minutes.
    timer.start(&db_arc).unwrap();
    let err = timer.add_time(&db_arc, 481).unwrap_err();
    assert!(err.to_string().contains("480"));

    // 3. Pausing during Pomodoro Break does NOT increment interruptions.
    let mut core_state =
        studynexus_core::timer::TimerState::new(studynexus_core::timer::TimerConfig {
            mode: TimerMode::Pomodoro,
            focus_duration_secs: 60,
            break_duration_secs: 300,
            auto_start_pomodoro: false,
        });
    core_state.start(0);
    core_state.advance_to(60_000);
    assert_eq!(core_state.phase, TimerPhase::Break);
    core_state.pause(70_000);
    assert_eq!(core_state.interruptions, 0);
}

#[test]
fn timer_discard_clears_60s_plus_session_without_logging() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    // Seed a paused 3-minute focus session (>= 60s).
    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        let mut seeded = studynexus_core::timer::TimerState::new(Default::default());
        seeded.title = "Should Discard".into();
        seeded.start(0);
        seeded.advance_to(180_000);
        seeded.pause(180_000);
        timer_repo::save_checkpoint(db.conn(), &seeded).unwrap();
    }

    let db = Database::open_at(&db_path, &backup_dir).unwrap();
    let db_arc = Arc::new(Mutex::new(db));
    let timer = TimerService::initialize(&db_arc).unwrap();

    let res = timer.discard(&db_arc).unwrap();
    assert!(
        res.logged_session.is_none(),
        "discard() must never log sessions even when >= 60s"
    );
    assert!(res.discarded_short_secs.is_none() || res.discarded_short_secs == Some(0));
    assert_eq!(res.timer.phase, TimerPhase::Idle);

    let guard = db_arc.lock().unwrap();
    assert!(timer_repo::load_checkpoint(guard.conn()).unwrap().is_none());
    let count: i64 = guard
        .conn()
        .query_row("SELECT COUNT(*) FROM session", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0, "session table must remain empty after discard()");
}
