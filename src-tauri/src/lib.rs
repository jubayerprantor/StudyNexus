//! StudyNexus Desktop application library.

pub mod commands;
pub mod db;
pub mod state;

use tauri::Manager;

use db::Database;
use state::AppState;

/// Launches the Tauri desktop shell and opens the SQLite database in the OS app-data folder.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db_path = app_data_dir.join("studynexus.db");
            let backup_dir = app_data_dir.join("backups");
            let db = Database::open_at(&db_path, &backup_dir)?;
            app.manage(AppState::new(db));
            Ok(())
        })
        .invoke_handler(commands::invoke_handler())
        .run(tauri::generate_context!())
        .expect("error while running StudyNexus Desktop");
}
