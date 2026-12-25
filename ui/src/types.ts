export type TimerMode = "focus" | "pomodoro" | "continuous";
export type TimerPhase = "idle" | "focus" | "break";
export type CompletedTaskRetention = "next_day" | "after_7_days" | "never";
export type AppScreen =
  | "today"
  | "roadmaps"
  | "timetable"
  | "analytics"
  | "logs"
  | "settings";

export const CURATED_SWATCHES = [
  { name: "Cobalt", hex: "#3D6FB3" },
  { name: "Teal", hex: "#2E8B84" },
  { name: "Violet", hex: "#7A5BB0" },
  { name: "Terracotta", hex: "#B8613B" },
  { name: "Moss", hex: "#4A7C59" },
  { name: "Berry", hex: "#A85475" },
  { name: "Ochre", hex: "#8C6D2E" },
  { name: "Slate", hex: "#526A82" },
] as const;

export interface TimerSyncPayload {
  mode: TimerMode;
  phase: TimerPhase;
  isRunning: boolean;
  recovered: boolean;
  focusDurationSecs: number;
  breakDurationSecs: number;
  autoStartPomodoro: boolean;
  phaseTargetSecs: number;
  phaseElapsedMs: number;
  sessionFocusMs: number;
  interruptions: number;
  title: string;
  roadmapId: string | null;
  topicId: string | null;
  serverMonoMs: number;
}

export interface SessionRecord {
  id: string;
  roadmapId: string | null;
  subjectId: string | null;
  topicId: string | null;
  title: string;
  mode: TimerMode;
  durationMinutes: number;
  interruptions: number;
  notes: string | null;
  localDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface TimerActionResult {
  timer: TimerSyncPayload;
  loggedSession: SessionRecord | null;
  discardedShortSecs: number | null;
}

export interface SettingsRecord {
  id: string;
  name: string | null;
  nickname: string | null;
  avatarPath: string | null;
  timezone: string;
  timeFormat: "12h" | "24h";
  defaultTimerStyle: TimerMode;
  focusDurationMins: number;
  breakDurationMins: number;
  strictFocus: boolean;
  timerIncrementMins: number;
  autoConsumeFreeze: boolean;
  autoStartPomodoro: boolean;
  showQuote: boolean;
  customQuoteText: string | null;
  customQuoteAuthor: string | null;
  dashboardMetric: "topics" | "milestones";
  dailyGoalMinutes: number;
  yearlyGoalHours: number;
  completedTaskRetention: CompletedTaskRetention;
}

export interface QuoteOutput {
  text: string;
  author: string;
  isCustom: boolean;
}

export interface OverallStats {
  totalMinutes: number;
  todayMinutes: number;
  yearMinutes: number;
  activeStreak: number;
  displayStreak: number;
  longestStreak: number;
  freezesRemainingInMonth: number;
  freezesBanked: number;
  maxFreezes: number;
  daysUntilNextFreeze: number;
  todayQualified: boolean;
  minDailyMinutes: number;
  consistency30dPct: number;
  lastSessionDate: string | null;
  allTimeCompletedTopics: number;
  allTimeCompletedMilestones: number;
  dailyGoalMinutes: number;
  yearlyGoalHours: number;
  totalSessions?: number;
}

export interface RoadmapSummary {
  id: string;
  subjectId: string | null;
  name: string;
  description: string | null;
  color: string;
  status: string;
  targetDays: number;
  defaultTimerStyle: TimerMode;
  scratchpad: string | null;
  isPinned: boolean;
  archivedAt: string | null;
  totalMilestones: number;
  completedMilestones: number;
  totalTopics: number;
  completedTopics: number;
  totalMinutes: number;
}

export interface WeekSegment {
  roadmapId: string | null;
  roadmapName: string;
  color: string | null;
  minutes: number;
}

export interface WeekDaySummary {
  date: string;
  weekdayLabel: string;
  isToday: boolean;
  totalMinutes: number;
  segments: WeekSegment[];
}

export interface NextUpScheduleItem {
  itemType: "schedule";
  id: string;
  title: string;
  kind: string;
  /** The day this entry belongs to. Earlier than today for an overdue task. */
  date: string;
  /** Whether it stays on Today after its day until it is done. */
  staysDue: boolean;
  /** Whether this date is skipped. Only the timetable lists skipped dates. */
  skipped: boolean;
  startTime: string;
  endTime: string;
  roadmapId: string | null;
  roadmapName: string | null;
  color: string | null;
  done: boolean;
}

export interface NextUpOneOffItem {
  itemType: "oneOff";
  id: string;
  title: string;
  date: string;
  time: string | null;
  done: boolean;
}

export interface NextUpTopicItem {
  itemType?: "topic";
  topicId: string;
  milestoneId: string;
  milestoneTitle: string;
  roadmapId: string;
  roadmapName: string;
  color: string;
  title: string;
  done: boolean;
}

export type NextUpEntry =
  | NextUpScheduleItem
  | TimetableIcsItem
  | NextUpOneOffItem
  | (NextUpTopicItem & { itemType: "topic" });

export interface TodayOverview {
  todayDate: string;
  dateLabel: string;
  greetingPeriod: "morning" | "afternoon" | "evening";
  isEmpty: boolean;
  weekDays: WeekDaySummary[];
  weekTotalMinutes: number;
  dailyGoalMinutes: number;
  nextUp: NextUpEntry[];
  availableTopics: NextUpTopicItem[];
  allAvailableTopics?: NextUpTopicItem[];
}

export interface ToggleTopicResult {
  topic: {
    id: string;
    milestoneId: string;
    title: string;
    done: boolean;
  };
  milestoneStatus: string;
}

export interface TopicResource {
  title: string;
  url: string;
}

export interface TopicRecord {
  id: string;
  milestoneId: string;
  title: string;
  done: boolean;
  position: number;
  completedAt: string | null;
  notesMarkdown: string | null;
  resources: TopicResource[];
  loggedMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export interface MilestoneWithTopics {
  id: string;
  roadmapId: string;
  dayNumber: number;
  title: string;
  objective: string | null;
  status: "pending" | "partial" | "completed" | "missed";
  completedAt: string | null;
  durationDays: number;
  loggedMinutes: number;
  createdAt: string;
  updatedAt: string;
  topics: TopicRecord[];
}

export interface ResourceRecord {
  id: string;
  roadmapId: string;
  title: string;
  url: string;
  type: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoadmapDetail {
  roadmap: RoadmapSummary;
  milestones: MilestoneWithTopics[];
  resources: ResourceRecord[];
}

export interface ParsedMilestone {
  day_number: number;
  title: string;
  objective: string;
  topics: { title: string; done: boolean }[];
  duration_days: number;
}

export type ScheduleKind = "class" | "study" | "task" | "event" | "work";

/** How a dated routine repeats. The routine's `date` is its first date. */
export interface ScheduleRepeat {
  unit: "day" | "month";
  every: number;
  /** Last possible date, or null for no end. */
  until: string | null;
}

export interface ScheduleRecord {
  id: string;
  roadmapId: string | null;
  roadmapName: string | null;
  title: string;
  kind: ScheduleKind;
  dayOfWeek: number | null;
  date: string | null;
  repeat: ScheduleRepeat | null;
  /** Dates on which the routine does not take place. */
  skippedDates: string[];
  startTime: string;
  endTime: string;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarSourceRecord {
  id: string;
  name: string;
  sourceKind: "url" | "file";
  icalUrl: string | null;
  color: string;
  active: boolean;
  lastSyncedAt: string | null;
  eventCount: number;
  /** Events that could not be read. Only an import or refresh reports them. */
  skippedEvents: number;
  createdAt: string;
  updatedAt: string;
}

export interface TimetableIcsItem {
  itemType: "ics";
  id: string;
  uid: string;
  sourceId: string;
  sourceName: string;
  color: string;
  title: string;
  description: string | null;
  location: string | null;
  isAllDay: boolean;
  startTime: string;
  endTime: string;
  date: string;
  /** True on the second and later days of an event that spans several days. */
  isContinuation: boolean;
}

export type TimetableDayEntry =
  | NextUpScheduleItem
  | NextUpOneOffItem
  | TimetableIcsItem;

export interface TimetableDayColumn {
  date: string;
  weekdayIndex: number;
  weekdayLabel: string;
  dayNumberLabel: string;
  monthLabel: string;
  isToday: boolean;
  entries: TimetableDayEntry[];
}

export interface TimetableWeekView {
  weekOffset: number;
  todayDate: string;
  rangeLabel: string;
  timezone: string;
  timeFormat: "12h" | "24h";
  days: TimetableDayColumn[];
  sources: CalendarSourceRecord[];
}

export interface HeatmapDay {
  date: string;
  minutes: number;
  sessionCount: number;
  level: 0 | 1 | 2 | 3 | 4;
  isFuture: boolean;
}

export interface RoadmapAnalyticsRow {
  roadmapId: string | null;
  name: string;
  color: string | null;
  status: string;
  totalMinutes: number;
  sessionCount: number;
  completedTopics: number;
  totalTopics: number;
  targetDays: number;
  paceLabel: string;
}

export interface AnalyticsOverview {
  stats: OverallStats;
  todayDate: string;
  consistencyPercent: number;
  activeDaysLast30: number;
  heatmapDays: HeatmapDay[];
  roadmapBreakdown: RoadmapAnalyticsRow[];
  plannedWeekMinutes: number;
}

export interface BackupImportSummary {
  format: string;
  mode: string;
  subjectsImported: number;
  roadmapsImported: number;
  milestonesImported: number;
  topicsImported: number;
  sessionsImported: number;
  schedulesImported: number;
  oneOffTasksImported: number;
  calendarSourcesImported: number;
  /** Existing rows replaced by a newer copy from the backup (Merge only). */
  rowsUpdated: number;
}

export interface CommandError {
  code: string;
  message: string;
}

export interface DesktopPrefs {
  launchAtStartup: boolean;
  startMinimizedToTray: boolean;
  minimizeToTrayOnClose: boolean;
  widgetShortcut: string;
  zoomFactor: number;
  activeTheme: string;
  syncThemes: boolean;
  defaultDarkTheme: string;
  defaultLightTheme: string;
  activeDarkThemeId: string;
  activeLightThemeId: string;
  classReminderMinutes: number;
  taskRemindersEnabled: boolean;
  streakNudgeEnabled: boolean;
  streakNudgeTime: string;
  completionChimeEnabled: boolean;
  pomodoroNotificationsEnabled: boolean;
  keepAwakeFullscreen: boolean;
}

export interface StreakPolicyRecord {
  id: string;
  effectiveFrom: string;
  streakMode: "standard" | "strict" | "flexible";
  minDailyMinutes: number;
  restWeekdays: number[];
  createdAt: string;
}

export interface StreakPolicyState {
  streakMode: "standard" | "strict" | "flexible";
  minDailyMinutes: number;
  restWeekdays: number[];
  effectiveFrom: string;
  pendingPolicy: StreakPolicyRecord | null;
}

export interface InstalledTheme {
  id: string;
  fileName: string;
  name: string;
  author: string | null;
  base: "dark" | "light";
  colors: Record<string, string>;
  swatches: Record<string, string>;
}

export interface ActiveThemeState {
  id: string;
  base: "dark" | "light";
  colors?: Record<string, string>;
  swatches?: Record<string, string>;
}

export interface DiagnosticsInfo {
  logsDir: string;
  latestCrashFile: string | null;
  latestCrashPreview: string | null;
  crashCount: number;
}

export interface SuggestedSyncFolder {
  label: string;
  path: string;
}

export interface GdriveSnapshotInfo {
  id: string;
  name: string;
  modifiedTime: string | null;
  sizeBytes: number | null;
  deviceType: string;
}

export interface RestoreCounts {
  roadmaps: number;
  topics: number;
  sessions: number;
  schedules: number;
  oneOffTasks: number;
  customThemes: number;
}

export interface RestoreDiffPreview {
  snapshotName: string | null;
  format: string;
  local: RestoreCounts;
  snapshot: RestoreCounts;
  warnsFewerData: boolean;
}

export interface BackupSyncStatus {
  localSyncEnabled: boolean;
  localSyncDir: string | null;
  /** Clearing all data turned automatic folder backup off. */
  localPausedAfterClear: boolean;
  lastLocalSyncedAt: string | null;
  localSnapshotCount: number;
  suggestedFolders: SuggestedSyncFolder[];
  gdriveCredentialsConfigured: boolean;
  gdriveConnected: boolean;
  gdriveAccountEmail: string | null;
  lastGdriveSyncedAt: string | null;
  hasPreRestoreSafetyBackup: boolean;
  latestSafetyBackupAt: string | null;
}

export interface SyncExecutionResult {
  localWritten: boolean;
  gdriveUploaded: boolean;
  status: BackupSyncStatus;
}
