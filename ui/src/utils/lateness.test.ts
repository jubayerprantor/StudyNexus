import { expect, it } from "vitest";
import type { NextUpOneOffItem, NextUpScheduleItem } from "../types";
import { blockLateLabel, isTaskOverdue } from "./lateness";

const today = "2026-12-24";

it.each([
  ["from an earlier day", { date: "2026-12-23" }, true],
  ["from an earlier day, due later in the day", { date: "2026-12-23", time: "23:00" }, true],
  ["due earlier today", { time: "14:00" }, true],
  ["due right now", { time: "15:00" }, false],
  ["due later today", { time: "16:00" }, false],
  ["due today at any time", {}, false],
  ["finished late", { date: "2026-12-23", done: true }, false],
])("one-off task %s", (_name, fields, overdue) => {
  const task: NextUpOneOffItem = {
    itemType: "oneOff",
    id: "1",
    title: "Submit lab",
    date: today,
    time: null,
    done: false,
    ...fields,
  };
  expect(isTaskOverdue(task, today, "15:00")).toBe(overdue);
});

it.each([
  ["still running", {}, "15:00", null],
  ["over", {}, "15:01", "Missed"],
  ["over but done", { done: true }, "15:01", null],
  ["a dated task that is over", { staysDue: true }, "15:01", "Overdue"],
  ["a dated task from an earlier day", { staysDue: true, date: "2026-12-05" }, "09:00", "Overdue"],
])("a block that is %s", (_name, fields, now, label) => {
  const block = { date: today, endTime: "15:00", done: false, staysDue: false, ...fields };
  expect(blockLateLabel(block as NextUpScheduleItem, today, now)).toBe(label);
});
