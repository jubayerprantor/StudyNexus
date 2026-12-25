//! Repository for persisting and recovering active timer checkpoints.

use rusqlite::{params, Connection, OptionalExtension, Row};
use studynexus_core::timer::{TimerConfig, TimerMode, TimerPhase, TimerState};

use super::models::TimerCheckpointRecord;
use super::{from_sqlite_bool, new_id, now_utc_rfc3339, to_sqlite_bool, DbError};

fn map_checkpoint_row(row: &Row<'_>) -> Result<TimerCheckpointRecord, rusqlite::Error> {
    Ok(TimerCheckpointRecord {
        id: row.get(0)?,
        mode: row.get(1)?,
        phase: row.get(2)?,
        is_running: from_sqlite_bool(row.get(3)?),
        focus_duration_secs: row.get(4)?,
        break_duration_secs: row.get(5)?,
        auto_start_pomodoro: from_sqlite_bool(row.get(6)?),
        phase_target_secs: row.get(7)?,
        phase_elapsed_ms: row.get(8)?,
        session_focus_ms: row.get(9)?,
        interruptions: row.get(10)?,
        title: row.get(11)?,
        roadmap_id: row.get(12)?,
        topic_id: row.get(13)?,
        checkpointed_at: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
    })
}

/// Persists `state` into the singleton `timer_checkpoint` row, or clears it when idle.
///
/// A linked roadmap or topic may have been deleted since it was chosen. It is then saved as
/// `NULL`, because a foreign key error here would lose the whole session.
pub fn save_checkpoint(conn: &Connection, state: &TimerState) -> Result<(), DbError> {
    if state.phase == TimerPhase::Idle {
        return clear_checkpoint(conn);
    }

    let mode_str = mode_to_str(state.config.mode);
    let phase_str = match state.phase {
        TimerPhase::Focus => "focus",
        TimerPhase::Break => "break",
        TimerPhase::Idle => unreachable!("handled above"),
    };

    let now = now_utc_rfc3339();
    let id = new_id();
    conn.execute(
        "INSERT INTO timer_checkpoint (
            id, singleton_guard, mode, phase, is_running,
            focus_duration_secs, break_duration_secs, auto_start_pomodoro,
            phase_target_secs, phase_elapsed_ms, session_focus_ms,
            interruptions, title, roadmap_id, topic_id,
            checkpointed_at, created_at, updated_at
         ) VALUES (
            ?1, 1, ?2, ?3, ?4,
            ?5, ?6, ?7,
            ?8, ?9, ?10,
            ?11, ?12,
            (SELECT id FROM roadmap WHERE id = ?13),
            (SELECT id FROM topic WHERE id = ?14),
            ?15, ?15, ?15
         )
         ON CONFLICT(singleton_guard) DO UPDATE SET
            mode = excluded.mode,
            phase = excluded.phase,
            is_running = excluded.is_running,
            focus_duration_secs = excluded.focus_duration_secs,
            break_duration_secs = excluded.break_duration_secs,
            auto_start_pomodoro = excluded.auto_start_pomodoro,
            phase_target_secs = excluded.phase_target_secs,
            phase_elapsed_ms = excluded.phase_elapsed_ms,
            session_focus_ms = excluded.session_focus_ms,
            interruptions = excluded.interruptions,
            title = excluded.title,
            roadmap_id = excluded.roadmap_id,
            topic_id = excluded.topic_id,
            checkpointed_at = excluded.checkpointed_at,
            updated_at = excluded.updated_at",
        params![
            id,
            mode_str,
            phase_str,
            to_sqlite_bool(state.is_running),
            i64::try_from(state.config.focus_duration_secs).unwrap_or(i64::MAX),
            i64::try_from(state.config.break_duration_secs).unwrap_or(i64::MAX),
            to_sqlite_bool(state.config.auto_start_pomodoro),
            i64::try_from(state.phase_target_secs).unwrap_or(i64::MAX),
            i64::try_from(state.phase_elapsed_ms).unwrap_or(i64::MAX),
            i64::try_from(state.session_focus_ms).unwrap_or(i64::MAX),
            i64::from(state.interruptions),
            state.title,
            state.roadmap_id,
            state.topic_id,
            now,
        ],
    )?;
    Ok(())
}

/// Loads any persisted checkpoint row from SQLite.
pub fn load_checkpoint(conn: &Connection) -> Result<Option<TimerCheckpointRecord>, DbError> {
    conn.query_row(
        "SELECT id, mode, phase, is_running, focus_duration_secs, break_duration_secs,
                auto_start_pomodoro, phase_target_secs, phase_elapsed_ms, session_focus_ms,
                interruptions, title, roadmap_id, topic_id, checkpointed_at, created_at, updated_at
         FROM timer_checkpoint
         LIMIT 1",
        [],
        map_checkpoint_row,
    )
    .optional()
    .map_err(DbError::Sqlite)
}

/// Removes any active timer checkpoint row.
pub fn clear_checkpoint(conn: &Connection) -> Result<(), DbError> {
    conn.execute("DELETE FROM timer_checkpoint", [])?;
    Ok(())
}

/// Converts a checkpoint row back into a paused [`TimerState`] (Option A crash recovery).
pub fn checkpoint_to_recovered_state(
    record: &TimerCheckpointRecord,
) -> Result<TimerState, DbError> {
    let mode = str_to_mode(&record.mode)?;
    let phase = match record.phase.as_str() {
        "focus" => TimerPhase::Focus,
        "break" => TimerPhase::Break,
        other => {
            return Err(DbError::Validation(format!(
                "invalid checkpoint phase '{other}'"
            )))
        }
    };

    Ok(TimerState {
        config: TimerConfig {
            mode,
            focus_duration_secs: record.focus_duration_secs.max(1) as u64,
            break_duration_secs: record.break_duration_secs.max(1) as u64,
            auto_start_pomodoro: record.auto_start_pomodoro,
        },
        phase,
        is_running: false,
        phase_target_secs: record.phase_target_secs.max(0) as u64,
        phase_elapsed_ms: record.phase_elapsed_ms.max(0) as u64,
        session_focus_ms: record.session_focus_ms.max(0) as u64,
        last_started_ms: None,
        interruptions: record.interruptions.max(0) as u32,
        title: record.title.clone(),
        roadmap_id: record.roadmap_id.clone(),
        topic_id: record.topic_id.clone(),
        usual_durations: None,
    })
}

pub fn mode_to_str(mode: TimerMode) -> &'static str {
    match mode {
        TimerMode::Focus => "focus",
        TimerMode::Pomodoro => "pomodoro",
        TimerMode::Continuous => "continuous",
    }
}

pub fn str_to_mode(raw: &str) -> Result<TimerMode, DbError> {
    match raw {
        "focus" => Ok(TimerMode::Focus),
        "pomodoro" => Ok(TimerMode::Pomodoro),
        "continuous" => Ok(TimerMode::Continuous),
        _ => Err(DbError::Validation(format!("invalid timer mode '{raw}'"))),
    }
}
