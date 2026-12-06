//! Tauri commands for user settings and daily quotes.

use chrono::Utc;
use tauri::State;

use crate::db::models::{QuoteOutput, SettingsRecord, UpdateSettingsInput};
use crate::db::settings_repo;
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<SettingsRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::get_settings(db.conn())?)
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    input: UpdateSettingsInput,
) -> Result<SettingsRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::update_settings(db.conn(), input)?)
}

#[tauri::command]
pub fn get_quote(state: State<'_, AppState>) -> Result<Option<QuoteOutput>, CommandError> {
    let db = state.lock_db()?;
    Ok(settings_repo::get_daily_quote(db.conn(), Utc::now())?)
}
