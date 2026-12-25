//! Tauri commands for milestone topics.

use tauri::{AppHandle, Emitter, Runtime, State};

use crate::db::models::{ToggleTopicResult, TopicRecord, TopicResource};
use crate::db::topic_repo;
use crate::state::AppState;

use super::timer::unlink_deleted;
use super::CommandError;

#[tauri::command]
pub fn toggle_topic<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
    done: bool,
) -> Result<ToggleTopicResult, CommandError> {
    let res = {
        let mut db = state.lock_db()?;
        topic_repo::toggle_topic(db.conn_mut(), &topic_id, done)?
    };
    let _ = app.emit("data:changed", ());
    Ok(res)
}

#[tauri::command]
pub fn add_topic(
    state: State<'_, AppState>,
    milestone_id: String,
    title: String,
) -> Result<TopicRecord, CommandError> {
    let mut db = state.lock_db()?;
    Ok(topic_repo::add_topic(db.conn_mut(), &milestone_id, &title)?)
}

#[tauri::command]
pub fn update_topic_title(
    state: State<'_, AppState>,
    topic_id: String,
    title: String,
) -> Result<TopicRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(topic_repo::update_topic_title(
        db.conn(),
        &topic_id,
        &title,
    )?)
}

#[tauri::command]
pub fn delete_topic<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
) -> Result<(), CommandError> {
    topic_repo::delete_topic(state.lock_db()?.conn_mut(), &topic_id)?;
    unlink_deleted(&app, &state);
    Ok(())
}

#[tauri::command]
pub fn reorder_topics(
    state: State<'_, AppState>,
    milestone_id: String,
    ordered_ids: Vec<String>,
) -> Result<Vec<TopicRecord>, CommandError> {
    let mut db = state.lock_db()?;
    Ok(topic_repo::reorder_topics(
        db.conn_mut(),
        &milestone_id,
        &ordered_ids,
    )?)
}

#[tauri::command]
pub fn update_topic_notes<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
    notes_markdown: Option<String>,
) -> Result<TopicRecord, CommandError> {
    let topic = {
        let db = state.lock_db()?;
        topic_repo::update_topic_notes(db.conn(), &topic_id, notes_markdown)?
    };
    let _ = app.emit("data:changed", ());
    Ok(topic)
}

#[tauri::command]
pub fn update_topic_resources<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
    resources: Vec<TopicResource>,
) -> Result<TopicRecord, CommandError> {
    let topic = {
        let db = state.lock_db()?;
        topic_repo::update_topic_resources(db.conn(), &topic_id, resources)?
    };
    let _ = app.emit("data:changed", ());
    Ok(topic)
}

#[tauri::command]
pub fn move_topic_to_milestone<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
    target_milestone_id: String,
) -> Result<TopicRecord, CommandError> {
    let topic = {
        let mut db = state.lock_db()?;
        topic_repo::move_topic_to_milestone(db.conn_mut(), &topic_id, &target_milestone_id)?
    };
    let _ = app.emit("data:changed", ());
    Ok(topic)
}
