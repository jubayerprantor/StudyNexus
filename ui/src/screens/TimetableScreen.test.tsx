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
  await userEvent.click(screen.getByRole("tab", { name: /file/i }));
  const ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Fall Routine\r\nEND:VCALENDAR\r\n";
  const file = new File([ics], "export.ics", { type: "text/calendar" });
  file.text = async () => ics; // jsdom's File has no text().
  await userEvent.upload(screen.getByLabelText(/Choose .ics file/), file);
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
  expect(screen.getByLabelText("Starts")).toHaveValue("2026-11-24");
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
