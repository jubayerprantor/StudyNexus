//! Tauri commands for study sessions and derived stats.

use chrono::Utc;
use tauri::{AppHandle, Runtime, State};

use crate::db::models::{
    AnalyticsOverview, LogSessionInput, OverallStats, SessionFilter, SessionRecord,
    UpdateSessionInput,
};
use crate::db::session_repo;
use crate::state::AppState;

use super::{notify_data_changed, CommandError};

#[tauri::command]
pub fn log_session<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: LogSessionInput,
) -> Result<SessionRecord, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        session_repo::log_session(db.conn_mut(), input)?
    };
    notify_data_changed(&app);
    Ok(result)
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
pub fn update_session<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    session_id: String,
    input: UpdateSessionInput,
) -> Result<SessionRecord, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        session_repo::update_session(db.conn_mut(), &session_id, input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn delete_session<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), CommandError> {
    {
        let mut db = state.lock_db()?;
        session_repo::delete_session(db.conn_mut(), &session_id)?;
    }
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn bulk_delete_sessions<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    session_ids: Vec<String>,
) -> Result<usize, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        session_repo::bulk_delete_sessions(db.conn_mut(), &session_ids)?
    };
    notify_data_changed(&app);
    Ok(result)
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
