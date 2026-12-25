import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { ScheduleRecord, TimetableWeekView } from "../types";
import { TimetableScreen } from "./TimetableScreen";

const week = (weekOffset: number): TimetableWeekView => ({
  weekOffset,
  todayDate: "2026-12-24",
  rangeLabel: `Week ${weekOffset}`,
  timezone: "UTC",
  timeFormat: "24h",
  sources: [],
  days: [
    {
      date: "2026-12-24",
      weekdayLabel: "Thu",
      monthLabel: "Dec",
      dayNumberLabel: "24",
      isToday: true,
      entries: [
        {
          itemType: "schedule",
          id: "a",
          title: "OS lab",
          date: "2026-12-24",
          staysDue: false,
          skipped: false,
          kind: "class",
          startTime: "14:00",
          endTime: "15:30",
          roadmapId: null,
          roadmapName: null,
          color: null,
          done: false,
        },
      ],
    },
  ] as unknown as TimetableWeekView["days"],
});

const weekly = { id: "a", title: "OS lab", dayOfWeek: 4, date: null } as ScheduleRecord;

function renderTimetable(
  getTimetableWeek: (offset?: number) => Promise<TimetableWeekView>,
  overrides: Parameters<typeof mockApi>[0] = {},
) {
  mockApi({
    getTimetableWeek: getTimetableWeek as never,
    listSchedules: async () => [weekly],
    toggleScheduleCompletion: (async () => true) as never,
    ...overrides,
  });
  render(
    <TimetableScreen
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      settings={null}
      roadmaps={[]}
      onDataChanged={async () => {}}
      onNotify={vi.fn()}
      onError={vi.fn()}
    />,
  );
}

it("ignores a slow answer for a week the user has left", async () => {
  const answers: { offset: number; send: () => void }[] = [];
  renderTimetable(
    (offset = 0) =>
      new Promise((resolve) => answers.push({ offset, send: () => resolve(week(offset)) })),
  );
  await act(async () => answers[0].send());
  expect(screen.getByText(/Week 0/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: /Next/ }));
  await userEvent.click(screen.getByRole("button", { name: /Next/ }));
  expect(answers.map((a) => a.offset)).toEqual([0, 1, 2]);
  await act(async () => answers[2].send());
  await act(async () => answers[1].send());
  expect(screen.getByText(/Week 2/)).toBeInTheDocument();
});

it("says that deleting a repeating block removes every date", async () => {
  renderTimetable(async (offset = 0) => week(offset));
  await userEvent.click(await screen.findByRole("button", { name: /OS lab/ }));
  expect(screen.getByText(/Repeats every week/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete all dates" })).toBeInTheDocument();
});

it("names an imported calendar after the file's own calendar name", async () => {
  const addIcsFileSource = vi.fn(async (input: { name: string }) => ({
    name: input.name,
    eventCount: 1,
  }));
  renderTimetable(async (offset = 0) => week(offset), {
    addIcsFileSource: addIcsFileSource as never,
  });
  await userEvent.click(await screen.findByRole("tab", { name: /feeds|calendars/i }));
  await userEvent.click(screen.getByRole("button", { name: "From a file" }));
  const ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Fall Routine\r\nEND:VCALENDAR\r\n";
  const file = new File([ics], "export.ics", { type: "text/calendar" });
  file.text = async () => ics; // jsdom's File has no text().
  await userEvent.upload(screen.getByLabelText(/Choose calendar file/), file);
  expect(addIcsFileSource).toHaveBeenCalledWith(expect.objectContaining({ name: "Fall Routine" }));
});

it("edits how a dated routine repeats", async () => {
  const updateSchedule = vi.fn(async () => weekly);
  const repeat = { unit: "month", every: 1, until: null } as const;
  renderTimetable(async (offset = 0) => week(offset), {
    listSchedules: async () => [{ ...weekly, dayOfWeek: null, date: "2026-11-24", repeat }],
    previewRepeatDates: async () => ["2026-12-24"],
    updateSchedule: updateSchedule as never,
  });
  await userEvent.click(await screen.findByRole("button", { name: /OS lab/ }));
  expect(screen.getByText(/Repeats every month\. Editing/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  // The form shows the first date, not the one that was clicked.
  expect(screen.getByLabelText("Starts")).toHaveAccessibleDescription("24 Nov 2026");
  await userEvent.selectOptions(screen.getByLabelText("Repeat"), "Every 2 months");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(updateSchedule).toHaveBeenCalledWith(
    "a",
    expect.objectContaining({
      date: "2026-11-24",
      dayOfWeek: null,
      repeat: { unit: "month", every: 2, until: null },
    }),
  );
});

it("keeps a Sunday with classes in the 5-day view", async () => {
  const [day] = week(0).days;
  const sunday = { ...day, date: "2026-12-27", weekdayLabel: "Sun", isToday: false };
  const saturday = { ...sunday, date: "2026-12-26", weekdayLabel: "Sat", entries: [] };
  renderTimetable(async (offset = 0) => ({ ...week(offset), days: [day, saturday, sunday] }));
  await userEvent.click(await screen.findByRole("button", { name: "5 days" }));
  expect(screen.getByText("Sun")).toBeInTheDocument();
  expect(screen.queryByText("Sat")).not.toBeInTheDocument();
});

it("skips one date of a repeating class and puts it back", async () => {
  let skipped = false;
  const setScheduleSkipped = vi.fn(async (_id: string, _date: string, next: boolean) => {
    skipped = next;
  });
  renderTimetable(
    async (offset = 0) => {
      const data = week(offset);
      Object.assign(data.days[0].entries[0], { skipped });
      return data;
    },
    { setScheduleSkipped: setScheduleSkipped as never },
  );
  await userEvent.click(await screen.findByRole("button", { name: /OS lab/ }));
  await userEvent.click(screen.getByRole("button", { name: "Skip this date" }));
  expect(setScheduleSkipped).toHaveBeenLastCalledWith("a", "2026-12-24", true);
  expect(await screen.findByText("Skipped")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Mark complete" })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Restore this date" }));
  expect(setScheduleSkipped).toHaveBeenLastCalledWith("a", "2026-12-24", false);
  expect(await screen.findByRole("button", { name: "Skip this date" })).toBeInTheDocument();
  expect(screen.queryByText("Skipped")).not.toBeInTheDocument();
});

it("offers no skip for a class with a single date", async () => {
  renderTimetable(async (offset = 0) => week(offset), {
    listSchedules: async () => [{ ...weekly, dayOfWeek: null, date: "2026-12-24", repeat: null }],
  });
  await userEvent.click(await screen.findByRole("button", { name: /OS lab/ }));
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Skip this date" })).not.toBeInTheDocument();
});
