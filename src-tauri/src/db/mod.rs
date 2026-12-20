//! SQLite database setup, connection management, and pure persistence repositories.
//!
//! This module intentionally imports zero Tauri types so all persistence logic
//! can be exercised against an in-memory or temporary SQLite database.

pub mod backup_repo;
pub mod migrations;
pub mod models;
pub mod roadmap_repo;
pub mod session_repo;
pub mod settings_repo;
pub mod timer_repo;
pub mod timetable_repo;
pub mod today_repo;
pub mod topic_repo;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Utc;
use chrono_tz::Tz;
use rusqlite::{params, Connection};
use studynexus_core::calendar::CalendarError;
use studynexus_core::parser::ParseError;
use studynexus_core::streak::{parse_timezone, StreakError};
use thiserror::Error;
use ulid::Ulid;

use migrations::{current_user_version, file_non_empty, run_migrations, Migration, MIGRATIONS};

/// Validates that a URL uses `http://` or `https://` and has a valid host.
pub fn is_valid_http_url(raw: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw.trim()) else {
        return false;
    };
    matches!(parsed.scheme(), "http" | "https") && parsed.has_host()
}

/// Curated 8-swatch roadmap palette matching `HANDOFF.md` Section 8 and reference HTML.
pub const CURATED_ROADMAP_COLORS: [&str; 8] = [
    "#3D6FB3", // Cobalt
    "#2E8B84", // Teal
    "#7A5BB0", // Violet
    "#B8613B", // Terracotta
    "#4A7C59", // Moss
    "#A85475", // Berry
    "#8C6D2E", // Ochre
    "#526A82", // Slate
];

/// Default roadmap swatch used when none is provided.
pub const DEFAULT_ROADMAP_COLOR: &str = CURATED_ROADMAP_COLORS[0];

/// Errors produced by database initialization, migration, validation, or queries.
#[derive(Debug, Error)]
pub enum DbError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    CoreStreak(#[from] StreakError),
    #[error(transparent)]
    CoreParse(#[from] ParseError),
    #[error(transparent)]
    CoreCalendar(#[from] CalendarError),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("validation error: {0}")]
    Validation(String),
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

    /// Mutably borrows the underlying `rusqlite::Connection` for transactional writes.
    pub fn conn_mut(&mut self) -> &mut Connection {
        &mut self.conn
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

pub(crate) fn new_id() -> String {
    Ulid::new().to_string()
}

pub(crate) fn now_utc_rfc3339() -> String {
    Utc::now().to_rfc3339()
}

pub(crate) fn to_sqlite_bool(val: bool) -> i64 {
    i64::from(val)
}

pub(crate) fn from_sqlite_bool(val: i64) -> bool {
    val != 0
}

pub(crate) fn normalize_curated_color(raw: &str) -> Result<String, DbError> {
    let upper = raw.trim().to_ascii_uppercase();
    if CURATED_ROADMAP_COLORS.contains(&upper.as_str()) {
        Ok(upper)
    } else {
        Err(DbError::Validation(format!(
            "color '{}' is not in the curated palette ({})",
            raw,
            CURATED_ROADMAP_COLORS.join(", ")
        )))
    }
}

pub(crate) fn validate_timer_style(style: &str) -> Result<&str, DbError> {
    match style {
        "focus" | "pomodoro" | "continuous" => Ok(style),
        _ => Err(DbError::Validation(format!(
            "invalid timer style '{style}' (expected focus, pomodoro, or continuous)"
        ))),
    }
}

pub(crate) fn validate_roadmap_status(status: &str) -> Result<&str, DbError> {
    match status {
        "active" | "planned" | "paused" | "completed" => Ok(status),
        _ => Err(DbError::Validation(format!(
            "invalid roadmap status '{status}' (expected active, planned, paused, or completed)"
        ))),
    }
}

pub(crate) fn validate_milestone_status(status: &str) -> Result<&str, DbError> {
    match status {
        "pending" | "partial" | "completed" | "missed" => Ok(status),
        _ => Err(DbError::Validation(format!(
            "invalid milestone status '{status}' (expected pending, partial, completed, or missed)"
        ))),
    }
}

pub(crate) fn validate_exact_id_set(
    ordered_ids: &[String],
    existing_ids: &[String],
    entity_label: &str,
) -> Result<(), DbError> {
    if ordered_ids.len() != existing_ids.len() {
        return Err(DbError::Validation(format!(
            "ordered_ids count ({}) does not match {entity_label} count ({})",
            ordered_ids.len(),
            existing_ids.len()
        )));
    }
    let mut sorted_existing = existing_ids.to_vec();
    let mut sorted_input = ordered_ids.to_vec();
    sorted_existing.sort();
    sorted_input.sort();
    if sorted_existing != sorted_input {
        return Err(DbError::Validation(format!(
            "ordered_ids must contain the exact set of {entity_label}s"
        )));
    }
    Ok(())
}

pub(crate) fn promote_roadmap_if_inactive(
    conn: &Connection,
    roadmap_id: &str,
    now: &str,
) -> Result<(), DbError> {
    conn.execute(
        "UPDATE roadmap
         SET status = 'active', updated_at = ?2
         WHERE id = ?1 AND status IN ('planned', 'paused') AND archived_at IS NULL",
        params![roadmap_id, now],
    )?;
    Ok(())
}

pub(crate) fn recalculate_milestone_status(
    conn: &Connection,
    milestone_id: &str,
    now: &str,
    reset_when_empty: bool,
) -> Result<(String, Option<String>), DbError> {
    let (total, done): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END), 0)
         FROM topic WHERE milestone_id = ?1",
        params![milestone_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    if total == 0 && !reset_when_empty {
        let (status, completed_at): (String, Option<String>) = conn.query_row(
            "SELECT status, completed_at FROM milestone WHERE id = ?1",
            params![milestone_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        return Ok((status, completed_at));
    }

    let new_status = if total > 0 && done == total {
        "completed"
    } else if done > 0 {
        "partial"
    } else {
        "pending"
    };

    conn.execute(
        "UPDATE milestone
         SET status = ?2,
             completed_at = CASE WHEN ?2 = 'completed' THEN COALESCE(completed_at, ?3) ELSE NULL END,
             updated_at = ?3
         WHERE id = ?1",
        params![milestone_id, new_status, now],
    )?;

    let (status, completed_at): (String, Option<String>) = conn.query_row(
        "SELECT status, completed_at FROM milestone WHERE id = ?1",
        params![milestone_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok((status, completed_at))
}

fn configure_connection(conn: &Connection, enable_wal: bool) -> Result<(), DbError> {
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    if enable_wal {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
    }
    Ok(())
}

fn detect_default_timezone() -> String {
    iana_time_zone::get_timezone()
        .ok()
        .and_then(|tz| parse_timezone(&tz).ok())
        .map(|tz| tz.name().to_string())
        .unwrap_or_else(|| "UTC".to_string())
}

fn ensure_default_settings(conn: &Connection) -> Result<(), DbError> {
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM settings", [], |row| row.get(0))?;
    if exists == 0 {
        let id = new_id();
        let now = now_utc_rfc3339();
        let timezone = detect_default_timezone();
        conn.execute(
            "INSERT INTO settings (id, timezone, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, timezone, now, now],
        )?;
    }
    Ok(())
}
