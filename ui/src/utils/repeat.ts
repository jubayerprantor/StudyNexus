import type { ScheduleRepeat } from "../types";

/** `2027-01-08` as "8 Jan", with the year unless it is the current one. */
export function formatDay(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: date.getUTCFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** Says how a dated routine repeats, e.g. "every 2 weeks until 5 May". */
export function describeRepeat({ unit, every, until }: ScheduleRepeat): string {
  const isWeeks = unit === "day" && every % 7 === 0;
  const count = isWeeks ? every / 7 : every;
  const noun = isWeeks ? "week" : unit;
  const interval = count === 1 ? `every ${noun}` : `every ${count} ${noun}s`;
  return until ? `${interval} until ${formatDay(until)}` : interval;
}
