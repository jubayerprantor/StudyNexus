import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  NextUpOneOffItem,
  OverallStats,
  QuoteOutput,
  RoadmapSummary,
  SessionRecord,
  SettingsRecord,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
  TodayOverview,
  ToggleTopicResult,
} from "./types";

export const api = {
  getSettings: () => invoke<SettingsRecord>("get_settings"),
  getQuote: () => invoke<QuoteOutput | null>("get_quote"),
  getStats: () => invoke<OverallStats>("get_stats"),
  getTodayOverview: () => invoke<TodayOverview>("get_today_overview"),
  listRoadmaps: () => invoke<RoadmapSummary[]>("list_roadmaps", { filter: "active" }),
  createRoadmap: (input: {
    name: string;
    color: string;
    targetDays?: number;
    isPinned?: boolean;
    milestones?: {
      title: string;
      topics: { title: string; done?: boolean }[];
    }[];
    markdown?: string;
  }) => invoke("create_roadmap", { input }),
  listSessions: (limit = 15) =>
    invoke<SessionRecord[]>("list_sessions", { filter: { limit } }),

  toggleTopic: (topicId: string, done: boolean) =>
    invoke<ToggleTopicResult>("toggle_topic", { topicId, done }),
  createOneOffTask: (title: string, time?: string | null) =>
    invoke<NextUpOneOffItem>("create_one_off_task", {
      input: { title, time: time ?? null },
    }),
  toggleOneOffTask: (taskId: string, done: boolean) =>
    invoke<NextUpOneOffItem>("toggle_one_off_task", { taskId, done }),
  toggleScheduleCompletion: (scheduleId: string, date: string, done: boolean) =>
    invoke<boolean>("toggle_schedule_completion", { scheduleId, date, done }),

  timerGetState: () => invoke<TimerSyncPayload>("timer_get_state"),
  timerStart: () => invoke<TimerActionResult>("timer_start"),
  timerPause: () => invoke<TimerActionResult>("timer_pause"),
  timerStop: () => invoke<TimerActionResult>("timer_stop"),
  timerReset: () => invoke<TimerActionResult>("timer_reset"),
  timerAddTime: (minutes: number) => invoke<TimerActionResult>("timer_add_time", { minutes }),
  timerSetMode: (mode: TimerMode) => invoke<TimerActionResult>("timer_set_mode", { mode }),
  timerConfigureSession: (input: {
    title?: string;
    roadmapId?: string | null;
    topicId?: string | null;
  }) => invoke<TimerActionResult>("timer_configure_session", { input }),

  onTimerState: (cb: (payload: TimerSyncPayload) => void): Promise<UnlistenFn> =>
    listen<TimerSyncPayload>("timer:state", (e) => cb(e.payload)),
  onSessionLogged: (cb: (session: SessionRecord) => void): Promise<UnlistenFn> =>
    listen<SessionRecord>("timer:session-logged", (e) => cb(e.payload)),
};
