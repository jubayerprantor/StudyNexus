import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { NextUpTopicItem } from "../types";
import { TopicPicker } from "./TopicPicker";

const topic = (id: string, roadmapName: string, title: string): NextUpTopicItem => ({
  topicId: id,
  milestoneId: "m",
  milestoneTitle: "Basics",
  roadmapId: roadmapName,
  roadmapName,
  color: "#000",
  title,
  done: false,
});

const onSelect = vi.fn();
const onNamePersonal = vi.fn();
const openList = () => userEvent.click(screen.getByRole("button", { name: /^Studying:/ }));
const options = () => screen.getAllByRole("option").map((o) => o.firstChild?.textContent);

beforeEach(async () => {
  onSelect.mockReset();
  onNamePersonal.mockReset();
  render(
    <TopicPicker
      topics={[topic("a", "Python", "Loops"), topic("b", "Chemistry", "Bonds")]}
      selectedId="a"
      title="Loops"
      roadmap={{ name: "Python", color: "#000" }}
      onSelect={onSelect}
      onNamePersonal={onNamePersonal}
    />,
  );
  expect(screen.queryByRole("listbox")).toBeNull();
  await openList();
});

it("lists every topic and marks the linked one", () => {
  expect(options()).toEqual(["Personal study (unlinked)", "Loops", "Bonds"]);
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Loops");
});

it("searches topic and roadmap names", async () => {
  const search = screen.getByRole("combobox");
  await userEvent.type(search, "chem");
  expect(options()).toEqual(["Bonds", "Study “chem” without a roadmap"]);
  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledWith("b");
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("uses text that matches no topic as the name of a personal session", async () => {
  await userEvent.type(screen.getByRole("combobox"), " Read a paper {Enter}");
  expect(onNamePersonal).toHaveBeenCalledWith("Read a paper");
  expect(onSelect).not.toHaveBeenCalled();
});

it("closes with Escape and gives the focus back", async () => {
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("button", { name: /^Studying:/ })).toHaveFocus();
});

it("moves with the arrow keys without changing the timer", async () => {
  const timerKeys = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
  window.addEventListener("keydown", timerKeys);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  window.removeEventListener("keydown", timerKeys);
  expect(onSelect).toHaveBeenCalledWith("b");
  expect(timerKeys).toHaveNthReturnedWith(1, true); // The timer ignores handled keys.
});

it("keeps roadmaps with the same name apart", async () => {
  cleanup();
  const twins = [topic("a", "Math", "Limits"), { ...topic("b", "Math", "Sets"), roadmapId: "2" }];
  render(
    <TopicPicker
      topics={twins}
      selectedId=""
      title="Personal"
      onSelect={onSelect}
      onNamePersonal={onNamePersonal}
    />,
  );
  await openList();
  expect(screen.getAllByRole("group", { name: "Math" })).toHaveLength(2);
});
