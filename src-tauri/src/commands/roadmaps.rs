//! Tauri commands for subjects, roadmaps, milestones, and resources.

use studynexus_core::parser::{parse_markdown_table, ParsedMilestone};
use tauri::State;

use crate::db::models::{
    AddResourceInput, CreateMilestoneInput, CreateRoadmapInput, CreateSubjectInput,
    MilestoneWithTopics, ResourceRecord, RoadmapDetail, RoadmapListFilter, RoadmapSummary,
    SubjectRecord, UpdateMilestoneInput, UpdateResourceInput, UpdateRoadmapInput,
};
use crate::db::roadmap_repo;
use crate::state::AppState;

use super::CommandError;

#[tauri::command]
pub fn list_subjects(state: State<'_, AppState>) -> Result<Vec<SubjectRecord>, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::list_subjects(db.conn())?)
}

#[tauri::command]
pub fn create_subject(
    state: State<'_, AppState>,
    input: CreateSubjectInput,
) -> Result<SubjectRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::create_subject(db.conn(), input)?)
}

#[tauri::command]
pub fn list_roadmaps(
    state: State<'_, AppState>,
    filter: Option<RoadmapListFilter>,
) -> Result<Vec<RoadmapSummary>, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::list_roadmaps(
        db.conn(),
        filter.unwrap_or_default(),
    )?)
}

#[tauri::command]
pub fn get_roadmap(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<RoadmapDetail, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::get_roadmap(db.conn(), &roadmap_id)?)
}

#[tauri::command]
pub fn parse_roadmap_markdown(markdown: String) -> Result<Vec<ParsedMilestone>, CommandError> {
    parse_markdown_table(&markdown)
        .map_err(|e| CommandError::from(crate::db::DbError::CoreParse(e)))
}

#[tauri::command]
pub fn create_roadmap(
    state: State<'_, AppState>,
    input: CreateRoadmapInput,
) -> Result<RoadmapDetail, CommandError> {
    let mut db = state.lock_db()?;
    Ok(roadmap_repo::create_roadmap(db.conn_mut(), input)?)
}

#[tauri::command]
pub fn update_roadmap(
    state: State<'_, AppState>,
    roadmap_id: String,
    input: UpdateRoadmapInput,
) -> Result<RoadmapDetail, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::update_roadmap(db.conn(), &roadmap_id, input)?)
}

#[tauri::command]
pub fn archive_roadmap(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<RoadmapSummary, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::archive_roadmap(db.conn(), &roadmap_id)?)
}

#[tauri::command]
pub fn restore_roadmap(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<RoadmapSummary, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::restore_roadmap(db.conn(), &roadmap_id)?)
}

#[tauri::command]
pub fn delete_roadmap_permanently(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::delete_roadmap_permanently(
        db.conn(),
        &roadmap_id,
    )?)
}

#[tauri::command]
pub fn add_milestone(
    state: State<'_, AppState>,
    roadmap_id: String,
    input: CreateMilestoneInput,
) -> Result<MilestoneWithTopics, CommandError> {
    let mut db = state.lock_db()?;
    Ok(roadmap_repo::add_milestone(
        db.conn_mut(),
        &roadmap_id,
        input,
    )?)
}

#[tauri::command]
pub fn update_milestone(
    state: State<'_, AppState>,
    milestone_id: String,
    input: UpdateMilestoneInput,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::update_milestone(
        db.conn(),
        &milestone_id,
        input,
    )?)
}

#[tauri::command]
pub fn delete_milestone(
    state: State<'_, AppState>,
    milestone_id: String,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::delete_milestone(db.conn(), &milestone_id)?)
}

#[tauri::command]
pub fn reorder_milestones(
    state: State<'_, AppState>,
    roadmap_id: String,
    ordered_ids: Vec<String>,
) -> Result<Vec<MilestoneWithTopics>, CommandError> {
    let mut db = state.lock_db()?;
    Ok(roadmap_repo::reorder_milestones(
        db.conn_mut(),
        &roadmap_id,
        &ordered_ids,
    )?)
}

#[tauri::command]
pub fn add_resource(
    state: State<'_, AppState>,
    input: AddResourceInput,
) -> Result<ResourceRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::add_resource(db.conn(), input)?)
}

#[tauri::command]
pub fn update_resource(
    state: State<'_, AppState>,
    resource_id: String,
    input: UpdateResourceInput,
) -> Result<ResourceRecord, CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::update_resource(
        db.conn(),
        &resource_id,
        input,
    )?)
}

#[tauri::command]
pub fn delete_resource(
    state: State<'_, AppState>,
    resource_id: String,
) -> Result<(), CommandError> {
    let db = state.lock_db()?;
    Ok(roadmap_repo::delete_resource(db.conn(), &resource_id)?)
}
