//! Tauri commands for the Rust timer service.

use studynexus_core::timer::TimerMode;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::state::AppState;
use crate::timer::{ConfigureTimerSessionInput, TimerActionResult, TimerSyncPayload};

use super::CommandError;

fn emit_timer_events<R: Runtime>(
    app: &AppHandle<R>,
    db: &std::sync::Arc<std::sync::Mutex<crate::db::Database>>,
    result: &TimerActionResult,
) {
    if let Some(ref session) = result.logged_session {
        let _ = app.emit("timer:session-logged", session);
        crate::timer::trigger_daily_auto_backup_if_due(app, db, session);
    }
    let _ = app.emit("timer:state", &result.timer);
    crate::desktop::update_tray_tooltip(app, &result.timer);
}

/// Unlinks the timer from anything just deleted and tells the UI. Call after a delete or restore,
/// once the database lock is released. The delete already succeeded, so a failure is only logged.
pub(super) fn unlink_deleted<R: Runtime>(app: &AppHandle<R>, state: &AppState) {
    match state.timer.unlink_missing(&state.db_arc()) {
        Ok(Some(payload)) => {
            let _ = app.emit("timer:state", &payload);
        }
        Ok(None) => {}
        Err(err) => tauri_plugin_log::log::error!("Failed updating timer after a delete: {err}"),
    }
}

#[tauri::command]
pub fn timer_get_state<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerSyncPayload, CommandError> {
    let db = state.db_arc();
    let res = state.timer.get_state_with_events(&db)?;
    if let Some(ref session) = res.logged_session {
        if crate::desktop::should_notify_completion(&app) {
            crate::desktop::send_native_notification(
                &app,
                "Session logged",
                &format!("{} ({} min)", session.title, session.duration_minutes),
            );
        }
        emit_timer_events(&app, &db, &res);
    }
    Ok(res.timer)
}

#[tauri::command]
pub fn timer_start<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.start(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_pause<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.pause(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_stop<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.stop(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_reset<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.reset(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_discard<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.discard(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_add_time<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    minutes: u64,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.add_time(&db, minutes)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_set_session_durations<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    focus_mins: u64,
    break_mins: u64,
) -> Result<TimerSyncPayload, CommandError> {
    let payload = state.timer.set_session_durations(focus_mins, break_mins)?;
    let _ = app.emit("timer:state", &payload);
    Ok(payload)
}

#[tauri::command]
pub fn timer_set_mode<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    mode: TimerMode,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.set_mode(&db, mode)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_configure_session<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: ConfigureTimerSessionInput,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.configure_session(&db, input)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_record_interruption<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    // The companion widget is part of the session, so using it is no interruption.
    let widget_has_focus = app
        .get_webview_window("float")
        .is_some_and(|w| w.is_focused().unwrap_or(false));
    if widget_has_focus {
        return Ok(state.timer.get_state_with_events(&db)?);
    }
    let res = state.timer.record_interruption(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub fn timer_skip_break<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<TimerActionResult, CommandError> {
    let db = state.db_arc();
    let res = state.timer.skip_break(&db)?;
    emit_timer_events(&app, &db, &res);
    Ok(res)
}

#[tauri::command]
pub async fn close_float_window<R: Runtime>(
    app: AppHandle<R>,
    fullscreen: bool,
) -> Result<(), CommandError> {
    crate::desktop::replace_float_with_main(&app, fullscreen);
    Ok(())
}
