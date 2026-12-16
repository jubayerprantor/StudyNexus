//! StudyNexus Desktop application library.

pub mod backup_sync;
pub mod commands;
pub mod db;
pub mod desktop;
pub mod state;
pub mod timer;

use tauri::{Emitter, Manager, WindowEvent};

use db::Database;
use state::AppState;

/// Launches the Tauri desktop shell, opens SQLite in the OS app-data folder,
/// restores any active timer checkpoint, and saves progress cleanly on exit.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    desktop::install_panic_hook();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            let logs_dir = app_data_dir.join("logs");
            desktop::set_logs_dir(logs_dir.clone());
            app.handle().plugin(
                tauri_plugin_log::Builder::new()
                    .clear_targets()
                    .target(tauri_plugin_log::Target::new(
                        tauri_plugin_log::TargetKind::Folder {
                            path: logs_dir,
                            file_name: Some("studynexus".into()),
                        },
                    ))
                    .level(tauri_plugin_log::log::LevelFilter::Info)
                    .build(),
            )?;

            let db_path = app_data_dir.join("studynexus.db");
            let backup_dir = app_data_dir.join("backups");
            let db = Database::open_at(&db_path, &backup_dir)?;
            let _ = db::today_repo::cleanup_completed_one_off_tasks(
                db.conn(),
                chrono::Utc::now(),
            );
            let state = AppState::new(db).map_err(std::io::Error::other)?;
            let db_arc = state.db_arc();
            let timer = state.timer.clone();
            app.manage(state);
            timer.spawn_worker(app.handle().clone(), db_arc.clone());
            desktop::spawn_reminder_worker(app.handle().clone(), db_arc.clone());
            commands::timetable::spawn_ics_auto_refresh(app.handle().clone(), db_arc);
            desktop::setup_tray(app)?;

            tauri_plugin_log::log::info!(
                "StudyNexus v{} initialized on {} ({}); db={}",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS,
                std::env::consts::ARCH,
                db_path.display()
            );

            let prefs = desktop::load_stored_prefs(&app_data_dir);
            let _ = desktop::apply_global_shortcut(app.handle(), &prefs.widget_shortcut);
            let _ = desktop::apply_main_zoom(app.handle(), prefs.zoom_factor);
            if prefs.start_minimized_to_tray || std::env::args().any(|a| a == "--minimized") {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            } else if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let app_handle = window.app_handle();
                    let keep_in_tray = app_handle
                        .try_state::<AppState>()
                        .is_some_and(|s| s.timer.is_active())
                        || desktop::is_float_window_open(app_handle);
                    if keep_in_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            } else if window.label() == "float" {
                match event {
                    WindowEvent::CloseRequested { .. } => {
                        let app_handle = window.app_handle();
                        let _ = app_handle.emit("float:state", false);
                        if let Some(main_win) = app_handle.get_webview_window("main") {
                            let _ = main_win.show();
                            let _ = main_win.unminimize();
                            let _ = main_win.set_focus();
                        }
                    }
                    WindowEvent::Destroyed => {
                        let _ = window.app_handle().emit("float:state", false);
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(commands::invoke_handler())
        .build(tauri::generate_context!())
        .expect("error while building StudyNexus Desktop");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            tauri_plugin_log::log::info!("StudyNexus shutting down; checkpointing timer.");
            if let Some(state) = app_handle.try_state::<AppState>() {
                let db = state.db_arc();
                let _ = state.timer.checkpoint_and_shutdown(&db);

                if let Ok(app_data_dir) = app_handle.path().app_data_dir() {
                    let mut cfg = backup_sync::load_sync_config(&app_data_dir);
                    let run_local = cfg.local_sync_enabled && cfg.local_sync_dir.is_some();
                    let run_gdrive =
                        cfg.gdrive_connected && backup_sync::gdrive_client_credentials().is_some();
                    if run_local || run_gdrive {
                        let (themes, active) = match app_handle.path().app_config_dir() {
                            Ok(cfg_dir) => {
                                desktop::collect_themes_for_backup(&app_data_dir, &cfg_dir)
                            }
                            Err(_) => (None, None),
                        };
                        let snap = {
                            db.lock().ok().and_then(|guard| {
                                backup_sync::build_compressed_snapshot_with_themes(
                                    guard.conn(),
                                    chrono::Utc::now(),
                                    themes,
                                    active,
                                )
                                .ok()
                            })
                        };
                        if let Some((filename, gz_bytes)) = snap {
                            if run_local {
                                if let Some(ref dir) = cfg.local_sync_dir {
                                    if backup_sync::write_local_snapshot_and_rotate(
                                        std::path::Path::new(dir),
                                        &filename,
                                        &gz_bytes,
                                    )
                                    .is_ok()
                                    {
                                        cfg.last_local_synced_at =
                                            Some(chrono::Utc::now().to_rfc3339());
                                        let _ = backup_sync::save_sync_config(&app_data_dir, &cfg);
                                    }
                                }
                            }
                            if run_gdrive {
                                let dir_clone = app_data_dir.clone();
                                tauri::async_runtime::block_on(async move {
                                    let _ = tokio::time::timeout(
                                        std::time::Duration::from_secs(4),
                                        backup_sync::upload_snapshot_to_gdrive(
                                            &dir_clone,
                                            &filename,
                                            &gz_bytes,
                                        ),
                                    )
                                    .await;
                                });
                            }
                        }
                    }
                }
            }
        }
    });
}
