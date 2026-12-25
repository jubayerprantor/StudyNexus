//! Serialized DTOs and repository inputs for StudyNexus persistence.
//!
//! Kept free of any Tauri runtime dependency so repositories remain unit-testable
//! against in-memory SQLite databases.

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use studynexus_core::repeat::RepeatRule;

fn default_completed_task_retention() -> String {
    "next_day".to_string()
}

/// Deserializes an omitted JSON key as `None`, `null` as `Some(None)`, and a value as `Some(Some(v))`.
pub fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

// ---------------------------------------------------------------------------
// Settings & Quotes
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsRecord {
    pub id: String,
    pub name: Option<String>,
    pub nickname: Option<String>,
    pub avatar_path: Option<String>,
    pub timezone: String,
    pub time_format: String,
    pub default_timer_style: String,
    pub focus_duration_mins: i64,
    pub break_duration_mins: i64,
    pub strict_focus: bool,
    pub timer_increment_mins: i64,
    pub auto_consume_freeze: bool,
    pub auto_start_pomodoro: bool,
    pub show_quote: bool,
    pub custom_quote_text: Option<String>,
    pub custom_quote_author: Option<String>,
    pub dashboard_metric: String,
    pub daily_goal_minutes: i64,
    pub yearly_goal_hours: i64,
    #[serde(default = "default_completed_task_retention")]
    pub completed_task_retention: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsInput {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub nickname: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub avatar_path: Option<Option<String>>,
    pub timezone: Option<String>,
    pub time_format: Option<String>,
    pub default_timer_style: Option<String>,
    pub focus_duration_mins: Option<i64>,
    pub break_duration_mins: Option<i64>,
    pub strict_focus: Option<bool>,
    pub timer_increment_mins: Option<i64>,
    pub auto_consume_freeze: Option<bool>,
    pub auto_start_pomodoro: Option<bool>,
    pub show_quote: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub custom_quote_text: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub custom_quote_author: Option<Option<String>>,
    pub dashboard_metric: Option<String>,
    pub daily_goal_minutes: Option<i64>,
    pub yearly_goal_hours: Option<i64>,
    pub completed_task_retention: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreakPolicyRecord {
    pub id: String,
    pub effective_from: String,
    pub streak_mode: String,
    pub min_daily_minutes: u32,
    pub rest_weekdays: Vec<u32>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreakPolicyState {
    pub streak_mode: String,
    pub min_daily_minutes: u32,
    pub rest_weekdays: Vec<u32>,
    pub effective_from: String,
    pub pending_policy: Option<StreakPolicyRecord>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStreakPolicyInput {
    pub streak_mode: Option<String>,
    pub min_daily_minutes: Option<u32>,
    pub rest_weekdays: Option<Vec<u32>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteOutput {
    pub text: String,
    pub author: String,
    pub is_custom: bool,
}

// ---------------------------------------------------------------------------
// Subjects, Roadmaps, Milestones, Topics, Resources
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubjectRecord {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSubjectInput {
    pub name: String,
    pub color: Option<String>,
    pub icon: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopicResource {
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopicRecord {
    pub id: String,
    pub milestone_id: String,
    pub title: String,
    pub done: bool,
    pub position: i64,
    pub completed_at: Option<String>,
    #[serde(default)]
    pub notes_markdown: Option<String>,
    #[serde(default)]
    pub resources: Vec<TopicResource>,
    #[serde(default)]
    pub logged_minutes: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTopicResult {
    pub topic: TopicRecord,
    pub milestone_status: String,
    pub milestone_completed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MilestoneWithTopics {
    pub id: String,
    pub roadmap_id: String,
    pub day_number: i64,
    pub title: String,
    pub objective: Option<String>,
    pub status: String,
    pub completed_at: Option<String>,
    pub duration_days: i64,
    #[serde(default)]
    pub logged_minutes: i64,
    pub created_at: String,
    pub updated_at: String,
    pub topics: Vec<TopicRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceRecord {
    pub id: String,
    pub roadmap_id: String,
    pub title: String,
    pub url: String,
    #[serde(rename = "type")]
    pub resource_type: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapSummary {
    pub id: String,
    pub subject_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub color: String,
    pub icon: Option<String>,
    pub status: String,
    pub target_days: i64,
    pub default_timer_style: String,
    pub scratchpad: Option<String>,
    pub is_pinned: bool,
    pub archived_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub total_milestones: i64,
    pub completed_milestones: i64,
    pub total_topics: i64,
    pub completed_topics: i64,
    pub total_minutes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapDetail {
    pub roadmap: RoadmapSummary,
    pub milestones: Vec<MilestoneWithTopics>,
    pub resources: Vec<ResourceRecord>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RoadmapListFilter {
    #[default]
    Active,
    Archived,
    All,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTopicInput {
    pub title: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMilestoneInput {
    pub day_number: Option<i64>,
    pub title: String,
    pub objective: Option<String>,
    pub duration_days: Option<i64>,
    #[serde(default)]
    pub topics: Vec<CreateTopicInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRoadmapInput {
    pub subject_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub status: Option<String>,
    pub target_days: Option<i64>,
    pub default_timer_style: Option<String>,
    pub scratchpad: Option<String>,
    #[serde(default)]
    pub is_pinned: bool,
    #[serde(default)]
    pub milestones: Vec<CreateMilestoneInput>,
    pub markdown: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRoadmapInput {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub subject_id: Option<Option<String>>,
    pub name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub description: Option<Option<String>>,
    pub color: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub icon: Option<Option<String>>,
    pub status: Option<String>,
    pub target_days: Option<i64>,
    pub default_timer_style: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub scratchpad: Option<Option<String>>,
    pub is_pinned: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMilestoneInput {
    pub day_number: Option<i64>,
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub objective: Option<Option<String>>,
    pub status: Option<String>,
    pub duration_days: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddResourceInput {
    pub roadmap_id: String,
    pub title: String,
    pub url: String,
    #[serde(rename = "type")]
    pub resource_type: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateResourceInput {
    pub title: Option<String>,
    pub url: Option<String>,
    #[serde(rename = "type")]
    pub resource_type: Option<String>,
}

// ---------------------------------------------------------------------------
// Sessions & Stats
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub id: String,
    pub roadmap_id: Option<String>,
    pub subject_id: Option<String>,
    pub topic_id: Option<String>,
    pub title: String,
    pub mode: String,
    pub duration_minutes: i64,
    pub interruptions: i64,
    pub notes: Option<String>,
    pub local_date: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSessionInput {
    pub roadmap_id: Option<String>,
    pub subject_id: Option<String>,
    pub topic_id: Option<String>,
    pub title: String,
    pub mode: Option<String>,
    pub duration_minutes: i64,
    #[serde(default)]
    pub interruptions: i64,
    pub notes: Option<String>,
    /// Optional explicit UTC timestamp (used by tests and importers; defaults to now).
    pub occurred_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSessionInput {
    pub title: Option<String>,
    pub duration_minutes: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub roadmap_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub topic_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub notes: Option<Option<String>>,
    pub mode: Option<String>,
    pub local_date: Option<String>,
    pub occurred_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionFilter {
    pub roadmap_id: Option<String>,
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverallStats {
    pub total_minutes: u64,
    pub today_minutes: u64,
    pub year_minutes: u64,
    pub active_streak: u32,
    pub display_streak: u32,
    pub longest_streak: u32,
    pub freezes_remaining_in_month: u32,
    pub freezes_banked: u32,
    pub max_freezes: u32,
    pub days_until_next_freeze: u32,
    pub today_qualified: bool,
    pub min_daily_minutes: u32,
    pub consistency_30d_pct: u32,
    pub last_session_date: Option<String>,
    pub all_time_completed_topics: i64,
    pub all_time_completed_milestones: i64,
    pub daily_goal_minutes: i64,
    pub yearly_goal_hours: i64,
    pub total_sessions: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapDay {
    pub date: String,
    pub minutes: i64,
    pub session_count: i64,
    pub level: u8,
    pub is_future: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapAnalyticsRow {
    pub roadmap_id: Option<String>,
    pub name: String,
    pub color: Option<String>,
    pub status: String,
    pub total_minutes: i64,
    pub session_count: i64,
    pub completed_topics: i64,
    pub total_topics: i64,
    pub target_days: i64,
    pub pace_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsOverview {
    pub stats: OverallStats,
    pub today_date: String,
    pub consistency_percent: i64,
    pub active_days_last_30: i64,
    pub heatmap_days: Vec<HeatmapDay>,
    pub roadmap_breakdown: Vec<RoadmapAnalyticsRow>,
    /// Minutes of all routines from Sunday to Saturday, the week of `TodayOverview`.
    pub planned_week_minutes: i64,
}

// ---------------------------------------------------------------------------
// Timer Checkpoints
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerCheckpointRecord {
    pub id: String,
    pub mode: String,
    pub phase: String,
    pub is_running: bool,
    pub focus_duration_secs: i64,
    pub break_duration_secs: i64,
    pub auto_start_pomodoro: bool,
    pub phase_target_secs: i64,
    pub phase_elapsed_ms: i64,
    pub session_focus_ms: i64,
    pub interruptions: i64,
    pub title: String,
    pub roadmap_id: Option<String>,
    pub topic_id: Option<String>,
    pub checkpointed_at: String,
    pub created_at: String,
    pub updated_at: String,
}

// ---------------------------------------------------------------------------
// Today Overview & Quick Tasks
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekSegment {
    pub roadmap_id: Option<String>,
    pub roadmap_name: String,
    pub color: Option<String>,
    pub minutes: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekDaySummary {
    pub date: String,
    pub weekday_label: String,
    pub is_today: bool,
    pub total_minutes: i64,
    pub segments: Vec<WeekSegment>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextUpScheduleItem {
    pub id: String,
    pub title: String,
    pub kind: String,
    /// The day this entry belongs to. Earlier than today for an overdue task.
    pub date: String,
    /// Whether it stays on Today after its day until it is done.
    pub stays_due: bool,
    /// Whether this date is skipped. Only the timetable lists skipped dates.
    pub skipped: bool,
    pub start_time: String,
    pub end_time: String,
    pub roadmap_id: Option<String>,
    pub roadmap_name: Option<String>,
    pub color: Option<String>,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextUpOneOffItem {
    pub id: String,
    pub title: String,
    pub date: String,
    pub time: Option<String>,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextUpTopicItem {
    pub topic_id: String,
    pub milestone_id: String,
    pub milestone_title: String,
    pub roadmap_id: String,
    pub roadmap_name: String,
    pub color: String,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "itemType", rename_all = "camelCase")]
pub enum NextUpEntry {
    Schedule(NextUpScheduleItem),
    Ics(TimetableIcsItem),
    OneOff(NextUpOneOffItem),
    Topic(NextUpTopicItem),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayOverview {
    pub today_date: String,
    pub date_label: String,
    pub greeting_period: String,
    pub is_empty: bool,
    pub week_days: Vec<WeekDaySummary>,
    pub week_total_minutes: i64,
    pub daily_goal_minutes: i64,
    pub next_up: Vec<NextUpEntry>,
    pub available_topics: Vec<NextUpTopicItem>,
    #[serde(default)]
    pub all_available_topics: Vec<NextUpTopicItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOneOffTaskInput {
    pub title: String,
    pub time: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOneOffTaskInput {
    pub title: Option<String>,
    pub date: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub time: Option<Option<String>>,
}

// ---------------------------------------------------------------------------
// Timetable Schedules & .ics Calendar Sources
// ---------------------------------------------------------------------------

/// How a dated routine repeats. The routine's `date` is its first date.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRepeat {
    /// `"day"` or `"month"`.
    pub unit: String,
    pub every: i64,
    /// Last possible date (`YYYY-MM-DD`), or `None` for no end.
    pub until: Option<String>,
}

impl ScheduleRepeat {
    /// Builds the value from its three nullable columns.
    pub fn from_columns(
        unit: Option<String>,
        every: Option<i64>,
        until: Option<String>,
    ) -> Option<Self> {
        Some(Self {
            unit: unit?,
            every: every?,
            until,
        })
    }

    /// The date rule for a routine starting on `start`, or `None` if the values are not valid.
    pub fn rule(&self, start: NaiveDate) -> Option<RepeatRule> {
        let until = match &self.until {
            Some(until) => Some(NaiveDate::parse_from_str(until, "%Y-%m-%d").ok()?),
            None => None,
        };
        RepeatRule::every(start, &self.unit, self.every, until)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRecord {
    pub id: String,
    pub roadmap_id: Option<String>,
    pub roadmap_name: Option<String>,
    pub title: String,
    pub kind: String,
    pub day_of_week: Option<i64>,
    pub date: Option<String>,
    pub repeat: Option<ScheduleRepeat>,
    /// Dates (`YYYY-MM-DD`) on which the routine does not take place.
    pub skipped_dates: Vec<String>,
    pub start_time: String,
    pub end_time: String,
    pub color: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateScheduleInput {
    pub title: String,
    pub kind: String,
    #[serde(default)]
    pub days_of_week: Vec<i64>,
    pub date: Option<String>,
    /// Only used together with `date`.
    #[serde(default)]
    pub repeat: Option<ScheduleRepeat>,
    pub start_time: String,
    pub end_time: String,
    pub roadmap_id: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateScheduleInput {
    pub title: Option<String>,
    pub kind: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub day_of_week: Option<Option<i64>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub date: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub repeat: Option<Option<ScheduleRepeat>>,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub roadmap_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub color: Option<Option<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCalendarSourceInput {
    pub name: Option<String>,
    pub ical_url: Option<String>,
    pub color: Option<String>,
    pub active: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSourceRecord {
    pub id: String,
    pub name: String,
    pub source_kind: String,
    pub ical_url: Option<String>,
    pub color: String,
    pub active: bool,
    pub last_synced_at: Option<String>,
    pub event_count: i64,
    /// Events that could not be read, reported only by the import or refresh that found them.
    #[serde(default)]
    pub skipped_events: usize,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddIcsFileInput {
    pub name: String,
    pub raw_ics: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddIcsUrlInput {
    pub name: String,
    pub ical_url: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimetableIcsItem {
    pub id: String,
    pub uid: String,
    pub source_id: String,
    pub source_name: String,
    pub color: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub is_all_day: bool,
    pub start_time: String,
    pub end_time: String,
    pub date: String,
    /// True on the second and later days of an event that spans several days.
    #[serde(default)]
    pub is_continuation: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "itemType", rename_all = "camelCase")]
pub enum TimetableDayEntry {
    Schedule(NextUpScheduleItem),
    OneOff(NextUpOneOffItem),
    Ics(TimetableIcsItem),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimetableDayColumn {
    pub date: String,
    pub weekday_index: i64,
    pub weekday_label: String,
    pub day_number_label: String,
    pub month_label: String,
    pub is_today: bool,
    pub entries: Vec<TimetableDayEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimetableWeekView {
    pub week_offset: i64,
    pub today_date: String,
    pub range_label: String,
    pub timezone: String,
    pub time_format: String,
    pub days: Vec<TimetableDayColumn>,
    pub sources: Vec<CalendarSourceRecord>,
}
