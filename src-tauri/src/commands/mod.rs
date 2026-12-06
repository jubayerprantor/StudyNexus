//! Tauri IPC command handlers for StudyNexus Desktop.

pub mod backup;
pub mod roadmaps;
pub mod sessions;
pub mod settings;
pub mod timer;
pub mod timetable;
pub mod today;
pub mod topics;

use serde::Serialize;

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

/// Builds the Tauri invoke handler for both the desktop app and the IPC test harness.
pub fn invoke_handler<R: tauri::Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static
{
    tauri::generate_handler![
        settings::get_settings,
        settings::update_settings,
        settings::get_quote,
        roadmaps::list_subjects,
        roadmaps::create_subject,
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
        roadmaps::delete_resource,
        topics::toggle_topic,
        topics::add_topic,
        topics::update_topic_title,
        topics::delete_topic,
        topics::reorder_topics,
        sessions::log_session,
        sessions::list_sessions,
        sessions::delete_session,
        sessions::get_stats,
        sessions::get_analytics_overview,
        timer::timer_get_state,
        timer::timer_start,
        timer::timer_pause,
        timer::timer_stop,
        timer::timer_reset,
        timer::timer_add_time,
        timer::timer_set_mode,
        timer::timer_configure_session,
        timer::open_float_window,
        timer::close_float_window,
        timer::focus_main_window,
        today::get_today_overview,
        today::create_one_off_task,
        today::toggle_one_off_task,
        today::toggle_schedule_completion,
        timetable::get_timetable_week,
        timetable::list_schedules,
        timetable::create_schedule,
        timetable::delete_schedule,
        timetable::delete_one_off_task,
        timetable::list_calendar_sources,
        timetable::add_ics_file_source,
        timetable::add_ics_url_source,
        timetable::refresh_ics_source,
        timetable::toggle_calendar_source,
        timetable::delete_calendar_source,
        backup::export_backup_json,
        backup::import_backup_json,
        backup::export_roadmap_markdown,
    ]
}
