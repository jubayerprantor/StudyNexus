//! StudyNexus Desktop application library.

pub mod commands;
pub mod db;
pub mod desktop;
pub mod state;
pub mod timer;

use tauri::{Manager, WindowEvent};

use db::Database;
use state::AppState;

/// Launches the Tauri desktop shell, opens SQLite in the OS app-data folder,
/// restores any active timer checkpoint, and saves progress cleanly on exit.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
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
            desktop::setup_tray(app)?;
            desktop::setup_global_shortcut(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let keep_in_tray = window
                        .app_handle()
                        .try_state::<AppState>()
                        .is_some_and(|s| s.timer.is_active());
                    if keep_in_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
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
