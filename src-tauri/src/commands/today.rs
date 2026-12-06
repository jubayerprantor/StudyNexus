//! Tauri commands for the Today overview and quick tasks.

use chrono::Utc;
use tauri::State;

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
pub fn create_one_off_task(
    state: State<'_, AppState>,
    input: CreateOneOffTaskInput,
) -> Result<NextUpOneOffItem, CommandError> {
    let db = state.lock_db()?;
    Ok(today_repo::create_one_off_task(
        db.conn(),
        input,
        Utc::now(),
    )?)
}

#[tauri::command]
pub fn toggle_one_off_task(
    state: State<'_, AppState>,
    task_id: String,
    done: bool,
) -> Result<NextUpOneOffItem, CommandError> {
    let db = state.lock_db()?;
    Ok(today_repo::toggle_one_off_task(
        db.conn(),
        &task_id,
        done,
    )?)
}

#[tauri::command]
pub fn toggle_schedule_completion(
    state: State<'_, AppState>,
    schedule_id: String,
    date: String,
    done: bool,
) -> Result<bool, CommandError> {
    let db = state.lock_db()?;
    Ok(today_repo::toggle_schedule_completion(
        db.conn(),
        &schedule_id,
        &date,
        done,
    )?)
}
