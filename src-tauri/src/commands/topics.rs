//! Tauri commands for milestone topics.

use tauri::State;

use crate::db::models::{ToggleTopicResult, TopicRecord};
use crate::db::topic_repo;
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn toggle_topic(
    state: State<'_, AppState>,
    topic_id: String,
    done: bool,
) -> Result<ToggleTopicResult, CommandError> {
    let mut db = state.lock_db()?;
    Ok(topic_repo::toggle_topic(db.conn_mut(), &topic_id, done)?)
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
pub fn delete_topic(state: State<'_, AppState>, topic_id: String) -> Result<(), CommandError> {
    let mut db = state.lock_db()?;
    Ok(topic_repo::delete_topic(db.conn_mut(), &topic_id)?)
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
