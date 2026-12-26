//! Tauri IPC command handlers for StudyNexus Desktop.

pub mod backup;
pub mod desktop;
pub mod roadmaps;
pub mod sessions;
pub mod settings;
pub mod timer;
pub mod timetable;
pub mod today;
pub mod topics;

use serde::Serialize;
use tauri::Emitter;

use crate::db::DbError;

/// Structured IPC error serialized back to the frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl From<DbError> for CommandError {
    fn from(err: DbError) -> Self {
        let code = match &err {
            DbError::NotFound(_) => "not_found",
            DbError::Validation(_)
            | DbError::CoreStreak(_)
            | DbError::CoreParse(_)
            | DbError::CoreCalendar(_) => "validation",
            DbError::Sqlite(_) | DbError::Io(_) => "internal",
        };
        Self {
            code,
            message: err.to_string(),
        }
    }
}

impl From<String> for CommandError {
    fn from(message: String) -> Self {
        Self {
            code: "internal",
            message,
        }
    }
}

/// Tells every window to reload its data. Each command that changes study data must call it once
/// the database lock is released, or the companion widget keeps showing the old state.
pub(crate) fn notify_data_changed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let _ = app.emit("data:changed", ());
}

/// Everything the companion widget uses. It gets no other command, so nothing in it can delete,
/// replace or export study data. Add a command here when the widget needs it.
const WIDGET_COMMANDS: &[&str] = &[
    "get_settings",
    "get_today_overview",
    "list_roadmaps",
    "get_desktop_prefs",
    "update_desktop_prefs",
    "list_custom_themes",
    "timer_get_state",
    "timer_start",
    "timer_pause",
    "timer_stop",
    "timer_configure_session",
    "timer_record_interruption",
    "toggle_one_off_task",
    "toggle_schedule_completion",
    "toggle_topic",
    "close_float_window",
    "set_float_expanded",
    "is_float_window_open",
];

/// Builds the Tauri invoke handler for both the desktop app and the IPC test harness.
pub fn invoke_handler<R: tauri::Runtime>(
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    let run = all_commands();
    move |invoke| {
        let command = invoke.message.command();
        let is_main = invoke.message.webview_ref().label() == "main";
        if is_main || WIDGET_COMMANDS.contains(&command) {
            return run(invoke);
        }
        let message = format!("{command} is only available in the main window");
        invoke.resolver.reject(CommandError {
            code: "forbidden",
            message,
        });
        true
    }
}

fn all_commands<R: tauri::Runtime>(
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        crate::smoke_test::report_smoke_test,
        settings::get_settings,
        settings::update_settings,
        settings::get_quote,
        settings::get_streak_policy,
        settings::update_streak_policy,
        roadmaps::list_roadmaps,
        roadmaps::get_roadmap,
        roadmaps::parse_roadmap_markdown,
        roadmaps::create_roadmap,
        roadmaps::update_roadmap,
        roadmaps::archive_roadmap,
        roadmaps::restore_roadmap,
        roadmaps::delete_roadmap_permanently,
        roadmaps::add_milestone,
        roadmaps::update_milestone,
        roadmaps::delete_milestone,
        roadmaps::reorder_milestones,
        roadmaps::add_resource,
        roadmaps::update_resource,
        roadmaps::delete_resource,
        topics::toggle_topic,
        topics::add_topic,
        topics::update_topic_title,
        topics::delete_topic,
        topics::reorder_topics,
        topics::move_topic_to_milestone,
        topics::update_topic_notes,
        topics::update_topic_resources,
        sessions::log_session,
        sessions::list_sessions,
        sessions::update_session,
        sessions::delete_session,
        sessions::bulk_delete_sessions,
        sessions::get_stats,
        sessions::get_analytics_overview,
        timer::timer_get_state,
        timer::timer_start,
        timer::timer_pause,
        timer::timer_stop,
        timer::timer_reset,
        timer::timer_discard,
        timer::timer_add_time,
        timer::timer_set_session_durations,
        timer::timer_set_mode,
        timer::timer_configure_session,
        timer::timer_record_interruption,
        timer::timer_skip_break,
        timer::close_float_window,
        desktop::get_desktop_prefs,
        desktop::update_desktop_prefs,
        desktop::list_custom_themes,
        desktop::install_custom_theme,
        desktop::delete_custom_theme,
        desktop::open_themes_folder,
        desktop::get_starter_theme_template,
        desktop::get_diagnostics_info,
        desktop::open_logs_folder,
        desktop::toggle_float_window,
        desktop::set_float_expanded,
        desktop::is_float_window_open,
        desktop::open_external_url,
        desktop::set_display_awake,
        desktop::test_notification,
        today::get_today_overview,
        today::create_one_off_task,
        today::update_one_off_task,
        today::move_one_off_task_to_tomorrow,
        today::move_unfinished_tasks_to_tomorrow,
        today::toggle_one_off_task,
        today::toggle_schedule_completion,
        timetable::get_timetable_week,
        timetable::list_schedules,
        timetable::preview_repeat_dates,
        timetable::create_schedule,
        timetable::update_schedule,
        timetable::set_schedule_skipped,
        timetable::delete_schedule,
        timetable::bulk_delete_timetable_items,
        timetable::delete_one_off_task,
        timetable::add_ics_file_source,
        timetable::add_ics_url_source,
        timetable::update_calendar_source,
        timetable::refresh_ics_source,
        timetable::toggle_calendar_source,
        timetable::delete_calendar_source,
        backup::export_backup_json,
        backup::import_backup_json,
        backup::export_roadmap_markdown,
        backup::save_markdown_file,
        backup::save_json_file,
        backup::save_logs_file,
        backup::get_backup_sync_status,
        backup::pick_local_sync_folder,
        backup::configure_local_sync,
        backup::open_local_sync_folder,
        backup::sync_backups_now,
        backup::restore_latest_local_backup,
        backup::connect_google_drive,
        backup::disconnect_google_drive,
        backup::list_gdrive_snapshots,
        backup::preview_gdrive_snapshot_diff,
        backup::preview_local_backup_diff,
        backup::restore_gdrive_snapshot,
        backup::restore_latest_gdrive_backup,
        backup::undo_last_replace,
        backup::clear_all_local_data,
        backup::export_diagnostic_logs,
    ]
}
