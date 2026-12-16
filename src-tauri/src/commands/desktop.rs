//! Tauri commands for desktop shell preferences, autostart, global shortcuts,
//! diagnostics/crash logs, and companion float window toggling.

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_autostart::ManagerExt;

use crate::desktop::{
    self, DesktopPrefs, DiagnosticsInfo, InstalledTheme, UpdateDesktopPrefsInput,
};

use super::CommandError;

fn err_internal(msg: impl ToString) -> CommandError {
    CommandError {
        code: "internal",
        message: msg.to_string(),
    }
}

#[tauri::command]
pub fn get_desktop_prefs<R: Runtime>(app: AppHandle<R>) -> Result<DesktopPrefs, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let stored = desktop::load_stored_prefs(&app_data_dir);
    let launch_at_startup = app.autolaunch().is_enabled().unwrap_or(false);
    Ok(DesktopPrefs {
        launch_at_startup,
        start_minimized_to_tray: stored.start_minimized_to_tray,
        widget_shortcut: stored.widget_shortcut,
        zoom_factor: desktop::clamp_zoom_factor(stored.zoom_factor),
        active_theme: stored.active_theme,
        sync_themes: stored.sync_themes,
        default_dark_theme: stored.default_dark_theme,
        default_light_theme: stored.default_light_theme,
        class_reminder_minutes: desktop::normalize_class_reminder_minutes(
            stored.class_reminder_minutes,
        ),
        task_reminders_enabled: stored.task_reminders_enabled,
        streak_nudge_enabled: stored.streak_nudge_enabled,
        streak_nudge_time: desktop::normalize_hhmm_or_default(
            &stored.streak_nudge_time,
            "20:00",
        ),
        completion_chime_enabled: stored.completion_chime_enabled,
    })
}

#[tauri::command]
pub fn update_desktop_prefs<R: Runtime>(
    app: AppHandle<R>,
    input: UpdateDesktopPrefsInput,
) -> Result<DesktopPrefs, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let mut stored = desktop::load_stored_prefs(&app_data_dir);

    if let Some(enabled) = input.launch_at_startup {
        let mgr = app.autolaunch();
        if enabled {
            mgr.enable().map_err(err_internal)?;
        } else {
            mgr.disable().map_err(err_internal)?;
        }
    }

    if let Some(minimized) = input.start_minimized_to_tray {
        stored.start_minimized_to_tray = minimized;
    }

    if let Some(shortcut) = input.widget_shortcut {
        desktop::apply_global_shortcut(&app, &shortcut).map_err(err_internal)?;
        stored.widget_shortcut = shortcut.trim().to_string();
    }

    if let Some(zoom) = input.zoom_factor {
        stored.zoom_factor = desktop::apply_main_zoom(&app, zoom).map_err(err_internal)?;
    } else {
        stored.zoom_factor = desktop::clamp_zoom_factor(stored.zoom_factor);
    }

    if let Some(theme_id) = input.active_theme {
        let trimmed = theme_id.trim();
        if !trimmed.is_empty() {
            stored.active_theme = trimmed.to_string();
        }
    }

    if let Some(sync_themes) = input.sync_themes {
        stored.sync_themes = sync_themes;
    }

    if let Some(dark_id) = input.default_dark_theme {
        let trimmed = dark_id.trim();
        if !trimmed.is_empty() {
            stored.default_dark_theme = trimmed.to_string();
        }
    }

    if let Some(light_id) = input.default_light_theme {
        let trimmed = light_id.trim();
        if !trimmed.is_empty() {
            stored.default_light_theme = trimmed.to_string();
        }
    }

    if let Some(mins) = input.class_reminder_minutes {
        stored.class_reminder_minutes = desktop::normalize_class_reminder_minutes(mins);
    }

    if let Some(enabled) = input.task_reminders_enabled {
        stored.task_reminders_enabled = enabled;
    }

    if let Some(enabled) = input.streak_nudge_enabled {
        stored.streak_nudge_enabled = enabled;
    }

    if let Some(time) = input.streak_nudge_time {
        stored.streak_nudge_time = desktop::normalize_hhmm_or_default(&time, "20:00");
    }

    if let Some(chime) = input.completion_chime_enabled {
        stored.completion_chime_enabled = chime;
    }

    desktop::save_stored_prefs(&app_data_dir, &stored).map_err(err_internal)?;

    let launch_at_startup = app.autolaunch().is_enabled().unwrap_or(false);
    let out = DesktopPrefs {
        launch_at_startup,
        start_minimized_to_tray: stored.start_minimized_to_tray,
        widget_shortcut: stored.widget_shortcut,
        zoom_factor: stored.zoom_factor,
        active_theme: stored.active_theme,
        sync_themes: stored.sync_themes,
        default_dark_theme: stored.default_dark_theme,
        default_light_theme: stored.default_light_theme,
        class_reminder_minutes: desktop::normalize_class_reminder_minutes(
            stored.class_reminder_minutes,
        ),
        task_reminders_enabled: stored.task_reminders_enabled,
        streak_nudge_enabled: stored.streak_nudge_enabled,
        streak_nudge_time: desktop::normalize_hhmm_or_default(
            &stored.streak_nudge_time,
            "20:00",
        ),
        completion_chime_enabled: stored.completion_chime_enabled,
    };
    let _ = app.emit("desktop-prefs:changed", &out);
    Ok(out)
}

#[tauri::command]
pub fn list_custom_themes<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<InstalledTheme>, CommandError> {
    let config_dir = app.path().app_config_dir().map_err(err_internal)?;
    Ok(desktop::list_installed_themes(&config_dir))
}

#[tauri::command]
pub fn install_custom_theme<R: Runtime>(
    app: AppHandle<R>,
    file_name: String,
    raw_json: String,
) -> Result<InstalledTheme, CommandError> {
    let config_dir = app.path().app_config_dir().map_err(err_internal)?;
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let installed =
        desktop::install_custom_theme(&config_dir, &file_name, &raw_json).map_err(err_internal)?;

    let mut stored = desktop::load_stored_prefs(&app_data_dir);
    stored.active_theme = installed.id.clone();
    if installed.base == "light" {
        stored.default_light_theme = installed.id.clone();
    } else {
        stored.default_dark_theme = installed.id.clone();
    }
    desktop::save_stored_prefs(&app_data_dir, &stored).map_err(err_internal)?;

    let out = DesktopPrefs {
        launch_at_startup: app.autolaunch().is_enabled().unwrap_or(false),
        start_minimized_to_tray: stored.start_minimized_to_tray,
        widget_shortcut: stored.widget_shortcut,
        zoom_factor: desktop::clamp_zoom_factor(stored.zoom_factor),
        active_theme: stored.active_theme,
        sync_themes: stored.sync_themes,
        default_dark_theme: stored.default_dark_theme,
        default_light_theme: stored.default_light_theme,
        class_reminder_minutes: desktop::normalize_class_reminder_minutes(
            stored.class_reminder_minutes,
        ),
        task_reminders_enabled: stored.task_reminders_enabled,
        streak_nudge_enabled: stored.streak_nudge_enabled,
        streak_nudge_time: desktop::normalize_hhmm_or_default(
            &stored.streak_nudge_time,
            "20:00",
        ),
        completion_chime_enabled: stored.completion_chime_enabled,
    };
    let _ = app.emit("desktop-prefs:changed", &out);
    let _ = app.emit("themes:changed", ());
    Ok(installed)
}

#[tauri::command]
pub fn delete_custom_theme<R: Runtime>(
    app: AppHandle<R>,
    file_name: String,
) -> Result<DesktopPrefs, CommandError> {
    let config_dir = app.path().app_config_dir().map_err(err_internal)?;
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let stored =
        desktop::delete_custom_theme(&config_dir, &app_data_dir, &file_name).map_err(err_internal)?;

    let out = DesktopPrefs {
        launch_at_startup: app.autolaunch().is_enabled().unwrap_or(false),
        start_minimized_to_tray: stored.start_minimized_to_tray,
        widget_shortcut: stored.widget_shortcut,
        zoom_factor: desktop::clamp_zoom_factor(stored.zoom_factor),
        active_theme: stored.active_theme,
        sync_themes: stored.sync_themes,
        default_dark_theme: stored.default_dark_theme,
        default_light_theme: stored.default_light_theme,
        class_reminder_minutes: desktop::normalize_class_reminder_minutes(
            stored.class_reminder_minutes,
        ),
        task_reminders_enabled: stored.task_reminders_enabled,
        streak_nudge_enabled: stored.streak_nudge_enabled,
        streak_nudge_time: desktop::normalize_hhmm_or_default(
            &stored.streak_nudge_time,
            "20:00",
        ),
        completion_chime_enabled: stored.completion_chime_enabled,
    };
    let _ = app.emit("desktop-prefs:changed", &out);
    let _ = app.emit("themes:changed", ());
    Ok(out)
}

#[tauri::command]
pub fn open_themes_folder<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    let config_dir = app.path().app_config_dir().map_err(err_internal)?;
    desktop::open_folder_in_os(&desktop::themes_dir(&config_dir)).map_err(err_internal)
}

#[tauri::command]
pub fn get_starter_theme_template() -> String {
    desktop::starter_theme_template_json()
}

#[tauri::command]
pub fn get_diagnostics_info<R: Runtime>(
    app: AppHandle<R>,
) -> Result<DiagnosticsInfo, CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    Ok(desktop::collect_diagnostics(&app_data_dir))
}

#[tauri::command]
pub fn open_logs_folder<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    let app_data_dir = app.path().app_data_dir().map_err(err_internal)?;
    let logs_dir = app_data_dir.join("logs");
    desktop::open_folder_in_os(&logs_dir).map_err(err_internal)
}

#[tauri::command]
pub async fn toggle_float_window<R: Runtime>(app: AppHandle<R>) -> Result<bool, CommandError> {
    desktop::toggle_float_window(&app).map_err(err_internal)
}

#[tauri::command]
pub async fn set_float_expanded<R: Runtime>(
    app: AppHandle<R>,
    expanded: bool,
) -> Result<(), CommandError> {
    desktop::set_float_expanded(&app, expanded).map_err(err_internal)
}

#[tauri::command]
pub fn is_float_window_open<R: Runtime>(app: AppHandle<R>) -> Result<bool, CommandError> {
    Ok(desktop::is_float_window_open(&app))
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), CommandError> {
    crate::backup_sync::open_url_in_os(&url).map_err(err_internal)
}
