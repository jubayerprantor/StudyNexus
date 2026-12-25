//! Tauri commands for subjects, roadmaps, milestones, and resources.

use studynexus_core::parser::{parse_markdown_table, ParsedMilestone};
use tauri::{AppHandle, Runtime, State};

use crate::db::models::{
    AddResourceInput, CreateMilestoneInput, CreateRoadmapInput, MilestoneWithTopics,
    ResourceRecord, RoadmapDetail, RoadmapListFilter, RoadmapSummary, UpdateMilestoneInput,
    UpdateResourceInput, UpdateRoadmapInput,
};
use crate::db::roadmap_repo;
use crate::state::AppState;

use super::timer::unlink_deleted;
use super::{notify_data_changed, CommandError};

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
pub fn create_roadmap<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: CreateRoadmapInput,
) -> Result<RoadmapDetail, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        roadmap_repo::create_roadmap(db.conn_mut(), input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn update_roadmap<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
    input: UpdateRoadmapInput,
) -> Result<RoadmapDetail, CommandError> {
    let result = {
        let db = state.lock_db()?;
        roadmap_repo::update_roadmap(db.conn(), &roadmap_id, input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn archive_roadmap<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<RoadmapSummary, CommandError> {
    let result = {
        let db = state.lock_db()?;
        roadmap_repo::archive_roadmap(db.conn(), &roadmap_id)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn restore_roadmap<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<RoadmapSummary, CommandError> {
    let result = {
        let db = state.lock_db()?;
        roadmap_repo::restore_roadmap(db.conn(), &roadmap_id)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn delete_roadmap_permanently<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<(), CommandError> {
    roadmap_repo::delete_roadmap_permanently(state.lock_db()?.conn(), &roadmap_id)?;
    unlink_deleted(&app, &state);
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn add_milestone<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
    input: CreateMilestoneInput,
) -> Result<MilestoneWithTopics, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        roadmap_repo::add_milestone(db.conn_mut(), &roadmap_id, input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn update_milestone<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    milestone_id: String,
    input: UpdateMilestoneInput,
) -> Result<(), CommandError> {
    {
        let db = state.lock_db()?;
        roadmap_repo::update_milestone(db.conn(), &milestone_id, input)?;
    }
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn delete_milestone<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    milestone_id: String,
) -> Result<(), CommandError> {
    roadmap_repo::delete_milestone(state.lock_db()?.conn(), &milestone_id)?;
    unlink_deleted(&app, &state);
    notify_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn reorder_milestones<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    roadmap_id: String,
    ordered_ids: Vec<String>,
) -> Result<Vec<MilestoneWithTopics>, CommandError> {
    let result = {
        let mut db = state.lock_db()?;
        roadmap_repo::reorder_milestones(db.conn_mut(), &roadmap_id, &ordered_ids)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn add_resource<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    input: AddResourceInput,
) -> Result<ResourceRecord, CommandError> {
    let result = {
        let db = state.lock_db()?;
        roadmap_repo::add_resource(db.conn(), input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn update_resource<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    resource_id: String,
    input: UpdateResourceInput,
) -> Result<ResourceRecord, CommandError> {
    let result = {
        let db = state.lock_db()?;
        roadmap_repo::update_resource(db.conn(), &resource_id, input)?
    };
    notify_data_changed(&app);
    Ok(result)
}

#[tauri::command]
pub fn delete_resource<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    resource_id: String,
) -> Result<(), CommandError> {
    {
        let db = state.lock_db()?;
        roadmap_repo::delete_resource(db.conn(), &resource_id)?;
    }
    notify_data_changed(&app);
    Ok(())
}
