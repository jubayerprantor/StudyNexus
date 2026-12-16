//! Tauri commands for the Timetable view, schedule CRUD, and `.ics` calendar feeds.

use std::time::Duration;

use chrono::Utc;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::db::models::{
    AddIcsFileInput, AddIcsUrlInput, CalendarSourceRecord, CreateScheduleInput, ScheduleRecord,
    TimetableWeekView, UpdateCalendarSourceInput, UpdateScheduleInput,
};
use crate::db::{timetable_repo, today_repo};
use crate::state::AppState;

use super::CommandError;

const MAX_ICS_BYTES: usize = 5 * 1024 * 1024;
const ICS_HTTP_TIMEOUT_SECS: u64 = 8;

#[tauri::command]
pub fn get_timetable_week(
    state: State<'_, AppState>,
    week_offset: Option<i64>,
) -> Result<TimetableWeekView, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::get_timetable_week(
        db.conn(),
        Utc::now(),
        week_offset.unwrap_or(0),
    )?)
}

#[tauri::command]
pub fn list_schedules(state: State<'_, AppState>) -> Result<Vec<ScheduleRecord>, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::list_schedules(db.conn())?)
}

#[tauri::command]
pub fn create_schedule(
    state: State<'_, AppState>,
    input: CreateScheduleInput,
) -> Result<Vec<ScheduleRecord>, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::create_schedule(db.conn(), input)?)
}

#[tauri::command]
pub fn update_schedule<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    schedule_id: String,
    input: UpdateScheduleInput,
) -> Result<ScheduleRecord, CommandError> {
    let updated = {
        let db = state.lock_db()?;
        timetable_repo::update_schedule(db.conn(), &schedule_id, input)?
    };
    let _ = app.emit("data:changed", ());
    Ok(updated)
}

#[tauri::command]
pub fn delete_schedule(
    state: State<'_, AppState>,
    schedule_id: String,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::delete_schedule(db.conn(), &schedule_id)?)
}

#[tauri::command]
pub fn bulk_delete_timetable_items<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    schedule_ids: Vec<String>,
    one_off_ids: Vec<String>,
) -> Result<usize, CommandError> {
    let deleted = {
        let mut db = state.lock_db()?;
        timetable_repo::bulk_delete_timetable_items(db.conn_mut(), &schedule_ids, &one_off_ids)?
    };
    let _ = app.emit("data:changed", ());
    Ok(deleted)
}

#[tauri::command]
pub fn delete_one_off_task<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), CommandError> {
    {
        let db = state.lock_db()?;
        today_repo::delete_one_off_task(db.conn(), &task_id)?;
    }
    let _ = app.emit("data:changed", ());
    Ok(())
}

#[tauri::command]
pub fn list_calendar_sources(
    state: State<'_, AppState>,
) -> Result<Vec<CalendarSourceRecord>, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::list_calendar_sources(db.conn())?)
}

#[tauri::command]
pub fn add_ics_file_source(
    state: State<'_, AppState>,
    input: AddIcsFileInput,
) -> Result<CalendarSourceRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::save_ics_source(
        db.conn(),
        &input.name,
        "file",
        None,
        &input.raw_ics,
        input.color.as_deref(),
        Utc::now(),
    )?)
}

#[tauri::command]
pub async fn add_ics_url_source(
    state: State<'_, AppState>,
    input: AddIcsUrlInput,
) -> Result<CalendarSourceRecord, CommandError> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(CommandError {
            code: "validation",
            message: "validation error: calendar source name cannot be empty".into(),
        });
    }

    let normalized_url = normalize_ics_url(&input.ical_url)?;
    let raw_ics = fetch_ics_over_http(&normalized_url).await?;

    let db = state.lock_db()?;
    Ok(timetable_repo::save_ics_source(
        db.conn(),
        &name,
        "url",
        Some(&normalized_url),
        &raw_ics,
        input.color.as_deref(),
        Utc::now(),
    )?)
}

#[tauri::command]
pub async fn refresh_ics_source(
    state: State<'_, AppState>,
    source_id: String,
) -> Result<CalendarSourceRecord, CommandError> {
    let raw_url = {
        let db = state.lock_db()?;
        timetable_repo::get_calendar_source_url(db.conn(), &source_id)?
    };
    let normalized_url = normalize_ics_url(&raw_url)?;
    let raw_ics = fetch_ics_over_http(&normalized_url).await?;

    let db = state.lock_db()?;
    Ok(timetable_repo::update_ics_source_raw(
        db.conn(),
        &source_id,
        &raw_ics,
        Utc::now(),
    )?)
}

#[tauri::command]
pub fn update_calendar_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    source_id: String,
    mut input: UpdateCalendarSourceInput,
) -> Result<CalendarSourceRecord, CommandError> {
    if let Some(ref url) = input.ical_url {
        input.ical_url = Some(normalize_ics_url(url)?);
    }
    let updated = {
        let db = state.lock_db()?;
        timetable_repo::update_calendar_source(db.conn(), &source_id, input)?
    };
    let _ = app.emit("data:changed", ());
    Ok(updated)
}

#[tauri::command]
pub fn toggle_calendar_source(
    state: State<'_, AppState>,
    source_id: String,
    active: bool,
) -> Result<CalendarSourceRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::toggle_calendar_source(
        db.conn(),
        &source_id,
        active,
    )?)
}

#[tauri::command]
pub fn delete_calendar_source(
    state: State<'_, AppState>,
    source_id: String,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::delete_calendar_source(
        db.conn(),
        &source_id,
    )?)
}

fn normalize_ics_url(raw: &str) -> Result<String, CommandError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CommandError {
            code: "validation",
            message: "validation error: calendar URL cannot be empty".into(),
        });
    }

    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = trimmed.strip_prefix("webcal://").or_else(|| {
        if lower.starts_with("webcal://") {
            Some(&trimmed[9..])
        } else {
            None
        }
    }) {
        return Ok(format!("https://{rest}"));
    }

    if lower.starts_with("https://") || lower.starts_with("http://") {
        Ok(trimmed.to_string())
    } else {
        Err(CommandError {
            code: "validation",
            message: "validation error: calendar URL must start with https://, http://, or webcal://".into(),
        })
    }
}

async fn fetch_ics_over_http(url: &str) -> Result<String, CommandError> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(ICS_HTTP_TIMEOUT_SECS))
        .user_agent("StudyNexusDesktop/0.1")
        .build()
        .map_err(|err| CommandError {
            code: "network",
            message: format!("failed to initialize HTTP client: {err}"),
        })?;

    let response = client.get(url).send().await.map_err(|err| CommandError {
        code: "network",
        message: format!(
            "could not reach calendar URL (offline or timed out); cached events were kept: {err}"
        ),
    })?;

    let status = response.status();
    if !status.is_success() {
        return Err(CommandError {
            code: "network",
            message: format!("calendar server returned HTTP {status}; cached events were kept"),
        });
    }

    let bytes = response.bytes().await.map_err(|err| CommandError {
        code: "network",
        message: format!("failed reading calendar response body: {err}"),
    })?;

    if bytes.len() > MAX_ICS_BYTES {
        return Err(CommandError {
            code: "validation",
            message: "calendar feed exceeds 5 MB limit".into(),
        });
    }

    String::from_utf8(bytes.to_vec()).map_err(|_| CommandError {
        code: "validation",
        message: "calendar feed is not valid UTF-8 text".into(),
    })
}

/// Spawns a background thread that refreshes active URL `.ics` feeds 15 seconds after startup
/// and every 60 minutes thereafter. Keeps cached events intact and logs warnings when offline.
pub fn spawn_ics_auto_refresh<R: Runtime>(
    app: AppHandle<R>,
    db: std::sync::Arc<std::sync::Mutex<crate::db::Database>>,
) {
    std::thread::Builder::new()
        .name("studynexus-ics-sync".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_secs(15));
            loop {
                let active_url_sources: Vec<(String, String, String)> = {
                    let Ok(guard) = db.lock() else {
                        std::thread::sleep(Duration::from_secs(3600));
                        continue;
                    };
                    timetable_repo::list_calendar_sources(guard.conn())
                        .unwrap_or_default()
                        .into_iter()
                        .filter(|s| s.active && s.source_kind == "url")
                        .filter_map(|s| s.ical_url.map(|u| (s.id, s.name, u)))
                        .collect()
                };

                let mut any_updated = false;
                for (source_id, name, raw_url) in active_url_sources {
                    let Ok(url) = normalize_ics_url(&raw_url) else {
                        continue;
                    };
                    match tauri::async_runtime::block_on(fetch_ics_over_http(&url)) {
                        Ok(raw_ics) => {
                            let saved = {
                                let Ok(guard) = db.lock() else {
                                    continue;
                                };
                                timetable_repo::update_ics_source_raw(
                                    guard.conn(),
                                    &source_id,
                                    &raw_ics,
                                    Utc::now(),
                                )
                            };
                            match saved {
                                Ok(rec) => {
                                    any_updated = true;
                                    tauri_plugin_log::log::info!(
                                        "Auto-refreshed .ics feed '{}' ({} events)",
                                        rec.name,
                                        rec.event_count
                                    );
                                }
                                Err(err) => {
                                    tauri_plugin_log::log::warn!(
                                        "Failed saving auto-refreshed .ics feed '{name}': {err}"
                                    );
                                }
                            }
                        }
                        Err(err) => {
                            tauri_plugin_log::log::warn!(
                                "Skipped auto-refresh for .ics feed '{name}': {}",
                                err.message
                            );
                        }
                    }
                }

                if any_updated {
                    let _ = app.emit("data:changed", ());
                }

                std::thread::sleep(Duration::from_secs(3600));
            }
        })
        .ok();
}
