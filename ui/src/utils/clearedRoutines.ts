import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type { NextUpScheduleItem, TodayOverview } from "../types";
import { isChecklistRoutine } from "./sessions";

const STORAGE_KEY = "studynexus_cleared_routines";

/** Finished routines that were cleared from today's list. A new day starts empty. */
interface Cleared {
  day: string;
  keys: string[];
}

/** One date of a routine, so clearing it does not affect the next one. */
export const routineKey = (entry: NextUpScheduleItem) => `${entry.id}|${entry.date}`;

const listeners = new Set<() => void>();

// The main window and the widget share this storage, and each hears about the other's changes.
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function clearedOn(day: string, raw: string): string[] {
  try {
    const saved = JSON.parse(raw) as Cleared;
    return saved.day === day && Array.isArray(saved.keys) ? saved.keys : [];
  } catch {
    return [];
  }
}

function save(day: string, keys: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ day, keys } satisfies Cleared));
  } catch {
    // Without storage the routines simply stay in the list.
  }
  for (const listener of listeners) listener();
}

export function clearRoutines(day: string, entries: NextUpScheduleItem[]) {
  save(day, [...new Set([...clearedOn(day, readRaw()), ...entries.map(routineKey)])]);
}

/** Tells whether a routine was finished and cleared from today's list. */
export function useClearedRoutines(overview: TodayOverview | null) {
  const raw = useSyncExternalStore(subscribe, readRaw);
  const day = overview?.todayDate ?? "";
  const cleared = useMemo(() => new Set(clearedOn(day, raw)), [day, raw]);

  // Unticked in the Timetable: it is back, and ticking it again must not hide it at once.
  useEffect(() => {
    const reopened = (overview?.nextUp ?? [])
      .filter(isChecklistRoutine)
      .filter((e) => !e.done && cleared.has(routineKey(e)))
      .map(routineKey);
    if (reopened.length > 0) save(day, [...cleared].filter((key) => !reopened.includes(key)));
  }, [cleared, day, overview?.nextUp]);

  return useCallback(
    (entry: NextUpScheduleItem) => entry.done && cleared.has(routineKey(entry)),
    [cleared],
  );
}
