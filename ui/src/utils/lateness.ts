import { useEffect, useState } from "react";
import type { NextUpOneOffItem, NextUpScheduleItem } from "../types";
import { getCurrentHhMmInTz } from "./format";

/** The current `HH:mm` in `timezone`, updated every minute. */
export function useNowHhMm(timezone: string): string {
  const [now, setNow] = useState(() => getCurrentHhMmInTz(timezone));
  useEffect(() => {
    const update = () => setNow(getCurrentHhMmInTz(timezone));
    update();
    const id = window.setInterval(update, 60_000);
    return () => window.clearInterval(id);
  }, [timezone]);
  return now;
}

/** A one-off task stays due until it is done, so it is overdue once its date or time passes. */
export function isTaskOverdue(task: NextUpOneOffItem, today: string, nowHhMm: string): boolean {
  if (task.done) return false;
  return task.date < today || (task.date === today && task.time !== null && nowHhMm > task.time);
}

/**
 * What to call a block on today's plan that ended unticked. A dated task stays due, so it is
 * overdue. Any other block is a time slot, so it is missed.
 */
export function blockLateLabel(
  block: NextUpScheduleItem,
  today: string,
  nowHhMm: string,
): "Overdue" | "Missed" | null {
  if (block.done || (block.date === today && nowHhMm <= block.endTime)) return null;
  return block.staysDue ? "Overdue" : "Missed";
}
