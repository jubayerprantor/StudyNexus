import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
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
  expect(screen.getByText("Overdue").parentElement).toHaveTextContent("2026-12-22 · Overdue");
  expect(screen.getByText("Read paper").closest("li")).not.toHaveTextContent("Overdue");
});

it("saves a changed length before the session starts", async () => {
  const calls: string[] = [];
  renderToday({
    displaySecs: 1500,
    settings: { focusDurationMins: 25, breakDurationMins: 5, timerIncrementMins: 5 } as never,
    timer: { mode: "focus", phase: "idle", isRunning: false, title: "Graphs" } as never,
    onUpdateDurations: async (focus, rest) => void calls.push(`save ${focus}/${rest}`),
    onStartTimer: () => calls.push("start"),
  });
  await userEvent.keyboard("{ArrowUp}");
  expect(screen.getByText("30:00")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Start session" }));
  expect(calls).toEqual(["save 30/5", "start"]);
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
  await userEvent.click(screen.getByRole("option", { name: /Loops/ }));
  expect(onConfigureSession).toHaveBeenCalledWith({ roadmapId: "r", topicId: "t", title: "Loops" });
});
