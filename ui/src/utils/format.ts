import type { BackupImportSummary, CommandError, NextUpTopicItem } from "../types";

export function formatDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hrs === 0 ? `${mins}m` : `${hrs}h ${mins}m`;
}

/** Minutes as hours for totals, e.g. "1.5h". */
export function formatHours(minutes: number): string {
  return `${(minutes / 60).toFixed(1)}h`;
}

/** A date and time in the user's time format, e.g. "25 Dec, 14:30". */
export function formatTimestamp(date: Date, timeFormat: "12h" | "24h"): string {
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: timeFormat === "12h" ? "numeric" : "2-digit",
    minute: "2-digit",
    hour12: timeFormat === "12h",
  });
}

/** Splits "a, b, c" as typed into the topic fields. */
export function splitCommaList(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** A file name made from a roadmap name. Letters of any alphabet are kept. */
export function fileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "") || "roadmap"
  );
}

export function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatClockTime(hhmm: string, timeFormat: "12h" | "24h"): string {
  if (timeFormat === "24h") {
    return hhmm;
  }
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) {
    return hhmm;
  }
  // An event that runs to midnight ends at 24:00.
  const suffix = h % 24 >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * Parses shorthand time input (`9`, `930`, `1430`, `230p`, `9:30 am`, `09:30`) into canonical `HH:mm`.
 * Returns `null` if invalid.
 */
export function parseSmartTime(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  let meridiem: "am" | "pm" | null = null;
  let body = trimmed;
  if (body.endsWith("am") || body.endsWith("pm")) {
    meridiem = body.endsWith("pm") ? "pm" : "am";
    body = body.slice(0, -2).trim();
  } else if (body.endsWith("a") || body.endsWith("p")) {
    meridiem = body.endsWith("p") ? "pm" : "am";
    body = body.slice(0, -1).trim();
  }

  let hours: number;
  let mins: number;
  if (body.includes(":")) {
    const parts = body.split(":");
    if (parts.length !== 2) return null;
    if (!/^\d{1,2}$/.test(parts[0].trim()) || !/^\d{1,2}$/.test(parts[1].trim())) {
      return null;
    }
    hours = Number(parts[0].trim());
    mins = Number(parts[1].trim());
  } else {
    if (!/^\d{1,4}$/.test(body)) return null;
    if (body.length <= 2) {
      hours = Number(body);
      mins = 0;
    } else if (body.length === 3) {
      hours = Number(body.slice(0, 1));
      mins = Number(body.slice(1));
    } else {
      hours = Number(body.slice(0, 2));
      mins = Number(body.slice(2));
    }
  }

  if (mins < 0 || mins > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === "am") {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/** Returns current local `HH:mm` in the configured IANA timezone. */
export function getCurrentHhMmInTz(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const rawH = parts.find((p) => p.type === "hour")?.value ?? "00";
    const rawM = parts.find((p) => p.type === "minute")?.value ?? "00";
    const h = rawH === "24" ? "00" : rawH.padStart(2, "0");
    return `${h}:${rawM.padStart(2, "0")}`;
  } catch {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }
}

export function formatError(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as CommandError).message);
  }
  return String(err);
}

export interface TopicGroup {
  roadmapId: string;
  roadmapName: string;
  color: string;
  topics: NextUpTopicItem[];
}

/** Two roadmaps can have the same name, so they are told apart by id. */
/** Whether the text is in the name of the topic, its milestone or its roadmap. */
export function topicMatches(topic: NextUpTopicItem, search: string): boolean {
  return `${topic.roadmapName} ${topic.milestoneTitle} ${topic.title}`
    .toLowerCase()
    .includes(search.trim().toLowerCase());
}

export function groupTopicsByRoadmap(topics: NextUpTopicItem[]): TopicGroup[] {
  const groups = new Map<string, TopicGroup>();
  for (const topic of topics) {
    const { roadmapId, roadmapName, color } = topic;
    const group = groups.get(roadmapId) ?? { roadmapId, roadmapName, color, topics: [] };
    group.topics.push(topic);
    groups.set(roadmapId, group);
  }
  return [...groups.values()];
}

/** Describes an import, e.g. "2 roadmaps and 1 session, 3 existing items updated". */
export function formatImportSummary(summary: BackupImportSummary): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const added = `${count(summary.roadmapsImported, "roadmap")} and ${count(summary.sessionsImported, "session")}`;
  return summary.rowsUpdated > 0
    ? `${added}, ${count(summary.rowsUpdated, "existing item")} updated`
    : added;
}

const MAX_FOCUS_MINUTES = 360;

export function clampFocusMinutes(minutes: number): number {
  return Math.min(MAX_FOCUS_MINUTES, Math.max(1, Math.round(minutes)));
}

/**
 * Reads a focus length typed into the timer. "1:30" is hours and minutes. A first number too big
 * to be hours is minutes and seconds, so "30:00" is 30 minutes. Returns null if it is no duration.
 */
export function parseClockMinutes(raw: string): number | null {
  const match = /^(\d+)(?::(\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2] ?? 0);
  let minutes = first;
  if (match[2] !== undefined) {
    minutes = first * 60 <= MAX_FOCUS_MINUTES ? first * 60 + second : first + second / 60;
  }
  return clampFocusMinutes(minutes);
}
