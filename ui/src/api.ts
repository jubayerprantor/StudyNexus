import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  OverallStats,
  RoadmapSummary,
  SessionRecord,
  SettingsRecord,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
} from "./types";

export const api = {
  getSettings: () => invoke<SettingsRecord>("get_settings"),
  getStats: () => invoke<OverallStats>("get_stats"),
  listRoadmaps: () => invoke<RoadmapSummary[]>("list_roadmaps", { filter: "active" }),
  createQuickRoadmap: (name: string, color = "#3D6FB3") =>
    invoke("create_roadmap", { input: { name, color } }),
  listSessions: (limit = 15) =>
    invoke<SessionRecord[]>("list_sessions", { filter: { limit } }),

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
