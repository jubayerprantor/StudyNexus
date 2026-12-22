//! Tauri commands for the Rust timer service.

use studynexus_core::timer::TimerMode;
use tauri::{AppHandle, Emitter, Runtime, State};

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
pub async fn open_float_window<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    crate::desktop::open_float_window(&app).map_err(|e| CommandError {
        code: "internal",
        message: e.to_string(),
    })
}

#[tauri::command]
pub async fn close_float_window<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    crate::desktop::close_float_window(&app);
    Ok(())
}

#[tauri::command]
pub async fn focus_main_window<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    crate::desktop::show_main_window(&app);
    Ok(())
}
