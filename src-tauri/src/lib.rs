//! StudyNexus Desktop application library.

pub mod commands;
pub mod db;
pub mod state;
pub mod timer;

use tauri::Manager;

use db::Database;
use state::AppState;

/// Launches the Tauri desktop shell, opens SQLite in the OS app-data folder,
/// restores any active timer checkpoint, and saves progress cleanly on exit.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let db_path = app_data_dir.join("studynexus.db");
            let backup_dir = app_data_dir.join("backups");
            let db = Database::open_at(&db_path, &backup_dir)?;
            let state = AppState::new(db).map_err(std::io::Error::other)?;
            let db_arc = state.db_arc();
            let timer = state.timer.clone();
            app.manage(state);
            timer.spawn_worker(app.handle().clone(), db_arc);
            Ok(())
        })
        .invoke_handler(commands::invoke_handler())
        .build(tauri::generate_context!())
        .expect("error while building StudyNexus Desktop");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                let db = state.db_arc();
                let _ = state.timer.checkpoint_and_shutdown(&db);
            }
        }
    });
}
