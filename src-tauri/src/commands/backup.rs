//! Tauri commands for JSON backup export/import and Markdown roadmap export.

use chrono::Utc;
use tauri::State;

use crate::db::backup_repo::{self, BackupImportSummary, ImportMode};
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn export_backup_json(state: State<'_, AppState>) -> Result<String, CommandError> {
    let db = state.lock_db()?;
    Ok(backup_repo::export_backup_json(db.conn(), Utc::now())?)
}

#[tauri::command]
pub fn import_backup_json(
    state: State<'_, AppState>,
    raw_json: String,
    mode: ImportMode,
) -> Result<BackupImportSummary, CommandError> {
    let mut db = state.lock_db()?;
    Ok(backup_repo::import_backup_json(
        db.conn_mut(),
        &raw_json,
        mode,
        Utc::now(),
    )?)
}

#[tauri::command]
pub fn export_roadmap_markdown(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<String, CommandError> {
    let db = state.lock_db()?;
    Ok(backup_repo::export_roadmap_markdown(db.conn(), &roadmap_id)?)
}
