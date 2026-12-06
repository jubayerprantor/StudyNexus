export type TimerMode = "focus" | "pomodoro" | "continuous";
export type TimerPhase = "idle" | "focus" | "break";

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
}

export interface OverallStats {
  totalMinutes: number;
  todayMinutes: number;
  yearMinutes: number;
  activeStreak: number;
  displayStreak: number;
  longestStreak: number;
  freezesRemainingInMonth: number;
  lastSessionDate: string | null;
  allTimeCompletedTopics: number;
  allTimeCompletedMilestones: number;
  dailyGoalMinutes: number;
  yearlyGoalHours: number;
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
  isPinned: boolean;
  archivedAt: string | null;
  totalMilestones: number;
  completedMilestones: number;
  totalTopics: number;
  completedTopics: number;
  totalMinutes: number;
}

export interface CommandError {
  code: string;
  message: string;
}
