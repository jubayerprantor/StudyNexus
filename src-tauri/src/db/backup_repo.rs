//! Portable JSON backup export/import, legacy v3.0 JSON importer, and Markdown roadmap export.
//!
//! Intentionally imports zero Tauri types so all backup/restore logic is directly
//! testable against in-memory SQLite databases.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, ToSql};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use studynexus_core::parser::{escape_table_cell, escape_topic_cell};
use studynexus_core::streak::{local_date_in_tz, parse_timezone};

use crate::desktop::BackupCustomTheme;

use super::models::{
    deserialize_double_option, RoadmapDetail, RoadmapListFilter, ScheduleRepeat, SessionRecord,
    SettingsRecord, StreakPolicyRecord, SubjectRecord,
};
use super::roadmap_repo::{get_roadmap, list_roadmaps};
use super::settings_repo::{get_settings, list_streak_policy_records};
use super::timetable_repo::{skipped_dates_from_column, skipped_dates_to_column};
use super::{
    from_sqlite_bool, new_id, normalize_curated_color, now_utc_rfc3339, to_sqlite_bool,
    validate_timer_style, DbError, CURATED_ROADMAP_COLORS, DEFAULT_ROADMAP_COLOR,
};

pub const DESKTOP_BACKUP_VERSION: &str = "studynexus-desktop-1.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportMode {
    Merge,
    Replace,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreCounts {
    pub roadmaps: usize,
    pub topics: usize,
    pub sessions: usize,
    pub schedules: usize,
    pub one_off_tasks: usize,
    pub custom_themes: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreDiffPreview {
    pub snapshot_name: Option<String>,
    pub format: String,
    pub local: RestoreCounts,
    pub snapshot: RestoreCounts,
    pub warns_fewer_data: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupImportSummary {
    pub format: String,
    pub mode: String,
    pub subjects_imported: usize,
    pub roadmaps_imported: usize,
    pub milestones_imported: usize,
    pub topics_imported: usize,
    pub sessions_imported: usize,
    pub schedules_imported: usize,
    pub one_off_tasks_imported: usize,
    pub calendar_sources_imported: usize,
    /// Existing rows replaced by a newer copy from the backup (`Merge` only).
    #[serde(default)]
    pub rows_updated: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopBackup {
    version: String,
    exported_at: String,
    settings: SettingsRecord,
    subjects: Vec<SubjectRecord>,
    roadmaps: Vec<RoadmapDetail>,
    sessions: Vec<SessionRecord>,
    schedules: Vec<BackupSchedule>,
    schedule_completions: Vec<BackupScheduleCompletion>,
    one_off_tasks: Vec<BackupOneOffTask>,
    calendar_sources: Vec<BackupCalendarSource>,
    freeze_events: Vec<BackupFreezeEvent>,
    #[serde(default)]
    streak_policy_history: Vec<StreakPolicyRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    custom_themes: Option<Vec<BackupCustomTheme>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    active_theme: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupSchedule {
    id: String,
    roadmap_id: Option<String>,
    title: String,
    kind: String,
    day_of_week: Option<i64>,
    date: Option<String>,
    /// Always written, so that a missing key means the app that wrote it cannot store a repeat.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    repeat: Option<Option<ScheduleRepeat>>,
    /// Always written too, for the same reason.
    #[serde(default)]
    skipped_dates: Option<Vec<String>>,
    start_time: String,
    end_time: String,
    color: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupScheduleCompletion {
    id: String,
    schedule_id: String,
    date: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupOneOffTask {
    id: String,
    title: String,
    date: String,
    time: Option<String>,
    completed_at: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupCalendarSource {
    id: String,
    name: String,
    source_kind: String,
    ical_url: Option<String>,
    raw_ics: Option<String>,
    color: String,
    active: bool,
    last_synced_at: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupFreezeEvent {
    id: String,
    used_for_date: String,
    freezes_used: i64,
    created_at: String,
    updated_at: String,
}

/// Exports the full local SQLite database into a portable JSON string.
pub fn export_backup_json(conn: &Connection, now_utc: DateTime<Utc>) -> Result<String, DbError> {
    export_backup_json_with_themes(conn, now_utc, None, None)
}

/// Exports the SQLite database plus optional custom `.sntheme` packs and `active_theme`.
pub fn export_backup_json_with_themes(
    conn: &Connection,
    now_utc: DateTime<Utc>,
    custom_themes: Option<Vec<BackupCustomTheme>>,
    active_theme: Option<String>,
) -> Result<String, DbError> {
    let tx = conn.unchecked_transaction()?;
    let conn: &Connection = &tx;
    let settings = get_settings(conn)?;

    let mut subj_stmt = conn.prepare(
        "SELECT id, name, color, icon, created_at, updated_at FROM subject ORDER BY created_at ASC",
    )?;
    let subjects = subj_stmt
        .query_map([], |r| {
            Ok(SubjectRecord {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                icon: r.get(3)?,
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let summaries = list_roadmaps(conn, RoadmapListFilter::All)?;
    let mut roadmaps = Vec::with_capacity(summaries.len());
    for s in summaries {
        roadmaps.push(get_roadmap(conn, &s.id)?);
    }

    let mut sess_stmt = conn.prepare(
        "SELECT id, roadmap_id, subject_id, topic_id, title, mode, duration_minutes,
                interruptions, notes, local_date, created_at, updated_at
         FROM session
         ORDER BY created_at ASC",
    )?;
    let sessions = sess_stmt
        .query_map([], |r| {
            Ok(SessionRecord {
                id: r.get(0)?,
                roadmap_id: r.get(1)?,
                subject_id: r.get(2)?,
                topic_id: r.get(3)?,
                title: r.get(4)?,
                mode: r.get(5)?,
                duration_minutes: r.get(6)?,
                interruptions: r.get(7)?,
                notes: r.get(8)?,
                local_date: r.get(9)?,
                created_at: r.get(10)?,
                updated_at: r.get(11)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut sc_stmt = conn.prepare(
        "SELECT id, roadmap_id, title, kind, day_of_week, date, start_time, end_time,
                color, created_at, updated_at, repeat_unit, repeat_every, repeat_until,
                skipped_dates
         FROM schedule
         ORDER BY created_at ASC",
    )?;
    let schedules = sc_stmt
        .query_map([], |r| {
            Ok(BackupSchedule {
                id: r.get(0)?,
                roadmap_id: r.get(1)?,
                title: r.get(2)?,
                kind: r.get(3)?,
                day_of_week: r.get(4)?,
                date: r.get(5)?,
                repeat: Some(ScheduleRepeat::from_columns(
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                )),
                skipped_dates: Some(skipped_dates_from_column(&r.get::<_, String>(14)?)),
                start_time: r.get(6)?,
                end_time: r.get(7)?,
                color: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut comp_stmt = conn
        .prepare("SELECT id, schedule_id, date, created_at, updated_at FROM schedule_completion")?;
    let schedule_completions = comp_stmt
        .query_map([], |r| {
            Ok(BackupScheduleCompletion {
                id: r.get(0)?,
                schedule_id: r.get(1)?,
                date: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut one_off_stmt = conn.prepare(
        "SELECT id, title, date, time, completed_at, created_at, updated_at
         FROM one_off_task
         ORDER BY created_at ASC",
    )?;
    let one_off_tasks = one_off_stmt
        .query_map([], |r| {
            Ok(BackupOneOffTask {
                id: r.get(0)?,
                title: r.get(1)?,
                date: r.get(2)?,
                time: r.get(3)?,
                completed_at: r.get(4)?,
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut cal_stmt = conn.prepare(
        "SELECT id, name, source_kind, ical_url, raw_ics, color, active,
                last_synced_at, created_at, updated_at
         FROM calendar_source
         ORDER BY created_at ASC",
    )?;
    let calendar_sources = cal_stmt
        .query_map([], |r| {
            Ok(BackupCalendarSource {
                id: r.get(0)?,
                name: r.get(1)?,
                source_kind: r.get(2)?,
                ical_url: r.get(3)?,
                raw_ics: r.get(4)?,
                color: r.get(5)?,
                active: from_sqlite_bool(r.get::<_, i64>(6)?),
                last_synced_at: r.get(7)?,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut frz_stmt = conn.prepare(
        "SELECT id, used_for_date, freezes_used, created_at, updated_at
         FROM freeze_event
         ORDER BY used_for_date ASC",
    )?;
    let freeze_events = frz_stmt
        .query_map([], |r| {
            Ok(BackupFreezeEvent {
                id: r.get(0)?,
                used_for_date: r.get(1)?,
                freezes_used: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let streak_policy_history = list_streak_policy_records(conn)?;

    let backup = DesktopBackup {
        version: DESKTOP_BACKUP_VERSION.to_string(),
        exported_at: now_utc.to_rfc3339(),
        settings,
        subjects,
        roadmaps,
        sessions,
        schedules,
        schedule_completions,
        one_off_tasks,
        calendar_sources,
        freeze_events,
        streak_policy_history,
        custom_themes,
        active_theme,
    };

    serde_json::to_string_pretty(&backup)
        .map_err(|e| DbError::Validation(format!("failed serializing backup: {e}")))
}

/// Extracts optional `custom_themes` and `active_theme` from a backup JSON string.
pub fn extract_backup_themes(raw_json: &str) -> (Option<Vec<BackupCustomTheme>>, Option<String>) {
    let Ok(parsed) = serde_json::from_str::<DesktopBackup>(raw_json) else {
        return (None, None);
    };
    (parsed.custom_themes, parsed.active_theme)
}

/// Imports either a StudyNexus Desktop backup (`studynexus-desktop-1.0`) or a legacy
/// StudyNexus Web v3.0 JSON export (`version: "3.0"`).
pub fn import_backup_json(
    conn: &mut Connection,
    raw_json: &str,
    mode: ImportMode,
    now_utc: DateTime<Utc>,
) -> Result<BackupImportSummary, DbError> {
    import_backup_json_guarded(conn, raw_json, mode, now_utc, &mut || Ok(()))
}

/// Same as [`import_backup_json`], but runs `before_commit` once the whole import has succeeded
/// and before it becomes permanent. An error from `before_commit` rolls the import back.
pub fn import_backup_json_guarded(
    conn: &mut Connection,
    raw_json: &str,
    mode: ImportMode,
    now_utc: DateTime<Utc>,
    before_commit: &mut dyn FnMut() -> Result<(), DbError>,
) -> Result<BackupImportSummary, DbError> {
    let val: Value = serde_json::from_str(raw_json)
        .map_err(|e| DbError::Validation(format!("invalid JSON backup: {e}")))?;

    let version = val
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or_default();

    if version == DESKTOP_BACKUP_VERSION {
        let parsed: DesktopBackup = serde_json::from_value(val)
            .map_err(|e| DbError::Validation(format!("invalid desktop backup schema: {e}")))?;
        import_desktop_backup(conn, parsed, mode, before_commit)
    } else if version == "3.0" || val.get("data").and_then(|d| d.get("trackers")).is_some() {
        import_legacy_v3_backup(conn, &val, mode, now_utc, before_commit)
    } else {
        Err(DbError::Validation(
            "unrecognized backup format (expected studynexus-desktop-1.0 or legacy v3.0)".into(),
        ))
    }
}

/// Exports a single roadmap's milestones and topics as a Markdown table compatible
/// with `parse_markdown_table`. Without `with_progress` every topic is left unticked.
pub fn export_roadmap_markdown(
    conn: &Connection,
    roadmap_id: &str,
    with_progress: bool,
) -> Result<String, DbError> {
    let detail = get_roadmap(conn, roadmap_id)?;
    let mut out = format!("# {}\n\n", detail.roadmap.name);
    if let Some(ref desc) = detail.roadmap.description {
        if !desc.trim().is_empty() {
            out.push_str(desc.trim());
            out.push_str("\n\n");
        }
    }
    out.push_str("| Day | Milestone | Objective | Topics | Duration |\n");
    out.push_str("| --- | --- | --- | --- | --- |\n");

    for ms in &detail.milestones {
        let topics_cell = if ms.topics.is_empty() {
            String::new()
        } else {
            ms.topics
                .iter()
                .map(|t| {
                    let prefix = if t.done && with_progress {
                        "[x]"
                    } else {
                        "[ ]"
                    };
                    format!("{prefix} {}", escape_topic_cell(&t.title))
                })
                .collect::<Vec<_>>()
                .join("; ")
        };
        out.push_str(&format!(
            "| {} | {} | {} | {} | {} |\n",
            ms.day_number,
            escape_table_cell(&ms.title),
            escape_table_cell(ms.objective.as_deref().unwrap_or("")),
            topics_cell,
            ms.duration_days,
        ));
    }

    Ok(out)
}

fn wipe_user_tables(tx: &Connection) -> Result<(), DbError> {
    tx.execute_batch(
        "DELETE FROM timer_checkpoint;
         DELETE FROM schedule_completion;
         DELETE FROM schedule;
         DELETE FROM one_off_task;
         DELETE FROM calendar_event;
         DELETE FROM calendar_source;
         DELETE FROM session;
         DELETE FROM freeze_event;
         DELETE FROM streak_policy_history;
         DELETE FROM resource;
         DELETE FROM topic;
         DELETE FROM milestone;
         DELETE FROM roadmap;
         DELETE FROM subject;",
    )?;
    Ok(())
}

/// Wipes all user study data, schedules, roadmaps, sessions, and streak policy history,
/// resetting `settings` columns to clean defaults (zero schema changes).
pub fn clear_all_local_data(conn: &mut Connection, now_utc: DateTime<Utc>) -> Result<(), DbError> {
    let now = now_utc.to_rfc3339();
    let tx = conn.transaction()?;
    wipe_user_tables(&tx)?;
    tx.execute(
        "UPDATE settings
         SET name = NULL,
             nickname = NULL,
             avatar_path = NULL,
             time_format = '12h',
             default_timer_style = 'focus',
             focus_duration_mins = 25,
             break_duration_mins = 5,
             strict_focus = 0,
             timer_increment_mins = 10,
             auto_consume_freeze = 1,
             auto_start_pomodoro = 0,
             show_quote = 1,
             custom_quote_text = NULL,
             custom_quote_author = NULL,
             dashboard_metric = 'topics',
             daily_goal_minutes = 60,
             yearly_goal_hours = 500,
             completed_task_retention = 'next_day',
             updated_at = ?1",
        params![now],
    )?;
    tx.commit()?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RowChange {
    Added,
    Updated,
    Unchanged,
}

impl RowChange {
    fn count(self, added: &mut usize, updated: &mut usize) {
        match self {
            RowChange::Added => *added += 1,
            RowChange::Updated => *updated += 1,
            RowChange::Unchanged => {}
        }
    }
}

/// Inserts a backup row, or overwrites the local row with the same ID when the backup copy has a
/// later `updated_at`. Ties keep the local row. `columns` must start with `id`.
///
/// Existing rows are changed with `UPDATE`, never `INSERT OR REPLACE`, because replacing a parent
/// row would delete or unlink its children.
fn upsert_if_newer(
    tx: &Connection,
    table: &str,
    columns: &[&str],
    values: &[&dyn ToSql],
    incoming_updated_at: &str,
) -> Result<RowChange, DbError> {
    debug_assert_eq!(columns.first(), Some(&"id"));
    debug_assert_eq!(columns.len(), values.len());
    let local_updated_at: Option<String> = tx
        .prepare_cached(&format!("SELECT updated_at FROM {table} WHERE id = ?1"))?
        .query_row(&values[..1], |r| r.get(0))
        .optional()?;

    let (sql, applied) = match local_updated_at {
        None => {
            let slots: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
            (
                format!(
                    "INSERT OR IGNORE INTO {table} ({}) VALUES ({})",
                    columns.join(", "),
                    slots.join(", ")
                ),
                RowChange::Added,
            )
        }
        Some(local) if is_later(incoming_updated_at, &local) => {
            let sets: Vec<String> = columns
                .iter()
                .enumerate()
                .skip(1)
                .map(|(i, col)| format!("{col} = ?{}", i + 1))
                .collect();
            (
                format!(
                    "UPDATE OR IGNORE {table} SET {} WHERE id = ?1",
                    sets.join(", ")
                ),
                RowChange::Updated,
            )
        }
        Some(_) => return Ok(RowChange::Unchanged),
    };
    let changed = tx.prepare_cached(&sql)?.execute(values)?;
    Ok(if changed > 0 {
        applied
    } else {
        RowChange::Unchanged
    })
}

/// The repeat of the local copy of `incoming`, if it still starts on the same date.
fn local_repeat(
    tx: &Connection,
    incoming: &BackupSchedule,
) -> Result<Option<ScheduleRepeat>, DbError> {
    Ok(tx
        .query_row(
            "SELECT repeat_unit, repeat_every, repeat_until FROM schedule
             WHERE id = ?1 AND date = ?2",
            params![incoming.id, incoming.date],
            |r| {
                Ok(ScheduleRepeat::from_columns(
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                ))
            },
        )
        .optional()?
        .flatten())
}

/// The dates the local copy of routine `id` skips.
fn local_skipped_dates(tx: &Connection, id: &str) -> Result<Vec<String>, DbError> {
    let raw: Option<String> = tx
        .query_row(
            "SELECT skipped_dates FROM schedule WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.map_or_else(Vec::new, |raw| skipped_dates_from_column(&raw)))
}

/// Compares RFC 3339 instants, since devices may write the same time as `Z` or `+00:00`.
fn is_later(incoming: &str, local: &str) -> bool {
    match (
        DateTime::parse_from_rfc3339(incoming),
        DateTime::parse_from_rfc3339(local),
    ) {
        (Ok(incoming), Ok(local)) => incoming > local,
        (Ok(_), Err(_)) => true,
        (Err(_), _) => false,
    }
}

/// Derives a milestone's status from its topics after a merge. Leaves `updated_at` alone: a merge
/// is not an edit, and a fresh timestamp would beat real edits in later merges.
fn refresh_merged_milestone_status(tx: &Connection, milestone_id: &str) -> Result<(), DbError> {
    tx.execute(
        "WITH stats AS (
             SELECT COUNT(*) AS total,
                    COALESCE(SUM(done), 0) AS done,
                    MAX(COALESCE(completed_at, updated_at)) AS last_done
             FROM topic WHERE milestone_id = ?1
         ), next AS (
             SELECT CASE
                        WHEN done = total THEN 'completed'
                        WHEN done > 0 THEN 'partial'
                        WHEN (SELECT status FROM milestone WHERE id = ?1) = 'missed' THEN 'missed'
                        ELSE 'pending'
                    END AS status,
                    last_done
             FROM stats
         )
         UPDATE milestone
         SET status = (SELECT status FROM next),
             completed_at = CASE
                 WHEN (SELECT status FROM next) = 'completed'
                     THEN COALESCE(completed_at, (SELECT last_done FROM next))
                 ELSE NULL
             END
         WHERE id = ?1 AND (SELECT total FROM stats) > 0",
        params![milestone_id],
    )?;
    Ok(())
}

fn import_desktop_backup(
    conn: &mut Connection,
    backup: DesktopBackup,
    mode: ImportMode,
    before_commit: &mut dyn FnMut() -> Result<(), DbError>,
) -> Result<BackupImportSummary, DbError> {
    let tx = conn.transaction()?;
    if mode == ImportMode::Replace {
        wipe_user_tables(&tx)?;
        let s = &backup.settings;
        let _ = parse_timezone(&s.timezone)?;
        let retention = match s.completed_task_retention.as_str() {
            "next_day" | "after_7_days" | "never" => s.completed_task_retention.as_str(),
            _ => "next_day",
        };
        tx.execute(
            "UPDATE settings
             SET name = ?1, nickname = ?2, avatar_path = ?3, timezone = ?4, time_format = ?5,
                 default_timer_style = ?6, focus_duration_mins = ?7, break_duration_mins = ?8,
                 strict_focus = ?9, timer_increment_mins = ?10, auto_consume_freeze = ?11,
                 auto_start_pomodoro = ?12, show_quote = ?13, custom_quote_text = ?14,
                 custom_quote_author = ?15, dashboard_metric = ?16, daily_goal_minutes = ?17,
                 yearly_goal_hours = ?18, completed_task_retention = ?19, updated_at = ?20",
            params![
                s.name,
                s.nickname,
                s.avatar_path,
                s.timezone,
                s.time_format,
                s.default_timer_style,
                s.focus_duration_mins,
                s.break_duration_mins,
                to_sqlite_bool(s.strict_focus),
                s.timer_increment_mins,
                to_sqlite_bool(s.auto_consume_freeze),
                to_sqlite_bool(s.auto_start_pomodoro),
                to_sqlite_bool(s.show_quote),
                s.custom_quote_text,
                s.custom_quote_author,
                s.dashboard_metric,
                s.daily_goal_minutes,
                s.yearly_goal_hours,
                retention,
                now_utc_rfc3339(),
            ],
        )?;
    }

    let mut rows_updated = 0_usize;
    let mut touched_milestones: HashSet<String> = HashSet::new();

    let mut subjects_imported = 0_usize;
    for s in &backup.subjects {
        let color = map_to_curated_color(Some(&s.color));
        upsert_if_newer(
            &tx,
            "subject",
            &["id", "name", "color", "icon", "created_at", "updated_at"],
            params![s.id, s.name, color, s.icon, s.created_at, s.updated_at],
            &s.updated_at,
        )?
        .count(&mut subjects_imported, &mut rows_updated);
    }

    let mut roadmaps_imported = 0_usize;
    let mut milestones_imported = 0_usize;
    let mut topics_imported = 0_usize;

    for detail in &backup.roadmaps {
        let rm = &detail.roadmap;
        let color = map_to_curated_color(Some(&rm.color));
        upsert_if_newer(
            &tx,
            "roadmap",
            &[
                "id",
                "subject_id",
                "name",
                "description",
                "color",
                "icon",
                "status",
                "target_days",
                "default_timer_style",
                "scratchpad",
                "is_pinned",
                "archived_at",
                "created_at",
                "updated_at",
            ],
            params![
                rm.id,
                rm.subject_id,
                rm.name,
                rm.description,
                color,
                rm.icon,
                rm.status,
                rm.target_days,
                rm.default_timer_style,
                rm.scratchpad,
                to_sqlite_bool(rm.is_pinned),
                rm.archived_at,
                rm.created_at,
                rm.updated_at,
            ],
            &rm.updated_at,
        )?
        .count(&mut roadmaps_imported, &mut rows_updated);

        for ms in &detail.milestones {
            let ms_change = upsert_if_newer(
                &tx,
                "milestone",
                &[
                    "id",
                    "roadmap_id",
                    "day_number",
                    "title",
                    "objective",
                    "status",
                    "completed_at",
                    "duration_days",
                    "created_at",
                    "updated_at",
                ],
                params![
                    ms.id,
                    ms.roadmap_id,
                    ms.day_number,
                    ms.title,
                    ms.objective,
                    ms.status,
                    ms.completed_at,
                    ms.duration_days,
                    ms.created_at,
                    ms.updated_at,
                ],
                &ms.updated_at,
            )?;
            ms_change.count(&mut milestones_imported, &mut rows_updated);
            if ms_change != RowChange::Unchanged {
                touched_milestones.insert(ms.id.clone());
            }

            for t in &ms.topics {
                let resources_json =
                    serde_json::to_string(&t.resources).unwrap_or_else(|_| "[]".to_string());
                let previous_milestone: Option<String> = tx
                    .prepare_cached("SELECT milestone_id FROM topic WHERE id = ?1")?
                    .query_row(params![t.id], |r| r.get(0))
                    .optional()?;
                let t_change = upsert_if_newer(
                    &tx,
                    "topic",
                    &[
                        "id",
                        "milestone_id",
                        "title",
                        "done",
                        "position",
                        "completed_at",
                        "notes_markdown",
                        "resources_json",
                        "created_at",
                        "updated_at",
                    ],
                    params![
                        t.id,
                        t.milestone_id,
                        t.title,
                        to_sqlite_bool(t.done),
                        t.position,
                        t.completed_at,
                        t.notes_markdown,
                        resources_json,
                        t.created_at,
                        t.updated_at,
                    ],
                    &t.updated_at,
                )?;
                t_change.count(&mut topics_imported, &mut rows_updated);
                if t_change != RowChange::Unchanged {
                    touched_milestones.insert(t.milestone_id.clone());
                    touched_milestones.extend(previous_milestone);
                }
            }
        }

        for res in &detail.resources {
            if !super::is_valid_http_url(&res.url) {
                continue;
            }
            // Resources are not counted in the summary, as before.
            let mut resources_added = 0_usize;
            upsert_if_newer(
                &tx,
                "resource",
                &[
                    "id",
                    "roadmap_id",
                    "title",
                    "url",
                    "type",
                    "created_at",
                    "updated_at",
                ],
                params![
                    res.id,
                    res.roadmap_id,
                    res.title,
                    res.url,
                    res.resource_type,
                    res.created_at,
                    res.updated_at,
                ],
                &res.updated_at,
            )?
            .count(&mut resources_added, &mut rows_updated);
        }
    }

    // A replaced database is restored exactly as saved; only a merge can mix topics from two sides.
    if mode == ImportMode::Merge {
        for milestone_id in &touched_milestones {
            refresh_merged_milestone_status(&tx, milestone_id)?;
        }
    }

    let mut sessions_imported = 0_usize;
    for sess in &backup.sessions {
        upsert_if_newer(
            &tx,
            "session",
            &[
                "id",
                "roadmap_id",
                "subject_id",
                "topic_id",
                "title",
                "mode",
                "duration_minutes",
                "interruptions",
                "notes",
                "local_date",
                "created_at",
                "updated_at",
            ],
            params![
                sess.id,
                sess.roadmap_id,
                sess.subject_id,
                sess.topic_id,
                sess.title,
                sess.mode,
                sess.duration_minutes,
                sess.interruptions,
                sess.notes,
                sess.local_date,
                sess.created_at,
                sess.updated_at,
            ],
            &sess.updated_at,
        )?
        .count(&mut sessions_imported, &mut rows_updated);
    }

    let mut schedules_imported = 0_usize;
    for sc in &backup.schedules {
        // An app that cannot store a repeat must not remove it by editing the routine.
        let repeat = match &sc.repeat {
            Some(repeat) => repeat.clone(),
            None => local_repeat(&tx, sc)?,
        };
        let skipped_dates = match &sc.skipped_dates {
            Some(dates) => dates.clone(),
            None => local_skipped_dates(&tx, &sc.id)?,
        };
        // A repeat this version cannot read leaves the routine on its first date.
        let start = sc.date.as_deref().and_then(|d| d.parse().ok());
        let repeat = repeat.filter(|r| start.is_some_and(|start| r.rule(start).is_some()));
        upsert_if_newer(
            &tx,
            "schedule",
            &[
                "id",
                "roadmap_id",
                "title",
                "kind",
                "day_of_week",
                "date",
                "start_time",
                "end_time",
                "color",
                "created_at",
                "updated_at",
                "repeat_unit",
                "repeat_every",
                "repeat_until",
                "skipped_dates",
            ],
            params![
                sc.id,
                sc.roadmap_id,
                sc.title,
                sc.kind,
                sc.day_of_week,
                sc.date,
                sc.start_time,
                sc.end_time,
                sc.color,
                sc.created_at,
                sc.updated_at,
                repeat.as_ref().map(|r| &r.unit),
                repeat.as_ref().map(|r| r.every),
                repeat.as_ref().and_then(|r| r.until.as_ref()),
                skipped_dates_to_column(&skipped_dates),
            ],
            &sc.updated_at,
        )?
        .count(&mut schedules_imported, &mut rows_updated);
    }

    for comp in &backup.schedule_completions {
        tx.execute(
            "INSERT OR IGNORE INTO schedule_completion
                (id, schedule_id, date, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                comp.id,
                comp.schedule_id,
                comp.date,
                comp.created_at,
                comp.updated_at
            ],
        )?;
    }

    let mut one_off_tasks_imported = 0_usize;
    for task in &backup.one_off_tasks {
        upsert_if_newer(
            &tx,
            "one_off_task",
            &[
                "id",
                "title",
                "date",
                "time",
                "completed_at",
                "created_at",
                "updated_at",
            ],
            params![
                task.id,
                task.title,
                task.date,
                task.time,
                task.completed_at,
                task.created_at,
                task.updated_at,
            ],
            &task.updated_at,
        )?
        .count(&mut one_off_tasks_imported, &mut rows_updated);
    }

    let mut calendar_sources_imported = 0_usize;
    let tz = parse_timezone(&backup.settings.timezone).unwrap_or(chrono_tz::Tz::UTC);
    let now = now_utc_rfc3339();
    for cal in &backup.calendar_sources {
        let parsed = cal
            .raw_ics
            .as_deref()
            .and_then(|raw| studynexus_core::calendar::parse_ics(raw).ok());
        // Never swap a working local feed for a missing or unreadable one.
        let local_raw_ics: Option<String> = if parsed.is_none() {
            tx.query_row(
                "SELECT raw_ics FROM calendar_source WHERE id = ?1",
                params![cal.id],
                |r| r.get(0),
            )
            .optional()?
            .flatten()
        } else {
            None
        };
        let raw_ics = local_raw_ics.as_ref().or(cal.raw_ics.as_ref());
        let change = upsert_if_newer(
            &tx,
            "calendar_source",
            &[
                "id",
                "name",
                "source_kind",
                "ical_url",
                "raw_ics",
                "color",
                "active",
                "last_synced_at",
                "created_at",
                "updated_at",
            ],
            params![
                cal.id,
                cal.name,
                cal.source_kind,
                cal.ical_url,
                raw_ics,
                map_to_curated_color(Some(&cal.color)),
                to_sqlite_bool(cal.active),
                cal.last_synced_at,
                cal.created_at,
                cal.updated_at,
            ],
            &cal.updated_at,
        )?;
        change.count(&mut calendar_sources_imported, &mut rows_updated);
        if change == RowChange::Unchanged {
            continue;
        }
        if let Some(parsed) = parsed {
            tx.execute(
                "DELETE FROM calendar_event WHERE calendar_source_id = ?1",
                params![cal.id],
            )?;
            let _ = super::timetable_repo::insert_calendar_events_for_source(
                &tx, &cal.id, &parsed, tz, &now,
            );
        }
    }

    for frz in &backup.freeze_events {
        tx.execute(
            "INSERT OR IGNORE INTO freeze_event
                (id, used_for_date, freezes_used, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                frz.id,
                frz.used_for_date,
                frz.freezes_used,
                frz.created_at,
                frz.updated_at,
            ],
        )?;
    }

    if backup.streak_policy_history.is_empty() {
        tx.execute(
            "INSERT OR IGNORE INTO streak_policy_history
                (id, effective_from, streak_mode, min_daily_minutes, rest_weekdays_json, created_at)
             VALUES ('baseline', '1970-01-01', 'standard', 15, '[]', '1970-01-01T00:00:00Z')",
            [],
        )?;
    } else {
        for pol in &backup.streak_policy_history {
            let rest_json = serde_json::to_string(&pol.rest_weekdays)
                .map_err(|e| DbError::Validation(format!("invalid rest_weekdays: {e}")))?;
            let min_mins = pol.min_daily_minutes.max(10);
            let mode = match pol.streak_mode.as_str() {
                "standard" | "strict" | "flexible" => pol.streak_mode.as_str(),
                _ => "standard",
            };
            tx.execute(
                "INSERT OR IGNORE INTO streak_policy_history
                    (id, effective_from, streak_mode, min_daily_minutes, rest_weekdays_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    pol.id,
                    pol.effective_from,
                    mode,
                    min_mins,
                    rest_json,
                    pol.created_at,
                ],
            )?;
        }
    }

    before_commit()?;
    tx.commit()?;

    Ok(BackupImportSummary {
        format: DESKTOP_BACKUP_VERSION.to_string(),
        mode: match mode {
            ImportMode::Merge => "merge".to_string(),
            ImportMode::Replace => "replace".to_string(),
        },
        subjects_imported,
        roadmaps_imported,
        milestones_imported,
        topics_imported,
        sessions_imported,
        schedules_imported,
        one_off_tasks_imported,
        calendar_sources_imported,
        rows_updated,
    })
}

fn import_legacy_v3_backup(
    conn: &mut Connection,
    root: &Value,
    mode: ImportMode,
    now_utc: DateTime<Utc>,
    before_commit: &mut dyn FnMut() -> Result<(), DbError>,
) -> Result<BackupImportSummary, DbError> {
    let data = root
        .get("data")
        .ok_or_else(|| DbError::Validation("legacy v3.0 backup missing 'data' object".into()))?;

    let settings = get_settings(conn)?;
    let mut tz = parse_timezone(&settings.timezone)?;
    let now = now_utc.to_rfc3339();

    let tx = conn.transaction()?;
    if mode == ImportMode::Replace {
        wipe_user_tables(&tx)?;
    }

    // Apply userSettings if present.
    if let Some(us) = data.get("userSettings").and_then(|v| v.as_object()) {
        if let Some(tz_str) = us.get("timezone").and_then(|v| v.as_str()) {
            if let Ok(parsed) = parse_timezone(tz_str) {
                tz = parsed;
                tx.execute(
                    "UPDATE settings SET timezone = ?1, updated_at = ?2",
                    params![parsed.name(), now],
                )?;
            }
        }
        if let Some(fmt) = us.get("timeFormat").and_then(|v| v.as_str()) {
            if fmt == "12h" || fmt == "24h" {
                tx.execute(
                    "UPDATE settings SET time_format = ?1, updated_at = ?2",
                    params![fmt, now],
                )?;
            }
        }
        if let Some(style) = us.get("defaultTimerStyle").and_then(|v| v.as_str()) {
            if validate_timer_style(style).is_ok() {
                tx.execute(
                    "UPDATE settings SET default_timer_style = ?1, updated_at = ?2",
                    params![style, now],
                )?;
            }
        }
        if let Some(inc) = us.get("timerIncrement").and_then(|v| v.as_i64()) {
            if inc > 0 {
                tx.execute(
                    "UPDATE settings SET timer_increment_mins = ?1, updated_at = ?2",
                    params![inc, now],
                )?;
            }
        }
        if let Some(v) = us.get("strictFocusMode").and_then(|v| v.as_bool()) {
            tx.execute(
                "UPDATE settings SET strict_focus = ?1, updated_at = ?2",
                params![to_sqlite_bool(v), now],
            )?;
        }
        if let Some(v) = us.get("autoStartNextPomodoro").and_then(|v| v.as_bool()) {
            tx.execute(
                "UPDATE settings SET auto_start_pomodoro = ?1, updated_at = ?2",
                params![to_sqlite_bool(v), now],
            )?;
        }
        if let Some(v) = us.get("autoConsumeFreeze").and_then(|v| v.as_bool()) {
            tx.execute(
                "UPDATE settings SET auto_consume_freeze = ?1, updated_at = ?2",
                params![to_sqlite_bool(v), now],
            )?;
        }
    }

    let mut subject_map: HashMap<String, String> = HashMap::new();
    let mut subjects_imported = 0_usize;
    if let Some(subjects) = data.get("subjects").and_then(|v| v.as_array()) {
        for s in subjects {
            let Some(name) = s.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            let new_subj_id = new_id();
            if let Some(old_id) = s.get("id").and_then(|v| v.as_str()) {
                subject_map.insert(old_id.to_string(), new_subj_id.clone());
            }
            let color = map_to_curated_color(s.get("color").and_then(|v| v.as_str()));
            let icon = s.get("icon").and_then(|v| v.as_str());
            let created_at = s.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now);
            tx.execute(
                "INSERT INTO subject (id, name, color, icon, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![new_subj_id, name.trim(), color, icon, created_at, now],
            )?;
            subjects_imported += 1;
        }
    }

    let mut tracker_map: HashMap<String, String> = HashMap::new();
    let mut roadmaps_imported = 0_usize;
    let mut milestones_imported = 0_usize;
    let mut topics_imported = 0_usize;

    if let Some(trackers) = data.get("trackers").and_then(|v| v.as_array()) {
        for t in trackers {
            let name = t
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Imported Roadmap");

            let new_rm_id = new_id();
            if let Some(old_id) = t.get("id").and_then(|v| v.as_str()) {
                tracker_map.insert(old_id.to_string(), new_rm_id.clone());
            }

            let subject_id = t
                .get("subjectId")
                .and_then(|v| v.as_str())
                .and_then(|oid| subject_map.get(oid))
                .cloned();
            let description = t.get("description").and_then(|v| v.as_str());
            let color = map_to_curated_color(t.get("color").and_then(|v| v.as_str()));
            let icon = t.get("icon").and_then(|v| v.as_str());
            let status = normalize_roadmap_status(t.get("status").and_then(|v| v.as_str()));
            let target_days = t
                .get("targetDays")
                .and_then(|v| v.as_i64())
                .unwrap_or(90)
                .max(1);
            let timer_style = t
                .get("defaultTimerStyle")
                .and_then(|v| v.as_str())
                .filter(|s| validate_timer_style(s).is_ok())
                .unwrap_or("focus");
            let scratchpad = t.get("scratchpad").and_then(|v| v.as_str());
            let created_at = t.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now);

            tx.execute(
                "INSERT INTO roadmap
                    (id, subject_id, name, description, color, icon, status, target_days,
                     default_timer_style, scratchpad, is_pinned, archived_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, NULL, ?11, ?12)",
                params![
                    new_rm_id,
                    subject_id,
                    name,
                    description,
                    color,
                    icon,
                    status,
                    target_days,
                    timer_style,
                    scratchpad,
                    created_at,
                    now,
                ],
            )?;
            roadmaps_imported += 1;

            if let Some(items) = t.get("roadmap").and_then(|v| v.as_array()) {
                for (idx, item) in items.iter().enumerate() {
                    let ms_id = new_id();
                    let day_number = item
                        .get("dayNumber")
                        .and_then(|v| v.as_i64())
                        .unwrap_or((idx + 1) as i64);
                    let ms_title = item
                        .get("title")
                        .or_else(|| item.get("topic"))
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("Milestone");
                    let objective = item
                        .get("objective")
                        .or_else(|| item.get("description"))
                        .and_then(|v| v.as_str());
                    let duration_days = item
                        .get("durationDays")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(7)
                        .max(1);
                    let completed_at = item.get("completedAt").and_then(|v| v.as_str());

                    let raw_topics = item
                        .get("topics")
                        .or_else(|| item.get("tasks"))
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();

                    let mut parsed_topics: Vec<(String, bool)> = Vec::new();
                    for rt in raw_topics {
                        if let Some(s) = rt.as_str() {
                            let trimmed = s.trim();
                            if trimmed.is_empty() {
                                continue;
                            }
                            if let Some(rest) = trimmed
                                .strip_prefix("[x]")
                                .or_else(|| trimmed.strip_prefix("[X]"))
                            {
                                parsed_topics.push((rest.trim().to_string(), true));
                            } else if let Some(rest) = trimmed.strip_prefix("[ ]") {
                                parsed_topics.push((rest.trim().to_string(), false));
                            } else {
                                parsed_topics.push((trimmed.to_string(), false));
                            }
                        } else if let Some(obj) = rt.as_object() {
                            if let Some(title) = obj.get("title").and_then(|v| v.as_str()) {
                                let done =
                                    obj.get("done").and_then(|v| v.as_bool()).unwrap_or(false);
                                parsed_topics.push((title.trim().to_string(), done));
                            }
                        }
                    }

                    let done_count = parsed_topics.iter().filter(|(_, d)| *d).count();
                    let ms_status = if !parsed_topics.is_empty() {
                        if done_count == parsed_topics.len() {
                            "completed"
                        } else if done_count > 0 {
                            "partial"
                        } else {
                            "pending"
                        }
                    } else {
                        match item.get("status").and_then(|v| v.as_str()) {
                            Some("completed") => "completed",
                            Some("partial") => "partial",
                            Some("missed") => "missed",
                            _ => "pending",
                        }
                    };

                    tx.execute(
                        "INSERT INTO milestone
                            (id, roadmap_id, day_number, title, objective, status, completed_at,
                             duration_days, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
                        params![
                            ms_id,
                            new_rm_id,
                            day_number,
                            ms_title,
                            objective,
                            ms_status,
                            completed_at,
                            duration_days,
                            now,
                        ],
                    )?;
                    milestones_imported += 1;

                    for (pos, (t_title, done)) in parsed_topics.into_iter().enumerate() {
                        let t_done_at = if done { Some(now.as_str()) } else { None };
                        tx.execute(
                            "INSERT INTO topic
                                (id, milestone_id, title, done, position, completed_at, created_at, updated_at)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                            params![
                                new_id(),
                                ms_id,
                                t_title,
                                to_sqlite_bool(done),
                                pos as i64,
                                t_done_at,
                                now,
                            ],
                        )?;
                        topics_imported += 1;
                    }
                }
            }

            if let Some(resources) = t.get("resources").and_then(|v| v.as_array()) {
                for r in resources {
                    let Some(title) = r.get("title").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let Some(url) = r.get("url").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    if !super::is_valid_http_url(url) {
                        continue;
                    }
                    let rtype = r.get("type").and_then(|v| v.as_str()).unwrap_or("link");
                    tx.execute(
                        "INSERT INTO resource (id, roadmap_id, title, url, type, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                        params![new_id(), new_rm_id, title.trim(), url.trim(), rtype, now],
                    )?;
                }
            }
        }
    }

    let mut sessions_imported = 0_usize;
    if let Some(entries) = data.get("entries").and_then(|v| v.as_array()) {
        for e in entries {
            let duration = e
                .get("duration")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .max(1);
            let notes = e.get("notes").and_then(|v| v.as_str());
            let created_raw = e.get("createdAt").and_then(|v| v.as_str()).unwrap_or(&now);
            let occurred_utc = DateTime::parse_from_rfc3339(created_raw)
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or(now_utc);
            let local_date = local_date_in_tz(occurred_utc, tz)
                .format("%Y-%m-%d")
                .to_string();

            let data_field = e.get("data");
            let title = extract_legacy_entry_title(data_field).unwrap_or("Imported session");
            let mode_str = data_field
                .and_then(|d| d.get("mode"))
                .and_then(|v| v.as_str())
                .filter(|s| validate_timer_style(s).is_ok())
                .unwrap_or("focus");
            let interruptions = data_field
                .and_then(|d| d.get("interruptions"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .max(0);

            let roadmap_id = e
                .get("trackerId")
                .and_then(|v| v.as_str())
                .and_then(|oid| tracker_map.get(oid))
                .cloned();
            let subject_id = e
                .get("subjectId")
                .and_then(|v| v.as_str())
                .and_then(|oid| subject_map.get(oid))
                .cloned();

            tx.execute(
                "INSERT INTO session
                    (id, roadmap_id, subject_id, topic_id, title, mode, duration_minutes,
                     interruptions, notes, local_date, created_at, updated_at)
                 VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    new_id(),
                    roadmap_id,
                    subject_id,
                    title,
                    mode_str,
                    duration,
                    interruptions,
                    notes,
                    local_date,
                    occurred_utc.to_rfc3339(),
                    now,
                ],
            )?;
            sessions_imported += 1;
        }
    }

    let mut schedules_imported = 0_usize;
    let mut one_off_tasks_imported = 0_usize;
    let mut calendar_sources_imported = 0_usize;

    if let Some(tt) = data.get("timetable") {
        if let Some(schedules) = tt.get("classSchedules").and_then(|v| v.as_array()) {
            for sc in schedules {
                let title = sc
                    .get("className")
                    .or_else(|| sc.get("title"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Class");
                let day_of_week = sc
                    .get("dayOfWeek")
                    .and_then(|v| v.as_i64())
                    .filter(|d| (0..=6).contains(d));
                let date = sc.get("date").and_then(|v| v.as_str()).map(str::to_string);
                let (day_of_week, date) = if day_of_week.is_none() && date.is_none() {
                    (Some(1), None)
                } else {
                    (day_of_week, date)
                };
                let start_time = sc
                    .get("startTime")
                    .and_then(|v| v.as_str())
                    .unwrap_or("09:00");
                let end_time = sc
                    .get("endTime")
                    .and_then(|v| v.as_str())
                    .unwrap_or("10:00");
                let is_task = sc.get("isTask").and_then(|v| v.as_bool()).unwrap_or(false);
                let kind = if is_task {
                    "task"
                } else {
                    match sc.get("type").and_then(|v| v.as_str()) {
                        Some("study") => "study",
                        Some("task") => "task",
                        Some("event") => "event",
                        Some("work") => "work",
                        _ => "class",
                    }
                };
                let roadmap_id = sc
                    .get("trackerId")
                    .and_then(|v| v.as_str())
                    .and_then(|oid| tracker_map.get(oid))
                    .cloned();
                let color = sc
                    .get("color")
                    .and_then(|v| v.as_str())
                    .map(|c| map_to_curated_color(Some(c)));

                tx.execute(
                    "INSERT INTO schedule
                        (id, roadmap_id, title, kind, day_of_week, date, start_time, end_time,
                         color, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
                    params![
                        new_id(),
                        roadmap_id,
                        title,
                        kind,
                        day_of_week,
                        date,
                        start_time,
                        end_time,
                        color,
                        now,
                    ],
                )?;
                schedules_imported += 1;
            }
        }

        if let Some(tasks) = tt.get("oneOffTasks").and_then(|v| v.as_array()) {
            for o in tasks {
                let Some(title) = o.get("title").and_then(|v| v.as_str()) else {
                    continue;
                };
                let date = o
                    .get("date")
                    .and_then(|v| v.as_str())
                    .map(|s| s.chars().take(10).collect::<String>())
                    .unwrap_or_else(|| {
                        local_date_in_tz(now_utc, tz).format("%Y-%m-%d").to_string()
                    });
                let time = o.get("time").and_then(|v| v.as_str());
                let completed_at = if o
                    .get("completed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
                {
                    Some(now.as_str())
                } else {
                    o.get("completedAt").and_then(|v| v.as_str())
                };
                tx.execute(
                    "INSERT INTO one_off_task
                        (id, title, date, time, completed_at, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                    params![new_id(), title.trim(), date, time, completed_at, now],
                )?;
                one_off_tasks_imported += 1;
            }
        }

        if let Some(cals) = tt.get("externalCalendars").and_then(|v| v.as_array()) {
            for cal in cals {
                let Some(name) = cal.get("name").and_then(|v| v.as_str()) else {
                    continue;
                };
                let raw_url = cal.get("icalUrl").and_then(|v| v.as_str()).unwrap_or("");
                let (source_kind, ical_url, raw_ics) =
                    if let Some(stripped) = raw_url.strip_prefix("RAW_ICS:") {
                        ("file", None, Some(stripped))
                    } else if !raw_url.trim().is_empty() {
                        ("url", Some(raw_url.trim()), None)
                    } else {
                        continue;
                    };
                let color = map_to_curated_color(cal.get("color").and_then(|v| v.as_str()));
                let active = cal.get("active").and_then(|v| v.as_bool()).unwrap_or(true);
                let cal_id = new_id();
                tx.execute(
                    "INSERT INTO calendar_source
                        (id, name, source_kind, ical_url, raw_ics, color, active,
                         last_synced_at, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?8)",
                    params![
                        cal_id,
                        name.trim(),
                        source_kind,
                        ical_url,
                        raw_ics,
                        color,
                        to_sqlite_bool(active),
                        now,
                    ],
                )?;
                if let Some(raw) = raw_ics {
                    if let Ok(parsed) = studynexus_core::calendar::parse_ics(raw) {
                        let _ = super::timetable_repo::insert_calendar_events_for_source(
                            &tx, &cal_id, &parsed, tz, &now,
                        );
                    }
                }
                calendar_sources_imported += 1;
            }
        }
    }

    before_commit()?;
    tx.commit()?;

    Ok(BackupImportSummary {
        format: "legacy-v3.0".to_string(),
        mode: match mode {
            ImportMode::Merge => "merge".to_string(),
            ImportMode::Replace => "replace".to_string(),
        },
        subjects_imported,
        roadmaps_imported,
        milestones_imported,
        topics_imported,
        sessions_imported,
        schedules_imported,
        one_off_tasks_imported,
        calendar_sources_imported,
        rows_updated: 0,
    })
}

fn extract_legacy_entry_title(data_field: Option<&Value>) -> Option<&str> {
    let d = data_field?;
    if let Some(s) = d.as_str() {
        let t = s.trim();
        return (!t.is_empty()).then_some(t);
    }
    d.get("title")
        .or_else(|| d.get("topic"))
        .or_else(|| d.get("subject"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn normalize_roadmap_status(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("active") {
        "planned" => "planned",
        "paused" => "paused",
        "completed" => "completed",
        _ => "active",
    }
}

fn map_to_curated_color(raw: Option<&str>) -> String {
    if let Some(c) = raw {
        if let Ok(curated) = normalize_curated_color(c) {
            return curated;
        }
        let sum: usize = c.bytes().map(usize::from).sum();
        return CURATED_ROADMAP_COLORS[sum % CURATED_ROADMAP_COLORS.len()].to_string();
    }
    DEFAULT_ROADMAP_COLOR.to_string()
}

fn count_table(conn: &Connection, table: &str) -> Result<usize, DbError> {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    let count: i64 = conn.query_row(&sql, [], |r| r.get(0))?;
    Ok(count.max(0) as usize)
}

/// Computes local SQLite vs. snapshot entity counts without mutating the database.
pub fn preview_restore_diff(
    conn: &Connection,
    raw_json: &str,
    snapshot_name: Option<String>,
    local_custom_themes: usize,
) -> Result<RestoreDiffPreview, DbError> {
    let local = RestoreCounts {
        roadmaps: count_table(conn, "roadmap")?,
        topics: count_table(conn, "topic")?,
        sessions: count_table(conn, "session")?,
        schedules: count_table(conn, "schedule")?,
        one_off_tasks: count_table(conn, "one_off_task")?,
        custom_themes: local_custom_themes,
    };

    let root: Value = serde_json::from_str(raw_json)
        .map_err(|e| DbError::Validation(format!("invalid backup JSON: {e}")))?;

    let (format, snapshot) =
        if root.get("version").and_then(|v| v.as_str()) == Some(DESKTOP_BACKUP_VERSION) {
            let backup: DesktopBackup = serde_json::from_value(root)
                .map_err(|e| DbError::Validation(format!("invalid desktop backup schema: {e}")))?;
            let topics = backup
                .roadmaps
                .iter()
                .flat_map(|rm| rm.milestones.iter())
                .map(|ms| ms.topics.len())
                .sum();
            let counts = RestoreCounts {
                roadmaps: backup.roadmaps.len(),
                topics,
                sessions: backup.sessions.len(),
                schedules: backup.schedules.len(),
                one_off_tasks: backup.one_off_tasks.len(),
                custom_themes: backup.custom_themes.as_ref().map_or(0, Vec::len),
            };
            ("studynexus-desktop-1.0".to_string(), counts)
        } else if let Some(data) = root.get("data").and_then(|v| v.as_object()) {
            let trackers_arr = data.get("trackers").and_then(|v| v.as_array());
            let roadmaps_arr = trackers_arr.map_or(0, Vec::len);
            let topics_count = trackers_arr
                .map(|rms| {
                    rms.iter()
                        .filter_map(|t| t.get("roadmap").and_then(|r| r.as_array()))
                        .flatten()
                        .filter_map(|item| {
                            item.get("topics")
                                .or_else(|| item.get("tasks"))
                                .and_then(|t| t.as_array())
                        })
                        .map(Vec::len)
                        .sum()
                })
                .unwrap_or(0);
            let sessions_count = data
                .get("entries")
                .and_then(|v| v.as_array())
                .map_or(0, Vec::len);
            let tt = data.get("timetable").and_then(|v| v.as_object());
            let schedules_count = tt
                .and_then(|obj| obj.get("classSchedules"))
                .and_then(|v| v.as_array())
                .map_or(0, Vec::len);
            let tasks_count = tt
                .and_then(|obj| obj.get("oneOffTasks"))
                .and_then(|v| v.as_array())
                .map_or(0, Vec::len);
            let counts = RestoreCounts {
                roadmaps: roadmaps_arr,
                topics: topics_count,
                sessions: sessions_count,
                schedules: schedules_count,
                one_off_tasks: tasks_count,
                custom_themes: 0,
            };
            ("legacy-v3.0".to_string(), counts)
        } else {
            return Err(DbError::Validation(
                "unrecognized backup JSON format (missing desktop version or legacy data object)"
                    .into(),
            ));
        };

    let warns_fewer_data = snapshot.roadmaps < local.roadmaps || snapshot.sessions < local.sessions;

    Ok(RestoreDiffPreview {
        snapshot_name,
        format,
        local,
        snapshot,
        warns_fewer_data,
    })
}
