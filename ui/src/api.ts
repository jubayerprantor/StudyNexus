import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  MilestoneWithTopics,
  NextUpOneOffItem,
  OverallStats,
  ParsedMilestone,
  QuoteOutput,
  ResourceRecord,
  RoadmapDetail,
  RoadmapSummary,
  SessionRecord,
  SettingsRecord,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
  TodayOverview,
  ToggleTopicResult,
  TopicRecord,
} from "./types";

export const api = {
  getSettings: () => invoke<SettingsRecord>("get_settings"),
  getQuote: () => invoke<QuoteOutput | null>("get_quote"),
  getStats: () => invoke<OverallStats>("get_stats"),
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
    input: {
      dayNumber?: number;
      title?: string;
      objective?: string | null;
      status?: string;
      durationDays?: number;
    },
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

  listSessions: (limit = 15) =>
    invoke<SessionRecord[]>("list_sessions", { filter: { limit } }),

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
