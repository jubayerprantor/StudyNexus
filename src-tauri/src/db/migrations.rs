//! Embedded SQLite migrations tracked via `PRAGMA user_version`.

use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use rusqlite::Connection;

use super::DbError;

/// A single numbered SQLite migration embedded in the binary.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    pub version: u32,
    pub name: &'static str,
    pub sql: &'static str,
}

/// Ordered list of all embedded database migrations.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_init",
        sql: include_str!("../../migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        name: "0002_timer_checkpoint",
        sql: include_str!("../../migrations/0002_timer_checkpoint.sql"),
    },
    Migration {
        version: 3,
        name: "0003_schedule_kind_work",
        sql: include_str!("../../migrations/0003_schedule_kind_work.sql"),
    },
    Migration {
        version: 4,
        name: "0004_completed_tasks_cleanup",
        sql: include_str!("../../migrations/0004_completed_tasks_cleanup.sql"),
    },
    Migration {
        version: 5,
        name: "0005_topic_notes_resources",
        sql: include_str!("../../migrations/0005_topic_notes_resources.sql"),
    },
    Migration {
        version: 6,
        name: "0006_streak_policy",
        sql: include_str!("../../migrations/0006_streak_policy.sql"),
    },
    Migration {
        version: 7,
        name: "0007_indexes",
        sql: include_str!("../../migrations/0007_indexes.sql"),
    },
    Migration {
        version: 8,
        name: "0008_schedule_repeat",
        sql: include_str!("../../migrations/0008_schedule_repeat.sql"),
    },
    Migration {
        version: 9,
        name: "0009_schedule_skipped_dates",
        sql: include_str!("../../migrations/0009_schedule_skipped_dates.sql"),
    },
];

/// Returns the current `PRAGMA user_version` of `conn`.
pub fn current_user_version(conn: &Connection) -> Result<u32, DbError> {
    let version: u32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    Ok(version)
}

/// Applies all pending `migrations` inside transactions, copying `db_path` to
/// `backup_dir` before running migrations whenever an existing database file is
/// being upgraded.
pub fn run_migrations(
    conn: &mut Connection,
    db_path: Option<&Path>,
    backup_dir: Option<&Path>,
    existed_before_open: bool,
    migrations: &[Migration],
) -> Result<Option<PathBuf>, DbError> {
    let current = current_user_version(conn)?;
    let max_known = migrations.iter().map(|m| m.version).max().unwrap_or(0);
    if current > max_known {
        return Err(DbError::Validation(format!(
            "Database schema version v{current} is newer than this version of StudyNexus supports (max v{max_known}). Please upgrade StudyNexus instead of downgrading."
        )));
    }
    let pending: Vec<&Migration> = migrations.iter().filter(|m| m.version > current).collect();

    if pending.is_empty() {
        return Ok(None);
    }

    // Back up pre-existing database files before applying any migration.
    let backup_path = match (db_path, backup_dir) {
        (Some(path), Some(backups)) if current > 0 || existed_before_open => {
            let target = pending.last().map(|m| m.version).unwrap_or(current);
            Some(backup_database_file(conn, path, backups, current, target)?)
        }
        _ => None,
    };

    for migration in pending {
        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql)?;
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
    }

    Ok(backup_path)
}

pub(super) fn file_non_empty(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.len() > 0).unwrap_or(false)
}

fn backup_database_file(
    conn: &Connection,
    db_path: &Path,
    backup_dir: &Path,
    from_version: u32,
    to_version: u32,
) -> Result<PathBuf, DbError> {
    fs::create_dir_all(backup_dir)?;
    // Flush WAL frames into the main DB file so a plain file copy is complete.
    let (busy, _log_frames, _checkpointed): (i64, i64, i64) =
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?;
    if busy != 0 {
        return Err(DbError::Validation(
            "Database is busy; could not flush WAL checkpoint before pre-migration backup.".into(),
        ));
    }

    let stamp = Utc::now().format("%Y%m%dT%H%M%S%.3fZ");
    let filename = format!("pre_migration_v{from_version}_to_v{to_version}_{stamp}.db");
    let dest = backup_dir.join(filename);
    fs::copy(db_path, &dest)?;
    Ok(dest)
}
