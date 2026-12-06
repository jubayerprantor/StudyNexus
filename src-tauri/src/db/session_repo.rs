//! Repository for study sessions, freeze-event recording, and derived stats.

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use rusqlite::{params, types::Value, Connection, OptionalExtension, Row};
use studynexus_core::streak::{
    derive_stats, local_date_in_tz, parse_timezone, plan_freeze_for_new_session, FreezeEventRecord,
    SessionDayRecord,
};

use super::models::{LogSessionInput, OverallStats, SessionFilter, SessionRecord};
use super::settings_repo::get_settings;
use super::{
    new_id, now_utc_rfc3339, promote_roadmap_if_inactive, validate_timer_style, DbError,
};

fn map_session_row(row: &Row<'_>) -> Result<SessionRecord, rusqlite::Error> {
    Ok(SessionRecord {
        id: row.get(0)?,
        roadmap_id: row.get(1)?,
        subject_id: row.get(2)?,
        topic_id: row.get(3)?,
        title: row.get(4)?,
        mode: row.get(5)?,
        duration_minutes: row.get(6)?,
        interruptions: row.get(7)?,
        notes: row.get(8)?,
        local_date: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

/// Logs a study session, resolves its local date in the user's configured IANA timezone,
/// records a `freeze_event` if bridging a 2–4 day gap, and activates planned/paused roadmaps.
pub fn log_session(
    conn: &mut Connection,
    input: LogSessionInput,
) -> Result<SessionRecord, DbError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(DbError::Validation("session title cannot be empty".into()));
    }
    if input.duration_minutes < 1 {
        return Err(DbError::Validation(
            "duration_minutes must be at least 1".into(),
        ));
    }
    if input.interruptions < 0 {
        return Err(DbError::Validation("interruptions must be >= 0".into()));
    }

    let settings = get_settings(conn)?;
    let mode = input
        .mode
        .unwrap_or_else(|| settings.default_timer_style.clone());
    validate_timer_style(&mode)?;

    let tz = parse_timezone(&settings.timezone)?;
    let occurred_at = input.occurred_at.unwrap_or_else(Utc::now);
    let local_date = local_date_in_tz(occurred_at, tz);
    let local_date_str = local_date.format("%Y-%m-%d").to_string();
    let month_prefix = format!("{:04}-{:02}", local_date.year(), local_date.month());
    let created_at = occurred_at.to_rfc3339();
    let now = now_utc_rfc3339();

    let tx = conn.transaction()?;

    let mut resolved_subject_id = input.subject_id;
    if let Some(ref roadmap_id) = input.roadmap_id {
        let roadmap_subject: Option<Option<String>> = tx
            .query_row(
                "SELECT subject_id FROM roadmap WHERE id = ?1",
                params![roadmap_id],
                |r| r.get(0),
            )
            .optional()?;
        match roadmap_subject {
            None => return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'"))),
            Some(subj) => {
                if resolved_subject_id.is_none() {
                    resolved_subject_id = subj;
                }
            }
        }
        promote_roadmap_if_inactive(&tx, roadmap_id, &now)?;
    }

    if let Some(ref topic_id) = input.topic_id {
        let topic_exists: Option<String> = tx
            .query_row(
                "SELECT id FROM topic WHERE id = ?1",
                params![topic_id],
                |r| r.get(0),
            )
            .optional()?;
        if topic_exists.is_none() {
            return Err(DbError::NotFound(format!("topic '{topic_id}'")));
        }
    }

    let last_date_str: Option<String> = tx
        .query_row("SELECT MAX(local_date) FROM session", [], |r| r.get(0))?;
    let last_session_date = last_date_str
        .as_deref()
        .map(parse_iso_date)
        .transpose()?;

    let mut freeze_stmt = tx.prepare(
        "SELECT used_for_date, freezes_used FROM freeze_event WHERE substr(used_for_date, 1, 7) = ?1",
    )?;
    let month_freezes: Vec<FreezeEventRecord> = freeze_stmt
        .query_map(params![month_prefix], |r| {
            let date_str: String = r.get(0)?;
            let freezes_used: u32 = r.get(1)?;
            Ok((date_str, freezes_used))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|(date_str, freezes_used)| {
            Ok(FreezeEventRecord {
                used_for_date: parse_iso_date(&date_str)?,
                freezes_used,
            })
        })
        .collect::<Result<Vec<_>, DbError>>()?;
    drop(freeze_stmt);

    if let Some(freeze_ev) = plan_freeze_for_new_session(
        last_session_date,
        &month_freezes,
        local_date,
        settings.auto_consume_freeze,
    ) {
        tx.execute(
            "INSERT INTO freeze_event (id, used_for_date, freezes_used, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
            params![
                new_id(),
                freeze_ev.used_for_date.format("%Y-%m-%d").to_string(),
                freeze_ev.freezes_used,
                now
            ],
        )?;
    }

    let id = new_id();
    let notes = input.notes.and_then(|s| {
        let t = s.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    });

    tx.execute(
        "INSERT INTO session (
            id, roadmap_id, subject_id, topic_id, title, mode,
            duration_minutes, interruptions, notes, local_date, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            id,
            input.roadmap_id,
            resolved_subject_id,
            input.topic_id,
            title,
            mode,
            input.duration_minutes,
            input.interruptions,
            notes,
            local_date_str,
            created_at,
            now,
        ],
    )?;

    let created = tx.query_row(
        "SELECT id, roadmap_id, subject_id, topic_id, title, mode,
                duration_minutes, interruptions, notes, local_date, created_at, updated_at
         FROM session WHERE id = ?1",
        params![id],
        map_session_row,
    )?;
    tx.commit()?;
    Ok(created)
}

/// Lists logged sessions matching `filter`, ordered newest first.
pub fn list_sessions(
    conn: &Connection,
    filter: SessionFilter,
) -> Result<Vec<SessionRecord>, DbError> {
    let mut clauses: Vec<String> = Vec::new();
    let mut args: Vec<Value> = Vec::new();

    if let Some(roadmap_id) = filter.roadmap_id {
        args.push(Value::Text(roadmap_id));
        clauses.push(format!("roadmap_id = ?{}", args.len()));
    }
    if let Some(from_date) = filter.from_date {
        args.push(Value::Text(from_date));
        clauses.push(format!("local_date >= ?{}", args.len()));
    }
    if let Some(to_date) = filter.to_date {
        args.push(Value::Text(to_date));
        clauses.push(format!("local_date <= ?{}", args.len()));
    }

    let where_sql = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };

    let limit = filter.limit.unwrap_or(200).clamp(1, 2000);
    let offset = filter.offset.unwrap_or(0).max(0);
    args.push(Value::Integer(limit));
    let limit_idx = args.len();
    args.push(Value::Integer(offset));
    let offset_idx = args.len();

    let sql = format!(
        "SELECT id, roadmap_id, subject_id, topic_id, title, mode,
                duration_minutes, interruptions, notes, local_date, created_at, updated_at
         FROM session
         {where_sql}
         ORDER BY created_at DESC, id DESC
         LIMIT ?{limit_idx} OFFSET ?{offset_idx}"
    );

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(args), map_session_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Deletes a session and removes any orphaned `freeze_event` on that date if no sessions remain.
pub fn delete_session(conn: &mut Connection, session_id: &str) -> Result<(), DbError> {
    let tx = conn.transaction()?;

    let local_date: String = tx
        .query_row(
            "SELECT local_date FROM session WHERE id = ?1",
            params![session_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("session '{session_id}'")))?;

    tx.execute("DELETE FROM session WHERE id = ?1", params![session_id])?;

    let remaining_on_day: i64 = tx.query_row(
        "SELECT COUNT(*) FROM session WHERE local_date = ?1",
        params![local_date],
        |r| r.get(0),
    )?;
    if remaining_on_day == 0 {
        tx.execute(
            "DELETE FROM freeze_event WHERE used_for_date = ?1",
            params![local_date],
        )?;
    }

    tx.commit()?;
    Ok(())
}

/// Derives totals, current/display/longest streak, monthly freezes, and all-time
/// completed topic/milestone counts directly from stored rows.
pub fn get_stats(conn: &Connection, now_utc: DateTime<Utc>) -> Result<OverallStats, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let today = local_date_in_tz(now_utc, tz);
    let today_str = today.format("%Y-%m-%d").to_string();
    let year_prefix = format!("{:04}", today.year());

    let mut sess_stmt = conn.prepare("SELECT local_date, duration_minutes FROM session")?;
    let session_rows = sess_stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let sessions: Vec<SessionDayRecord> = session_rows
        .into_iter()
        .map(|(date_str, duration_minutes)| {
            Ok(SessionDayRecord {
                local_date: parse_iso_date(&date_str)?,
                duration_minutes,
            })
        })
        .collect::<Result<Vec<_>, DbError>>()?;

    let mut freeze_stmt =
        conn.prepare("SELECT used_for_date, freezes_used FROM freeze_event")?;
    let freeze_rows = freeze_stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let freezes: Vec<FreezeEventRecord> = freeze_rows
        .into_iter()
        .map(|(date_str, freezes_used)| {
            Ok(FreezeEventRecord {
                used_for_date: parse_iso_date(&date_str)?,
                freezes_used,
            })
        })
        .collect::<Result<Vec<_>, DbError>>()?;

    let derived = derive_stats(&sessions, &freezes, today, settings.auto_consume_freeze);

    let today_minutes: u64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0) FROM session WHERE local_date = ?1",
        params![today_str],
        |r| r.get(0),
    )?;
    let year_minutes: u64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0) FROM session WHERE substr(local_date, 1, 4) = ?1",
        params![year_prefix],
        |r| r.get(0),
    )?;

    // Archived roadmaps remain in the database so their completed work still counts.
    let all_time_completed_topics: i64 = conn.query_row(
        "SELECT COUNT(*) FROM topic WHERE done = 1",
        [],
        |r| r.get(0),
    )?;
    let all_time_completed_milestones: i64 = conn.query_row(
        "SELECT COUNT(*) FROM milestone WHERE status = 'completed'",
        [],
        |r| r.get(0),
    )?;

    Ok(OverallStats {
        total_minutes: derived.total_minutes,
        today_minutes,
        year_minutes,
        active_streak: derived.active_streak,
        display_streak: derived.display_streak,
        longest_streak: derived.longest_streak,
        freezes_remaining_in_month: derived.freezes_remaining_in_month,
        last_session_date: derived
            .last_session_date
            .map(|d| d.format("%Y-%m-%d").to_string()),
        all_time_completed_topics,
        all_time_completed_milestones,
        daily_goal_minutes: settings.daily_goal_minutes,
        yearly_goal_hours: settings.yearly_goal_hours,
    })
}

fn parse_iso_date(raw: &str) -> Result<NaiveDate, DbError> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .map_err(|_| DbError::Validation(format!("invalid YYYY-MM-DD date '{raw}'")))
}
