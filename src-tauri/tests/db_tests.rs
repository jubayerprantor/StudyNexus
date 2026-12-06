use studynexus_desktop_lib::db::migrations::Migration;
use studynexus_desktop_lib::db::Database;
use tempfile::tempdir;

#[test]
fn in_memory_database_initializes_schema_and_default_settings() {
    let db = Database::open_in_memory().expect("in-memory init");
    assert_eq!(db.schema_version().unwrap(), 2);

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
            "subject",
            "timer_checkpoint",
            "topic",
        ]
    );

    assert_eq!(db.configured_timezone().unwrap(), chrono_tz::UTC);
}

#[test]
fn fresh_file_install_creates_parents_enables_wal_and_is_idempotent() {
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("nested/data/studynexus.db");
    let backup_dir = tmp.path().join("backups");

    {
        let db = Database::open_at(&db_path, &backup_dir).expect("fresh file install");
        assert_eq!(db.schema_version().unwrap(), 2);
        let journal: String = db
            .conn()
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal.to_lowercase(), "wal");
    }

    // Reopening with no pending migrations should not create unnecessary backups.
    let db2 = Database::open_at(&db_path, &backup_dir).expect("reopen");
    assert_eq!(db2.schema_version().unwrap(), 2);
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

    let v1_to_v3 = [
        studynexus_desktop_lib::db::migrations::MIGRATIONS[0],
        studynexus_desktop_lib::db::migrations::MIGRATIONS[1],
        Migration {
            version: 3,
            name: "0003_test_upgrade",
            sql: "ALTER TABLE subject ADD COLUMN notes TEXT;",
        },
    ];

    let (upgraded, backup_path) =
        Database::open_at_with_migrations(&db_path, &backup_dir, &v1_to_v3).unwrap();
    assert_eq!(upgraded.schema_version().unwrap(), 3);

    let backup_path = backup_path.expect("pre-migration backup must be created");
    assert!(backup_path.exists());

    // Backup holds the pre-migration v2 schema and data.
    let backup_conn = rusqlite::Connection::open(&backup_path).unwrap();
    let backup_version: u32 = backup_conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(backup_version, 2);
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

    conn.execute("DELETE FROM roadmap WHERE id = 'r1'", []).unwrap();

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
