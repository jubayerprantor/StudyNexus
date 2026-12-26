import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { mockApi } from "./test/mockApi";
import type { SettingsRecord, TimerSyncPayload, TodayOverview } from "./types";

const idle: TimerSyncPayload = {
  mode: "focus",
  phase: "idle",
  isRunning: false,
  recovered: false,
  focusDurationSecs: 1500,
  breakDurationSecs: 300,
  autoStartPomodoro: false,
  phaseTargetSecs: 1500,
  phaseElapsedMs: 0,
  sessionFocusMs: 0,
  interruptions: 0,
  title: "",
  roadmapId: null,
  topicId: null,
  serverMonoMs: 0,
};

beforeEach(() => {
  localStorage.setItem("studynexus_seen_splash", "1");
  window.history.replaceState(null, "", "/");
});

it("keeps live updates and the other data when one startup query fails", async () => {
  let emitTimer: ((payload: TimerSyncPayload) => void) | undefined;
  mockApi({
    getTodayOverview: async () => {
      throw { code: "internal", message: "overview is broken" };
    },
    getQuote: async () => ({ text: "Keep going", author: "Ada", isCustom: false }),
    listRoadmaps: async () => [],
    timerGetState: async () => idle,
    onTimerState: async (cb) => {
      emitTimer = cb;
      return () => {};
    },
    onSessionLogged: async () => () => {},
  });
  render(<App />);

  expect(await screen.findByText(/overview is broken/)).toBeInTheDocument();
  expect(await screen.findByText(/Keep going/)).toBeInTheDocument();
  await waitFor(() => expect(emitTimer).toBeDefined());
  act(() => emitTimer?.({ ...idle, phase: "focus", recovered: true }));
  expect(await screen.findByText(/Recovered Focus session/i)).toBeInTheDocument();
});

it("stops listening when it closes before a listener is ready", async () => {
  const unlisten = vi.fn();
  let ready: (fn: () => void) => void = () => {};
  mockApi({
    onTimerState: () => new Promise((resolve) => (ready = resolve)),
    onSessionLogged: async () => () => {},
  });
  const { unmount } = render(<App />);
  await act(async () => {});
  unmount();
  await act(async () => ready(unlisten));
  expect(unlisten).toHaveBeenCalledTimes(1);
});

it("uses the chosen time format and shows errors in the companion widget", async () => {
  window.history.replaceState(null, "", "/?window=float");
  const overview: TodayOverview = {
    todayDate: "2026-12-24",
    dateLabel: "Thursday, Dec 24",
    greetingPeriod: "morning",
    isEmpty: false,
    weekDays: [],
    weekTotalMinutes: 0,
    dailyGoalMinutes: 60,
    nextUp: [
      {
        itemType: "schedule",
        id: "a",
        title: "OS lab",
        date: "2026-12-24",
        staysDue: false,
        skipped: false,
        kind: "study",
        startTime: "14:00",
        endTime: "15:30",
        roadmapId: null,
        roadmapName: null,
        color: null,
        done: false,
      },
    ],
    availableTopics: [],
  };
  mockApi({
    getTodayOverview: async () => overview,
    listRoadmaps: async () => [],
    getSettings: async () => ({ timeFormat: "24h", focusDurationMins: 25 }) as SettingsRecord,
    timerGetState: async () => idle,
    timerStart: async () => {
      throw { code: "internal", message: "database is locked" };
    },
    onTimerState: async () => () => {},
    onSessionLogged: async () => () => {},
  });
  render(<App />);

  await userEvent.click(await screen.findByRole("button", { name: "Expand Today's Plan" }));
  expect(await screen.findByText(/14:00.15:30/)).toBeInTheDocument();

  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /^start/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
  await userEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("reports to a smoke test only when Home shows its data", async () => {
  const reportSmokeTest = vi.fn(async () => {});
  const start = (isSmokeTest: boolean, getTodayOverview: () => Promise<TodayOverview>) => {
    window.__STUDYNEXUS_SMOKE_TEST__ = isSmokeTest;
    mockApi({
      reportSmokeTest,
      getTodayOverview,
      getSettings: async () => ({ timezone: "UTC" }) as SettingsRecord,
      getStats: async () => ({}) as never,
      listRoadmaps: async () => [],
      getQuote: async () => ({ text: "Keep going", author: "Ada", isCustom: false }),
      timerGetState: async () => idle,
      onTimerState: async () => () => {},
      onSessionLogged: async () => () => {},
    });
    return render(<App />);
  };
  const overview = { todayDate: "2026-12-24", nextUp: [], weekDays: [], availableTopics: [] };
  const works = async () => overview as unknown as TodayOverview;
  const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 1200)));

  let app = start(false, works);
  await wait();
  expect(reportSmokeTest).not.toHaveBeenCalled();
  app.unmount();

  app = start(true, works);
  await waitFor(() => expect(reportSmokeTest).toHaveBeenCalledWith(null), { timeout: 2000 });
  app.unmount();

  reportSmokeTest.mockClear();
  start(true, async () => {
    throw { code: "internal", message: "database is broken" };
  });
  await waitFor(() => expect(reportSmokeTest).toHaveBeenCalledTimes(1), { timeout: 2000 });
  expect(reportSmokeTest).toHaveBeenCalledWith(expect.stringContaining("database is broken"));
  delete window.__STUDYNEXUS_SMOKE_TEST__;
}, 10_000);

it("does not offer to add time to a topic that was just logged, and stops asking about it", async () => {
  const topic = {
    itemType: "topic" as const,
    topicId: "a",
    milestoneId: "m1",
    milestoneTitle: "Trees",
    roadmapId: "r1",
    roadmapName: "Algorithms",
    color: "#3D6FB3",
    title: "Heaps",
    done: false,
  };
  const other = { ...topic, topicId: "c", roadmapId: "r2", title: "Joins" };
  const done = new Set<string>();
  let logged: (session: never) => void = () => {};
  mockApi({
    getTodayOverview: async () => {
      const open = [topic, other].filter((t) => !done.has(t.topicId));
      return { todayDate: "2026-12-26", nextUp: open, weekDays: [], availableTopics: open } as never;
    },
    getSettings: async () => ({ timezone: "UTC" }) as SettingsRecord,
    getStats: async () => ({}) as never,
    getQuote: async () => ({ text: "Keep going", author: "Ada", isCustom: false }),
    listRoadmaps: async () => [],
    toggleTopic: (async (id: string) => void done.add(id)) as never,
    timerGetState: async () => idle,
    onTimerState: async () => () => {},
    onSessionLogged: (async (cb: typeof logged) => {
      logged = cb;
      return () => {};
    }) as never,
  });
  render(<App />);
  const box = await screen.findByRole("checkbox", { name: "Mark Heaps done" });
  await act(async () => logged({ id: "s1", topicId: "a", title: "Heaps", durationMinutes: 25 } as never));
  expect(await screen.findByText(/Mark topic completed\?/)).toBeInTheDocument();

  await userEvent.click(box);
  await waitFor(() => expect(screen.queryByText(/Mark topic completed\?/)).not.toBeInTheDocument());
  expect(screen.getByRole("checkbox", { name: "Mark Heaps not done" })).toBeChecked();
  expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("checkbox", { name: "Mark Joins done" }));
  expect(screen.getByRole("button", { name: "Add time" })).toBeInTheDocument();
});
