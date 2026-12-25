//! Regression tests: backups, merges and failed imports must never lose the newest good data.

use std::fs;
use std::path::Path;

use chrono::Utc;
use rusqlite::Connection;
use serde_json::{json, Value};
use studynexus_desktop_lib::backup_sync::{
    build_snapshot, import_with_safety_backup, load_sync_config, pause_local_sync_for_clear,
    read_latest_local_snapshot_json, save_local_snapshot, save_sync_config, undo_last_replace,
    write_local_snapshot_and_rotate, BackupSyncConfig,
};
use studynexus_desktop_lib::db::backup_repo::{
    export_backup_json, import_backup_json, BackupImportSummary, ImportMode,
};
use studynexus_desktop_lib::db::Database;

const T0: &str = "2026-12-01T00:00:00+00:00";
const T1: &str = "2026-12-02T00:00:00+00:00";
const T2: &str = "2026-12-03T00:00:00+00:00";

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    names.sort();
    names
}

/// One roadmap with one milestone and two unchecked topics, plus one row in every other synced table.
fn seeded() -> Database {
    let db = Database::open_in_memory().unwrap();
    db.conn()
        .execute_batch(&format!(
            "INSERT INTO subject (id, name, created_at, updated_at) VALUES ('sub', 'CS', '{T0}', '{T0}');
             INSERT INTO roadmap (id, subject_id, name, created_at, updated_at)
                VALUES ('r', 'sub', 'Algorithms', '{T0}', '{T0}');
             INSERT INTO milestone (id, roadmap_id, day_number, title, created_at, updated_at)
                VALUES ('m', 'r', 1, 'Graphs', '{T0}', '{T0}');
             INSERT INTO topic (id, milestone_id, title, position, created_at, updated_at)
                VALUES ('t1', 'm', 'BFS', 0, '{T0}', '{T0}'), ('t2', 'm', 'DFS', 1, '{T0}', '{T0}');
             INSERT INTO resource (id, roadmap_id, title, url, type, created_at, updated_at)
                VALUES ('res', 'r', 'Notes', 'https://example.com/a', 'article', '{T0}', '{T0}');
             INSERT INTO session (id, roadmap_id, topic_id, title, duration_minutes, local_date, created_at, updated_at)
                VALUES ('s', 'r', 't1', 'Study', 25, '2026-12-01', '{T0}', '{T0}');
             INSERT INTO schedule (id, title, date, start_time, end_time, created_at, updated_at)
                VALUES ('sc', 'Lecture', '2026-12-01', '09:00', '10:00', '{T0}', '{T0}');
             INSERT INTO one_off_task (id, title, date, created_at, updated_at)
                VALUES ('o', 'Submit lab', '2026-12-01', '{T0}', '{T0}');
             INSERT INTO calendar_source (id, name, source_kind, raw_ics, created_at, updated_at)
                VALUES ('c', 'Uni', 'file', '{}', '{T0}', '{T0}');",
            ics("Old event")
        ))
        .unwrap();
    db
}

fn ics(title: &str) -> String {
    format!(
        "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:e1\nDTSTART:20261205T100000Z\nDTEND:20261205T110000Z\nSUMMARY:{title}\nEND:VEVENT\nEND:VCALENDAR\n"
    )
}

fn exported(db: &Database) -> Value {
    serde_json::from_str(&export_backup_json(db.conn(), Utc::now()).unwrap()).unwrap()
}

fn merge(db: &mut Database, backup: &Value) -> BackupImportSummary {
    import_backup_json(
        db.conn_mut(),
        &backup.to_string(),
        ImportMode::Merge,
        Utc::now(),
    )
    .unwrap()
}

fn text(conn: &Connection, sql: &str) -> String {
    conn.query_row(sql, [], |r| r.get::<_, Option<String>>(0))
        .unwrap()
        .unwrap_or_default()
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

/// Everything except the export time, for "nothing changed" comparisons.
fn data(db: &Database) -> Value {
    let mut v = exported(db);
    v["exportedAt"] = Value::Null;
    v
}

#[test]
fn rotation_keeps_new_snapshot_when_legacy_files_exist() {
    let tmp = tempfile::tempdir().unwrap();
    for day in 1..=7 {
        fs::write(
            tmp.path().join(format!(
                "studynexus-snapshot-202611{day:02}T090000Z.json.gz"
            )),
            b"legacy",
        )
        .unwrap();
    }
    let new_name = "sn-backup-20261201-120000-desktop.json.gz";
    let path = write_local_snapshot_and_rotate(tmp.path(), new_name, b"newest").unwrap();

    assert!(path.exists(), "the snapshot just written must survive");
    let kept = names(tmp.path());
    assert_eq!(kept.len(), 7);
    assert!(!kept.iter().any(|n| n.contains("20261101")));
    assert_eq!(
        read_latest_local_snapshot_json(tmp.path()).unwrap(),
        "newest"
    );
}

#[test]
fn rotation_never_deletes_android_or_unknown_snapshots() {
    let tmp = tempfile::tempdir().unwrap();
    for day in 1..=9 {
        fs::write(
            tmp.path()
                .join(format!("sn-backup-202611{day:02}-090000-android.json.gz")),
            b"android",
        )
        .unwrap();
    }
    fs::write(tmp.path().join("sn-backup-manual.json"), b"manual").unwrap();
    for day in 1..=9 {
        let name = format!("sn-backup-202612{day:02}-090000-desktop.json.gz");
        write_local_snapshot_and_rotate(tmp.path(), &name, b"desktop").unwrap();
    }

    let kept = names(tmp.path());
    let has = |s: &str| kept.iter().filter(|n| n.contains(s)).count();
    assert_eq!(has("-android."), 9);
    assert_eq!(has("-desktop."), 7);
    assert_eq!(has("manual"), 1);
}

#[test]
fn rotation_keeps_the_written_file_even_if_the_clock_went_back() {
    let tmp = tempfile::tempdir().unwrap();
    for day in 1..=7 {
        fs::write(
            tmp.path()
                .join(format!("sn-backup-202712{day:02}-090000-desktop.json.gz")),
            b"future",
        )
        .unwrap();
    }
    let path = write_local_snapshot_and_rotate(
        tmp.path(),
        "sn-backup-20261201-090000-desktop.json.gz",
        b"now",
    )
    .unwrap();
    assert!(path.exists());
    assert_eq!(names(tmp.path()).len(), 7);
}

#[test]
fn merge_applies_newer_topic_edits_and_recalculates_milestone() {
    let mut db = seeded();
    let mut backup = exported(&db);
    for i in 0..2 {
        let topic = &mut backup["roadmaps"][0]["milestones"][0]["topics"][i];
        topic["done"] = json!(true);
        topic["completedAt"] = json!(T1);
        topic["notesMarkdown"] = json!("from the other device");
        // The `Z` form must compare equal in meaning to `+00:00`.
        topic["updatedAt"] = json!("2026-12-02T00:00:00Z");
    }

    let summary = merge(&mut db, &backup);

    assert_eq!(summary.topics_imported, 0);
    assert_eq!(count(db.conn(), "SELECT SUM(done) FROM topic"), 2);
    assert_eq!(
        text(
            db.conn(),
            "SELECT notes_markdown FROM topic WHERE id = 't1'"
        ),
        "from the other device"
    );
    assert_eq!(text(db.conn(), "SELECT status FROM milestone"), "completed");
    assert_eq!(text(db.conn(), "SELECT completed_at FROM milestone"), T1);
    // Derived status must not make the milestone look edited, or it would beat real edits later.
    assert_eq!(text(db.conn(), "SELECT updated_at FROM milestone"), T0);
}

#[test]
fn merge_keeps_newer_local_rows_and_ties() {
    let mut db = seeded();
    let mut backup = exported(&db);
    let topics = &mut backup["roadmaps"][0]["milestones"][0]["topics"];
    topics[0]["title"] = json!("older remote edit");
    topics[0]["updatedAt"] = json!(T1);
    topics[1]["title"] = json!("same time");
    topics[1]["updatedAt"] = json!("2026-12-01T00:00:00Z");
    db.conn()
        .execute(
            "UPDATE topic SET title = 'local edit', updated_at = ?1 WHERE id = 't1'",
            [T2],
        )
        .unwrap();

    merge(&mut db, &backup);

    assert_eq!(
        text(db.conn(), "SELECT title FROM topic WHERE id = 't1'"),
        "local edit"
    );
    assert_eq!(
        text(db.conn(), "SELECT title FROM topic WHERE id = 't2'"),
        "DFS"
    );
}

#[test]
fn merge_updates_every_synced_table_without_losing_child_rows() {
    let mut db = seeded();
    let mut backup = exported(&db);
    let mut edit = |pointer: &str, field: &str, value: Value| {
        let row = backup.pointer_mut(pointer).unwrap();
        row[field] = value;
        row["updatedAt"] = json!(T1);
    };
    edit("/subjects/0", "name", json!("new"));
    edit("/roadmaps/0/milestones/0", "title", json!("new"));
    edit("/roadmaps/0/resources/0", "title", json!("new"));
    edit("/sessions/0", "title", json!("new"));
    edit("/schedules/0", "title", json!("new"));
    edit("/oneOffTasks/0", "title", json!("new"));
    edit("/calendarSources/0", "rawIcs", json!(ics("New event")));
    edit("/calendarSources/0", "name", json!("new"));
    // Roadmap fields sit beside its children in the export, or nested, depending on the serializer.
    let nested = backup.pointer("/roadmaps/0/roadmap").is_some();
    let rm = if nested {
        "/roadmaps/0/roadmap"
    } else {
        "/roadmaps/0"
    };
    let row = backup.pointer_mut(rm).unwrap();
    row["name"] = json!("new");
    row["updatedAt"] = json!(T1);

    merge(&mut db, &backup);

    for (table, col) in [
        ("subject", "name"),
        ("roadmap", "name"),
        ("milestone", "title"),
        ("resource", "title"),
        ("session", "title"),
        ("schedule", "title"),
        ("one_off_task", "title"),
        ("calendar_source", "name"),
    ] {
        assert_eq!(
            text(db.conn(), &format!("SELECT {col} FROM {table}")),
            "new",
            "{table} was not updated"
        );
    }
    assert_eq!(
        text(db.conn(), "SELECT title FROM calendar_event"),
        "New event"
    );
    // Replacing a parent row would cascade or null these out.
    assert_eq!(count(db.conn(), "SELECT COUNT(*) FROM topic"), 2);
    assert_eq!(text(db.conn(), "SELECT topic_id FROM session"), "t1");
    assert_eq!(text(db.conn(), "SELECT subject_id FROM roadmap"), "sub");
}

#[test]
fn merging_the_same_backup_twice_changes_nothing() {
    let mut db = seeded();
    let mut backup = exported(&db);
    let topic = &mut backup["roadmaps"][0]["milestones"][0]["topics"][0];
    topic["done"] = json!(true);
    topic["updatedAt"] = json!(T1);

    merge(&mut db, &backup);
    let after_first = data(&db);
    merge(&mut db, &backup);

    assert_eq!(text(db.conn(), "SELECT status FROM milestone"), "partial");
    assert_eq!(data(&db), after_first);
}

#[test]
fn merge_keeps_local_calendar_when_backup_has_no_or_broken_feed() {
    for raw in [Value::Null, json!("not a calendar")] {
        let mut db = seeded();
        let mut backup = exported(&db);
        let cal = &mut backup["calendarSources"][0];
        cal["name"] = json!("renamed");
        cal["rawIcs"] = raw;
        cal["updatedAt"] = json!(T1);

        merge(&mut db, &backup);

        assert_eq!(
            text(db.conn(), "SELECT name FROM calendar_source"),
            "renamed"
        );
        assert_eq!(
            text(db.conn(), "SELECT raw_ics FROM calendar_source"),
            ics("Old event")
        );
    }
}

fn replace(db: &mut Database, app_data: &Path, raw: &str) -> Result<BackupImportSummary, String> {
    import_with_safety_backup(
        app_data,
        db.conn_mut(),
        raw,
        ImportMode::Replace,
        Utc::now(),
        None,
        None,
    )
    .map_err(|e| e.to_string())
}

#[test]
fn failed_replace_changes_nothing_and_keeps_safety_backups() {
    let tmp = tempfile::tempdir().unwrap();
    let backups = tmp.path().join("backups");
    let mut db = seeded();
    let good = exported(&db).to_string();
    for _ in 0..5 {
        replace(&mut db, tmp.path(), &good).unwrap();
    }
    let safety_files = names(&backups);
    assert_eq!(
        safety_files.len(),
        5,
        "same-second backups must not collide"
    );
    let before = data(&db);

    // Broken JSON, and valid JSON that only fails part-way through the database import.
    let mut dangling = exported(&db);
    dangling["sessions"][0]["topicId"] = json!("does-not-exist");
    for bad in ["{ not json".to_string(), dangling.to_string()] {
        replace(&mut db, tmp.path(), &bad).unwrap_err();
        assert_eq!(names(&backups), safety_files);
        assert_eq!(data(&db), before);
    }
}

#[test]
fn replace_is_rolled_back_when_the_safety_backup_cannot_be_written() {
    let tmp = tempfile::tempdir().unwrap();
    // A file where the backups folder should be makes the write fail.
    fs::write(tmp.path().join("backups"), b"in the way").unwrap();
    let mut db = seeded();
    let before = data(&db);
    let empty = exported(&Database::open_in_memory().unwrap()).to_string();

    replace(&mut db, tmp.path(), &empty).unwrap_err();

    assert_eq!(data(&db), before);
}

#[test]
fn undo_replace_can_itself_be_undone() {
    let tmp = tempfile::tempdir().unwrap();
    let mut db = seeded();
    let original = data(&db);
    let empty = exported(&Database::open_in_memory().unwrap()).to_string();
    replace(&mut db, tmp.path(), &empty).unwrap();
    db.conn()
        .execute(
            "INSERT INTO one_off_task (id, title, date, created_at, updated_at)
             VALUES ('late', 'Added after replace', '2026-12-05', ?1, ?1)",
            [T2],
        )
        .unwrap();

    undo_last_replace(tmp.path(), db.conn_mut(), Utc::now(), None, None).unwrap();
    assert_eq!(data(&db)["roadmaps"], original["roadmaps"]);
    assert_eq!(data(&db)["sessions"], original["sessions"]);

    undo_last_replace(tmp.path(), db.conn_mut(), Utc::now(), None, None).unwrap();
    assert_eq!(
        text(db.conn(), "SELECT title FROM one_off_task"),
        "Added after replace"
    );
}

#[test]
fn unchanged_data_is_recognized_until_something_changes() {
    let tmp = tempfile::tempdir().unwrap();
    let sync_dir = tmp.path().join("sync");
    let cfg = BackupSyncConfig {
        local_sync_enabled: true,
        local_sync_dir: Some(sync_dir.to_string_lossy().to_string()),
        ..Default::default()
    };
    save_sync_config(tmp.path(), &cfg).unwrap();
    let db = seeded();
    db.conn()
        .execute(
            "UPDATE calendar_source SET source_kind = 'url', ical_url = 'https://example.com/a.ics'",
            [],
        )
        .unwrap();
    let snap = |seconds: i64| {
        let now = Utc::now() + chrono::Duration::seconds(seconds);
        build_snapshot(db.conn(), now, None, None).unwrap()
    };

    let first = snap(0);
    assert!(!cfg.local_snapshot_is_current(&first.fingerprint));
    save_local_snapshot(tmp.path(), &sync_dir, &first).unwrap();
    let mut cfg = load_sync_config(tmp.path());
    assert!(cfg.last_local_synced_at.is_some());
    assert!(cfg.local_snapshot_is_current(&snap(60).fingerprint));

    // A calendar subscription refreshing on its own is not an edit.
    db.conn()
        .execute(
            "UPDATE calendar_source SET raw_ics = 'x', last_synced_at = ?1, updated_at = ?1",
            [T2],
        )
        .unwrap();
    assert!(cfg.local_snapshot_is_current(&snap(60).fingerprint));

    // A deleted file or a different folder needs a fresh snapshot.
    let mut moved = cfg.clone();
    moved.set_local_sync_dir(Some(tmp.path().to_string_lossy().to_string()));
    assert!(!moved.local_snapshot_is_current(&first.fingerprint));
    cfg.set_local_sync_dir(cfg.local_sync_dir.clone());
    assert!(cfg.local_snapshot_is_current(&first.fingerprint));

    db.conn()
        .execute("UPDATE topic SET done = 1 WHERE id = 't1'", [])
        .unwrap();
    assert!(!cfg.local_snapshot_is_current(&snap(60).fingerprint));

    fs::remove_file(sync_dir.join(&first.filename)).unwrap();
    assert!(!cfg.local_snapshot_is_current(&first.fingerprint));
}

#[test]
fn daily_backup_retries_only_the_destination_that_failed() {
    let mut cfg = BackupSyncConfig {
        local_sync_enabled: true,
        local_sync_dir: Some("/backups".into()),
        gdrive_connected: true,
        ..Default::default()
    };
    assert!(cfg.daily_local_due("2026-12-24") && cfg.daily_gdrive_due("2026-12-24"));

    cfg.last_daily_local_date = Some("2026-12-24".into());
    assert!(!cfg.daily_local_due("2026-12-24"));
    assert!(cfg.daily_gdrive_due("2026-12-24"));
    assert!(cfg.daily_local_due("2026-12-25"));

    cfg.gdrive_connected = false;
    assert!(!cfg.daily_gdrive_due("2026-12-24"));
}

#[test]
fn clearing_all_data_pauses_only_an_active_folder_backup() {
    for enabled in [true, false] {
        let tmp = tempfile::tempdir().unwrap();
        let before = BackupSyncConfig {
            local_sync_enabled: enabled,
            local_sync_dir: Some("C:/Backups".into()),
            ..Default::default()
        };
        save_sync_config(tmp.path(), &before).unwrap();
        pause_local_sync_for_clear(tmp.path()).unwrap();

        let after = load_sync_config(tmp.path());
        assert!(!after.local_sync_enabled && !after.daily_local_due("2026-12-25"));
        assert_eq!(after.local_paused_after_clear, enabled);
        assert_eq!(after.local_sync_dir, before.local_sync_dir);
    }
}
