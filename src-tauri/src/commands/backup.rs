//! Tauri commands for JSON backup export/import, Markdown roadmap export,
//! and Phase D dual automatic snapshot backups (Local Sync Folder + Google Drive appData).

use std::path::Path;

use chrono::Utc;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::backup_sync::{self, BackupSyncStatus, SyncExecutionResult};
use crate::db::backup_repo::{self, BackupImportSummary, ImportMode};
use crate::desktop;
use crate::state::AppState;

use super::CommandError;

fn err_internal(msg: impl ToString) -> CommandError {
    CommandError {
        code: "internal",
        message: msg.to_string(),
    }
}

fn maybe_restore_themes_and_emit<R: Runtime>(app: &AppHandle<R>, raw_json: &str) {
    let (Ok(app_data_dir), Ok(app_config_dir)) =
        (app.path().app_data_dir(), app.path().app_config_dir())
    else {
        return;
    };
    let (themes, active_theme) = backup_repo::extract_backup_themes(raw_json);
    if themes.is_none() && active_theme.is_none() {
        return;
    }
    if let Ok(restored_active) = desktop::restore_themes_from_backup(
        &app_data_dir,
        &app_config_dir,
        themes.as_deref(),
        active_theme.as_deref(),
    ) {
        if let Some(theme_id) = restored_active {
            let _ = app.emit("theme:changed", theme_id);
        }
        let _ = app.emit("themes:changed", ());
    }
}

#[tauri::command]
pub fn export_backup_json<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let (themes, active) = match (app.path().app_data_dir(), app.path().app_config_dir()) {
        (Ok(data_dir), Ok(cfg_dir)) => desktop::collect_themes_for_backup(&data_dir, &cfg_dir),
        _ => (None, None),
    };
    let db = state.lock_db()?;
    Ok(backup_repo::export_backup_json_with_themes(
        db.conn(),
        Utc::now(),
        themes,
        active,
    )?)
}

#[tauri::command]
pub fn import_backup_json<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    raw_json: String,
    mode: ImportMode,
) -> Result<BackupImportSummary, CommandError> {
    let summary = {
        let mut db = state.lock_db()?;
        backup_repo::import_backup_json(db.conn_mut(), &raw_json, mode, Utc::now())?
    };
    maybe_restore_themes_and_emit(&app, &raw_json);
    let _ = app.emit("data:changed", ());
    Ok(summary)
}

#[tauri::command]
pub fn export_roadmap_markdown(
    state: State<'_, AppState>,
    roadmap_id: String,
) -> Result<String, CommandError> {
    let db = state.lock_db()?;
    Ok(backup_repo::export_roadmap_markdown(db.conn(), &roadmap_id)?)
}

#[tauri::command]
pub async fn save_markdown_file(
    default_name: String,
    content: String,
) -> Result<Option<String>, CommandError> {
    let clean_name = default_name
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");
    let file_name = if clean_name.is_empty() {
        "export.md".to_string()
    } else if clean_name.ends_with(".md") {
        clean_name
    } else {
        format!("{clean_name}.md")
    };

    let picked = rfd::AsyncFileDialog::new()
        .set_title("Save Markdown File")
        .set_file_name(&file_name)
        .add_filter("Markdown", &["md"])
        .save_file()
        .await;

    let Some(handle) = picked else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    std::fs::write(&path, content.as_bytes()).map_err(err_internal)?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn save_logs_file(
    default_name: String,
    content: String,
    format: String,
) -> Result<Option<String>, CommandError> {
    let ext = if format.eq_ignore_ascii_case("csv") {
        "csv"
    } else {
        "md"
    };
    let filter_label = if ext == "csv" { "CSV" } else { "Markdown" };
    let clean_name = default_name
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");
    let suffix = format!(".{ext}");
    let file_name = if clean_name.is_empty() {
        format!("studynexus-logs{suffix}")
    } else if clean_name.ends_with(&suffix) {
        clean_name
    } else {
        format!("{clean_name}{suffix}")
    };

    let picked = rfd::AsyncFileDialog::new()
        .set_title("Export Study Logs")
        .set_file_name(&file_name)
        .add_filter(filter_label, &[ext])
        .save_file()
        .await;

    let Some(handle) = picked else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    std::fs::write(&path, content.as_bytes()).map_err(err_internal)?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn get_backup_sync_status<R: Runtime>(
    app: AppHandle<R>,
) -> Result<BackupSyncStatus, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    Ok(backup_sync::build_sync_status(&app_data_dir))
}

#[tauri::command]
pub async fn pick_local_sync_folder() -> Result<Option<String>, CommandError> {
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Choose StudyNexus Snapshot Folder")
        .pick_folder()
        .await;
    Ok(picked.map(|h| h.path().to_string_lossy().to_string()))
}

#[tauri::command]
pub fn configure_local_sync<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
    dir: Option<String>,
) -> Result<BackupSyncStatus, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let mut cfg = backup_sync::load_sync_config(&app_data_dir);
    cfg.local_sync_enabled = enabled;
    if let Some(d) = dir {
        let trimmed = d.trim();
        cfg.local_sync_dir = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if cfg.local_sync_enabled && cfg.local_sync_dir.is_none() {
        return Err(err_internal(
            "Select a local sync folder before enabling automatic local snapshots.",
        ));
    }
    if cfg.local_sync_enabled {
        if let Some(ref d) = cfg.local_sync_dir {
            std::fs::create_dir_all(d).map_err(err_internal)?;
        }
    }
    backup_sync::save_sync_config(&app_data_dir, &cfg).map_err(err_internal)?;
    let _ = app.emit("backup-sync:changed", ());
    Ok(backup_sync::build_sync_status(&app_data_dir))
}

#[tauri::command]
pub fn open_local_sync_folder<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let cfg = backup_sync::load_sync_config(&app_data_dir);
    let dir = cfg
        .local_sync_dir
        .ok_or_else(|| err_internal("No local sync folder configured."))?;
    desktop::open_folder_in_os(Path::new(&dir)).map_err(err_internal)
}

#[tauri::command]
pub async fn sync_backups_now<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    target: Option<String>,
) -> Result<SyncExecutionResult, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let mut cfg = backup_sync::load_sync_config(&app_data_dir);
    let (themes, active) = match (app.path().app_data_dir(), app.path().app_config_dir()) {
        (Ok(data_dir), Ok(cfg_dir)) => desktop::collect_themes_for_backup(&data_dir, &cfg_dir),
        _ => (None, None),
    };
    let (filename, gz_bytes) = {
        let db = state.lock_db()?;
        backup_sync::build_compressed_snapshot_with_themes(db.conn(), Utc::now(), themes, active)?
    };

    let want_local = matches!(target.as_deref(), None | Some("all") | Some("local"));
    let want_gdrive = matches!(target.as_deref(), None | Some("all") | Some("gdrive"));

    let mut local_written = false;
    if want_local && (target.as_deref() == Some("local") || cfg.local_sync_enabled) {
        if let Some(ref dir) = cfg.local_sync_dir {
            backup_sync::write_local_snapshot_and_rotate(Path::new(dir), &filename, &gz_bytes)
                .map_err(err_internal)?;
            cfg.last_local_synced_at = Some(Utc::now().to_rfc3339());
            backup_sync::save_sync_config(&app_data_dir, &cfg).map_err(err_internal)?;
            local_written = true;
        } else if target.as_deref() == Some("local") {
            return Err(err_internal("No local sync folder configured."));
        }
    }

    let mut gdrive_uploaded = false;
    if want_gdrive && cfg.gdrive_connected {
        backup_sync::upload_snapshot_to_gdrive(&app_data_dir, &filename, &gz_bytes)
            .await
            .map_err(err_internal)?;
        gdrive_uploaded = true;
    } else if target.as_deref() == Some("gdrive") && !cfg.gdrive_connected {
        return Err(err_internal("Google Drive is not connected."));
    }

    let _ = app.emit("backup-sync:changed", ());
    Ok(SyncExecutionResult {
        local_written,
        gdrive_uploaded,
        status: backup_sync::build_sync_status(&app_data_dir),
    })
}

#[tauri::command]
pub fn restore_latest_local_backup<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    mode: ImportMode,
) -> Result<BackupImportSummary, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let cfg = backup_sync::load_sync_config(&app_data_dir);
    let dir = cfg
        .local_sync_dir
        .ok_or_else(|| err_internal("No local sync folder configured."))?;
    let raw_json = backup_sync::read_latest_local_snapshot_json(Path::new(&dir))
        .map_err(err_internal)?;
    let summary = {
        let mut db = state.lock_db()?;
        backup_repo::import_backup_json(db.conn_mut(), &raw_json, mode, Utc::now())?
    };
    maybe_restore_themes_and_emit(&app, &raw_json);
    let _ = app.emit("data:changed", ());
    Ok(summary)
}

#[tauri::command]
pub async fn connect_google_drive<R: Runtime>(
    app: AppHandle<R>,
) -> Result<BackupSyncStatus, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let status = backup_sync::connect_google_drive(&app_data_dir)
        .await
        .map_err(err_internal)?;
    let _ = app.emit("backup-sync:changed", ());
    Ok(status)
}

#[tauri::command]
pub fn disconnect_google_drive<R: Runtime>(
    app: AppHandle<R>,
) -> Result<BackupSyncStatus, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    backup_sync::clear_refresh_token();
    let mut cfg = backup_sync::load_sync_config(&app_data_dir);
    cfg.gdrive_connected = false;
    cfg.gdrive_account_email = None;
    backup_sync::save_sync_config(&app_data_dir, &cfg).map_err(err_internal)?;
    let _ = app.emit("backup-sync:changed", ());
    Ok(backup_sync::build_sync_status(&app_data_dir))
}

#[tauri::command]
pub async fn restore_latest_gdrive_backup<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    mode: ImportMode,
) -> Result<BackupImportSummary, CommandError> {
    let raw_json = backup_sync::download_latest_gdrive_snapshot_json()
        .await
        .map_err(err_internal)?;
    let summary = {
        let mut db = state.lock_db()?;
        backup_repo::import_backup_json(db.conn_mut(), &raw_json, mode, Utc::now())?
    };
    maybe_restore_themes_and_emit(&app, &raw_json);
    let _ = app.emit("data:changed", ());
    Ok(summary)
}
