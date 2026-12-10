//! Tauri commands for the Today overview and quick tasks.

use chrono::Utc;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::db::models::{CreateOneOffTaskInput, NextUpOneOffItem, TodayOverview};
use crate::db::today_repo;
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn get_today_overview(state: State<'_, AppState>) -> Result<TodayOverview, CommandError> {
    let db = state.lock_db()?;
    Ok(today_repo::get_today_overview(db.conn(), Utc::now())?)
}

#[tauri::command]
pub fn create_one_off_task<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: CreateOneOffTaskInput,
) -> Result<NextUpOneOffItem, CommandError> {
    let item = {
        let db = state.lock_db()?;
        today_repo::create_one_off_task(db.conn(), input, Utc::now())?
    };
    let _ = app.emit("data:changed", ());
    Ok(item)
}

#[tauri::command]
pub fn toggle_one_off_task<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    task_id: String,
    done: bool,
) -> Result<NextUpOneOffItem, CommandError> {
    let item = {
        let db = state.lock_db()?;
        today_repo::toggle_one_off_task(db.conn(), &task_id, done)?
    };
    let _ = app.emit("data:changed", ());
    Ok(item)
}

#[tauri::command]
pub fn toggle_schedule_completion<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    schedule_id: String,
    date: String,
    done: bool,
) -> Result<bool, CommandError> {
    let res = {
        let db = state.lock_db()?;
        today_repo::toggle_schedule_completion(db.conn(), &schedule_id, &date, done)?
    };
    let _ = app.emit("data:changed", ());
    Ok(res)
}

#[tauri::command]
pub fn clear_completed_one_off_tasks<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let deleted = {
        let db = state.lock_db()?;
        today_repo::clear_completed_one_off_tasks(db.conn())?
    };
    let _ = app.emit("data:changed", ());
    Ok(deleted)
}
