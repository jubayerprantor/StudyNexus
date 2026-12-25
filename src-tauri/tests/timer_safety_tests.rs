//! Regression tests: deleted links and failed saves must never cost the user timer progress.

use std::sync::{Arc, Mutex};

use chrono::Utc;
use studynexus_core::timer::{TimerConfig, TimerMode, TimerPhase, TimerState};
use studynexus_desktop_lib::db::backup_repo::{export_backup_json, import_backup_json, ImportMode};
use studynexus_desktop_lib::db::{
    roadmap_repo, settings_repo, timer_repo, topic_repo, Database, DbError,
};
use studynexus_desktop_lib::timer::{
    ConfigureTimerSessionInput, TimerActionResult, TimerService, TimerSyncPayload,
};

const NOW: &str = "2026-12-01T00:00:00Z";

type Db = Arc<Mutex<Database>>;

fn seeded() -> Db {
    let db = Database::open_in_memory().unwrap();
    db.conn()
        .execute_batch(&format!(
            "INSERT INTO roadmap (id, name, created_at, updated_at) VALUES ('r', 'Algorithms', '{NOW}', '{NOW}');
             INSERT INTO milestone (id, roadmap_id, day_number, title, created_at, updated_at)
                VALUES ('m', 'r', 1, 'Graphs', '{NOW}', '{NOW}');
             INSERT INTO topic (id, milestone_id, title, created_at, updated_at)
                VALUES ('t', 'm', 'BFS', '{NOW}', '{NOW}');"
        ))
        .unwrap();
    Arc::new(Mutex::new(db))
}

/// A running session linked to roadmap `r` and topic `t`.
fn linked_session(db: &Db) -> TimerService {
    let timer = TimerService::initialize(db).unwrap();
    timer.start(db).unwrap();
    timer
        .configure_session(
            db,
            ConfigureTimerSessionInput {
                title: Some("BFS".into()),
                roadmap_id: Some(Some("r".into())),
                topic_id: Some(Some("t".into())),
            },
        )
        .unwrap();
    timer
}

fn checkpoint_links(db: &Db) -> (Option<String>, Option<String>) {
    let guard = db.lock().unwrap();
    let cp = timer_repo::load_checkpoint(guard.conn())
        .unwrap()
        .expect("the session must still be saved");
    (cp.roadmap_id, cp.topic_id)
}

#[test]
fn deleting_linked_items_never_blocks_saving() {
    type Delete = fn(&mut Database);
    let cases: [(&str, Delete, Option<&str>); 4] = [
        (
            "roadmap",
            |db| roadmap_repo::delete_roadmap_permanently(db.conn(), "r").unwrap(),
            None,
        ),
        (
            "milestone",
            |db| roadmap_repo::delete_milestone(db.conn(), "m").unwrap(),
            Some("r"),
        ),
        (
            "topic",
            |db| topic_repo::delete_topic(db.conn_mut(), "t").unwrap(),
            Some("r"),
        ),
        (
            "replace",
            |db| {
                let empty = Database::open_in_memory().unwrap();
                let json = export_backup_json(empty.conn(), Utc::now()).unwrap();
                import_backup_json(db.conn_mut(), &json, ImportMode::Replace, Utc::now()).unwrap();
            },
            None,
        ),
    ];
    for (name, delete, roadmap_left) in cases {
        let db = seeded();
        let timer = linked_session(&db);
        delete(&mut db.lock().unwrap());

        timer
            .force_checkpoint(&db)
            .unwrap_or_else(|e| panic!("{name}: checkpoint failed: {e}"));
        timer
            .pause(&db)
            .unwrap_or_else(|e| panic!("{name}: pause failed: {e}"));
        timer
            .checkpoint_and_shutdown(&db)
            .unwrap_or_else(|e| panic!("{name}: shutdown failed: {e}"));
        assert_eq!(
            checkpoint_links(&db),
            (roadmap_left.map(str::to_string), None),
            "{name}"
        );

        let recovered = TimerService::initialize(&db)
            .unwrap()
            .get_state(&db)
            .unwrap();
        assert!(recovered.recovered, "{name}");
        assert_eq!(recovered.title, "BFS", "{name}");
    }
}

/// Makes every write to the checkpoint table fail, like a full or locked disk.
fn break_saving(db: &Db) {
    db.lock()
        .unwrap()
        .conn()
        .execute_batch(
            "CREATE TRIGGER no_save BEFORE INSERT ON timer_checkpoint
                BEGIN SELECT RAISE(ABORT, 'disk full'); END;
             CREATE TRIGGER no_clear BEFORE DELETE ON timer_checkpoint
                BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
        )
        .unwrap();
}

/// The parts of the state that only change when a command changes them.
fn stable(mut state: TimerSyncPayload) -> TimerSyncPayload {
    state.phase_elapsed_ms = 0;
    state.server_mono_ms = 0;
    state
}

#[test]
fn failed_saves_leave_the_timer_as_it_was() {
    type Command = fn(&TimerService, &Db) -> Result<TimerActionResult, DbError>;
    let commands: [(&str, &str, Command); 7] = [
        ("start", "focus", |t, db| t.start(db)),
        ("add_time", "focus", |t, db| t.add_time(db, 5)),
        ("set_mode", "focus", |t, db| {
            t.set_mode(db, TimerMode::Continuous)
        }),
        ("configure_session", "focus", |t, db| {
            t.configure_session(
                db,
                ConfigureTimerSessionInput {
                    title: Some("Changed".into()),
                    roadmap_id: None,
                    topic_id: None,
                },
            )
        }),
        ("record_interruption", "focus", |t, db| {
            t.record_interruption(db)
        }),
        ("skip_break", "break", |t, db| t.skip_break(db)),
        ("discard", "focus", |t, db| t.discard(db)),
    ];
    for (name, phase, command) in commands {
        let db = seeded();
        db.lock()
            .unwrap()
            .conn()
            .execute(
                "INSERT INTO timer_checkpoint (id, mode, phase, focus_duration_secs,
                    break_duration_secs, phase_target_secs, session_focus_ms, title,
                    checkpointed_at, created_at, updated_at)
                 VALUES ('cp', 'pomodoro', ?1, 1500, 300, 1500, 0, 'BFS', ?2, ?2, ?2)",
                [phase, NOW],
            )
            .unwrap();
        let timer = TimerService::initialize(&db).unwrap();
        // Interruptions only count while running.
        if name == "record_interruption" {
            timer.start(&db).unwrap();
        }
        break_saving(&db);
        let before = stable(timer.get_state(&db).unwrap());
        assert_ne!(before.phase, TimerPhase::Idle);

        assert!(
            command(&timer, &db).is_err(),
            "{name} should report failure"
        );

        assert_eq!(stable(timer.get_state(&db).unwrap()), before, "{name}");
    }
}

#[test]
fn paused_session_survives_a_replace_followed_by_a_crash() {
    let db = seeded();
    let timer = linked_session(&db);
    timer.pause(&db).unwrap();
    {
        let mut guard = db.lock().unwrap();
        let empty = Database::open_in_memory().unwrap();
        let json = export_backup_json(empty.conn(), Utc::now()).unwrap();
        import_backup_json(guard.conn_mut(), &json, ImportMode::Replace, Utc::now()).unwrap();
    }

    let state = timer.unlink_missing(&db).unwrap().expect("links changed");
    assert_eq!((state.roadmap_id, state.topic_id), (None, None));
    assert!(timer.unlink_missing(&db).unwrap().is_none());

    // No shutdown checkpoint here: a crash leaves only what is already saved.
    assert_eq!(checkpoint_links(&db), (None, None));
}

#[test]
fn moving_a_session_to_another_topic_keeps_earlier_time_on_the_old_one() {
    let db = seeded();
    db.lock()
        .unwrap()
        .conn()
        .execute_batch(&format!(
            "INSERT INTO topic (id, milestone_id, title, created_at, updated_at)
                VALUES ('t2', 'm', 'DFS', '{NOW}', '{NOW}');"
        ))
        .unwrap();
    let timer = linked_session(&db);
    timer.force_checkpoint(&db).unwrap();
    // Pretend that 20 minutes have passed, then reopen the app.
    db.lock()
        .unwrap()
        .conn()
        .execute("UPDATE timer_checkpoint SET phase_elapsed_ms = 1200000", [])
        .unwrap();
    let timer_after = TimerService::initialize(&db).unwrap();
    drop(timer);
    let moved = timer_after
        .configure_session(
            &db,
            ConfigureTimerSessionInput {
                title: Some("DFS".into()),
                roadmap_id: Some(Some("r".into())),
                topic_id: Some(Some("t2".into())),
            },
        )
        .unwrap();
    let logged = moved.logged_session.expect("the BFS time must be logged");
    assert_eq!(
        (
            logged.title.as_str(),
            logged.topic_id.as_deref(),
            logged.duration_minutes
        ),
        ("BFS", Some("t"), 20)
    );
    assert_eq!(moved.timer.topic_id.as_deref(), Some("t2"));
    assert_eq!(moved.timer.phase_target_secs, 5 * 60);
    assert_eq!(checkpoint_links(&db).1.as_deref(), Some("t2"));
}

#[test]
fn a_length_set_for_one_session_never_becomes_the_usual_one() {
    let db = seeded();
    let settings = || settings_repo::get_settings(db.lock().unwrap().conn()).unwrap();
    let timer = TimerService::initialize(&db).unwrap();
    let lengths = |t: &TimerSyncPayload| (t.focus_duration_secs / 60, t.break_duration_secs / 60);

    timer.set_session_durations(50, 10).unwrap();
    // Saving some other setting must not undo it.
    let waiting = timer.sync_from_settings(&settings()).unwrap();
    assert_eq!(
        (lengths(&waiting), waiting.phase_target_secs),
        ((50, 10), 3000)
    );

    let running = timer.start(&db).unwrap().timer;
    assert_eq!(
        (lengths(&running), running.phase_target_secs),
        ((50, 10), 3000)
    );
    assert!(timer.set_session_durations(30, 5).is_err());
    assert_eq!(settings().focus_duration_mins, 25);

    // Quitting in the middle keeps the session's length, and the usual one comes back after it.
    timer.checkpoint_and_shutdown(&db).unwrap();
    let timer = TimerService::initialize(&db).unwrap();
    let recovered = timer.get_state(&db).unwrap();
    assert!(recovered.recovered);
    assert_eq!(lengths(&recovered), (50, 10));
    let after = timer.discard(&db).unwrap().timer;
    assert_eq!((lengths(&after), after.phase_target_secs), ((25, 5), 1500));

    // A new usual length replaces one that is still waiting.
    timer.set_session_durations(50, 10).unwrap();
    let mut changed = settings();
    changed.focus_duration_mins = 40;
    let next = timer.sync_from_settings(&changed).unwrap();
    assert_eq!((lengths(&next), next.phase_target_secs), ((40, 5), 2400));
    assert!(timer.set_session_durations(0, 5).is_err());
}

#[test]
fn a_pomodoro_uses_its_own_lengths_in_every_round() {
    let mut state = TimerState::new(TimerConfig {
        mode: TimerMode::Pomodoro,
        auto_start_pomodoro: true,
        ..Default::default()
    });
    assert!(state.set_session_durations(50 * 60, 10 * 60));
    state.start(0);
    state.advance_to(61 * 60_000); // 50 focus, 10 break, 1 minute into the second round.
    assert_eq!(
        (state.phase, state.phase_target_secs),
        (TimerPhase::Focus, 50 * 60)
    );
    state.stop(62 * 60_000);
    assert_eq!(state.config.focus_duration_secs, 25 * 60);
    assert_eq!(state.phase_target_secs, 25 * 60);
}
