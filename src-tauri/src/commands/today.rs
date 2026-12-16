//! Tauri commands for the Today overview and quick tasks.

use chrono::Utc;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::db::models::{
    CreateOneOffTaskInput, NextUpOneOffItem, TodayOverview, UpdateOneOffTaskInput,
};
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
pub fn update_one_off_task<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    task_id: String,
    input: UpdateOneOffTaskInput,
) -> Result<NextUpOneOffItem, CommandError> {
    let item = {
        let db = state.lock_db()?;
        today_repo::update_one_off_task(db.conn(), &task_id, input)?
    };
    let _ = app.emit("data:changed", ());
    Ok(item)
}

#[tauri::command]
pub fn move_one_off_task_to_tomorrow<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<NextUpOneOffItem, CommandError> {
    let item = {
        let db = state.lock_db()?;
        today_repo::move_one_off_task_to_tomorrow(db.conn(), &task_id, Utc::now())?
    };
    let _ = app.emit("data:changed", ());
    Ok(item)
}

#[tauri::command]
pub fn move_unfinished_tasks_to_tomorrow<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let moved = {
        let db = state.lock_db()?;
        today_repo::move_unfinished_tasks_to_tomorrow(db.conn(), Utc::now())?
    };
    let _ = app.emit("data:changed", ());
    Ok(moved)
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
