import { describe, expect, it } from "vitest";
import type { BackupImportSummary } from "../types";
import { formatClock, formatClockTime, formatImportSummary, parseClockMinutes, parseSmartTime } from "./format";

const summary: BackupImportSummary = {
  format: "studynexus-desktop-1.0",
  mode: "merge",
  subjectsImported: 0,
  roadmapsImported: 0,
  milestonesImported: 0,
  topicsImported: 0,
  sessionsImported: 0,
  schedulesImported: 0,
  oneOffTasksImported: 0,
  calendarSourcesImported: 0,
  rowsUpdated: 0,
};

describe("formatClock", () => {
  it("adds hours only when needed", () => {
    expect(formatClock(1500)).toBe("25:00");
    expect(formatClock(5400)).toBe("01:30:00");
  });
});

describe("formatClockTime", () => {
  it("shows an event that runs to midnight", () => {
    expect(formatClockTime("24:00", "12h")).toBe("12:00 AM");
    expect(formatClockTime("24:00", "24h")).toBe("24:00");
    expect(formatClockTime("12:30", "12h")).toBe("12:30 PM");
  });
});

describe("parseSmartTime", () => {
  it("reads shorthand times", () => {
    expect(parseSmartTime("930")).toBe("09:30");
    expect(parseSmartTime("230p")).toBe("14:30");
    expect(parseSmartTime("nope")).toBeNull();
  });
});

describe("formatImportSummary", () => {
  it("counts what was added", () => {
    expect(formatImportSummary({ ...summary, roadmapsImported: 2, sessionsImported: 1 })).toBe(
      "2 roadmaps and 1 session",
    );
  });

  it("mentions items updated by a merge", () => {
    expect(formatImportSummary({ ...summary, rowsUpdated: 3 })).toBe(
      "0 roadmaps and 0 sessions, 3 existing items updated",
    );
  });
});

describe("parseClockMinutes", () => {
  it.each([
    ["25", 25],
    ["1:30", 90],
    ["0:45", 45],
    ["6:00", 360],
    ["30:00", 30],
    ["25:30", 26],
    ["400", 360],
    ["0", 1],
  ])("reads %s as %i minutes", (raw, minutes) => {
    expect(parseClockMinutes(raw)).toBe(minutes);
  });

  it("rejects anything else", () => {
    expect(parseClockMinutes("soon")).toBeNull();
    expect(parseClockMinutes("")).toBeNull();
  });
});
