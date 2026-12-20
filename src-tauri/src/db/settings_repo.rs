//! Repository for singleton application settings and daily quotes.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rusqlite::{params, Connection, Row};
use studynexus_core::quotes::quote_for_instant;
use studynexus_core::streak::{
    local_date_in_tz, parse_timezone, StreakMode, StreakPolicyEntry, MIN_DAILY_MINUTES_FLOOR,
};

use super::models::{
    QuoteOutput, SettingsRecord, StreakPolicyRecord, StreakPolicyState, UpdateSettingsInput,
    UpdateStreakPolicyInput,
};
use super::{
    from_sqlite_bool, new_id, now_utc_rfc3339, to_sqlite_bool, validate_timer_style, DbError,
};

const SETTINGS_SELECT_COLS: &str = "
    id, name, nickname, avatar_path, timezone, time_format, default_timer_style,
    focus_duration_mins, break_duration_mins, strict_focus, timer_increment_mins,
    auto_consume_freeze, auto_start_pomodoro, show_quote, custom_quote_text,
    custom_quote_author, dashboard_metric, daily_goal_minutes, yearly_goal_hours,
    completed_task_retention, created_at, updated_at
";

fn map_settings_row(row: &Row<'_>) -> Result<SettingsRecord, rusqlite::Error> {
    Ok(SettingsRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        nickname: row.get(2)?,
        avatar_path: row.get(3)?,
        timezone: row.get(4)?,
        time_format: row.get(5)?,
        default_timer_style: row.get(6)?,
        focus_duration_mins: row.get(7)?,
        break_duration_mins: row.get(8)?,
        strict_focus: from_sqlite_bool(row.get(9)?),
        timer_increment_mins: row.get(10)?,
        auto_consume_freeze: from_sqlite_bool(row.get(11)?),
        auto_start_pomodoro: from_sqlite_bool(row.get(12)?),
        show_quote: from_sqlite_bool(row.get(13)?),
        custom_quote_text: row.get(14)?,
        custom_quote_author: row.get(15)?,
        dashboard_metric: row.get(16)?,
        daily_goal_minutes: row.get(17)?,
        yearly_goal_hours: row.get(18)?,
        completed_task_retention: row.get(19)?,
        created_at: row.get(20)?,
        updated_at: row.get(21)?,
    })
}

/// Fetches the singleton settings row.
pub fn get_settings(conn: &Connection) -> Result<SettingsRecord, DbError> {
    let sql = format!("SELECT {SETTINGS_SELECT_COLS} FROM settings LIMIT 1");
    conn.query_row(&sql, [], map_settings_row)
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => DbError::NotFound("settings".to_string()),
            other => DbError::Sqlite(other),
        })
}

/// Validates and applies partial updates to the singleton settings row.
pub fn update_settings(
    conn: &Connection,
    input: UpdateSettingsInput,
) -> Result<SettingsRecord, DbError> {
    let mut current = get_settings(conn)?;

    if let Some(name) = input.name {
        current.name = normalize_opt_text(name);
    }
    if let Some(nickname) = input.nickname {
        current.nickname = normalize_opt_text(nickname);
    }
    if let Some(avatar_path) = input.avatar_path {
        current.avatar_path = normalize_opt_text(avatar_path);
    }
    if let Some(tz) = input.timezone {
        let parsed = parse_timezone(&tz)?;
        current.timezone = parsed.name().to_string();
    }
    if let Some(fmt) = input.time_format {
        match fmt.as_str() {
            "12h" | "24h" => current.time_format = fmt,
            _ => return Err(DbError::Validation(format!("invalid time_format '{fmt}'"))),
        }
    }
    if let Some(style) = input.default_timer_style {
        validate_timer_style(&style)?;
        current.default_timer_style = style;
    }
    if let Some(mins) = input.focus_duration_mins {
        if mins <= 0 {
            return Err(DbError::Validation(
                "focus_duration_mins must be > 0".into(),
            ));
        }
        current.focus_duration_mins = mins;
    }
    if let Some(mins) = input.break_duration_mins {
        if mins <= 0 {
            return Err(DbError::Validation(
                "break_duration_mins must be > 0".into(),
            ));
        }
        current.break_duration_mins = mins;
    }
    if let Some(v) = input.strict_focus {
        current.strict_focus = v;
    }
    if let Some(mins) = input.timer_increment_mins {
        if mins <= 0 {
            return Err(DbError::Validation(
                "timer_increment_mins must be > 0".into(),
            ));
        }
        current.timer_increment_mins = mins;
    }
    if let Some(v) = input.auto_consume_freeze {
        current.auto_consume_freeze = v;
    }
    if let Some(v) = input.auto_start_pomodoro {
        current.auto_start_pomodoro = v;
    }
    if let Some(v) = input.show_quote {
        current.show_quote = v;
    }
    if let Some(text) = input.custom_quote_text {
        current.custom_quote_text = normalize_opt_text(text);
    }
    if let Some(author) = input.custom_quote_author {
        current.custom_quote_author = normalize_opt_text(author);
    }
    if let Some(metric) = input.dashboard_metric {
        match metric.as_str() {
            "topics" | "milestones" => current.dashboard_metric = metric,
            _ => {
                return Err(DbError::Validation(format!(
                    "invalid dashboard_metric '{metric}'"
                )));
            }
        }
    }
    if let Some(goal) = input.daily_goal_minutes {
        if goal < 0 {
            return Err(DbError::Validation(
                "daily_goal_minutes must be >= 0".into(),
            ));
        }
        current.daily_goal_minutes = goal;
    }
    if let Some(goal) = input.yearly_goal_hours {
        if goal < 0 {
            return Err(DbError::Validation("yearly_goal_hours must be >= 0".into()));
        }
        current.yearly_goal_hours = goal;
    }
    if let Some(retention) = input.completed_task_retention {
        match retention.as_str() {
            "next_day" | "after_7_days" | "never" => {
                current.completed_task_retention = retention;
            }
            _ => {
                return Err(DbError::Validation(format!(
                    "invalid completed_task_retention '{retention}'"
                )));
            }
        }
    }

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE settings SET
            name = ?2,
            nickname = ?3,
            avatar_path = ?4,
            timezone = ?5,
            time_format = ?6,
            default_timer_style = ?7,
            focus_duration_mins = ?8,
            break_duration_mins = ?9,
            strict_focus = ?10,
            timer_increment_mins = ?11,
            auto_consume_freeze = ?12,
            auto_start_pomodoro = ?13,
            show_quote = ?14,
            custom_quote_text = ?15,
            custom_quote_author = ?16,
            dashboard_metric = ?17,
            daily_goal_minutes = ?18,
            yearly_goal_hours = ?19,
            completed_task_retention = ?20,
            updated_at = ?21
         WHERE id = ?1",
        params![
            current.id,
            current.name,
            current.nickname,
            current.avatar_path,
            current.timezone,
            current.time_format,
            current.default_timer_style,
            current.focus_duration_mins,
            current.break_duration_mins,
            to_sqlite_bool(current.strict_focus),
            current.timer_increment_mins,
            to_sqlite_bool(current.auto_consume_freeze),
            to_sqlite_bool(current.auto_start_pomodoro),
            to_sqlite_bool(current.show_quote),
            current.custom_quote_text,
            current.custom_quote_author,
            current.dashboard_metric,
            current.daily_goal_minutes,
            current.yearly_goal_hours,
            current.completed_task_retention,
            now,
        ],
    )?;

    get_settings(conn)
}

/// Returns the active quote (custom override or bundled 12-quote rotation), or `None` if hidden.
pub fn get_daily_quote(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<Option<QuoteOutput>, DbError> {
    let settings = get_settings(conn)?;
    if !settings.show_quote {
        return Ok(None);
    }

    if let Some(custom_text) = settings.custom_quote_text.filter(|t| !t.trim().is_empty()) {
        return Ok(Some(QuoteOutput {
            text: custom_text,
            author: settings.custom_quote_author.unwrap_or_default(),
            is_custom: true,
        }));
    }

    let tz = parse_timezone(&settings.timezone)?;
    let quote = quote_for_instant(now_utc, tz);
    Ok(Some(QuoteOutput {
        text: quote.text.to_string(),
        author: quote.author.to_string(),
        is_custom: false,
    }))
}

fn normalize_opt_text(opt: Option<String>) -> Option<String> {
    opt.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

/// Lists all historical streak policy rows ordered chronologically by `effective_from`.
pub fn list_streak_policy_records(conn: &Connection) -> Result<Vec<StreakPolicyRecord>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT id, effective_from, streak_mode, min_daily_minutes, rest_weekdays_json, created_at
         FROM streak_policy_history
         ORDER BY effective_from ASC, created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |row| {
            let rest_json: String = row.get(4)?;
            let rest_weekdays: Vec<u32> = serde_json::from_str(&rest_json).unwrap_or_default();
            Ok(StreakPolicyRecord {
                id: row.get(0)?,
                effective_from: row.get(1)?,
                streak_mode: row.get(2)?,
                min_daily_minutes: row.get(3)?,
                rest_weekdays,
                created_at: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Converts stored policy rows into `studynexus_core::streak::StreakPolicyEntry` values.
pub fn list_streak_policy_entries(conn: &Connection) -> Result<Vec<StreakPolicyEntry>, DbError> {
    let records = list_streak_policy_records(conn)?;
    let mut entries = Vec::with_capacity(records.len());
    for rec in records {
        let Ok(effective_from) = NaiveDate::parse_from_str(&rec.effective_from, "%Y-%m-%d") else {
            continue;
        };
        let streak_mode = StreakMode::parse(&rec.streak_mode).unwrap_or(StreakMode::Standard);
        entries.push(StreakPolicyEntry {
            effective_from,
            streak_mode,
            min_daily_minutes: rec.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR),
            rest_weekdays: rec.rest_weekdays,
        });
    }
    Ok(entries)
}

/// Returns the active streak policy on `today` plus any scheduled future policy change.
pub fn get_streak_policy_state(
    conn: &Connection,
    now_utc: DateTime<Utc>,
) -> Result<StreakPolicyState, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let today = local_date_in_tz(now_utc, tz);
    let today_str = today.format("%Y-%m-%d").to_string();

    let records = list_streak_policy_records(conn)?;
    let active = records
        .iter()
        .rfind(|r| r.effective_from <= today_str)
        .cloned()
        .unwrap_or_else(|| StreakPolicyRecord {
            id: "baseline".to_string(),
            effective_from: "1970-01-01".to_string(),
            streak_mode: "standard".to_string(),
            min_daily_minutes: 15,
            rest_weekdays: Vec::new(),
            created_at: "1970-01-01T00:00:00Z".to_string(),
        });

    let pending_policy = records.into_iter().rfind(|r| r.effective_from > today_str);

    Ok(StreakPolicyState {
        streak_mode: active.streak_mode,
        min_daily_minutes: active.min_daily_minutes,
        rest_weekdays: active.rest_weekdays,
        effective_from: active.effective_from,
        pending_policy,
    })
}

/// Updates the streak policy with forward-only anti-gaming rules:
/// - Tightening rules apply from `today`.
/// - Loosening rules apply from `tomorrow`.
pub fn update_streak_policy(
    conn: &Connection,
    input: UpdateStreakPolicyInput,
    now_utc: DateTime<Utc>,
) -> Result<StreakPolicyState, DbError> {
    let settings = get_settings(conn)?;
    let tz = parse_timezone(&settings.timezone)?;
    let today = local_date_in_tz(now_utc, tz);
    let tomorrow = today + Duration::days(1);

    let current = get_streak_policy_state(conn, now_utc)?;
    let cur_mode = StreakMode::parse(&current.streak_mode).unwrap_or(StreakMode::Standard);
    let cur_min = current.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR);
    let cur_rest: Vec<u32> = current.rest_weekdays.clone();

    let new_mode = match input.streak_mode {
        Some(ref s) => StreakMode::parse(s)
            .ok_or_else(|| DbError::Validation(format!("invalid streak_mode '{s}'")))?,
        None => cur_mode,
    };

    let new_min = match input.min_daily_minutes {
        Some(m) => {
            if m < MIN_DAILY_MINUTES_FLOOR {
                return Err(DbError::Validation(format!(
                    "min_daily_minutes must be at least {MIN_DAILY_MINUTES_FLOOR}"
                )));
            }
            m
        }
        None => cur_min,
    };

    let mut new_rest = match input.rest_weekdays {
        Some(days) => days,
        None => cur_rest.clone(),
    };
    for &d in &new_rest {
        if d > 6 {
            return Err(DbError::Validation(format!("invalid weekday index {d}")));
        }
    }
    new_rest.sort_unstable();
    new_rest.dedup();
    if new_rest.len() > new_mode.max_rest_days() {
        new_rest.truncate(new_mode.max_rest_days());
    }

    let added_rest_day = new_rest.iter().any(|d| !cur_rest.contains(d));
    let is_loosening = new_mode.strictness_rank() < cur_mode.strictness_rank()
        || new_min < cur_min
        || added_rest_day;

    let effective_from = if is_loosening {
        tomorrow.format("%Y-%m-%d").to_string()
    } else {
        today.format("%Y-%m-%d").to_string()
    };

    let rest_json = serde_json::to_string(&new_rest)
        .map_err(|e| DbError::Validation(format!("invalid rest_weekdays: {e}")))?;
    let now = now_utc_rfc3339();
    let id = new_id();

    conn.execute(
        "INSERT INTO streak_policy_history
            (id, effective_from, streak_mode, min_daily_minutes, rest_weekdays_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(effective_from) DO UPDATE SET
            streak_mode = excluded.streak_mode,
            min_daily_minutes = excluded.min_daily_minutes,
            rest_weekdays_json = excluded.rest_weekdays_json",
        params![
            id,
            effective_from,
            new_mode.as_str(),
            new_min,
            rest_json,
            now
        ],
    )?;

    if !is_loosening {
        // Remove any stale future-dated policy rows (e.g. loosened earlier today) so tightening sticks.
        conn.execute(
            "DELETE FROM streak_policy_history WHERE effective_from > ?1",
            params![effective_from],
        )?;
    }

    get_streak_policy_state(conn, now_utc)
}
