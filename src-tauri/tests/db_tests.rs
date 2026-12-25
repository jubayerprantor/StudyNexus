use studynexus_desktop_lib::db::migrations::Migration;
use studynexus_desktop_lib::db::Database;
use tempfile::tempdir;

#[test]
fn in_memory_database_initializes_schema_and_default_settings() {
    let db = Database::open_in_memory().expect("in-memory init");
    assert_eq!(db.schema_version().unwrap(), 8);

    let fk_enabled: i64 = db
        .conn()
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(fk_enabled, 1);

    let settings_count: i64 = db
        .conn()
        .query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(settings_count, 1);

    // Enforces singleton settings row.
    let second = db.conn().execute(
        "INSERT INTO settings (id, created_at, updated_at) VALUES ('dup', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        [],
    );
    assert!(second.is_err());

    // All 13 expected tables exist.
    let mut stmt = db
        .conn()
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .unwrap();
    let tables: Vec<String> = stmt
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(
        tables,
        vec![
            "calendar_event",
            "calendar_source",
            "freeze_event",
            "milestone",
            "one_off_task",
            "resource",
            "roadmap",
            "schedule",
            "schedule_completion",
            "session",
            "settings",
            "streak_policy_history",
            "subject",
            "timer_checkpoint",
            "topic",
        ]
    );

    assert!(db.configured_timezone().is_ok());
}

#[test]
fn fresh_file_install_creates_parents_enables_wal_and_is_idempotent() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("nested/data/studynexus.db");
    let backup_dir = tmp.path().join("backups");

    {
        let db = Database::open_at(&db_path, &backup_dir).expect("fresh file install");
        assert_eq!(db.schema_version().unwrap(), 8);
        let journal: String = db
            .conn()
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal.to_lowercase(), "wal");
    }

    // Reopening with no pending migrations should not create unnecessary backups.
    let db2 = Database::open_at(&db_path, &backup_dir).expect("reopen");
    assert_eq!(db2.schema_version().unwrap(), 8);
    assert!(!backup_dir.exists());
}

#[test]
fn upgrade_migration_backs_up_database_file_before_applying_sql() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        db.conn()
            .execute(
                "INSERT INTO subject (id, name, created_at, updated_at) VALUES ('sub1', 'Systems', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
    }

    let v1_to_v9 = [
        studynexus_desktop_lib::db::migrations::MIGRATIONS[0],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[1],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[2],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[3],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[4],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[5],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[6],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[7],
        Migration {
            version: 9,
            name: "0009_test_upgrade",
            sql: "ALTER TABLE subject ADD COLUMN notes TEXT;",
        },
    ];

    let (upgraded, backup_path) =
        Database::open_at_with_migrations(&db_path, &backup_dir, &v1_to_v9).unwrap();
    assert_eq!(upgraded.schema_version().unwrap(), 9);

    let backup_path = backup_path.expect("pre-migration backup must be created");
    assert!(backup_path.exists());

    // Backup holds the pre-migration v8 schema and data.
    let backup_conn = rusqlite::Connection::open(&backup_path).unwrap();
    let backup_version: u32 = backup_conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(backup_version, 8);
    let subject_name: String = backup_conn
        .query_row("SELECT name FROM subject WHERE id='sub1'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(subject_name, "Systems");
}

#[test]
fn deleting_roadmap_preserves_sessions_and_cascades_milestones_and_topics() {
    let db = Database::open_in_memory().unwrap();
    let conn = db.conn();

    conn.execute(
        "INSERT INTO roadmap (id, name, created_at, updated_at) VALUES ('r1', 'Rust', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO milestone (id, roadmap_id, day_number, title, created_at, updated_at) VALUES ('m1', 'r1', 1, 'Basics', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO topic (id, milestone_id, title, done, position, created_at, updated_at) VALUES ('t1', 'm1', 'Ownership', 1, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO session (id, roadmap_id, topic_id, title, duration_minutes, local_date, created_at, updated_at) VALUES ('s1', 'r1', 't1', 'Studied ownership', 45, '2026-01-01', '2026-01-01T12:00:00Z', '2026-01-01T12:00:00Z')",
        [],
    )
    .unwrap();

    conn.execute("DELETE FROM roadmap WHERE id = 'r1'", [])
        .unwrap();

    let milestone_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM milestone", [], |r| r.get(0))
        .unwrap();
    let topic_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM topic", [], |r| r.get(0))
        .unwrap();
    assert_eq!(milestone_count, 0);
    assert_eq!(topic_count, 0);

    let (roadmap_id, duration): (Option<String>, i64) = conn
        .query_row(
            "SELECT roadmap_id, duration_minutes FROM session WHERE id = 's1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(roadmap_id, None);
    assert_eq!(duration, 45);
}

#[test]
fn completed_one_off_task_cleanup_respects_retention_and_scope() {
    use chrono::TimeZone;
    use studynexus_desktop_lib::db::models::UpdateSettingsInput;
    use studynexus_desktop_lib::db::{settings_repo, today_repo};

    let db = Database::open_in_memory().unwrap();
    let conn = db.conn();

    settings_repo::update_settings(
        conn,
        UpdateSettingsInput {
            timezone: Some("UTC".to_string()),
            completed_task_retention: Some("next_day".to_string()),
            ..Default::default()
        },
    )
    .unwrap();

    // Seed roadmap topic + schedule + one-off tasks (active, completed today, completed yesterday, completed 8 days ago).
    conn.execute(
        "INSERT INTO roadmap (id, name, created_at, updated_at) VALUES ('r1', 'CS', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO milestone (id, roadmap_id, day_number, title, created_at, updated_at) VALUES ('m1', 'r1', 1, 'Week 1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO topic (id, milestone_id, title, done, position, created_at, updated_at) VALUES ('t1', 'm1', 'Graphs', 1, 0, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO schedule (id, title, kind, day_of_week, start_time, end_time, created_at, updated_at) VALUES ('sc1', 'Lab', 'class', 4, '09:00', '10:00', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
        [],
    )
    .unwrap();

    conn.execute(
        "INSERT INTO one_off_task (id, title, date, completed_at, created_at, updated_at) VALUES
         ('o_active', 'Open task', '2026-12-09', NULL, '2026-12-09T10:00:00Z', '2026-12-09T10:00:00Z'),
         ('o_today', 'Done today', '2026-12-10', '2026-12-10T08:00:00Z', '2026-12-10T07:00:00Z', '2026-12-10T08:00:00Z'),
         ('o_yest', 'Done yesterday', '2026-12-09', '2026-12-09T18:00:00Z', '2026-12-09T07:00:00Z', '2026-12-09T18:00:00Z'),
         ('o_old', 'Done 8d ago', '2026-12-02', '2026-12-02T12:00:00Z', '2026-12-02T07:00:00Z', '2026-12-02T12:00:00Z')",
        [],
    )
    .unwrap();

    let now = chrono::Utc
        .with_ymd_and_hms(2026, 12, 10, 12, 0, 0)
        .unwrap();

    // With "never", nothing is deleted.
    settings_repo::update_settings(
        conn,
        UpdateSettingsInput {
            completed_task_retention: Some("never".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        today_repo::cleanup_completed_one_off_tasks(conn, now).unwrap(),
        0
    );

    // With "after_7_days", only o_old is deleted.
    settings_repo::update_settings(
        conn,
        UpdateSettingsInput {
            completed_task_retention: Some("after_7_days".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        today_repo::cleanup_completed_one_off_tasks(conn, now).unwrap(),
        1
    );

    // With "next_day", o_yest is deleted; o_today and o_active remain.
    settings_repo::update_settings(
        conn,
        UpdateSettingsInput {
            completed_task_retention: Some("next_day".to_string()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        today_repo::cleanup_completed_one_off_tasks(conn, now).unwrap(),
        1
    );

    // Manual clear deletes remaining completed one-off task (o_today), leaving o_active.
    assert_eq!(today_repo::clear_completed_one_off_tasks(conn).unwrap(), 1);
    let remaining: Vec<String> = conn
        .prepare("SELECT id FROM one_off_task")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(remaining, vec!["o_active"]);

    // Topic & schedule remain untouched.
    let topics: i64 = conn
        .query_row("SELECT COUNT(*) FROM topic", [], |r| r.get(0))
        .unwrap();
    let schedules: i64 = conn
        .query_row("SELECT COUNT(*) FROM schedule", [], |r| r.get(0))
        .unwrap();
    assert_eq!(topics, 1);
    assert_eq!(schedules, 1);
}

#[test]
fn custom_sntheme_validation_blocks_css_injection_and_installs_cleanly() {
    use studynexus_desktop_lib::desktop::{
        install_custom_theme, list_installed_themes, parse_and_validate_sntheme,
        starter_theme_template_json,
    };

    // Starter template must validate cleanly.
    let starter = starter_theme_template_json();
    let parsed = parse_and_validate_sntheme(&starter).expect("starter template valid");
    assert_eq!(parsed.base, "dark");
    assert_eq!(parsed.colors.len(), 12);
    assert_eq!(parsed.swatches.len(), 8);

    // Unknown CSS property / CSS injection must fail.
    let bad_token = r#"{"name":"Bad","base":"dark","colors":{"background-image":"url(evil)"}}"#;
    assert!(parse_and_validate_sntheme(bad_token).is_err());

    let bad_color =
        r##"{"name":"Inject","base":"dark","colors":{"--accent":"#fff; content: 'x'"}}"##;
    assert!(parse_and_validate_sntheme(bad_color).is_err());

    // Install and list from temp config directory.
    let tmp = tempdir().unwrap();
    let installed = install_custom_theme(
        tmp.path(),
        "Nord Slate.sntheme",
        r##"{"name":"Nord Slate","author":"Tester","base":"dark","colors":{"--accent":"#88C0D0"},"swatches":{"--swatch-1":"#5E81AC"}}"##,
    )
    .expect("install theme");
    assert_eq!(installed.id, "custom:nord-slate.sntheme");
    let list = list_installed_themes(tmp.path());
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].colors.get("--accent").unwrap(), "#88C0D0");
}

#[test]
fn compressed_snapshot_roundtrip_and_local_7_file_rotation() {
    use chrono::TimeZone;
    use studynexus_desktop_lib::backup_sync::{
        build_snapshot, restore_latest_local_snapshot, write_local_snapshot_and_rotate,
    };
    use studynexus_desktop_lib::db::backup_repo::ImportMode;

    let mut db = Database::open_in_memory().unwrap();
    db.conn()
        .execute(
            "INSERT INTO roadmap (id, name, created_at, updated_at) VALUES ('r1', 'Distributed Systems', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')",
            [],
        )
        .unwrap();

    let tmp = tempdir().unwrap();
    let sync_dir = tmp.path().join("sync");

    // Write 9 dated snapshots; rotation must retain only the latest 7.
    for day in 1..=9_u32 {
        let instant = chrono::Utc
            .with_ymd_and_hms(2026, 12, day, 12, 0, 0)
            .unwrap();
        let snap = build_snapshot(db.conn(), instant, None, None).unwrap();
        write_local_snapshot_and_rotate(&sync_dir, &snap.filename, &snap.gz_bytes).unwrap();
    }

    let kept: Vec<String> = std::fs::read_dir(&sync_dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(kept.len(), 7);
    assert!(!kept.iter().any(|n| n.contains("20261201")));
    assert!(!kept.iter().any(|n| n.contains("20261202")));
    assert!(kept.iter().any(|n| n.contains("20261209")));

    // Wipe local roadmap and verify explicit restore brings it back.
    db.conn()
        .execute("DELETE FROM roadmap WHERE id = 'r1'", [])
        .unwrap();
    let summary = restore_latest_local_snapshot(db.conn_mut(), &sync_dir, ImportMode::Replace)
        .expect("explicit restore succeeds");
    assert_eq!(summary.roadmaps_imported, 1);
    let restored_name: String = db
        .conn()
        .query_row("SELECT name FROM roadmap WHERE id = 'r1'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(restored_name, "Distributed Systems");
}

#[test]
fn topic_notes_and_resources_persist_and_roundtrip_in_backup() {
    use chrono::Utc;
    use studynexus_desktop_lib::db::backup_repo::{self, ImportMode};
    use studynexus_desktop_lib::db::models::TopicResource;
    use studynexus_desktop_lib::db::{roadmap_repo, topic_repo};

    let mut db = Database::open_in_memory().unwrap();
    db.conn()
        .execute(
            "INSERT INTO roadmap (id, name, created_at, updated_at) VALUES ('r1', 'Linear Algebra', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')",
            [],
        )
        .unwrap();
    db.conn()
        .execute(
            "INSERT INTO milestone (id, roadmap_id, day_number, title, created_at, updated_at) VALUES ('m1', 'r1', 1, 'Eigenvalues', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')",
            [],
        )
        .unwrap();
    let topic = topic_repo::add_topic(db.conn_mut(), "m1", "Spectral Theorem").unwrap();

    topic_repo::update_topic_notes(
        db.conn(),
        &topic.id,
        Some("For symmetric $A$: $$A = Q \\Lambda Q^T$$".to_string()),
    )
    .unwrap();
    topic_repo::update_topic_resources(
        db.conn(),
        &topic.id,
        vec![TopicResource {
            title: "MIT 18.06 Lecture".to_string(),
            url: "https://ocw.mit.edu/courses/18-06".to_string(),
        }],
    )
    .unwrap();

    let exported = backup_repo::export_backup_json(db.conn(), Utc::now()).unwrap();
    let mut db2 = Database::open_in_memory().unwrap();
    backup_repo::import_backup_json(db2.conn_mut(), &exported, ImportMode::Replace, Utc::now())
        .unwrap();

    let detail = roadmap_repo::get_roadmap(db2.conn(), "r1").unwrap();
    let restored_topic = &detail.milestones[0].topics[0];
    assert_eq!(
        restored_topic.notes_markdown.as_deref(),
        Some("For symmetric $A$: $$A = Q \\Lambda Q^T$$")
    );
    assert_eq!(restored_topic.resources.len(), 1);
    assert_eq!(restored_topic.resources[0].title, "MIT 18.06 Lecture");
}

#[test]
fn theme_sync_export_restore_and_security() {
    use chrono::Utc;
    use std::fs;
    use studynexus_desktop_lib::db::backup_repo::{
        export_backup_json_with_themes, extract_backup_themes, import_backup_json, ImportMode,
    };
    use studynexus_desktop_lib::desktop::{
        collect_themes_for_backup, install_custom_theme, list_installed_themes, load_stored_prefs,
        restore_themes_from_backup, save_stored_prefs, themes_dir, BackupCustomTheme,
        StoredDesktopPrefs,
    };

    let data_dir = tempdir().unwrap();
    let cfg_dir = tempdir().unwrap();

    // Install one theme and set it active with sync_themes = true.
    let valid_json = r##"{"name":"Nord Slate","author":"Tester","base":"dark","colors":{"--accent":"#88C0D0"},"swatches":{"--swatch-1":"#5E81AC"}}"##;
    install_custom_theme(cfg_dir.path(), "nord-slate.sntheme", valid_json).unwrap();
    save_stored_prefs(
        data_dir.path(),
        &StoredDesktopPrefs {
            active_theme: "custom:nord-slate.sntheme".to_string(),
            sync_themes: true,
            ..Default::default()
        },
    )
    .unwrap();

    // Oversized (>100 KB) theme file should be skipped on export.
    let big_file = themes_dir(cfg_dir.path()).join("too-big.sntheme");
    fs::write(&big_file, "a".repeat(110 * 1024)).unwrap();

    let (themes, active) = collect_themes_for_backup(data_dir.path(), cfg_dir.path());
    let themes_vec = themes.expect("sync_themes=true collects themes");
    assert_eq!(themes_vec.len(), 1);
    assert_eq!(themes_vec[0].filename, "nord-slate.sntheme");
    assert_eq!(active.as_deref(), Some("custom:nord-slate.sntheme"));

    let db = Database::open_in_memory().unwrap();
    let exported =
        export_backup_json_with_themes(db.conn(), Utc::now(), Some(themes_vec), active).unwrap();
    let (ext_themes, ext_active) = extract_backup_themes(&exported);
    assert_eq!(ext_themes.as_ref().unwrap().len(), 1);
    assert_eq!(ext_active.as_deref(), Some("custom:nord-slate.sntheme"));

    // Receiving machine with sync_themes = false ignores theme payload.
    let rx_data_off = tempdir().unwrap();
    let rx_cfg_off = tempdir().unwrap();
    save_stored_prefs(
        rx_data_off.path(),
        &StoredDesktopPrefs {
            active_theme: "dark".to_string(),
            sync_themes: false,
            ..Default::default()
        },
    )
    .unwrap();
    let restored_off = restore_themes_from_backup(
        rx_data_off.path(),
        rx_cfg_off.path(),
        ext_themes.as_deref(),
        ext_active.as_deref(),
        true,
    )
    .unwrap();
    assert!(restored_off.is_none());
    assert!(list_installed_themes(rx_cfg_off.path()).is_empty());
    assert_eq!(load_stored_prefs(rx_data_off.path()).active_theme, "dark");

    // Receiving machine with sync_themes = true merges without wiping existing local themes
    // and rejects path-traversal or invalid filenames.
    let rx_data_on = tempdir().unwrap();
    let rx_cfg_on = tempdir().unwrap();
    install_custom_theme(
        rx_cfg_on.path(),
        "local-existing.sntheme",
        r##"{"name":"Local Existing","base":"light","colors":{"--accent":"#2D6A4F"}}"##,
    )
    .unwrap();
    let malicious_themes = vec![
        BackupCustomTheme {
            filename: "../evil.sntheme".to_string(),
            content: valid_json.to_string(),
        },
        BackupCustomTheme {
            filename: "not-a-theme.txt".to_string(),
            content: valid_json.to_string(),
        },
        ext_themes.as_ref().unwrap()[0].clone(),
    ];
    let restored_on = restore_themes_from_backup(
        rx_data_on.path(),
        rx_cfg_on.path(),
        Some(&malicious_themes),
        ext_active.as_deref(),
        true,
    )
    .unwrap();
    assert_eq!(restored_on.as_deref(), Some("custom:nord-slate.sntheme"));
    let installed_list = list_installed_themes(rx_cfg_on.path());
    assert_eq!(installed_list.len(), 2);
    assert!(!rx_cfg_on.path().join("evil.sntheme").exists());

    // Legacy backup without customThemes / activeTheme / streakPolicyHistory imports cleanly.
    let mut db2 = Database::open_in_memory().unwrap();
    let plain_backup =
        studynexus_desktop_lib::db::backup_repo::export_backup_json(db.conn(), Utc::now()).unwrap();
    let (plain_themes, plain_active) = extract_backup_themes(&plain_backup);
    assert!(plain_themes.is_none());
    assert!(plain_active.is_none());
    import_backup_json(
        db2.conn_mut(),
        &plain_backup,
        ImportMode::Replace,
        Utc::now(),
    )
    .unwrap();

    // Corrupted JSON in Replace mode must fail without wiping existing rows.
    let before_count: i64 = db
        .conn()
        .query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0))
        .unwrap();
    let mut db_atomic = Database::open_in_memory().unwrap();
    db_atomic
        .conn()
        .execute(
            "INSERT INTO subject (id, name, created_at, updated_at) VALUES ('s1', 'KeepMe', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    let err = import_backup_json(
        db_atomic.conn_mut(),
        "{not valid json",
        ImportMode::Replace,
        Utc::now(),
    );
    assert!(err.is_err());
    assert_eq!(before_count, 1);
    let kept: i64 = db_atomic
        .conn()
        .query_row("SELECT COUNT(*) FROM subject WHERE id = 's1'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(kept, 1);
}

#[test]
fn rejects_opening_newer_schema_version_on_downgrade() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("studynexus.db");
    let backup_dir = tmp.path().join("backups");

    {
        let db = Database::open_at(&db_path, &backup_dir).unwrap();
        db.conn()
            .pragma_update(None, "user_version", 999_u32)
            .unwrap();
    }

    let res = Database::open_at(&db_path, &backup_dir);
    assert!(res.is_err(), "opening a newer schema version must fail");
}
