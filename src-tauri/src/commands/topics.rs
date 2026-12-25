//! Tauri commands for milestone topics.

use tauri::{AppHandle, Runtime, State};

use crate::db::models::{ToggleTopicResult, TopicRecord, TopicResource};
use crate::db::topic_repo;
use crate::state::AppState;

use super::timer::unlink_deleted;
use super::{notify_data_changed, CommandError};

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
    notify_data_changed(&app);
    Ok(res)
}

#[tauri::command]
pub fn add_topic<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    milestone_id: String,
    title: String,
) -> Result<TopicRecord, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        topic_repo::add_topic(db.conn_mut(), &milestone_id, &title)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn update_topic_title<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
    title: String,
) -> Result<TopicRecord, CommandError> {
    let result = {
        let db = state.lock_db()?;
        topic_repo::update_topic_title(db.conn(), &topic_id, &title)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn delete_topic<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    topic_id: String,
) -> Result<(), CommandError> {
    topic_repo::delete_topic(state.lock_db()?.conn_mut(), &topic_id)?;
    unlink_deleted(&app, &state);
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn reorder_topics<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    milestone_id: String,
    ordered_ids: Vec<String>,
) -> Result<Vec<TopicRecord>, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        topic_repo::reorder_topics(db.conn_mut(), &milestone_id, &ordered_ids)?
    };
    notify_data_changed(&app);
    Ok(result)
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
    notify_data_changed(&app);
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
    notify_data_changed(&app);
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
    notify_data_changed(&app);
    Ok(topic)
}
