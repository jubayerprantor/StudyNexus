import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import { formatDay } from "../utils/repeat";
import { TodayScreen } from "./TodayScreen";

type Props = ComponentProps<typeof TodayScreen>;

function renderToday(overrides: Partial<Props>) {
  const props = {
    pendingDeletes: { hiddenKeys: new Set(), scheduleDelete: vi.fn() },
    settings: null,
    stats: null,
    overview: null,
    quote: null,
    roadmaps: [],
    timer: null,
    displaySecs: 900,
    ...overrides,
  } as unknown as Props;
  render(<TodayScreen {...props} />);
}

it("discards a recovered session without logging it", async () => {
  const onDiscardTimer = vi.fn();
  const onResetTimer = vi.fn();
  renderToday({
    onDiscardTimer,
    onResetTimer,
    timer: {
      mode: "focus",
      phase: "focus",
      isRunning: false,
      recovered: true,
      focusDurationSecs: 1500,
      breakDurationSecs: 300,
      autoStartPomodoro: false,
      phaseTargetSecs: 1500,
      phaseElapsedMs: 600_000,
      sessionFocusMs: 0,
      interruptions: 0,
      title: "Graphs",
      roadmapId: null,
      topicId: null,
      serverMonoMs: 0,
    },
  });

  // The recovery banner comes first; the timer card has its own discard control.
  await userEvent.click(screen.getAllByRole("button", { name: /^discard/i })[0]);
  await new Promise((resolve) => setTimeout(resolve, 550)); // Sooner would be a double-click.
  await userEvent.click(screen.getByRole("button", { name: /confirm discard/i }));
  expect(onDiscardTimer).toHaveBeenCalledTimes(1);
  expect(onResetTimer).not.toHaveBeenCalled();
});

it("labels unfinished tasks from earlier days as overdue", () => {
  const task = { itemType: "oneOff" as const, time: null, done: false };
  renderToday({
    overview: {
      todayDate: "2026-12-24",
      dateLabel: "Thursday, Dec 24",
      greetingPeriod: "morning",
      isEmpty: false,
      weekDays: [],
      weekTotalMinutes: 0,
      dailyGoalMinutes: 60,
      nextUp: [
        { ...task, id: "1", title: "Submit lab", date: "2026-12-22" },
        { ...task, id: "2", title: "Read paper", date: "2026-12-24" },
      ],
      availableTopics: [],
    },
  });
  expect(screen.getByText("Submit lab").closest("li")).toHaveTextContent("Overdue");
  expect(screen.getByText("Overdue").parentElement).toHaveTextContent(`${formatDay("2026-12-22")} · Overdue`);
  expect(screen.getByText("Read paper").closest("li")).not.toHaveTextContent("Overdue");
});

it("applies a changed length before the session starts", async () => {
  const calls: string[] = [];
  renderToday({
    displaySecs: 1500,
    settings: { focusDurationMins: 25, breakDurationMins: 5, timerIncrementMins: 5 } as never,
    timer: { mode: "focus", phase: "idle", isRunning: false, title: "Graphs", breakDurationSecs: 300 } as never,
    onSetSessionDurations: async (focus, rest) => void calls.push(`save ${focus}/${rest}`),
    onStartTimer: () => calls.push("start"),
  });
  await userEvent.keyboard("{ArrowUp}");
  expect(screen.getByText("30:00")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Start session" }));
  expect(calls).toEqual(["save 30/5", "start"]);
});

it("changes the number being typed with the arrow keys and the wheel", async () => {
  const onSetSessionDurations = vi.fn(async () => {});
  renderToday({
    displaySecs: 2100, // 25 saved, plus 10 added for this session.
    settings: { focusDurationMins: 25, breakDurationMins: 5, timerIncrementMins: 10 } as never,
    timer: { mode: "focus", phase: "idle", isRunning: false, title: "Graphs", breakDurationSecs: 300 } as never,
    onSetSessionDurations,
  });
  await userEvent.click(screen.getByText("35:00"));
  const box = screen.getByLabelText("Timer duration in minutes");
  expect(box).toHaveValue("35");
  await userEvent.type(box, "{ArrowUp}{ArrowUp}{Shift>}{ArrowDown}{/Shift}");
  expect(box).toHaveValue("54");
  fireEvent.wheel(box, { deltaY: 100 });
  expect(box).toHaveValue("44");
  expect(onSetSessionDurations).not.toHaveBeenCalled();
  await userEvent.type(box, "{Enter}");
  expect(onSetSessionDurations.mock.calls).toEqual([[44, 5]]);
});

it("keeps every timer button in place and greys out the ones that do not apply", () => {
  const enabled = () =>
    within(screen.getByRole("group", { name: "Timer controls" }))
      .getAllByRole("button")
      .map((b) => `${b.textContent}${(b as HTMLButtonElement).disabled ? " (off)" : ""}`);
  const timer = { mode: "pomodoro", phase: "idle", isRunning: false, title: "Graphs" };
  const session = { ...timer, sessionFocusMs: 0, phaseTargetSecs: 900, interruptions: 0 };

  renderToday({ timer: timer as never });
  expect(enabled()).toEqual([
    "Start session",
    "Stop & Log (off)",
    "+10 min",
    "Skip break (off)",
    "Reset (off)",
    "Fullscreen",
  ]);
  cleanup();
  renderToday({ timer: { ...session, phase: "break", isRunning: true } as never });
  expect(enabled()).toEqual([
    "Pause",
    "Stop & Log",
    "+10 min",
    "Skip break",
    "Reset",
    "Fullscreen",
  ]);
  cleanup();
  renderToday({ timer: { ...session, mode: "continuous", phase: "focus" } as never });
  expect(enabled()).toContain("+10 min (off)");
});

it("links the session to a topic from the list", async () => {
  const onConfigureSession = vi.fn();
  renderToday({
    onConfigureSession,
    timer: { mode: "focus", phase: "idle", isRunning: false, title: "" } as never,
    overview: {
      nextUp: [],
      availableTopics: [],
      allAvailableTopics: [
        { topicId: "t", roadmapId: "r", roadmapName: "Python", title: "Loops", color: "#000" },
      ],
    } as never,
  });
  await userEvent.click(screen.getByRole("button", { name: /^Studying:/ }));
  await userEvent.click(screen.getByRole("option", { name: /Loops/ }));
  expect(onConfigureSession).toHaveBeenCalledWith({ roadmapId: "r", topicId: "t", title: "Loops" });
});

const plan = (nextUp: unknown[]) => ({ todayDate: "2026-12-24", nextUp, availableTopics: [] }) as never;
const oneOff = { itemType: "oneOff", time: null, done: false };

it("puts tasks moved to tomorrow back on their own days", async () => {
  const updateOneOffTask = vi.fn(async () => ({}));
  mockApi({
    moveUnfinishedTasksToTomorrow: async () => 2,
    updateOneOffTask: updateOneOffTask as never,
  });
  const onNotify = vi.fn();
  renderToday({
    onNotify,
    onDataChanged: async () => {},
    overview: plan([
      { ...oneOff, id: "1", title: "Submit lab", date: "2026-12-22" },
      { ...oneOff, id: "2", title: "Read paper", date: "2026-12-24" },
    ]),
  });
  await userEvent.click(screen.getByRole("button", { name: "Move unfinished to tomorrow" }));
  const undo = onNotify.mock.calls[0][1];
  await undo();
  expect(updateOneOffTask.mock.calls).toEqual([
    ["1", { date: "2026-12-22" }],
    ["2", { date: "2026-12-24" }],
  ]);
});

it("shows only the parts of the plan that have something in them", () => {
  renderToday({ overview: plan([{ ...oneOff, id: "1", title: "Submit lab", date: "2026-12-24" }]) });
  expect(screen.getByText("Tasks")).toBeInTheDocument();
  expect(screen.queryByText("Schedule")).toBeNull();
  expect(screen.queryByText("Roadmap goals")).toBeNull();
  cleanup();
  renderToday({ overview: plan([]) });
  expect(screen.getByText("Nothing planned for today.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "+ Add a task" })).toBeInTheDocument();
});

it("clears completed tasks with a single undo", async () => {
  const scheduleDelete = vi.fn();
  renderToday({
    pendingDeletes: { hiddenKeys: new Set(), scheduleDelete },
    overview: plan([
      { ...oneOff, id: "1", title: "Submit lab", date: "2026-12-24", done: true },
      { ...oneOff, id: "2", title: "Read paper", date: "2026-12-24", done: true },
      { ...oneOff, id: "3", title: "Revise", date: "2026-12-24" },
    ]),
  });
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(scheduleDelete).toHaveBeenCalledWith(
    ["oneOff:1", "oneOff:2"],
    "2 completed tasks",
    expect.any(Function),
    "Cleared",
  );
});

it("keeps a typed task when adding it fails", async () => {
  renderToday({ onCreateOneOff: async () => false, overview: plan([]) });
  await userEvent.click(screen.getByRole("button", { name: "+ Add a task" }));
  await userEvent.type(screen.getByLabelText("New one-off task"), "Call the lab");
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByLabelText("New one-off task")).toHaveValue("Call the lab");
});

const planOf = (nextUp: object[]) =>
  ({
    todayDate: "2026-12-24",
    weekDays: [],
    availableTopics: [],
    nextUp,
  }) as never;
const routine = { itemType: "schedule", kind: "task", date: "2026-12-24", startTime: "21:00", endTime: "22:00" };
const oneOffTask = { itemType: "oneOff", time: null, date: "2026-12-24" };

it("closes the add form on a click elsewhere, unless something was typed", async () => {
  renderToday({ overview: planOf([]) });
  const add = screen.getByRole("button", { name: "+ Add a task" });
  const title = () => screen.queryByLabelText("New one-off task");
  const elsewhere = screen.getByRole("heading", { name: "Today's plan" });

  await userEvent.click(add);
  await userEvent.click(elsewhere);
  expect(title()).toBeNull();

  await userEvent.click(add);
  await userEvent.type(screen.getByLabelText("Optional reminder time"), "9");
  await userEvent.click(elsewhere);
  expect(title()).toBeInTheDocument();
  await userEvent.type(title()!, "Essay{Escape}");
  expect(title()).toBeNull();
  await userEvent.click(add);
  expect(title()).toHaveValue("");
  await userEvent.click(add);
  expect(title()).toBeNull();
});

it("stays ready for the next task after adding one", async () => {
  const onCreateOneOff = vi.fn(async () => true);
  renderToday({ overview: planOf([]), onCreateOneOff });
  await userEvent.click(screen.getByRole("button", { name: "+ Add a task" }));
  await userEvent.type(screen.getByLabelText("New one-off task"), "Essay{Enter}");
  expect(onCreateOneOff).toHaveBeenCalledWith("Essay", null);
  expect(screen.getByLabelText("New one-off task")).toHaveValue("");
  expect(screen.getByLabelText("New one-off task")).toHaveFocus();
});

it("clears finished one-off tasks and routines together, and routines only for today", async () => {
  localStorage.clear();
  const bulkDeleteTimetableItems = vi.fn(async () => 1);
  mockApi({ bulkDeleteTimetableItems } as never);
  const scheduleDelete = vi.fn();
  const today = (date: string, done: boolean) => {
    const overview = planOf([
      { ...routine, id: "r", title: "Python", done, date },
      { ...oneOffTask, id: "o", title: "Report", done: true },
    ]) as { todayDate: string };
    overview.todayDate = date;
    renderToday({
      overview: overview as never,
      pendingDeletes: { hiddenKeys: new Set(), scheduleDelete },
    });
  };

  today("2026-12-24", true);
  expect(screen.queryByText("Python")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /Completed \(2\)/ }));
  expect(screen.getByRole("button", { name: "Hide until next time: Python" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete task: Report" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  const [keys, label, commit, verb] = scheduleDelete.mock.calls[0];
  expect([keys, label, verb]).toEqual([["routine:r|2026-12-24", "oneOff:o"], "2 completed tasks", "Cleared"]);
  await act(commit);
  expect(bulkDeleteTimetableItems).toHaveBeenCalledWith([], ["o"]);
  expect(screen.getByRole("button", { name: /Completed \(1\)/ })).toBeInTheDocument();
  expect(screen.queryByText("Python")).toBeNull();

  // Its next date is a new item.
  cleanup();
  today("2026-12-25", true);
  expect(screen.getByRole("button", { name: /Completed \(2\)/ })).toBeInTheDocument();

  // Unticked in the Timetable, it is back, also after it is ticked again.
  cleanup();
  today("2026-12-24", false);
  expect(screen.getByText("Python")).toBeInTheDocument();
  cleanup();
  today("2026-12-24", true);
  expect(screen.getByRole("button", { name: /Completed \(2\)/ })).toBeInTheDocument();
});
