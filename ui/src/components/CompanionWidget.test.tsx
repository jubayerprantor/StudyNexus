import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { NextUpTopicItem, TimerSyncPayload, TodayOverview } from "../types";
import { CompanionWidget } from "./CompanionWidget";

const topic = (id: string, roadmapName: string, title: string): NextUpTopicItem => ({
  itemType: "topic",
  topicId: id,
  milestoneId: "m",
  milestoneTitle: "Basics",
  roadmapId: roadmapName,
  roadmapName,
  color: "#000",
  title,
  done: false,
});
const loops = topic("a", "Python", "Loops");
const bonds = topic("b", "Chemistry", "Bonds");

function setup(timer: Partial<TimerSyncPayload> = {}, topics = [loops, bonds]) {
  const setFloatExpanded = vi.fn(async () => {});
  const requestFullscreen = vi.fn(async () => {});
  mockApi({ setFloatExpanded, requestFullscreen });
  const onFocusTopic = vi.fn();
  const onNamePersonal = vi.fn();
  render(
    <CompanionWidget
      timer={{ phase: "idle", isRunning: false, title: "", ...timer } as TimerSyncPayload}
      displaySecs={1500}
      overview={{ nextUp: [loops], allAvailableTopics: topics } as unknown as TodayOverview}
      roadmaps={[]}
      timezone="UTC"
      error={null}
      onDismissError={vi.fn()}
      theme="dark"
      onToggleTheme={vi.fn()}
      onStartOrPause={vi.fn()}
      onStop={vi.fn()}
      onToggleOneOff={vi.fn()}
      onToggleSchedule={vi.fn()}
      onToggleTopic={vi.fn()}
      onFocusTopic={onFocusTopic}
      onNamePersonal={onNamePersonal}
    />,
  );
  return { onFocusTopic, onNamePersonal, requestFullscreen, setFloatExpanded };
}
beforeEach(() => localStorage.clear());

const search = () => screen.getByRole("textbox", { name: /^Search all topics/ });

it("opens the checklist from the Studying line and finds topics that are not today's goals", async () => {
  const { onFocusTopic, setFloatExpanded } = setup();
  await userEvent.click(screen.getByRole("button", { name: /^Studying:/ }));
  expect(setFloatExpanded).toHaveBeenCalledWith(true);
  expect(search()).toHaveFocus();
  expect(screen.getByText("Loops")).toBeInTheDocument();
  expect(screen.queryByText("Bonds")).toBeNull();

  await userEvent.type(search(), "chem");
  expect(screen.queryByText("Loops")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Focus on Bonds" }));
  expect(onFocusTopic).toHaveBeenCalledWith(bonds);
  expect(search()).toHaveValue("");
});

it("puts topics whose own name matches first", async () => {
  const { onFocusTopic } = setup({}, [topic("c", "Loops course", "Intro"), loops]);
  await userEvent.click(screen.getByRole("button", { name: /^Studying:/ }));
  await userEvent.type(search(), "loops{Enter}");
  expect(onFocusTopic).toHaveBeenCalledWith(loops);
});

it("names a personal session when no topic matches", async () => {
  const { onNamePersonal } = setup();
  await userEvent.click(screen.getByRole("button", { name: /^Studying:/ }));
  await userEvent.type(search(), " Essay draft {Enter}");
  expect(onNamePersonal).toHaveBeenCalledWith("Essay draft");
});

it("goes back to personal study", async () => {
  const { onNamePersonal } = setup({ topicId: "a", title: "Loops" });
  await userEvent.click(screen.getByRole("button", { name: "Switch to personal study" }));
  expect(onNamePersonal).toHaveBeenCalledWith("Personal study session");
});

it("does not change the topic during a session", async () => {
  const { onFocusTopic, onNamePersonal } = setup({ phase: "focus", isRunning: true, topicId: "b", title: "Bonds" });
  expect(screen.getByRole("button", { name: /^Studying:/ })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Switch to personal study" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Expand Today's Plan" }));
  expect(screen.queryByRole("button", { name: /^Focus on/ })).toBeNull();
  await userEvent.type(search(), "loops{Enter}");
  expect(screen.queryByText(/without a roadmap/)).toBeNull();
  expect(onFocusTopic).not.toHaveBeenCalled();
  expect(onNamePersonal).not.toHaveBeenCalled();
});

it("asks for the fullscreen timer", async () => {
  const { requestFullscreen } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Fullscreen timer" }));
  expect(requestFullscreen).toHaveBeenCalledTimes(1);
});
