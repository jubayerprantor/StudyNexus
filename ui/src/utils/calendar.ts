const toIso = (date: Date) => date.toISOString().slice(0, 10);
const fromIso = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

/** The current day on this device. */
export function todayIso(): string {
  const now = new Date();
  return toIso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function addDays(isoDate: string, days: number): string {
  const date = fromIso(isoDate);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/** The same day in another month, or that month's last day when it is shorter. */
export function addMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return toIso(new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))));
}

/** Six weeks from Monday that hold the month `YYYY-MM`. The fixed height keeps things still. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const start = addDays(first, -((fromIso(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** `2026-12-25` as "25 Dec 2026". */
export function formatFullDate(isoDate: string): string {
  const date = fromIso(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
