//! Repository for Timetable schedules, rolling Today-first week view, and `.ics` sources.
//!
//! Intentionally imports zero Tauri types so all persistence and calendar
//! expansion logic is directly testable against an in-memory SQLite database.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveTime, Utc};
use chrono_tz::Tz;
use rusqlite::{params, Connection, OptionalExtension};
use studynexus_core::calendar::{
    base_event_utc_bounds, expand_events_for_range, parse_calendar, ParsedIcsEvent,
};
use studynexus_core::repeat::RepeatRule;
use studynexus_core::streak::{local_date_in_tz, parse_timezone};

use super::models::{
    CalendarSourceRecord, CreateScheduleInput, NextUpOneOffItem, NextUpScheduleItem,
    ScheduleRecord, ScheduleRepeat, TimetableDayColumn, TimetableDayEntry, TimetableIcsItem,
    TimetableWeekView, UpdateCalendarSourceInput, UpdateScheduleInput,
};
use super::settings_repo::get_settings;
use super::{new_id, normalize_curated_color, now_utc_rfc3339, to_sqlite_bool, DbError};

const WEEKDAY_LABELS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DEFAULT_ICS_COLOR: &str = "#7A5BB0";

/// Lists all saved manual schedule entries ordered by recurring weekday, date, and start time.
pub fn list_schedules(conn: &Connection) -> Result<Vec<ScheduleRecord>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT sc.id, sc.roadmap_id, r.name, sc.title, sc.kind, sc.day_of_week,
                sc.date, sc.start_time, sc.end_time, COALESCE(sc.color, r.color),
                sc.created_at, sc.updated_at, sc.repeat_unit, sc.repeat_every, sc.repeat_until,
                sc.skipped_dates
         FROM schedule sc
         LEFT JOIN roadmap r ON r.id = sc.roadmap_id
         ORDER BY CASE WHEN sc.day_of_week IS NULL THEN 1 ELSE 0 END,
                  sc.day_of_week ASC, sc.date ASC, sc.start_time ASC, sc.created_at ASC",
    )?;
    let rows = stmt
        .query_map([], map_schedule_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// The dates of a routine with a `date`. `None` for weekly routines.
fn dated_rule(schedule: &ScheduleRecord) -> Option<RepeatRule> {
    let start = NaiveDate::parse_from_str(schedule.date.as_deref()?, "%Y-%m-%d").ok()?;
    let repeating = schedule.repeat.as_ref().and_then(|r| r.rule(start));
    Some(repeating.unwrap_or_else(|| RepeatRule::once(start)))
}

/// Whether the user skipped the routine on `day`.
fn is_skipped(schedule: &ScheduleRecord, day: NaiveDate) -> bool {
    let day = day.format("%Y-%m-%d").to_string();
    schedule.skipped_dates.contains(&day)
}

/// Whether the routine takes place on `day`.
pub(super) fn occurs_on(schedule: &ScheduleRecord, day: NaiveDate) -> bool {
    falls_on(schedule, day) && !is_skipped(schedule, day)
}

/// Whether `day` is one of the routine's dates, skipped or not.
fn falls_on(schedule: &ScheduleRecord, day: NaiveDate) -> bool {
    match dated_rule(schedule) {
        Some(rule) => rule.occurs_on(day),
        None => schedule.day_of_week == Some(i64::from(day.weekday().num_days_from_sunday())),
    }
}

/// A dated task is due until it is done. Other routines are over when their day is.
fn stays_due(schedule: &ScheduleRecord) -> bool {
    schedule.kind == "task" && schedule.date.is_some()
}

/// The date for which the routine belongs on today's plan: today, or the last date of a task that
/// stays due. Its next date replaces it.
pub(super) fn due_date(schedule: &ScheduleRecord, today: NaiveDate, tz: Tz) -> Option<NaiveDate> {
    if occurs_on(schedule, today) {
        return Some(today);
    }
    if !stays_due(schedule) {
        return None;
    }
    // A date before the routine was added was never missed.
    let added = DateTime::parse_from_rfc3339(&schedule.created_at)
        .map(|at| at.with_timezone(&tz).date_naive())
        .ok();
    dated_rule(schedule)?
        .last_on_or_before(today)
        .filter(|date| added.is_none_or(|added| *date >= added) && !is_skipped(schedule, *date))
}

pub(super) fn schedule_item(
    schedule: &ScheduleRecord,
    date: String,
    done: bool,
) -> NextUpScheduleItem {
    NextUpScheduleItem {
        id: schedule.id.clone(),
        title: schedule.title.clone(),
        kind: schedule.kind.clone(),
        date,
        stays_due: stays_due(schedule),
        skipped: false,
        start_time: schedule.start_time.clone(),
        end_time: schedule.end_time.clone(),
        roadmap_id: schedule.roadmap_id.clone(),
        roadmap_name: schedule.roadmap_name.clone(),
        color: schedule.color.clone(),
        done,
    }
}

/// Minutes of all routines in the seven days from `start`.
pub(super) fn planned_minutes_in_week(conn: &Connection, start: NaiveDate) -> Result<i64, DbError> {
    let minutes = |schedule: &ScheduleRecord| {
        let time = |s: &str| NaiveTime::parse_from_str(s, "%H:%M").ok();
        let length = time(&schedule.end_time)? - time(&schedule.start_time)?;
        Some(length.num_minutes().max(0))
    };
    Ok(list_schedules(conn)?
        .iter()
        .map(|schedule| {
            let days = start.iter_days().take(7);
            let count = days.filter(|day| occurs_on(schedule, *day)).count() as i64;
            count * minutes(schedule).unwrap_or(0)
        })
        .sum())
}

/// The next few dates of a routine as entered in the form, from today on.
pub fn preview_repeat_dates(
    conn: &Connection,
    date: &str,
    repeat: Option<ScheduleRepeat>,
    skipped_dates: &[String],
    now_utc: DateTime<Utc>,
) -> Result<Vec<String>, DbError> {
    const SHOWN: usize = 4;
    let date = validate_date(date)?;
    let start = NaiveDate::parse_from_str(&date, "%Y-%m-%d").unwrap_or_default();
    let rule = match validate_repeat(repeat, Some(&date))? {
        Some(repeat) => repeat.rule(start),
        None => None,
    }
    .unwrap_or_else(|| RepeatRule::once(start));

    let tz = parse_timezone(&get_settings(conn)?.timezone)?;
    let mut from = Some(local_date_in_tz(now_utc, tz));
    let mut dates = Vec::new();
    while dates.len() < SHOWN {
        let Some(next) = from.and_then(|day| rule.first_on_or_after(day)) else {
            break;
        };
        let date = next.format("%Y-%m-%d").to_string();
        if !skipped_dates.contains(&date) {
            dates.push(date);
        }
        from = next.succ_opt();
    }
    Ok(dates)
}

fn validate_date(date: &str) -> Result<String, DbError> {
    let date = date.trim();
    NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map_err(|_| DbError::Validation(format!("invalid date '{date}' (expected YYYY-MM-DD)")))?;
    Ok(date.to_string())
}

/// Drops the repeat of a weekly routine, and rejects one that does not work with `date`.
fn validate_repeat(
    repeat: Option<ScheduleRepeat>,
    date: Option<&str>,
) -> Result<Option<ScheduleRepeat>, DbError> {
    let (Some(mut repeat), Some(date)) = (repeat, date) else {
        return Ok(None);
    };
    repeat.until = match normalize_optional_id(repeat.until) {
        Some(until) => Some(validate_date(&until)?),
        None => None,
    };
    if repeat.until.as_deref().is_some_and(|until| until < date) {
        return Err(DbError::Validation(
            "the end date cannot be before the start date".into(),
        ));
    }
    let start = NaiveDate::parse_from_str(date, "%Y-%m-%d").ok();
    if start.and_then(|start| repeat.rule(start)).is_none() {
        return Err(DbError::Validation(
            "choose how often the routine repeats".into(),
        ));
    }
    Ok(Some(repeat))
}

/// Creates dated (`input.date`, optionally repeating) or weekly (`input.days_of_week`) routines.
pub fn create_schedule(
    conn: &Connection,
    input: CreateScheduleInput,
) -> Result<Vec<ScheduleRecord>, DbError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(DbError::Validation("schedule title cannot be empty".into()));
    }

    let kind = validate_kind(&input.kind)?;
    let start_time = validate_hhmm(&input.start_time, "start time")?;
    let end_time = validate_hhmm(&input.end_time, "end time")?;
    if end_time < start_time {
        return Err(DbError::Validation(
            "end time cannot be earlier than start time".into(),
        ));
    }

    let roadmap_id = normalize_optional_id(input.roadmap_id);
    if let Some(ref rid) = roadmap_id {
        let exists: Option<String> = conn
            .query_row("SELECT id FROM roadmap WHERE id = ?1", params![rid], |r| {
                r.get(0)
            })
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!("roadmap '{rid}'")));
        }
    }

    let color = match input.color {
        Some(ref c) if !c.trim().is_empty() => Some(normalize_curated_color(c)?),
        _ => None,
    };

    let specific_date = match normalize_optional_id(input.date) {
        Some(d) => Some(validate_date(&d)?),
        None => None,
    };
    let repeat = validate_repeat(input.repeat, specific_date.as_deref())?;

    let mut days: Vec<i64> = Vec::new();
    let mut seen_days: HashSet<i64> = HashSet::new();
    for day in input.days_of_week {
        if !(0..=6).contains(&day) {
            return Err(DbError::Validation(format!(
                "invalid dayOfWeek '{day}' (expected 0..6 for Sun..Sat)"
            )));
        }
        if seen_days.insert(day) {
            days.push(day);
        }
    }

    if specific_date.is_none() && days.is_empty() {
        return Err(DbError::Validation(
            "choose at least one weekday or a specific date".into(),
        ));
    }

    let now = now_utc_rfc3339();
    let tx = conn.unchecked_transaction()?;
    let mut created_ids = Vec::new();

    if let Some(date) = specific_date {
        let id = new_id();
        tx.execute(
            "INSERT INTO schedule
                (id, roadmap_id, title, kind, day_of_week, date, start_time, end_time, color,
                 created_at, updated_at, repeat_unit, repeat_every, repeat_until)
             VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12)",
            params![
                id,
                roadmap_id,
                title,
                kind,
                date,
                start_time,
                end_time,
                color,
                now,
                repeat.as_ref().map(|r| &r.unit),
                repeat.as_ref().map(|r| r.every),
                repeat.as_ref().and_then(|r| r.until.as_ref()),
            ],
        )?;
        created_ids.push(id);
    } else {
        for day in days {
            let id = new_id();
            tx.execute(
                "INSERT INTO schedule
                    (id, roadmap_id, title, kind, day_of_week, date, start_time, end_time, color, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7, ?8, ?9, ?9)",
                params![id, roadmap_id, title, kind, day, start_time, end_time, color, now],
            )?;
            created_ids.push(id);
        }
    }

    tx.commit()?;

    let mut records = Vec::with_capacity(created_ids.len());
    for id in created_ids {
        records.push(get_schedule_by_id(conn, &id)?);
    }
    Ok(records)
}

/// Updates an existing manual schedule entry (title, kind, weekday/date, times, roadmap, color).
pub fn update_schedule(
    conn: &Connection,
    schedule_id: &str,
    input: UpdateScheduleInput,
) -> Result<ScheduleRecord, DbError> {
    let existing = get_schedule_by_id(conn, schedule_id)?;

    let title = match input.title {
        Some(t) => {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("schedule title cannot be empty".into()));
            }
            trimmed
        }
        None => existing.title,
    };

    let kind = match input.kind {
        Some(ref k) => validate_kind(k)?.to_string(),
        None => existing.kind,
    };

    let start_time = match input.start_time {
        Some(ref st) => validate_hhmm(st, "start time")?,
        None => existing.start_time,
    };
    let end_time = match input.end_time {
        Some(ref et) => validate_hhmm(et, "end time")?,
        None => existing.end_time,
    };
    if end_time < start_time {
        return Err(DbError::Validation(
            "end time cannot be earlier than start time".into(),
        ));
    }

    let roadmap_id = match input.roadmap_id {
        Some(None) => None,
        Some(Some(rid)) => {
            let trimmed = rid.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                let exists: Option<String> = conn
                    .query_row(
                        "SELECT id FROM roadmap WHERE id = ?1",
                        params![trimmed],
                        |r| r.get(0),
                    )
                    .optional()?;
                if exists.is_none() {
                    return Err(DbError::NotFound(format!("roadmap '{trimmed}'")));
                }
                Some(trimmed)
            }
        }
        None => existing.roadmap_id,
    };

    let color = match input.color {
        Some(None) => None,
        Some(Some(c)) => {
            let trimmed = c.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(normalize_curated_color(trimmed)?)
            }
        }
        None => {
            // Keep existing explicit color column from DB rather than coalesced roadmap color
            conn.query_row(
                "SELECT color FROM schedule WHERE id = ?1",
                params![schedule_id],
                |r| r.get(0),
            )?
        }
    };

    let day_of_week = match input.day_of_week {
        Some(None) => None,
        Some(Some(d)) => {
            if !(0..=6).contains(&d) {
                return Err(DbError::Validation(format!(
                    "invalid dayOfWeek '{d}' (expected 0..6 for Sun..Sat)"
                )));
            }
            Some(d)
        }
        None => existing.day_of_week,
    };

    let date = match input.date {
        Some(None) => None,
        Some(Some(d)) => {
            let trimmed = d.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(validate_date(&trimmed)?)
            }
        }
        None => existing.date,
    };

    let (final_day, final_date) = match (day_of_week, date) {
        (Some(d), None) => (Some(d), None),
        (None, Some(dt)) => (None, Some(dt)),
        (Some(_), Some(_)) => {
            return Err(DbError::Validation(
                "schedule cannot have both dayOfWeek and date".into(),
            ));
        }
        (None, None) => {
            return Err(DbError::Validation(
                "choose at least one weekday or a specific date".into(),
            ));
        }
    };

    let repeat = validate_repeat(
        input.repeat.unwrap_or(existing.repeat),
        final_date.as_deref(),
    )?;
    // Skipping only makes sense while there are other dates.
    let repeats = final_day.is_some() || repeat.is_some();
    let skipped_dates = if repeats {
        existing.skipped_dates
    } else {
        Vec::new()
    };

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE schedule
         SET roadmap_id = ?2, title = ?3, kind = ?4, day_of_week = ?5, date = ?6,
             start_time = ?7, end_time = ?8, color = ?9, updated_at = ?10,
             repeat_unit = ?11, repeat_every = ?12, repeat_until = ?13,
             skipped_dates = ?14
         WHERE id = ?1",
        params![
            schedule_id,
            roadmap_id,
            title,
            kind,
            final_day,
            final_date,
            start_time,
            end_time,
            color,
            now,
            repeat.as_ref().map(|r| &r.unit),
            repeat.as_ref().map(|r| r.every),
            repeat.as_ref().and_then(|r| r.until.as_ref()),
            skipped_dates_to_column(&skipped_dates),
        ],
    )?;

    get_schedule_by_id(conn, schedule_id)
}

/// Skips one date of a repeating routine, or puts it back.
pub fn set_schedule_skipped(
    conn: &Connection,
    schedule_id: &str,
    date: &str,
    skipped: bool,
) -> Result<ScheduleRecord, DbError> {
    let schedule = get_schedule_by_id(conn, schedule_id)?;
    let date = validate_date(date)?;
    let mut dates = schedule.skipped_dates.clone();
    dates.retain(|d| *d != date);
    if skipped {
        if schedule.date.is_some() && schedule.repeat.is_none() {
            return Err(DbError::Validation(
                "only a repeating routine can skip a date".into(),
            ));
        }
        let day = NaiveDate::parse_from_str(&date, "%Y-%m-%d").unwrap_or_default();
        if !falls_on(&schedule, day) {
            return Err(DbError::Validation(format!(
                "the routine does not fall on {date}"
            )));
        }
        dates.push(date);
        dates.sort();
    }
    conn.execute(
        "UPDATE schedule SET skipped_dates = ?2, updated_at = ?3 WHERE id = ?1",
        params![
            schedule_id,
            skipped_dates_to_column(&dates),
            now_utc_rfc3339()
        ],
    )?;
    get_schedule_by_id(conn, schedule_id)
}

/// Reads the `skipped_dates` column.
pub(super) fn skipped_dates_from_column(raw: &str) -> Vec<String> {
    serde_json::from_str(raw).unwrap_or_default()
}

/// The value of the `skipped_dates` column.
pub(super) fn skipped_dates_to_column(dates: &[String]) -> String {
    serde_json::json!(dates).to_string()
}

/// Deletes a manual schedule entry (and cascades its completion rows).
pub fn delete_schedule(conn: &Connection, schedule_id: &str) -> Result<(), DbError> {
    let deleted = conn.execute("DELETE FROM schedule WHERE id = ?1", params![schedule_id])?;
    if deleted == 0 {
        return Err(DbError::NotFound(format!("schedule '{schedule_id}'")));
    }
    Ok(())
}

/// Bulk-deletes manual schedule entries and one-off tasks in a single transaction.
pub fn bulk_delete_timetable_items(
    conn: &mut Connection,
    schedule_ids: &[String],
    one_off_ids: &[String],
) -> Result<usize, DbError> {
    if schedule_ids.is_empty() && one_off_ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let mut deleted = 0usize;
    for id in schedule_ids {
        deleted += tx.execute("DELETE FROM schedule WHERE id = ?1", params![id])?;
    }
    for id in one_off_ids {
        deleted += tx.execute("DELETE FROM one_off_task WHERE id = ?1", params![id])?;
    }
    tx.commit()?;
    Ok(deleted)
}

/// Lists all saved `.ics` calendar sources with cached event counts.
pub fn list_calendar_sources(conn: &Connection) -> Result<Vec<CalendarSourceRecord>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT cs.id, cs.name, cs.source_kind, cs.ical_url, cs.color, cs.active,
                cs.last_synced_at, COUNT(ce.id) AS event_count, cs.created_at, cs.updated_at
         FROM calendar_source cs
         LEFT JOIN calendar_event ce ON ce.calendar_source_id = cs.id
         GROUP BY cs.id
         ORDER BY cs.created_at DESC, cs.id ASC",
    )?;
    let rows = stmt
        .query_map([], map_calendar_source_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Validates and stores a new `.ics` calendar source (`file` or fetched `url`)
/// along with its base `VEVENT` rows in SQLite.
pub fn save_ics_source(
    conn: &Connection,
    name: &str,
    source_kind: &str,
    ical_url: Option<&str>,
    raw_ics: &str,
    color: Option<&str>,
    now_utc: DateTime<Utc>,
) -> Result<CalendarSourceRecord, DbError> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(DbError::Validation(
            "calendar source name cannot be empty".into(),
        ));
    }
    if source_kind != "url" && source_kind != "file" {
        return Err(DbError::Validation(format!(
            "unsupported calendar source kind '{source_kind}'"
        )));
    }
    let clean_url = ical_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if source_kind == "url" && clean_url.is_none() {
        return Err(DbError::Validation("calendar URL cannot be empty".into()));
    }

    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let parsed = parse_calendar(raw_ics)?;

    let normalized_color = match color {
        Some(c) if !c.trim().is_empty() => normalize_curated_color(c)?,
        _ => DEFAULT_ICS_COLOR.to_string(),
    };

    let id = new_id();
    let now = now_utc.to_rfc3339();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO calendar_source
            (id, name, source_kind, ical_url, raw_ics, color, active, last_synced_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7, ?7)",
        params![
            id,
            trimmed_name,
            source_kind,
            clean_url,
            raw_ics,
            normalized_color,
            now
        ],
    )?;
    insert_calendar_events_for_source(&tx, &id, &parsed.events, tz, &now)?;
    tx.commit()?;

    Ok(CalendarSourceRecord {
        skipped_events: parsed.skipped,
        ..get_calendar_source_by_id(conn, &id)?
    })
}

/// Replaces cached `raw_ics` and synced base `calendar_event` rows for an existing source.
pub fn update_ics_source_raw(
    conn: &Connection,
    source_id: &str,
    raw_ics: &str,
    now_utc: DateTime<Utc>,
) -> Result<CalendarSourceRecord, DbError> {
    let existing = get_calendar_source_by_id(conn, source_id)?;
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let parsed = parse_calendar(raw_ics)?;
    let now = now_utc.to_rfc3339();

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE calendar_source
         SET raw_ics = ?2, last_synced_at = ?3, updated_at = ?3
         WHERE id = ?1",
        params![existing.id, raw_ics, now],
    )?;
    tx.execute(
        "DELETE FROM calendar_event WHERE calendar_source_id = ?1",
        params![existing.id],
    )?;
    insert_calendar_events_for_source(&tx, &existing.id, &parsed.events, tz, &now)?;
    tx.commit()?;

    Ok(CalendarSourceRecord {
        skipped_events: parsed.skipped,
        ..get_calendar_source_by_id(conn, source_id)?
    })
}

/// Returns the configured subscription URL for a `url` calendar source.
pub fn get_calendar_source_url(conn: &Connection, source_id: &str) -> Result<String, DbError> {
    let (source_kind, ical_url): (String, Option<String>) = conn
        .query_row(
            "SELECT source_kind, ical_url FROM calendar_source WHERE id = ?1",
            params![source_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("calendar_source '{source_id}'")))?;

    if source_kind != "url" {
        return Err(DbError::Validation(
            "only URL-subscribed calendars can be refreshed from the network".into(),
        ));
    }

    ical_url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DbError::Validation("calendar source has no saved URL".into()))
}

/// Updates metadata (name, color, URL, active) on an `.ics` calendar source.
pub fn update_calendar_source(
    conn: &Connection,
    source_id: &str,
    input: UpdateCalendarSourceInput,
) -> Result<CalendarSourceRecord, DbError> {
    let existing = get_calendar_source_by_id(conn, source_id)?;
    let name = match input.name {
        Some(n) => {
            let trimmed = n.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation(
                    "calendar source name cannot be empty".into(),
                ));
            }
            trimmed
        }
        None => existing.name,
    };

    let color = match input.color {
        Some(ref c) if !c.trim().is_empty() => normalize_curated_color(c)?,
        _ => existing.color,
    };

    let active = input.active.unwrap_or(existing.active);
    let ical_url = match input.ical_url {
        Some(u) => {
            if existing.source_kind != "url" {
                return Err(DbError::Validation(
                    "only URL-subscribed calendars can change URL".into(),
                ));
            }
            let trimmed = u.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("calendar URL cannot be empty".into()));
            }
            Some(trimmed)
        }
        None => existing.ical_url,
    };

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE calendar_source
         SET name = ?2, ical_url = ?3, color = ?4, active = ?5, updated_at = ?6
         WHERE id = ?1",
        params![
            source_id,
            name,
            ical_url,
            color,
            to_sqlite_bool(active),
            now
        ],
    )?;

    get_calendar_source_by_id(conn, source_id)
}

/// Enables or disables a saved `.ics` calendar source in the timetable view.
pub fn toggle_calendar_source(
    conn: &Connection,
    source_id: &str,
    active: bool,
) -> Result<CalendarSourceRecord, DbError> {
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE calendar_source SET active = ?2, updated_at = ?3 WHERE id = ?1",
        params![source_id, to_sqlite_bool(active), now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("calendar_source '{source_id}'")));
    }
    get_calendar_source_by_id(conn, source_id)
}

/// Deletes a saved `.ics` calendar source and cascades its `calendar_event` rows.
pub fn delete_calendar_source(conn: &Connection, source_id: &str) -> Result<(), DbError> {
    let deleted = conn.execute(
        "DELETE FROM calendar_source WHERE id = ?1",
        params![source_id],
    )?;
    if deleted == 0 {
        return Err(DbError::NotFound(format!("calendar_source '{source_id}'")));
    }
    Ok(())
}

type ParsedFeeds = HashMap<String, Arc<Vec<ParsedIcsEvent>>>;

/// Parses each feed, reusing the result while its text is unchanged. Reminders and Today ask
/// for the same feeds every few seconds. A feed that cannot be read gives no events.
fn parsed_feeds(raw_feeds: Vec<String>) -> Vec<Arc<Vec<ParsedIcsEvent>>> {
    static CACHE: Mutex<Option<ParsedFeeds>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(PoisonError::into_inner);
    let mut previous = cache.take().unwrap_or_default();
    let mut current = ParsedFeeds::new();
    let mut parsed = Vec::with_capacity(raw_feeds.len());
    for raw in raw_feeds {
        let events = current
            .get(&raw)
            .cloned()
            .or_else(|| previous.remove(&raw))
            .unwrap_or_else(|| {
                Arc::new(parse_calendar(&raw).map_or_else(
                    |err| {
                        tauri_plugin_log::log::warn!("Skipped an unreadable .ics feed: {err}");
                        Vec::new()
                    },
                    |calendar| calendar.events,
                ))
            });
        parsed.push(Arc::clone(&events));
        current.insert(raw, events);
    }
    *cache = Some(current);
    parsed
}

/// Expands active `.ics` calendar sources across `[start_date, end_date]` in `tz`,
/// grouped by `YYYY-MM-DD` local date.
pub(crate) fn expand_active_ics_for_range(
    conn: &Connection,
    start_date: NaiveDate,
    end_date: NaiveDate,
    tz: Tz,
) -> Result<BTreeMap<String, Vec<TimetableIcsItem>>, DbError> {
    let mut active_ics_stmt = conn.prepare(
        "SELECT id, name, color, raw_ics
         FROM calendar_source
         WHERE active = 1 AND raw_ics IS NOT NULL
         ORDER BY created_at DESC, id ASC",
    )?;
    let active_sources = active_ics_stmt
        .query_map([], |row| {
            Ok((
                (
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ),
                row.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut ics_by_date: BTreeMap<String, Vec<TimetableIcsItem>> = BTreeMap::new();
    let (sources, raw_feeds): (Vec<_>, Vec<_>) = active_sources.into_iter().unzip();
    for ((source_id, source_name, color), events) in
        sources.into_iter().zip(parsed_feeds(raw_feeds))
    {
        for ev in expand_events_for_range(&events, start_date, end_date, tz) {
            let date = ev.local_date.clone();
            ics_by_date
                .entry(date.clone())
                .or_default()
                .push(TimetableIcsItem {
                    id: format!("{source_id}:{}", ev.id),
                    uid: ev.uid,
                    source_id: source_id.clone(),
                    source_name: source_name.clone(),
                    color: color.clone(),
                    title: ev.title,
                    description: ev.description,
                    location: ev.location,
                    is_all_day: ev.is_all_day,
                    start_time: ev.start_time,
                    end_time: ev.end_time,
                    date,
                    is_continuation: ev.is_continuation,
                });
        }
    }
    Ok(ics_by_date)
}

/// Builds the rolling 7-day Today-first timetable view (`today + week_offset * 7 .. +6d`)
/// resolved in `settings.timezone`, merging manual schedules, one-off tasks, and active `.ics` feeds.
pub fn get_timetable_week(
    conn: &Connection,
    now_utc: DateTime<Utc>,
    week_offset: i64,
) -> Result<TimetableWeekView, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let clamped_offset = week_offset.clamp(-52, 52);
    let today = now_utc.with_timezone(&tz).date_naive();
    let start_date = today + Duration::days(clamped_offset * 7);
    let end_date = start_date + Duration::days(6);
    let start_str = start_date.format("%Y-%m-%d").to_string();
    let end_str = end_date.format("%Y-%m-%d").to_string();

    let range_label = if clamped_offset == 0 {
        let start_wd = WEEKDAY_LABELS[start_date.weekday().num_days_from_sunday() as usize];
        let end_wd = WEEKDAY_LABELS[end_date.weekday().num_days_from_sunday() as usize];
        format!("Today first · {start_wd} – {end_wd}")
    } else {
        format!(
            "{} – {}",
            start_date.format("%b %-d"),
            end_date.format("%b %-d")
        )
    };

    // Load completions within the visible 7-day range.
    let mut comp_stmt = conn.prepare(
        "SELECT schedule_id, date
         FROM schedule_completion
         WHERE date >= ?1 AND date <= ?2",
    )?;
    let completions: HashSet<(String, String)> = comp_stmt
        .query_map(params![start_str, end_str], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<HashSet<_>, _>>()?;

    let schedules = list_schedules(conn)?;

    // Load one-off tasks within the visible 7-day range.
    let mut one_off_stmt = conn.prepare(
        "SELECT id, title, date, time, completed_at
         FROM one_off_task
         WHERE date >= ?1 AND date <= ?2
         ORDER BY CASE WHEN time IS NULL THEN 1 ELSE 0 END, time ASC, created_at ASC",
    )?;
    let one_offs = one_off_stmt
        .query_map(params![start_str, end_str], |row| {
            let completed_at: Option<String> = row.get(4)?;
            Ok(NextUpOneOffItem {
                id: row.get(0)?,
                title: row.get(1)?,
                date: row.get(2)?,
                time: row.get(3)?,
                done: completed_at.is_some(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut one_offs_by_date: BTreeMap<String, Vec<NextUpOneOffItem>> = BTreeMap::new();
    for item in one_offs {
        one_offs_by_date
            .entry(item.date.clone())
            .or_default()
            .push(item);
    }

    // Expand active .ics sources across the requested 7-day range in user's timezone.
    let mut ics_by_date = expand_active_ics_for_range(conn, start_date, end_date, tz)?;

    let mut days = Vec::with_capacity(7);
    for day_offset in 0..7_i64 {
        let day = start_date + Duration::days(day_offset);
        let date_str = day.format("%Y-%m-%d").to_string();
        let weekday_idx = i64::from(day.weekday().num_days_from_sunday());
        let weekday_label = WEEKDAY_LABELS[weekday_idx as usize].to_string();

        let mut entries: Vec<TimetableDayEntry> = Vec::new();

        for sc in &schedules {
            if falls_on(sc, day) {
                let done = completions.contains(&(sc.id.clone(), date_str.clone()));
                entries.push(TimetableDayEntry::Schedule(NextUpScheduleItem {
                    skipped: is_skipped(sc, day),
                    ..schedule_item(sc, date_str.clone(), done)
                }));
            }
        }

        if let Some(day_one_offs) = one_offs_by_date.remove(&date_str) {
            for item in day_one_offs {
                entries.push(TimetableDayEntry::OneOff(item));
            }
        }

        if let Some(day_ics) = ics_by_date.remove(&date_str) {
            for item in day_ics {
                entries.push(TimetableDayEntry::Ics(item));
            }
        }

        entries.sort_by_key(entry_sort_key);

        days.push(TimetableDayColumn {
            date: date_str,
            weekday_index: weekday_idx,
            weekday_label,
            day_number_label: day.format("%-d").to_string(),
            month_label: day.format("%b").to_string(),
            is_today: day == today,
            entries,
        });
    }

    let sources = list_calendar_sources(conn)?;

    Ok(TimetableWeekView {
        week_offset: clamped_offset,
        today_date: today.format("%Y-%m-%d").to_string(),
        range_label,
        timezone: settings.timezone,
        time_format: settings.time_format,
        days,
        sources,
    })
}

fn entry_sort_key(entry: &TimetableDayEntry) -> (String, u8, String) {
    match entry {
        TimetableDayEntry::Ics(ev) => {
            let order = if ev.is_all_day { 0 } else { 2 };
            (ev.start_time.clone(), order, ev.title.clone())
        }
        TimetableDayEntry::Schedule(sc) => (sc.start_time.clone(), 1, sc.title.clone()),
        TimetableDayEntry::OneOff(o) => (
            o.time.clone().unwrap_or_else(|| "23:59".to_string()),
            3,
            o.title.clone(),
        ),
    }
}

pub(crate) fn insert_calendar_events_for_source(
    tx: &Connection,
    source_id: &str,
    parsed: &[ParsedIcsEvent],
    tz: Tz,
    now: &str,
) -> Result<(), DbError> {
    for ev in parsed {
        if ev.cancelled {
            continue;
        }
        let (start_at, end_at) = base_event_utc_bounds(ev, tz);
        tx.execute(
            "INSERT INTO calendar_event
                (id, calendar_source_id, uid, title, description, location,
                 start_at, end_at, is_all_day, recurrence, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
            params![
                new_id(),
                source_id,
                ev.uid,
                ev.title,
                ev.description,
                ev.location,
                start_at,
                end_at,
                to_sqlite_bool(ev.is_all_day),
                ev.rrule,
                now
            ],
        )?;
    }
    Ok(())
}

fn get_schedule_by_id(conn: &Connection, id: &str) -> Result<ScheduleRecord, DbError> {
    conn.query_row(
        "SELECT sc.id, sc.roadmap_id, r.name, sc.title, sc.kind, sc.day_of_week,
                sc.date, sc.start_time, sc.end_time, COALESCE(sc.color, r.color),
                sc.created_at, sc.updated_at, sc.repeat_unit, sc.repeat_every, sc.repeat_until,
                sc.skipped_dates
         FROM schedule sc
         LEFT JOIN roadmap r ON r.id = sc.roadmap_id
         WHERE sc.id = ?1",
        params![id],
        map_schedule_row,
    )
    .optional()?
    .ok_or_else(|| DbError::NotFound(format!("schedule '{id}'")))
}

fn get_calendar_source_by_id(conn: &Connection, id: &str) -> Result<CalendarSourceRecord, DbError> {
    conn.query_row(
        "SELECT cs.id, cs.name, cs.source_kind, cs.ical_url, cs.color, cs.active,
                cs.last_synced_at, COUNT(ce.id) AS event_count, cs.created_at, cs.updated_at
         FROM calendar_source cs
         LEFT JOIN calendar_event ce ON ce.calendar_source_id = cs.id
         WHERE cs.id = ?1
         GROUP BY cs.id",
        params![id],
        map_calendar_source_row,
    )
    .optional()?
    .ok_or_else(|| DbError::NotFound(format!("calendar_source '{id}'")))
}

fn map_schedule_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ScheduleRecord> {
    Ok(ScheduleRecord {
        id: row.get(0)?,
        roadmap_id: row.get(1)?,
        roadmap_name: row.get(2)?,
        title: row.get(3)?,
        kind: row.get(4)?,
        day_of_week: row.get(5)?,
        date: row.get(6)?,
        repeat: ScheduleRepeat::from_columns(row.get(12)?, row.get(13)?, row.get(14)?),
        skipped_dates: skipped_dates_from_column(&row.get::<_, String>(15)?),
        start_time: row.get(7)?,
        end_time: row.get(8)?,
        color: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
    })
}

fn map_calendar_source_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CalendarSourceRecord> {
    Ok(CalendarSourceRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        source_kind: row.get(2)?,
        ical_url: row.get(3)?,
        color: row.get(4)?,
        active: super::from_sqlite_bool(row.get::<_, i64>(5)?),
        last_synced_at: row.get(6)?,
        event_count: row.get(7)?,
        skipped_events: 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn validate_kind(raw: &str) -> Result<&'static str, DbError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "class" => Ok("class"),
        "study" => Ok("study"),
        "task" => Ok("task"),
        "event" => Ok("event"),
        "work" => Ok("work"),
        other => Err(DbError::Validation(format!(
            "invalid schedule kind '{other}' (expected class, study, task, event, or work)"
        ))),
    }
}

fn validate_hhmm(raw: &str, field_name: &str) -> Result<String, DbError> {
    let trimmed = raw.trim();
    if trimmed.len() != 5 {
        return Err(DbError::Validation(format!(
            "invalid {field_name} '{trimmed}' (expected HH:MM)"
        )));
    }
    let parsed = NaiveTime::parse_from_str(trimmed, "%H:%M").map_err(|_| {
        DbError::Validation(format!("invalid {field_name} '{trimmed}' (expected HH:MM)"))
    })?;
    Ok(parsed.format("%H:%M").to_string())
}

fn normalize_optional_id(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let t = s.trim();
        if t.is_empty() {
            None
        } else {
            Some(t.to_string())
        }
    })
}
