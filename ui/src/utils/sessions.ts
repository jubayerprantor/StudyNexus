import { api } from "../api";
import type {
  NextUpEntry,
  NextUpScheduleItem,
  SessionRecord,
  TimerMode,
  TimerSyncPayload,
} from "../types";

/** The title of a session that is not linked to a topic. */
export const PERSONAL_SESSION_TITLE = "Personal study session";
/** What to show where a roadmap or topic would be. */
export const PERSONAL_LABEL = "Personal study (unlinked)";

export const TIMER_MODES: { id: TimerMode; label: string }[] = [
  { id: "focus", label: "Focus" },
  { id: "pomodoro", label: "Pomodoro" },
  { id: "continuous", label: "Continuous" },
];

export function timerStatusText(timer: TimerSyncPayload | null): string {
  if (!timer) return "Loading";
  if (timer.recovered) return "Recovered (paused)";
  if (timer.phase === "idle") return "Ready";
  if (!timer.isRunning) return `${timer.phase === "break" ? "Break" : "Focus"} paused`;
  return timer.phase === "break" ? "Break running" : "Focusing";
}

/** Routines that can be ticked off. Classes and events only take place. */
export function isChecklistRoutine(entry: NextUpEntry): entry is NextUpScheduleItem {
  return entry.itemType === "schedule" && entry.kind !== "class" && entry.kind !== "event";
}

/** The backend returns at most this many rows per request. */
const PAGE_SIZE = 2000;

export async function listAllSessions(
  filter: { roadmapId?: string | null; fromDate?: string | null; toDate?: string | null } = {},
): Promise<SessionRecord[]> {
  const all: SessionRecord[] = [];
  for (;;) {
    const page = await api.listSessions({ ...filter, limit: PAGE_SIZE, offset: all.length });
    all.push(...page);
    if (page.length < PAGE_SIZE) return all;
  }
}
