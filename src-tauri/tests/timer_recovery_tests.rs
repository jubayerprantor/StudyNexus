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

    let call = |cmd: &str, args: serde_json::Value| {
        get_ipc_response(
            &webview,
            InvokeRequest {
                cmd: cmd.to_string(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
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
