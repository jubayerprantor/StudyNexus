//! SQLite database setup, connection management, and default seeding.
//!
//! This module intentionally imports zero Tauri types so all persistence logic
//! can be exercised against an in-memory or temporary SQLite database.

pub mod migrations;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Utc;
use chrono_tz::Tz;
use rusqlite::{params, Connection};
use studynexus_core::streak::{parse_timezone, StreakError};
use thiserror::Error;
use ulid::Ulid;

use migrations::{current_user_version, file_non_empty, run_migrations, Migration, MIGRATIONS};

/// Errors produced by database initialization, migration, or backup steps.
#[derive(Debug, Error)]
pub enum DbError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    CoreStreak(#[from] StreakError),
}

/// Wrapper owning a configured SQLite connection.
pub struct Database {
    conn: Connection,
}

impl Database {
    /// Opens an in-memory SQLite database and applies all embedded migrations.
    pub fn open_in_memory() -> Result<Self, DbError> {
        let mut conn = Connection::open_in_memory()?;
        configure_connection(&conn, false)?;
        run_migrations(&mut conn, None, None, false, MIGRATIONS)?;
        ensure_default_settings(&conn)?;
        Ok(Self { conn })
    }

    /// Opens or creates a file-backed SQLite database in WAL mode, backing up any
    /// existing database into `backup_dir` before running pending migrations.
    pub fn open_at(db_path: &Path, backup_dir: &Path) -> Result<Self, DbError> {
        let (db, _) = Self::open_at_with_migrations(db_path, backup_dir, MIGRATIONS)?;
        Ok(db)
    }

    /// Applies an explicit migration slice (useful for testing schema upgrades
    /// and pre-migration backups deterministically).
    pub fn open_at_with_migrations(
        db_path: &Path,
        backup_dir: &Path,
        migrations: &[Migration],
    ) -> Result<(Self, Option<PathBuf>), DbError> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let existed_before_open = file_non_empty(db_path);
        let mut conn = Connection::open(db_path)?;
        configure_connection(&conn, true)?;
        let backup = run_migrations(
            &mut conn,
            Some(db_path),
            Some(backup_dir),
            existed_before_open,
            migrations,
        )?;
        ensure_default_settings(&conn)?;
        Ok((Self { conn }, backup))
    }

    /// Borrows the underlying `rusqlite::Connection`.
    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    /// Returns the current schema version stored in `PRAGMA user_version`.
    pub fn schema_version(&self) -> Result<u32, DbError> {
        current_user_version(&self.conn)
    }

    /// Returns the configured IANA timezone from the `settings` singleton row.
    pub fn configured_timezone(&self) -> Result<Tz, DbError> {
        let raw: String =
            self.conn
                .query_row("SELECT timezone FROM settings LIMIT 1", [], |r| r.get(0))?;
        Ok(parse_timezone(&raw)?)
    }
}

fn configure_connection(conn: &Connection, enable_wal: bool) -> Result<(), DbError> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    if enable_wal {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
    }
    Ok(())
}

fn ensure_default_settings(conn: &Connection) -> Result<(), DbError> {
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))?;
    if exists == 0 {
        let id = Ulid::new().to_string();
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO settings (id, created_at, updated_at) VALUES (?1, ?2, ?3)",
            params![id, now, now],
        )?;
    }
    Ok(())
}
