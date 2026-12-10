//! Repository for singleton application settings and daily quotes.

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, Row};
use studynexus_core::quotes::quote_for_instant;
use studynexus_core::streak::parse_timezone;

use super::models::{QuoteOutput, SettingsRecord, UpdateSettingsInput};
use super::{
    from_sqlite_bool, now_utc_rfc3339, to_sqlite_bool, validate_timer_style, DbError,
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
            return Err(DbError::Validation("focus_duration_mins must be > 0".into()));
        }
        current.focus_duration_mins = mins;
    }
    if let Some(mins) = input.break_duration_mins {
        if mins <= 0 {
            return Err(DbError::Validation("break_duration_mins must be > 0".into()));
        }
        current.break_duration_mins = mins;
    }
    if let Some(v) = input.strict_focus {
        current.strict_focus = v;
    }
    if let Some(mins) = input.timer_increment_mins {
        if mins <= 0 {
            return Err(DbError::Validation("timer_increment_mins must be > 0".into()));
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
            return Err(DbError::Validation("daily_goal_minutes must be >= 0".into()));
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
