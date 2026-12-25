import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { ScheduleRepeat } from "../types";
import { describeRepeat } from "../utils/repeat";
import { RepeatFields } from "./RepeatFields";

const previewRepeatDates = vi.fn(async (_date: string, _repeat: ScheduleRepeat) => ["2031-01-31"]);
let saved: ScheduleRepeat | null;

function Harness({ initial = null }: { initial?: ScheduleRepeat | null }) {
  const [date, setDate] = useState("2030-12-31");
  const [repeat, setRepeat] = useState(initial);
  saved = repeat;
  return (
    <RepeatFields date={date} repeat={repeat} onDateChange={setDate} onRepeatChange={setRepeat} />
  );
}

beforeEach(() => {
  previewRepeatDates.mockClear();
  mockApi({ previewRepeatDates });
});

it("saves presets and shows the next dates", async () => {
  render(<Harness />);
  expect(screen.queryByLabelText(/Ends/)).toBeNull();
  await userEvent.selectOptions(screen.getByLabelText("Repeat"), "Every 2 weeks");
  expect(saved).toEqual({ unit: "day", every: 14, until: null });
  await userEvent.selectOptions(screen.getByLabelText("Repeat"), "Every month");
  expect(saved).toEqual({ unit: "month", every: 1, until: null });
  expect(
    await screen.findByText("Next: 31 Jan 2031. Shorter months use their last day."),
  ).toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText("Repeat"), "Never");
  expect(saved).toBeNull();
});

it("keeps the custom unit while a number is typed", async () => {
  render(<Harness />);
  await userEvent.selectOptions(screen.getByLabelText("Repeat"), "Custom…");
  expect(saved?.every).toBe(21);
  await userEvent.selectOptions(screen.getByLabelText("Repeat unit"), "days");
  const every = screen.getByLabelText("Every");
  await userEvent.clear(every);
  expect(every).toBeInvalid();
  await userEvent.type(every, "14");
  expect(saved).toEqual({ unit: "day", every: 14, until: null });
  expect(screen.getByLabelText("Repeat unit")).toHaveValue("days");
  expect(screen.getByLabelText("Repeat")).toHaveValue("custom");
});

it("opens a saved custom repeat in its own unit", () => {
  render(<Harness initial={{ unit: "day", every: 28, until: "2031-06-30" }} />);
  expect(screen.getByLabelText("Every")).toHaveValue(4);
  expect(screen.getByLabelText("Repeat unit")).toHaveValue("weeks");
  expect(screen.getByLabelText(/Ends/)).toHaveAccessibleDescription("30 Jun 2031");
});

it("asks for no preview while the end is before the start", async () => {
  render(<Harness initial={{ unit: "month", every: 1, until: "2030-12-30" }} />);
  expect(previewRepeatDates).not.toHaveBeenCalled();
  await userEvent.click(screen.getByLabelText(/Ends/));
  await userEvent.click(screen.getByRole("button", { name: "5 Jan 2031" }));
  expect(saved?.until).toBe("2031-01-05");
  await waitFor(() => expect(previewRepeatDates).toHaveBeenCalledTimes(1));
});

it.each([
  [{ unit: "day", every: 1, until: null }, "every day"],
  [{ unit: "day", every: 10, until: null }, "every 10 days"],
  [{ unit: "day", every: 14, until: null }, "every 2 weeks"],
  [{ unit: "month", every: 1, until: "2031-05-05" }, "every month until 5 May 2031"],
] as [ScheduleRepeat, string][])("describes %o", (repeat, text) => {
  expect(describeRepeat(repeat)).toBe(text);
});
