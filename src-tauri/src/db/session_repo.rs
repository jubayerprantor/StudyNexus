//! Repository for study sessions, freeze-event recording, and derived stats.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveTime, TimeZone, Utc};
use rusqlite::{params, types::Value, Connection, OptionalExtension, Row};
use studynexus_core::streak::{
    derive_stats_with_policy, local_date_in_tz, parse_timezone, SessionDayRecord,
};

use super::models::{
    AnalyticsOverview, HeatmapDay, LogSessionInput, OverallStats, RoadmapAnalyticsRow,
    SessionFilter, SessionRecord, UpdateSessionInput,
};
use super::settings_repo::{get_settings, list_streak_policy_entries};
use super::timetable_repo::planned_minutes_in_week;
use super::{new_id, now_utc_rfc3339, promote_roadmap_if_inactive, validate_timer_style, DbError};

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
        let topic_roadmap: Option<String> = tx
            .query_row(
                "SELECT m.roadmap_id
                 FROM topic t
                 JOIN milestone m ON m.id = t.milestone_id
                 WHERE t.id = ?1",
                params![topic_id],
                |r| r.get(0),
            )
            .optional()?;
        match topic_roadmap {
            None => return Err(DbError::NotFound(format!("topic '{topic_id}'"))),
            Some(owner_roadmap_id) => {
                if let Some(ref expected_roadmap_id) = input.roadmap_id {
                    if &owner_roadmap_id != expected_roadmap_id {
                        return Err(DbError::Validation(
                            "topic does not belong to the specified roadmap".into(),
                        ));
                    }
                }
            }
        }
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

/// Updates an existing study session, recomputing `local_date` via `local_date_in_tz`
/// when `occurred_at` or `local_date` changes.
pub fn update_session(
    conn: &mut Connection,
    session_id: &str,
    input: UpdateSessionInput,
) -> Result<SessionRecord, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let existing = tx
        .query_row(
            "SELECT id, roadmap_id, subject_id, topic_id, title, mode,
                    duration_minutes, interruptions, notes, local_date, created_at, updated_at
             FROM session WHERE id = ?1",
            params![session_id],
            map_session_row,
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("session '{session_id}'")))?;

    let title = match input.title {
        Some(t) => {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("session title cannot be empty".into()));
            }
            trimmed
        }
        None => existing.title,
    };

    let duration_minutes = match input.duration_minutes {
        Some(m) => {
            if m < 1 {
                return Err(DbError::Validation(
                    "duration_minutes must be at least 1".into(),
                ));
            }
            m
        }
        None => existing.duration_minutes,
    };

    let mode = match input.mode {
        Some(m) => {
            validate_timer_style(&m)?;
            m
        }
        None => existing.mode,
    };

    let (roadmap_id, subject_id) = match input.roadmap_id {
        Some(None) => (None, None),
        Some(Some(rid)) => {
            let trimmed = rid.trim().to_string();
            if trimmed.is_empty() {
                (None, None)
            } else {
                let roadmap_subject: Option<Option<String>> = tx
                    .query_row(
                        "SELECT subject_id FROM roadmap WHERE id = ?1",
                        params![trimmed],
                        |r| r.get(0),
                    )
                    .optional()?;
                let subj = roadmap_subject
                    .ok_or_else(|| DbError::NotFound(format!("roadmap '{trimmed}'")))?;
                promote_roadmap_if_inactive(&tx, &trimmed, &now)?;
                (Some(trimmed), subj)
            }
        }
        None => (existing.roadmap_id, existing.subject_id),
    };

    let topic_id = match input.topic_id {
        Some(None) => None,
        Some(Some(tid)) => {
            let trimmed = tid.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                let topic_exists: Option<String> = tx
                    .query_row(
                        "SELECT id FROM topic WHERE id = ?1",
                        params![trimmed],
                        |r| r.get(0),
                    )
                    .optional()?;
                if topic_exists.is_none() {
                    return Err(DbError::NotFound(format!("topic '{trimmed}'")));
                }
                Some(trimmed)
            }
        }
        None => existing.topic_id,
    };

    let notes = match input.notes {
        Some(None) => None,
        Some(Some(s)) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        None => existing.notes,
    };

    let (local_date, created_at) = if let Some(dt) = input.occurred_at {
        let d = local_date_in_tz(dt, tz).format("%Y-%m-%d").to_string();
        (d, dt.to_rfc3339())
    } else if let Some(ref date_str) = input.local_date {
        let parsed = NaiveDate::parse_from_str(date_str.trim(), "%Y-%m-%d").map_err(|_| {
            DbError::Validation(format!("invalid date '{}' (expected YYYY-MM-DD)", date_str))
        })?;
        let date = parsed.format("%Y-%m-%d").to_string();
        if date == existing.local_date {
            (date, existing.created_at)
        } else {
            // Move the session to the new day at the same local time.
            let time = DateTime::parse_from_rfc3339(&existing.created_at)
                .map(|dt| dt.with_timezone(&tz).time())
                .unwrap_or(NaiveTime::MIN);
            let wanted = parsed.and_time(time);
            // The hour skipped when daylight saving time starts does not exist: use the next one.
            let dt = tz
                .from_local_datetime(&wanted)
                .earliest()
                .or_else(|| {
                    tz.from_local_datetime(&(wanted + Duration::hours(1)))
                        .earliest()
                })
                .ok_or_else(|| {
                    DbError::Validation("failed to resolve local date in timezone".into())
                })?;
            (date, dt.with_timezone(&Utc).to_rfc3339())
        }
    } else {
        (existing.local_date, existing.created_at)
    };

    tx.execute(
        "UPDATE session
         SET roadmap_id = ?2, subject_id = ?3, topic_id = ?4, title = ?5, mode = ?6,
             duration_minutes = ?7, notes = ?8, local_date = ?9, created_at = ?10, updated_at = ?11
         WHERE id = ?1",
        params![
            session_id,
            roadmap_id,
            subject_id,
            topic_id,
            title,
            mode,
            duration_minutes,
            notes,
            local_date,
            created_at,
            now
        ],
    )?;

    let updated = tx.query_row(
        "SELECT id, roadmap_id, subject_id, topic_id, title, mode,
                duration_minutes, interruptions, notes, local_date, created_at, updated_at
         FROM session WHERE id = ?1",
        params![session_id],
        map_session_row,
    )?;
    tx.commit()?;
    Ok(updated)
}

/// Deletes a session. Freezes are derived deterministically from session history.
pub fn delete_session(conn: &mut Connection, session_id: &str) -> Result<(), DbError> {
    let tx = conn.transaction()?;

    let exists: Option<String> = tx
        .query_row(
            "SELECT id FROM session WHERE id = ?1",
            params![session_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::NotFound(format!("session '{session_id}'")));
    }

    tx.execute("DELETE FROM session WHERE id = ?1", params![session_id])?;
    tx.commit()?;
    Ok(())
}

/// Deletes multiple sessions in a single transaction.
pub fn bulk_delete_sessions(
    conn: &mut Connection,
    session_ids: &[String],
) -> Result<usize, DbError> {
    if session_ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let mut deleted = 0usize;
    for id in session_ids {
        deleted += tx.execute("DELETE FROM session WHERE id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(deleted)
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
        .query_map([], |r| {
            let mins: i64 = r.get(1)?;
            Ok((
                r.get::<_, String>(0)?,
                u32::try_from(mins.max(0)).unwrap_or(u32::MAX),
            ))
        })?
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
    let total_sessions = sessions.len() as u64;

    let policies = list_streak_policy_entries(conn)?;
    let derived = derive_stats_with_policy(&sessions, &policies, today);

    let today_minutes: u64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0) FROM session WHERE local_date = ?1",
        params![today_str],
        |r| r.get(0),
    )?;
    let year_start = format!("{year_prefix}-01-01");
    let year_end = format!("{year_prefix}-12-31");
    let year_minutes: u64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0) FROM session WHERE local_date >= ?1 AND local_date <= ?2",
        params![year_start, year_end],
        |r| r.get(0),
    )?;

    // Archived roadmaps remain in the database so their completed work still counts.
    let all_time_completed_topics: i64 =
        conn.query_row("SELECT COUNT(*) FROM topic WHERE done = 1", [], |r| {
            r.get(0)
        })?;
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
        freezes_banked: derived.freezes_banked,
        max_freezes: derived.max_freezes,
        days_until_next_freeze: derived.days_until_next_freeze,
        today_qualified: derived.today_qualified,
        min_daily_minutes: derived.min_daily_minutes,
        consistency_30d_pct: derived.consistency_30d_pct,
        last_session_date: derived
            .last_session_date
            .map(|d| d.format("%Y-%m-%d").to_string()),
        all_time_completed_topics,
        all_time_completed_milestones,
        daily_goal_minutes: settings.daily_goal_minutes,
        yearly_goal_hours: settings.yearly_goal_hours,
        total_sessions,
    })
}

/// Builds the 12-week activity heatmap, 30-day consistency, and per-roadmap breakdown
/// resolved in `settings.timezone`.
pub fn get_analytics_overview(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<AnalyticsOverview, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let today = local_date_in_tz(now_utc, tz);
    let stats = get_stats(conn, now_utc)?;

    // Align the 12-week (84-day) Sun..Sat grid so the final column ends on the Saturday of `today`'s week.
    let days_from_sun = i64::from(today.weekday().num_days_from_sunday());
    let current_week_sun = today - Duration::days(days_from_sun);
    let grid_start = current_week_sun - Duration::weeks(11);
    let grid_end = current_week_sun + Duration::days(6);

    let last_30_start = today - Duration::days(29);
    let query_start = grid_start.min(last_30_start);
    let query_start_str = query_start.format("%Y-%m-%d").to_string();
    let today_str = today.format("%Y-%m-%d").to_string();

    let mut day_stmt = conn.prepare(
        "SELECT local_date, COALESCE(SUM(duration_minutes), 0), COUNT(*)
         FROM session
         WHERE local_date >= ?1 AND local_date <= ?2
         GROUP BY local_date",
    )?;
    let day_rows = day_stmt
        .query_map(params![query_start_str, today_str], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut totals_by_date: HashMap<String, (i64, i64)> = HashMap::new();
    for (d, mins, cnt) in day_rows {
        totals_by_date.insert(d, (mins, cnt));
    }

    let consistency_percent = i64::from(stats.consistency_30d_pct);
    let active_days_last_30 = (0..30)
        .filter(|offset| {
            let d = (last_30_start + Duration::days(*offset))
                .format("%Y-%m-%d")
                .to_string();
            totals_by_date.get(&d).is_some_and(|(m, _)| *m > 0)
        })
        .count() as i64;

    let goal = settings.daily_goal_minutes.max(15);
    let mut heatmap_days = Vec::with_capacity(84);
    let mut cursor = grid_start;
    while cursor <= grid_end {
        let date_str = cursor.format("%Y-%m-%d").to_string();
        let is_future = cursor > today;
        let (minutes, session_count) = if is_future {
            (0, 0)
        } else {
            totals_by_date.get(&date_str).copied().unwrap_or((0, 0))
        };
        let level = heat_level(minutes, goal);
        heatmap_days.push(HeatmapDay {
            date: date_str,
            minutes,
            session_count,
            level,
            is_future,
        });
        cursor += Duration::days(1);
    }

    // Per-roadmap breakdown (non-archived roadmaps + unlinked personal bucket if sessions exist).
    let mut rm_stmt = conn.prepare(
        "SELECT r.id, r.name, r.color, r.status, r.target_days, r.created_at,
                COALESCE(sess.total_mins, 0), COALESCE(sess.sess_cnt, 0),
                COALESCE(top.done_cnt, 0), COALESCE(top.total_cnt, 0)
         FROM roadmap r
         LEFT JOIN (
             SELECT roadmap_id, SUM(duration_minutes) AS total_mins, COUNT(*) AS sess_cnt
             FROM session
             GROUP BY roadmap_id
         ) sess ON sess.roadmap_id = r.id
         LEFT JOIN (
             SELECT m.roadmap_id,
                    SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done_cnt,
                    COUNT(t.id) AS total_cnt
             FROM milestone m
             LEFT JOIN topic t ON t.milestone_id = m.id
             GROUP BY m.roadmap_id
         ) top ON top.roadmap_id = r.id
         WHERE r.archived_at IS NULL
         ORDER BY COALESCE(sess.total_mins, 0) DESC, r.is_pinned DESC, r.updated_at DESC",
    )?;

    let mut roadmap_breakdown = rm_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, i64>(7)?,
                row.get::<_, i64>(8)?,
                row.get::<_, i64>(9)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(
            |(
                id,
                name,
                color,
                status,
                target_days,
                created_at,
                total_minutes,
                session_count,
                completed_topics,
                total_topics,
            )| {
                let pace_label = compute_pace_label(
                    &status,
                    &created_at,
                    target_days,
                    completed_topics,
                    total_topics,
                    today,
                    tz,
                );
                RoadmapAnalyticsRow {
                    roadmap_id: Some(id),
                    name,
                    color: Some(color),
                    status,
                    total_minutes,
                    session_count,
                    completed_topics,
                    total_topics,
                    target_days,
                    pace_label,
                }
            },
        )
        .collect::<Vec<_>>();

    let (unlinked_mins, unlinked_cnt): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0), COUNT(*)
         FROM session
         WHERE roadmap_id IS NULL",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if unlinked_cnt > 0 {
        roadmap_breakdown.push(RoadmapAnalyticsRow {
            roadmap_id: None,
            name: "Personal / Unlinked".to_string(),
            color: None,
            status: "active".to_string(),
            total_minutes: unlinked_mins,
            session_count: unlinked_cnt,
            completed_topics: 0,
            total_topics: 0,
            target_days: 0,
            pace_label: "—".to_string(),
        });
    }

    Ok(AnalyticsOverview {
        stats,
        today_date: today_str,
        consistency_percent,
        active_days_last_30,
        heatmap_days,
        roadmap_breakdown,
        planned_week_minutes: planned_minutes_in_week(conn, current_week_sun)?,
    })
}

fn heat_level(minutes: i64, daily_goal_minutes: i64) -> u8 {
    if minutes <= 0 {
        0
    } else if minutes < (daily_goal_minutes / 3).max(1) {
        1
    } else if minutes < ((daily_goal_minutes * 2) / 3).max(2) {
        2
    } else if minutes < daily_goal_minutes {
        3
    } else {
        4
    }
}

fn compute_pace_label(
    status: &str,
    created_at_rfc3339: &str,
    target_days: i64,
    completed_topics: i64,
    total_topics: i64,
    today: NaiveDate,
    tz: chrono_tz::Tz,
) -> String {
    if total_topics > 0 && completed_topics >= total_topics {
        return "Completed".to_string();
    }
    match status {
        "completed" => return "Completed".to_string(),
        "planned" => return "Planned".to_string(),
        "paused" => return "Paused".to_string(),
        _ => {}
    }

    let start_date = DateTime::parse_from_rfc3339(created_at_rfc3339)
        .map(|dt| local_date_in_tz(dt.with_timezone(&Utc), tz))
        .unwrap_or(today);
    let elapsed_days = (today - start_date).num_days().max(0) + 1;
    let target = target_days.max(1);
    let expected_ratio = (elapsed_days as f64 / target as f64).min(1.0);
    let actual_ratio = if total_topics > 0 {
        completed_topics as f64 / total_topics as f64
    } else {
        1.0
    };

    if total_topics > 0 && actual_ratio + 0.1 < expected_ratio {
        "Behind pace".to_string()
    } else {
        "On pace".to_string()
    }
}

fn parse_iso_date(raw: &str) -> Result<NaiveDate, DbError> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .map_err(|_| DbError::Validation(format!("invalid YYYY-MM-DD date '{raw}'")))
}
