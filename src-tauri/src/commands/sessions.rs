//! Tauri commands for study sessions and derived stats.

use chrono::Utc;
use tauri::State;

use crate::db::models::{
    AnalyticsOverview, LogSessionInput, OverallStats, SessionFilter, SessionRecord,
    UpdateSessionInput,
};
use crate::db::session_repo;
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn log_session(
    state: State<'_, AppState>,
    input: LogSessionInput,
) -> Result<SessionRecord, CommandError> {
    let mut db = state.lock_db()?;
    Ok(session_repo::log_session(db.conn_mut(), input)?)
}

#[tauri::command]
pub fn list_sessions(
    state: State<'_, AppState>,
    filter: Option<SessionFilter>,
) -> Result<Vec<SessionRecord>, CommandError> {
    let db = state.lock_db()?;
    Ok(session_repo::list_sessions(
        db.conn(),
        filter.unwrap_or_default(),
    )?)
}

#[tauri::command]
pub fn update_session(
    state: State<'_, AppState>,
    session_id: String,
    input: UpdateSessionInput,
) -> Result<SessionRecord, CommandError> {
    let mut db = state.lock_db()?;
    Ok(session_repo::update_session(
        db.conn_mut(),
        &session_id,
        input,
    )?)
}

#[tauri::command]
pub fn delete_session(state: State<'_, AppState>, session_id: String) -> Result<(), CommandError> {
    let mut db = state.lock_db()?;
    Ok(session_repo::delete_session(db.conn_mut(), &session_id)?)
}

#[tauri::command]
pub fn bulk_delete_sessions(
    state: State<'_, AppState>,
    session_ids: Vec<String>,
) -> Result<usize, CommandError> {
    let mut db = state.lock_db()?;
    Ok(session_repo::bulk_delete_sessions(
        db.conn_mut(),
        &session_ids,
    )?)
}

#[tauri::command]
pub fn get_stats(state: State<'_, AppState>) -> Result<OverallStats, CommandError> {
    let db = state.lock_db()?;
    Ok(session_repo::get_stats(db.conn(), Utc::now())?)
}

#[tauri::command]
pub fn get_analytics_overview(
    state: State<'_, AppState>,
) -> Result<AnalyticsOverview, CommandError> {
    let db = state.lock_db()?;
    Ok(session_repo::get_analytics_overview(db.conn(), Utc::now())?)
}
