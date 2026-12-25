//! Repository for the Today overview: timezone week strip, merged Next Up, and tasks.

use std::collections::{BTreeMap, HashSet};

use chrono::{DateTime, Datelike, Duration, NaiveDate, Timelike, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use studynexus_core::streak::parse_timezone;

use super::models::{
    CreateOneOffTaskInput, NextUpEntry, NextUpOneOffItem, NextUpTopicItem, TodayOverview,
    UpdateOneOffTaskInput, WeekDaySummary, WeekSegment,
};
use super::settings_repo::get_settings;
use super::timetable_repo::{due_date, expand_active_ics_for_range, list_schedules, schedule_item};
use super::{new_id, now_utc_rfc3339, DbError};

const WEEKDAY_LABELS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// Builds the complete Today overview anchored in `settings.timezone` at `now_utc`.
pub fn get_today_overview(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<TodayOverview, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let local_now = now_utc.with_timezone(&tz);
    let today = local_now.date_naive();
    let today_str = today.format("%Y-%m-%d").to_string();
    let date_label = local_now.format("%A, %b %-d").to_string();
    let greeting_period = match local_now.hour() {
        5..=11 => "morning",
        12..=17 => "afternoon",
        _ => "evening",
    }
    .to_string();

    let days_from_sun = i64::from(today.weekday().num_days_from_sunday());
    let week_start = today - Duration::days(days_from_sun);
    let week_end = week_start + Duration::days(6);
    let week_start_str = week_start.format("%Y-%m-%d").to_string();
    let week_end_str = week_end.format("%Y-%m-%d").to_string();

    // Aggregate session minutes per day and roadmap for the current Sun–Sat week.
    let mut week_stmt = conn.prepare(
        "SELECT s.local_date, s.roadmap_id, r.name, r.color, SUM(s.duration_minutes)
         FROM session s
         LEFT JOIN roadmap r ON r.id = s.roadmap_id
         WHERE s.local_date >= ?1 AND s.local_date <= ?2
         GROUP BY s.local_date, s.roadmap_id, r.name, r.color
         ORDER BY s.local_date ASC, r.name ASC",
    )?;
    let week_rows = week_stmt
        .query_map(params![week_start_str, week_end_str], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut segments_by_date: BTreeMap<String, Vec<WeekSegment>> = BTreeMap::new();
    for (date, roadmap_id, roadmap_name, color, minutes) in week_rows {
        segments_by_date.entry(date).or_default().push(WeekSegment {
            roadmap_id,
            roadmap_name: roadmap_name.unwrap_or_else(|| "Personal".to_string()),
            color,
            minutes,
        });
    }

    let mut week_days = Vec::with_capacity(7);
    let mut week_total_minutes = 0_i64;
    for offset in 0..7_i64 {
        let day = week_start + Duration::days(offset);
        let date_str = day.format("%Y-%m-%d").to_string();
        let segments = segments_by_date.remove(&date_str).unwrap_or_default();
        let total_minutes: i64 = segments.iter().map(|s| s.minutes).sum();
        week_total_minutes += total_minutes;

        week_days.push(WeekDaySummary {
            date: date_str,
            weekday_label: WEEKDAY_LABELS[offset as usize].to_string(),
            is_today: day == today,
            total_minutes,
            segments,
        });
    }

    let finished_today = |done_at: &str| {
        DateTime::parse_from_rfc3339(done_at)
            .is_ok_and(|at| at.with_timezone(&tz).date_naive() == today)
    };

    // Today's routines, plus overdue tasks: unfinished, or finished only today.
    let mut done_stmt = conn.prepare(
        "SELECT updated_at FROM schedule_completion WHERE schedule_id = ?1 AND date = ?2",
    )?;
    let mut schedules = Vec::new();
    for sc in list_schedules(conn)? {
        let Some(date) = due_date(&sc, today, tz) else {
            continue;
        };
        let date_str = date.format("%Y-%m-%d").to_string();
        let done_at: Option<String> = done_stmt
            .query_row(params![sc.id, date_str], |r| r.get(0))
            .optional()?;
        if date == today || done_at.as_deref().is_none_or(finished_today) {
            schedules.push(schedule_item(&sc, date_str, done_at.is_some()));
        }
    }

    // Today's one-off tasks, plus overdue ones: unfinished, or finished only today.
    let mut one_off_stmt = conn.prepare(
        "SELECT id, title, date, time, completed_at
         FROM one_off_task
         WHERE date <= ?1
         ORDER BY date ASC, CASE WHEN time IS NULL THEN 1 ELSE 0 END, time ASC, created_at ASC",
    )?;
    let one_offs = one_off_stmt
        .query_map(params![today_str], |row| {
            let completed_at: Option<String> = row.get(4)?;
            let item = NextUpOneOffItem {
                id: row.get(0)?,
                title: row.get(1)?,
                date: row.get(2)?,
                time: row.get(3)?,
                done: completed_at.is_some(),
            };
            Ok((item, completed_at))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter(|(item, completed_at)| {
            item.date == today_str || completed_at.as_deref().is_none_or(finished_today)
        })
        .map(|(item, _)| item)
        .collect::<Vec<_>>();

    // Next unchecked topic per active non-archived roadmap.
    let mut topic_stmt = conn.prepare(
        "SELECT t.id, m.id, m.title, r.id, r.name, r.color, t.title
         FROM topic t
         JOIN milestone m ON m.id = t.milestone_id
         JOIN roadmap r ON r.id = m.roadmap_id
         WHERE r.archived_at IS NULL
           AND r.status IN ('active', 'planned', 'paused')
           AND t.done = 0
         ORDER BY r.is_pinned DESC, r.updated_at DESC, r.id ASC,
                  m.day_number ASC, t.position ASC, t.created_at ASC",
    )?;
    let all_unchecked = topic_stmt
        .query_map([], |row| {
            Ok(NextUpTopicItem {
                topic_id: row.get(0)?,
                milestone_id: row.get(1)?,
                milestone_title: row.get(2)?,
                roadmap_id: row.get(3)?,
                roadmap_name: row.get(4)?,
                color: row.get(5)?,
                title: row.get(6)?,
                done: false,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut seen_roadmaps: HashSet<String> = HashSet::new();
    let mut available_topics = Vec::new();
    for item in &all_unchecked {
        if seen_roadmaps.insert(item.roadmap_id.clone()) {
            available_topics.push(item.clone());
        }
    }
    let all_available_topics = all_unchecked;

    let mut class_entries: Vec<NextUpEntry> = Vec::new();
    for s in schedules {
        class_entries.push(NextUpEntry::Schedule(s));
    }
    let mut ics_by_date = expand_active_ics_for_range(conn, today, today, tz)?;
    if let Some(today_ics) = ics_by_date.remove(&today_str) {
        for ev in today_ics {
            class_entries.push(NextUpEntry::Ics(ev));
        }
    }
    class_entries.sort_by(|a, b| {
        let key = |entry: &NextUpEntry| match entry {
            NextUpEntry::Ics(ev) => (
                if ev.is_all_day { 0_u8 } else { 1_u8 },
                ev.start_time.clone(),
                ev.title.clone(),
            ),
            // Overdue tasks come before today's.
            NextUpEntry::Schedule(sc) if sc.date != today_str => {
                (1_u8, String::new(), format!("{} {}", sc.date, sc.title))
            }
            NextUpEntry::Schedule(sc) => (1_u8, sc.start_time.clone(), sc.title.clone()),
            NextUpEntry::OneOff(o) => (2_u8, o.time.clone().unwrap_or_default(), o.title.clone()),
            NextUpEntry::Topic(t) => (3_u8, String::new(), t.title.clone()),
        };
        key(a).cmp(&key(b))
    });

    let mut next_up: Vec<NextUpEntry> = class_entries;
    for o in one_offs {
        next_up.push(NextUpEntry::OneOff(o));
    }
    for t in &available_topics {
        next_up.push(NextUpEntry::Topic(t.clone()));
    }

    let active_roadmap_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM roadmap WHERE archived_at IS NULL",
        [],
        |r| r.get(0),
    )?;
    let total_session_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM session", [], |r| r.get(0))?;
    let is_empty = active_roadmap_count == 0 && total_session_count == 0 && next_up.is_empty();

    Ok(TodayOverview {
        today_date: today_str,
        date_label,
        greeting_period,
        is_empty,
        week_days,
        week_total_minutes,
        daily_goal_minutes: settings.daily_goal_minutes,
        next_up,
        available_topics,
        all_available_topics,
    })
}

/// Creates a one-off task for `input.date` (defaulting to today in `settings.timezone`).
pub fn create_one_off_task(
    conn: &Connection,
    input: CreateOneOffTaskInput,
    now_utc: DateTime<Utc>,
) -> Result<NextUpOneOffItem, DbError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(DbError::Validation("task title cannot be empty".into()));
    }

    let date = match input.date {
        Some(d) => {
            let trimmed = d.trim();
            NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
                .map_err(|_| DbError::Validation("date must be YYYY-MM-DD".into()))?;
            trimmed.to_string()
        }
        None => {
            let settings = get_settings(conn)?;
            let tz = parse_timezone(&settings.timezone)?;
            now_utc
                .with_timezone(&tz)
                .date_naive()
                .format("%Y-%m-%d")
                .to_string()
        }
    };
    let time = match input.time {
        Some(t) => {
            let trimmed = t.trim();
            if trimmed.is_empty() {
                None
            } else {
                let valid = trimmed.len() == 5
                    && trimmed.as_bytes()[2] == b':'
                    && trimmed[0..2].parse::<u32>().is_ok_and(|h| h <= 23)
                    && trimmed[3..5].parse::<u32>().is_ok_and(|m| m <= 59);
                if !valid {
                    return Err(DbError::Validation("time must be HH:MM (24h)".into()));
                }
                Some(trimmed.to_string())
            }
        }
        None => None,
    };

    let id = new_id();
    let now = now_utc_rfc3339();
    conn.execute(
        "INSERT INTO one_off_task (id, title, date, time, completed_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5)",
        params![id, title, date, time, now],
    )?;

    Ok(NextUpOneOffItem {
        id,
        title: title.to_string(),
        date,
        time,
        done: false,
    })
}

/// Toggles completion status on a one-off task.
pub fn toggle_one_off_task(
    conn: &Connection,
    task_id: &str,
    done: bool,
) -> Result<NextUpOneOffItem, DbError> {
    let now = now_utc_rfc3339();
    let completed_at = if done { Some(now.clone()) } else { None };
    let changed = conn.execute(
        "UPDATE one_off_task SET completed_at = ?2, updated_at = ?3 WHERE id = ?1",
        params![task_id, completed_at, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("one_off_task '{task_id}'")));
    }

    conn.query_row(
        "SELECT id, title, date, time, completed_at FROM one_off_task WHERE id = ?1",
        params![task_id],
        |row| {
            let completed: Option<String> = row.get(4)?;
            Ok(NextUpOneOffItem {
                id: row.get(0)?,
                title: row.get(1)?,
                date: row.get(2)?,
                time: row.get(3)?,
                done: completed.is_some(),
            })
        },
    )
    .map_err(DbError::Sqlite)
}

/// Updates an existing one-off task's title, date, and/or optional time.
pub fn update_one_off_task(
    conn: &Connection,
    task_id: &str,
    input: UpdateOneOffTaskInput,
) -> Result<NextUpOneOffItem, DbError> {
    let existing = conn
        .query_row(
            "SELECT id, title, date, time, completed_at FROM one_off_task WHERE id = ?1",
            params![task_id],
            |row| {
                let completed: Option<String> = row.get(4)?;
                Ok(NextUpOneOffItem {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    date: row.get(2)?,
                    time: row.get(3)?,
                    done: completed.is_some(),
                })
            },
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("one_off_task '{task_id}'")))?;

    let title = match input.title {
        Some(t) => {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("task title cannot be empty".into()));
            }
            trimmed
        }
        None => existing.title,
    };

    let date = match input.date {
        Some(d) => {
            let trimmed = d.trim().to_string();
            NaiveDate::parse_from_str(&trimmed, "%Y-%m-%d").map_err(|_| {
                DbError::Validation(format!("invalid date '{trimmed}' (expected YYYY-MM-DD)"))
            })?;
            trimmed
        }
        None => existing.date,
    };

    let time = match input.time {
        Some(None) => None,
        Some(Some(t)) => {
            let trimmed = t.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        None => existing.time,
    };

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE one_off_task SET title = ?2, date = ?3, time = ?4, updated_at = ?5 WHERE id = ?1",
        params![task_id, title, date, time, now],
    )?;

    Ok(NextUpOneOffItem {
        id: existing.id,
        title,
        date,
        time,
        done: existing.done,
    })
}

/// Moves a single one-off task to tomorrow (`today + 1` in the user's configured timezone).
pub fn move_one_off_task_to_tomorrow(
    conn: &Connection,
    task_id: &str,
    now_utc: DateTime<Utc>,
) -> Result<NextUpOneOffItem, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let tomorrow = (now_utc.with_timezone(&tz).date_naive() + Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    update_one_off_task(
        conn,
        task_id,
        UpdateOneOffTaskInput {
            date: Some(tomorrow),
            ..Default::default()
        },
    )
}

/// Moves all unfinished one-off tasks scheduled for today (or earlier) to tomorrow.
pub fn move_unfinished_tasks_to_tomorrow(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<usize, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let today_date = now_utc.with_timezone(&tz).date_naive();
    let today = today_date.format("%Y-%m-%d").to_string();
    let tomorrow = (today_date + Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    let now = now_utc_rfc3339();
    let moved = conn.execute(
        "UPDATE one_off_task
         SET date = ?1, updated_at = ?2
         WHERE date <= ?3 AND completed_at IS NULL",
        params![tomorrow, now, today],
    )?;
    Ok(moved)
}

/// Deletes a one-off task.
pub fn delete_one_off_task(conn: &Connection, task_id: &str) -> Result<(), DbError> {
    let deleted = conn.execute("DELETE FROM one_off_task WHERE id = ?1", params![task_id])?;
    if deleted == 0 {
        return Err(DbError::NotFound(format!("one_off_task '{task_id}'")));
    }
    Ok(())
}

/// Marks or unmarks a schedule occurrence on `date` (`YYYY-MM-DD`) as completed.
pub fn toggle_schedule_completion(
    conn: &Connection,
    schedule_id: &str,
    date: &str,
    done: bool,
) -> Result<bool, DbError> {
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM schedule WHERE id = ?1",
            params![schedule_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::NotFound(format!("schedule '{schedule_id}'")));
    }

    if done {
        let now = now_utc_rfc3339();
        conn.execute(
            "INSERT INTO schedule_completion (id, schedule_id, date, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)
             ON CONFLICT(schedule_id, date) DO UPDATE SET updated_at = excluded.updated_at",
            params![new_id(), schedule_id, date, now],
        )?;
    } else {
        conn.execute(
            "DELETE FROM schedule_completion WHERE schedule_id = ?1 AND date = ?2",
            params![schedule_id, date],
        )?;
    }

    Ok(done)
}

/// Deletes all completed one-off tasks (`completed_at IS NOT NULL`) and returns the deleted count.
/// Strictly scoped to `one_off_task`; never touches Roadmap topics or Timetable schedules.
pub fn clear_completed_one_off_tasks(conn: &Connection) -> Result<usize, DbError> {
    let deleted = conn.execute(
        "DELETE FROM one_off_task WHERE completed_at IS NOT NULL",
        [],
    )?;
    Ok(deleted)
}

/// Returns today's calendar date in the user's configured timezone.
pub fn current_local_date(conn: &Connection, now_utc: DateTime<Utc>) -> Result<NaiveDate, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    Ok(now_utc.with_timezone(&tz).date_naive())
}

/// Deletes expired completed one-off tasks according to `settings.completed_task_retention`
/// (`next_day`, `after_7_days`, or `never`) in the user's configured timezone.
/// Strictly scoped to `one_off_task`; never touches Roadmap topics or Timetable schedules.
pub fn cleanup_completed_one_off_tasks(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<usize, DbError> {
    let settings = get_settings(conn)?;
    let retention = settings.completed_task_retention.as_str();
    if retention == "never" {
        return Ok(0);
    }
    let tz = parse_timezone(&settings.timezone)?;
    let today = now_utc.with_timezone(&tz).date_naive();

    let mut stmt = conn.prepare(
        "SELECT id, date, completed_at
         FROM one_off_task
         WHERE completed_at IS NOT NULL",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut to_delete = Vec::new();
    for (id, task_date, completed_at) in rows {
        let completed_local_date = completed_at
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&tz).date_naive())
            .or_else(|| NaiveDate::parse_from_str(&task_date, "%Y-%m-%d").ok());

        let Some(done_date) = completed_local_date else {
            continue;
        };
        let age_days = (today - done_date).num_days();
        let expired = match retention {
            "next_day" => age_days >= 1,
            "after_7_days" => age_days >= 7,
            _ => false,
        };
        if expired {
            to_delete.push(id);
        }
    }

    if to_delete.is_empty() {
        return Ok(0);
    }
    let tx = conn.unchecked_transaction()?;
    let mut deleted = 0_usize;
    for id in to_delete {
        deleted += tx.execute("DELETE FROM one_off_task WHERE id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(deleted)
}
