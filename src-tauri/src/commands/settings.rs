//! Tauri commands for user settings and daily quotes.

use chrono::Utc;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::db::models::{
    QuoteOutput, SettingsRecord, StreakPolicyState, UpdateSettingsInput, UpdateStreakPolicyInput,
};
use crate::db::{settings_repo, today_repo};
use crate::state::AppState;

use super::{notify_data_changed, CommandError};

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<SettingsRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::get_settings(db.conn())?)
}

#[tauri::command]
pub fn update_settings<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: UpdateSettingsInput,
) -> Result<SettingsRecord, CommandError> {
    let updated = {
        let db = state.lock_db()?;
        let updated = settings_repo::update_settings(db.conn(), input)?;
        today_repo::cleanup_completed_one_off_tasks(db.conn(), Utc::now())?;
        updated
    };
    let timer_payload = state.timer.sync_from_settings(&updated)?;
    let _ = app.emit("timer:state", &timer_payload);
    // The companion widget shows settings too, such as the time format.
    notify_data_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub fn get_quote(state: State<'_, AppState>) -> Result<Option<QuoteOutput>, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::get_daily_quote(db.conn(), Utc::now())?)
}

#[tauri::command]
pub fn get_streak_policy(state: State<'_, AppState>) -> Result<StreakPolicyState, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::get_streak_policy_state(
        db.conn(),
        Utc::now(),
    )?)
}

#[tauri::command]
pub fn update_streak_policy<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: UpdateStreakPolicyInput,
) -> Result<StreakPolicyState, CommandError> {
    let updated = {
        let db = state.lock_db()?;
        settings_repo::update_streak_policy(db.conn(), input, Utc::now())?
    };
    notify_data_changed(&app);
    Ok(updated)
}
