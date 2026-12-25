//! Tauri commands for the Timetable view, schedule CRUD, and `.ics` calendar feeds.

use std::time::Duration;

use chrono::Utc;
use tauri::{AppHandle, Runtime, State};

use crate::db::models::{
    AddIcsFileInput, AddIcsUrlInput, CalendarSourceRecord, CreateScheduleInput, ScheduleRecord,
    ScheduleRepeat, TimetableWeekView, UpdateCalendarSourceInput, UpdateScheduleInput,
};
use crate::db::{timetable_repo, today_repo};
use crate::state::AppState;

use super::{notify_data_changed, CommandError};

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

/// Returns the next dates of a routine that is still being entered.
#[tauri::command]
pub fn preview_repeat_dates(
    state: State<'_, AppState>,
    date: String,
    repeat: Option<ScheduleRepeat>,
    skipped_dates: Option<Vec<String>>,
) -> Result<Vec<String>, CommandError> {
    let db = state.lock_db()?;
    Ok(timetable_repo::preview_repeat_dates(
        db.conn(),
        &date,
        repeat,
        &skipped_dates.unwrap_or_default(),
        Utc::now(),
    )?)
}

#[tauri::command]
pub fn create_schedule<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: CreateScheduleInput,
) -> Result<Vec<ScheduleRecord>, CommandError> {
    let result = {
        let db = state.lock_db()?;
        timetable_repo::create_schedule(db.conn(), input)?
    };
    notify_data_changed(&app);
    Ok(result)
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
    notify_data_changed(&app);
    Ok(updated)
}

/// Skips one date of a repeating routine, or puts it back.
#[tauri::command]
pub fn set_schedule_skipped<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    schedule_id: String,
    date: String,
    skipped: bool,
) -> Result<ScheduleRecord, CommandError> {
    let updated = {
        let db = state.lock_db()?;
        timetable_repo::set_schedule_skipped(db.conn(), &schedule_id, &date, skipped)?
    };
    notify_data_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub fn delete_schedule<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    schedule_id: String,
) -> Result<(), CommandError> {
    {
        let db = state.lock_db()?;
        timetable_repo::delete_schedule(db.conn(), &schedule_id)?;
    }
    notify_data_changed(&app);
    Ok(())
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
    notify_data_changed(&app);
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
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn add_ics_file_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: AddIcsFileInput,
) -> Result<CalendarSourceRecord, CommandError> {
    if input.raw_ics.len() > MAX_ICS_BYTES {
        return Err(CommandError {
            code: "validation",
            message: "validation error: calendar file exceeds 5 MB limit".into(),
        });
    }
    let result = {
        let db = state.lock_db()?;
        timetable_repo::save_ics_source(
            db.conn(),
            &input.name,
            "file",
            None,
            &input.raw_ics,
            input.color.as_deref(),
            Utc::now(),
        )?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub async fn add_ics_url_source<R: Runtime>(
    app: AppHandle<R>,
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

    let result = {
        let db = state.lock_db()?;
        timetable_repo::save_ics_source(
            db.conn(),
            &name,
            "url",
            Some(&normalized_url),
            &raw_ics,
            input.color.as_deref(),
            Utc::now(),
        )?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub async fn refresh_ics_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    source_id: String,
) -> Result<CalendarSourceRecord, CommandError> {
    let raw_url = {
        let db = state.lock_db()?;
        timetable_repo::get_calendar_source_url(db.conn(), &source_id)?
    };
    let normalized_url = normalize_ics_url(&raw_url)?;
    let raw_ics = fetch_ics_over_http(&normalized_url).await?;

    let result = {
        let db = state.lock_db()?;
        timetable_repo::update_ics_source_raw(db.conn(), &source_id, &raw_ics, Utc::now())?
    };
    notify_data_changed(&app);
    Ok(result)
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
    notify_data_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub fn toggle_calendar_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    source_id: String,
    active: bool,
) -> Result<CalendarSourceRecord, CommandError> {
    let result = {
        let db = state.lock_db()?;
        timetable_repo::toggle_calendar_source(db.conn(), &source_id, active)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn delete_calendar_source<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    source_id: String,
) -> Result<(), CommandError> {
    {
        let db = state.lock_db()?;
        timetable_repo::delete_calendar_source(db.conn(), &source_id)?;
    }
    notify_data_changed(&app);
    Ok(())
}

fn is_forbidden_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || (o[0] == 100 && (o[1] & 0b1100_0000) == 64) // CGNAT 100.64.0.0/10
                || o[0] == 0
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_forbidden_ip(std::net::IpAddr::V4(mapped));
            }
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00 // unique local fc00::/7
                || (seg0 & 0xffc0) == 0xfe80 // link-local fe80::/10
        }
    }
}

fn validate_public_https_url_sync(parsed: &url::Url) -> Result<(), String> {
    if parsed.scheme() != "https" {
        return Err("calendar URL must use https:// (or webcal://)".into());
    }
    let Some(host_str) = parsed.host_str() else {
        return Err("calendar URL is missing a host".into());
    };
    let host_lower = host_str.trim_end_matches('.').to_ascii_lowercase();
    if host_lower.is_empty()
        || host_lower == "localhost"
        || host_lower.ends_with(".localhost")
        || host_lower.ends_with(".local")
        || host_lower.ends_with(".internal")
    {
        return Err("calendar URL cannot target localhost or local network hosts".into());
    }
    match parsed.host() {
        Some(url::Host::Ipv4(v4)) => {
            if is_forbidden_ip(std::net::IpAddr::V4(v4)) {
                return Err("calendar URL cannot target private or loopback IP addresses".into());
            }
        }
        Some(url::Host::Ipv6(v6)) => {
            if is_forbidden_ip(std::net::IpAddr::V6(v6)) {
                return Err("calendar URL cannot target private or loopback IP addresses".into());
            }
        }
        Some(url::Host::Domain(domain)) => {
            let port = parsed.port_or_known_default().unwrap_or(443);
            if let Ok(addrs) = std::net::ToSocketAddrs::to_socket_addrs(&(domain, port)) {
                for addr in addrs {
                    if is_forbidden_ip(addr.ip()) {
                        return Err(
                            "calendar URL resolves to a private or loopback IP address".into()
                        );
                    }
                }
            }
        }
        None => return Err("calendar URL has an invalid host".into()),
    }
    Ok(())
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
    let candidate = if lower.starts_with("webcal://") {
        format!("https://{}", &trimmed[9..])
    } else if lower.starts_with("https://") {
        trimmed.to_string()
    } else {
        return Err(CommandError {
            code: "validation",
            message: "validation error: calendar URL must start with https:// or webcal://".into(),
        });
    };

    let parsed = url::Url::parse(&candidate).map_err(|_| CommandError {
        code: "validation",
        message: "validation error: invalid calendar URL".into(),
    })?;
    validate_public_https_url_sync(&parsed).map_err(|msg| CommandError {
        code: "validation",
        message: format!("validation error: {msg}"),
    })?;

    Ok(parsed.to_string())
}

fn sanitize_reqwest_error(err: &reqwest::Error) -> &'static str {
    if err.is_timeout() {
        "request timed out"
    } else if err.is_redirect() {
        "redirect blocked or too many redirects"
    } else if err.is_connect() {
        "connection failed"
    } else if let Some(status) = err.status() {
        if status.is_client_error() {
            "HTTP 4xx error"
        } else if status.is_server_error() {
            "HTTP 5xx error"
        } else {
            "HTTP error"
        }
    } else {
        "network error"
    }
}

async fn fetch_ics_over_http(url: &str) -> Result<String, CommandError> {
    let parsed = url::Url::parse(url).map_err(|_| CommandError {
        code: "validation",
        message: "validation error: invalid calendar URL".into(),
    })?;
    validate_public_https_url_sync(&parsed).map_err(|msg| CommandError {
        code: "validation",
        message: format!("validation error: {msg}"),
    })?;

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("too many redirects");
        }
        if let Err(msg) = validate_public_https_url_sync(attempt.url()) {
            return attempt.error(msg);
        }
        attempt.follow()
    });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(ICS_HTTP_TIMEOUT_SECS))
        .redirect(redirect_policy)
        .user_agent("StudyNexusDesktop/0.1")
        .build()
        .map_err(|_| CommandError {
            code: "network",
            message: "failed to initialize HTTP client".into(),
        })?;

    let mut response = client
        .get(parsed)
        .send()
        .await
        .map_err(|err| CommandError {
            code: "network",
            message: format!(
                "could not reach calendar URL ({}); cached events were kept",
                sanitize_reqwest_error(&err)
            ),
        })?;

    let status = response.status();
    if !status.is_success() {
        return Err(CommandError {
            code: "network",
            message: format!("calendar server returned HTTP {status}; cached events were kept"),
        });
    }

    if let Some(len) = response.content_length() {
        if len > MAX_ICS_BYTES as u64 {
            return Err(CommandError {
                code: "validation",
                message: "calendar feed exceeds 5 MB limit".into(),
            });
        }
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|err| CommandError {
        code: "network",
        message: format!(
            "failed reading calendar response body ({})",
            sanitize_reqwest_error(&err)
        ),
    })? {
        if bytes.len().saturating_add(chunk.len()) > MAX_ICS_BYTES {
            return Err(CommandError {
                code: "validation",
                message: "calendar feed exceeds 5 MB limit".into(),
            });
        }
        bytes.extend_from_slice(&chunk);
    }

    String::from_utf8(bytes).map_err(|_| CommandError {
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
            for _ in 0..15 {
                if crate::desktop::is_background_shutdown() {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            let mut backoff_secs: u64 = 60;
            loop {
                if crate::desktop::is_background_shutdown() {
                    return;
                }
                let active_url_sources: Vec<(String, String)> = {
                    let Ok(guard) = db.lock() else {
                        tauri_plugin_log::log::error!(".ics auto-refresh failed locking database");
                        for _ in 0..60 {
                            if crate::desktop::is_background_shutdown() {
                                return;
                            }
                            std::thread::sleep(Duration::from_secs(1));
                        }
                        continue;
                    };
                    timetable_repo::list_calendar_sources(guard.conn())
                        .unwrap_or_default()
                        .into_iter()
                        .filter(|s| s.active && s.source_kind == "url")
                        .filter_map(|s| s.ical_url.map(|u| (s.id, u)))
                        .collect()
                };

                let mut any_updated = false;
                let mut any_failed = false;
                for (source_id, raw_url) in active_url_sources {
                    if crate::desktop::is_background_shutdown() {
                        return;
                    }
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
                                        "Auto-refreshed .ics feed {} ({} events, {} skipped)",
                                        rec.id,
                                        rec.event_count,
                                        rec.skipped_events
                                    );
                                }
                                Err(err) => {
                                    any_failed = true;
                                    tauri_plugin_log::log::warn!(
                                        "Failed saving auto-refreshed .ics feed {source_id}: {err}"
                                    );
                                }
                            }
                        }
                        Err(err) => {
                            any_failed = true;
                            tauri_plugin_log::log::warn!(
                                "Skipped auto-refresh for .ics feed {source_id}: {}",
                                err.message
                            );
                        }
                    }
                }

                if any_updated {
                    notify_data_changed(&app);
                }

                let sleep_secs = if any_failed {
                    let wait = backoff_secs;
                    backoff_secs = (backoff_secs * 5).min(3600);
                    wait
                } else {
                    backoff_secs = 60;
                    3600
                };
                for _ in 0..sleep_secs {
                    if crate::desktop::is_background_shutdown() {
                        return;
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
        })
        .ok();
}
