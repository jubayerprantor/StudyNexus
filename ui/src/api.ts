import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  ActiveThemeState,
  AnalyticsOverview,
  BackupImportSummary,
  BackupSyncStatus,
  CalendarSourceRecord,
  CompletedTaskRetention,
  DesktopPrefs,
  DiagnosticsInfo,
  GdriveSnapshotInfo,
  InstalledTheme,
  RestoreDiffPreview,
  MilestoneWithTopics,
  NextUpOneOffItem,
  OverallStats,
  ParsedMilestone,
  QuoteOutput,
  ResourceRecord,
  RoadmapDetail,
  RoadmapSummary,
  ScheduleKind,
  ScheduleRecord,
  ScheduleRepeat,
  SessionRecord,
  SettingsRecord,
  StreakPolicyState,
  SyncExecutionResult,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
  TimetableWeekView,
  TodayOverview,
  ToggleTopicResult,
  TopicRecord,
  TopicResource,
} from "./types";

export const api = {
  getSettings: () => invoke<SettingsRecord>("get_settings"),
  updateSettings: (input: {
    name?: string | null;
    nickname?: string | null;
    avatarPath?: string | null;
    timezone?: string;
    timeFormat?: "12h" | "24h";
    defaultTimerStyle?: TimerMode;
    focusDurationMins?: number;
    breakDurationMins?: number;
    strictFocus?: boolean;
    timerIncrementMins?: number;
    autoConsumeFreeze?: boolean;
    autoStartPomodoro?: boolean;
    showQuote?: boolean;
    customQuoteText?: string | null;
    customQuoteAuthor?: string | null;
    dashboardMetric?: "topics" | "milestones";
    dailyGoalMinutes?: number;
    yearlyGoalHours?: number;
    completedTaskRetention?: CompletedTaskRetention;
  }) => invoke<SettingsRecord>("update_settings", { input }),
  getQuote: () => invoke<QuoteOutput | null>("get_quote"),
  getStreakPolicy: () => invoke<StreakPolicyState>("get_streak_policy"),
  updateStreakPolicy: (input: {
    streakMode?: "standard" | "strict" | "flexible";
    minDailyMinutes?: number;
    restWeekdays?: number[];
  }) => invoke<StreakPolicyState>("update_streak_policy", { input }),
  getStats: () => invoke<OverallStats>("get_stats"),
  getAnalyticsOverview: () => invoke<AnalyticsOverview>("get_analytics_overview"),
  getTodayOverview: () => invoke<TodayOverview>("get_today_overview"),
  listRoadmaps: (filter: "active" | "archived" | "all" = "active") =>
    invoke<RoadmapSummary[]>("list_roadmaps", { filter }),
  getRoadmap: (roadmapId: string) =>
    invoke<RoadmapDetail>("get_roadmap", { roadmapId }),
  parseRoadmapMarkdown: (markdown: string) =>
    invoke<ParsedMilestone[]>("parse_roadmap_markdown", { markdown }),
  createRoadmap: (input: {
    name: string;
    description?: string | null;
    color: string;
    status?: string;
    targetDays?: number;
    defaultTimerStyle?: TimerMode;
    isPinned?: boolean;
    milestones?: {
      dayNumber?: number;
      title: string;
      objective?: string | null;
      durationDays?: number;
      topics: { title: string; done?: boolean }[];
    }[];
    markdown?: string;
  }) => invoke<RoadmapDetail>("create_roadmap", { input }),
  updateRoadmap: (
    roadmapId: string,
    input: {
      name?: string;
      description?: string | null;
      color?: string;
      status?: string;
      targetDays?: number;
      defaultTimerStyle?: TimerMode;
      scratchpad?: string | null;
      isPinned?: boolean;
    },
  ) => invoke<RoadmapDetail>("update_roadmap", { roadmapId, input }),
  archiveRoadmap: (roadmapId: string) =>
    invoke<RoadmapSummary>("archive_roadmap", { roadmapId }),
  restoreRoadmap: (roadmapId: string) =>
    invoke<RoadmapSummary>("restore_roadmap", { roadmapId }),
  deleteRoadmapPermanently: (roadmapId: string) =>
    invoke<void>("delete_roadmap_permanently", { roadmapId }),

  addMilestone: (
    roadmapId: string,
    input: {
      dayNumber?: number;
      title: string;
      objective?: string | null;
      durationDays?: number;
      topics?: { title: string; done?: boolean }[];
    },
  ) => invoke<MilestoneWithTopics>("add_milestone", { roadmapId, input }),
  updateMilestone: (
    milestoneId: string,
    input: { title?: string; objective?: string | null; durationDays?: number },
  ) => invoke<void>("update_milestone", { milestoneId, input }),
  deleteMilestone: (milestoneId: string) =>
    invoke<void>("delete_milestone", { milestoneId }),
  reorderMilestones: (roadmapId: string, orderedIds: string[]) =>
    invoke<MilestoneWithTopics[]>("reorder_milestones", { roadmapId, orderedIds }),

  addResource: (input: {
    roadmapId: string;
    title: string;
    url: string;
    type: string;
  }) => invoke<ResourceRecord>("add_resource", { input }),
  updateResource: (
    resourceId: string,
    input: { title?: string; url?: string; type?: string },
  ) => invoke<ResourceRecord>("update_resource", { resourceId, input }),
  deleteResource: (resourceId: string) =>
    invoke<void>("delete_resource", { resourceId }),

  toggleTopic: (topicId: string, done: boolean) =>
    invoke<ToggleTopicResult>("toggle_topic", { topicId, done }),
  addTopic: (milestoneId: string, title: string) =>
    invoke<TopicRecord>("add_topic", { milestoneId, title }),
  updateTopicTitle: (topicId: string, title: string) =>
    invoke<TopicRecord>("update_topic_title", { topicId, title }),
  deleteTopic: (topicId: string) =>
    invoke<void>("delete_topic", { topicId }),
  reorderTopics: (milestoneId: string, orderedIds: string[]) =>
    invoke<TopicRecord[]>("reorder_topics", { milestoneId, orderedIds }),
  moveTopicToMilestone: (topicId: string, targetMilestoneId: string) =>
    invoke<TopicRecord>("move_topic_to_milestone", { topicId, targetMilestoneId }),
  updateTopicNotes: (topicId: string, notesMarkdown: string | null) =>
    invoke<TopicRecord>("update_topic_notes", { topicId, notesMarkdown }),
  updateTopicResources: (topicId: string, resources: TopicResource[]) =>
    invoke<TopicRecord>("update_topic_resources", { topicId, resources }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),

  listSessions: (
    filter:
      | number
      | {
          roadmapId?: string | null;
          fromDate?: string | null;
          toDate?: string | null;
          limit?: number;
          offset?: number;
        } = 15,
  ) =>
    invoke<SessionRecord[]>("list_sessions", {
      filter: typeof filter === "number" ? { limit: filter } : filter,
    }),
  updateSession: (
    sessionId: string,
    input: {
      title?: string;
      durationMinutes?: number;
      roadmapId?: string | null;
      topicId?: string | null;
      notes?: string | null;
      mode?: TimerMode;
      localDate?: string;
      occurredAt?: string;
    },
  ) => invoke<SessionRecord>("update_session", { sessionId, input }),
  deleteSession: (sessionId: string) =>
    invoke<void>("delete_session", { sessionId }),
  bulkDeleteSessions: (sessionIds: string[]) =>
    invoke<number>("bulk_delete_sessions", { sessionIds }),
  logSession: (input: {
    roadmapId?: string | null;
    subjectId?: string | null;
    topicId?: string | null;
    title: string;
    mode?: TimerMode;
    durationMinutes: number;
    interruptions?: number;
    notes?: string | null;
    occurredAt?: string;
  }) => invoke<SessionRecord>("log_session", { input }),

  createOneOffTask: (title: string, time?: string | null, date?: string | null) =>
    invoke<NextUpOneOffItem>("create_one_off_task", {
      input: { title, time: time ?? null, date: date ?? null },
    }),
  updateOneOffTask: (
    taskId: string,
    input: { title?: string; date?: string; time?: string | null },
  ) => invoke<NextUpOneOffItem>("update_one_off_task", { taskId, input }),
  moveOneOffTaskToTomorrow: (taskId: string) =>
    invoke<NextUpOneOffItem>("move_one_off_task_to_tomorrow", { taskId }),
  moveUnfinishedTasksToTomorrow: () =>
    invoke<number>("move_unfinished_tasks_to_tomorrow"),
  toggleOneOffTask: (taskId: string, done: boolean) =>
    invoke<NextUpOneOffItem>("toggle_one_off_task", { taskId, done }),
  deleteOneOffTask: (taskId: string) =>
    invoke<void>("delete_one_off_task", { taskId }),
  toggleScheduleCompletion: (scheduleId: string, date: string, done: boolean) =>
    invoke<boolean>("toggle_schedule_completion", { scheduleId, date, done }),

  getTimetableWeek: (weekOffset = 0) =>
    invoke<TimetableWeekView>("get_timetable_week", { weekOffset }),
  listSchedules: () => invoke<ScheduleRecord[]>("list_schedules"),
  previewRepeatDates: (date: string, repeat: ScheduleRepeat, skippedDates: string[]) =>
    invoke<string[]>("preview_repeat_dates", { date, repeat, skippedDates }),
  createSchedule: (input: {
    title: string;
    kind: ScheduleKind;
    daysOfWeek: number[];
    date?: string | null;
    repeat?: ScheduleRepeat | null;
    startTime: string;
    endTime: string;
    roadmapId?: string | null;
    color?: string | null;
  }) => invoke<ScheduleRecord[]>("create_schedule", { input }),
  updateSchedule: (
    scheduleId: string,
    input: {
      title?: string;
      kind?: ScheduleKind;
      dayOfWeek?: number | null;
      date?: string | null;
      repeat?: ScheduleRepeat | null;
      startTime?: string;
      endTime?: string;
      roadmapId?: string | null;
      color?: string | null;
    },
  ) => invoke<ScheduleRecord>("update_schedule", { scheduleId, input }),
  setScheduleSkipped: (scheduleId: string, date: string, skipped: boolean) =>
    invoke<ScheduleRecord>("set_schedule_skipped", { scheduleId, date, skipped }),
  deleteSchedule: (scheduleId: string) =>
    invoke<void>("delete_schedule", { scheduleId }),
  bulkDeleteTimetableItems: (scheduleIds: string[], oneOffIds: string[]) =>
    invoke<number>("bulk_delete_timetable_items", { scheduleIds, oneOffIds }),

  addIcsFileSource: (input: { name: string; rawIcs: string; color?: string | null }) =>
    invoke<CalendarSourceRecord>("add_ics_file_source", { input }),
  addIcsUrlSource: (input: { name: string; icalUrl: string; color?: string | null }) =>
    invoke<CalendarSourceRecord>("add_ics_url_source", { input }),
  updateCalendarSource: (
    sourceId: string,
    input: { name?: string; icalUrl?: string; color?: string; active?: boolean },
  ) => invoke<CalendarSourceRecord>("update_calendar_source", { sourceId, input }),
  refreshIcsSource: (sourceId: string) =>
    invoke<CalendarSourceRecord>("refresh_ics_source", { sourceId }),
  toggleCalendarSource: (sourceId: string, active: boolean) =>
    invoke<CalendarSourceRecord>("toggle_calendar_source", { sourceId, active }),
  deleteCalendarSource: (sourceId: string) =>
    invoke<void>("delete_calendar_source", { sourceId }),

  timerGetState: () => invoke<TimerSyncPayload>("timer_get_state"),
  timerStart: () => invoke<TimerActionResult>("timer_start"),
  timerPause: () => invoke<TimerActionResult>("timer_pause"),
  timerStop: () => invoke<TimerActionResult>("timer_stop"),
  timerReset: () => invoke<TimerActionResult>("timer_reset"),
  timerDiscard: () => invoke<TimerActionResult>("timer_discard"),
  timerAddTime: (minutes: number) => invoke<TimerActionResult>("timer_add_time", { minutes }),
  /** Changes the lengths for the next session only. */
  timerSetSessionDurations: (focusMins: number, breakMins: number) =>
    invoke<TimerSyncPayload>("timer_set_session_durations", { focusMins, breakMins }),
  timerSetMode: (mode: TimerMode) => invoke<TimerActionResult>("timer_set_mode", { mode }),
  timerConfigureSession: (input: {
    title?: string;
    roadmapId?: string | null;
    topicId?: string | null;
  }) => invoke<TimerActionResult>("timer_configure_session", { input }),
  timerRecordInterruption: () => invoke<TimerActionResult>("timer_record_interruption"),
  timerSkipBreak: () => invoke<TimerActionResult>("timer_skip_break"),
  /** Shows the main window in place of the widget, in fullscreen if asked. */
  closeFloatWindow: (fullscreen = false) => invoke<void>("close_float_window", { fullscreen }),
  toggleFloatWindow: () => invoke<boolean>("toggle_float_window"),
  setFloatExpanded: (expanded: boolean) => invoke<void>("set_float_expanded", { expanded }),
  isFloatWindowOpen: () => invoke<boolean>("is_float_window_open"),
  getDesktopPrefs: () => invoke<DesktopPrefs>("get_desktop_prefs"),
  updateDesktopPrefs: (input: Partial<DesktopPrefs>) =>
    invoke<DesktopPrefs>("update_desktop_prefs", { input }),
  listCustomThemes: () => invoke<InstalledTheme[]>("list_custom_themes"),
  installCustomTheme: (fileName: string, rawJson: string) =>
    invoke<InstalledTheme>("install_custom_theme", { fileName, rawJson }),
  deleteCustomTheme: (fileName: string) =>
    invoke<DesktopPrefs>("delete_custom_theme", { fileName }),
  openThemesFolder: () => invoke<void>("open_themes_folder"),
  getStarterThemeTemplate: () => invoke<string>("get_starter_theme_template"),
  getDiagnosticsInfo: () => invoke<DiagnosticsInfo>("get_diagnostics_info"),
  openLogsFolder: () => invoke<void>("open_logs_folder"),
  setDisplayAwake: (awake: boolean) => invoke<void>("set_display_awake", { awake }),
  testNotification: () => invoke<void>("test_notification"),

  exportBackupJson: () => invoke<string>("export_backup_json"),
  importBackupJson: (rawJson: string, mode: "merge" | "replace") =>
    invoke<BackupImportSummary>("import_backup_json", { rawJson, mode }),
  exportRoadmapMarkdown: (roadmapId: string, withProgress: boolean) =>
    invoke<string>("export_roadmap_markdown", { roadmapId, withProgress }),
  saveMarkdownFile: (defaultName: string, content: string) =>
    invoke<string | null>("save_markdown_file", { defaultName, content }),
  saveJsonFile: (
    defaultName: string,
    content: string,
    extension?: "json" | "sntheme",
    title?: string,
  ) => invoke<string | null>("save_json_file", { defaultName, content, extension, title }),
  saveLogsFile: (defaultName: string, content: string, format: "csv" | "md") =>
    invoke<string | null>("save_logs_file", { defaultName, content, format }),
  getBackupSyncStatus: () => invoke<BackupSyncStatus>("get_backup_sync_status"),
  pickLocalSyncFolder: () => invoke<string | null>("pick_local_sync_folder"),
  configureLocalSync: (enabled: boolean, dir?: string | null) =>
    invoke<BackupSyncStatus>("configure_local_sync", { enabled, dir: dir ?? null }),
  openLocalSyncFolder: () => invoke<void>("open_local_sync_folder"),
  syncBackupsNow: (target?: "all" | "local" | "gdrive") =>
    invoke<SyncExecutionResult>("sync_backups_now", { target: target ?? "all" }),
  restoreLatestLocalBackup: (mode: "merge" | "replace") =>
    invoke<BackupImportSummary>("restore_latest_local_backup", { mode }),
  connectGoogleDrive: () => invoke<BackupSyncStatus>("connect_google_drive"),
  disconnectGoogleDrive: () => invoke<BackupSyncStatus>("disconnect_google_drive"),
  listGdriveSnapshots: () => invoke<GdriveSnapshotInfo[]>("list_gdrive_snapshots"),
  previewGdriveSnapshotDiff: (fileId?: string | null, snapshotName?: string | null) =>
    invoke<RestoreDiffPreview>("preview_gdrive_snapshot_diff", { fileId, snapshotName }),
  previewLocalBackupDiff: (rawJson: string, snapshotName?: string | null) =>
    invoke<RestoreDiffPreview>("preview_local_backup_diff", { rawJson, snapshotName }),
  restoreGdriveSnapshot: (fileId: string | null | undefined, mode: "merge" | "replace") =>
    invoke<BackupImportSummary>("restore_gdrive_snapshot", { fileId, mode }),
  restoreLatestGdriveBackup: (mode: "merge" | "replace") =>
    invoke<BackupImportSummary>("restore_latest_gdrive_backup", { mode }),
  undoLastReplace: () => invoke<BackupImportSummary>("undo_last_replace"),
  clearAllLocalData: (deleteThemes: boolean) =>
    invoke<void>("clear_all_local_data", { deleteThemes }),
  exportDiagnosticLogs: () => invoke<string | null>("export_diagnostic_logs"),
  onPhaseTransition: (
    cb: (payload: { kind: string; title: string; body: string }) => void,
  ): Promise<UnlistenFn> =>
    listen<{ kind: string; title: string; body: string }>("timer:phase-transition", (e) =>
      cb(e.payload),
    ),
  onBackupSyncChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen("backup-sync:changed", () => cb()),

  onTimerState: (cb: (payload: TimerSyncPayload) => void): Promise<UnlistenFn> =>
    listen<TimerSyncPayload>("timer:state", (e) => cb(e.payload)),
  onSessionLogged: (cb: (session: SessionRecord) => void): Promise<UnlistenFn> =>
    listen<SessionRecord>("timer:session-logged", (e) => cb(e.payload)),
  onDataChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen("data:changed", () => cb()),
  onFloatState: (cb: (open: boolean) => void): Promise<UnlistenFn> =>
    listen<boolean>("float:state", (e) => cb(e.payload)),
  reportSmokeTest: (error: string | null) => invoke<void>("report_smoke_test", { error }),
  /** Asks the main window to replace the widget with the fullscreen timer. */
  requestFullscreen: (): Promise<void> => emit("fullscreen:open"),
  onFullscreenRequested: (cb: () => void): Promise<UnlistenFn> =>
    listen("fullscreen:open", () => cb()),
  emitThemeChanged: (theme: ActiveThemeState): Promise<void> =>
    emit("theme:changed", theme),
  onThemeChanged: (cb: (theme: ActiveThemeState) => void): Promise<UnlistenFn> =>
    listen<ActiveThemeState>("theme:changed", (e) => cb(e.payload)),
  onThemesChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen("themes:changed", () => cb()),
  onDesktopPrefsChanged: (cb: (prefs: DesktopPrefs) => void): Promise<UnlistenFn> =>
    listen<DesktopPrefs>("desktop-prefs:changed", (e) => cb(e.payload)),
};
