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
const options = () => screen.getAllByRole("option").map((o) => o.firstChild?.textContent);

beforeEach(() => {
  onSelect.mockReset();
  render(
    <TopicPicker
      topics={[topic("a", "Python", "Loops"), topic("b", "Chemistry", "Bonds")]}
      selectedId="a"
      onSelect={onSelect}
    />,
  );
});

it("lists every topic and marks the linked one", () => {
  expect(options()).toEqual(["Personal study (unlinked)", "Loops", "Bonds"]);
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Loops");
});

it("searches topic and roadmap names", async () => {
  const search = screen.getByRole("combobox");
  await userEvent.type(search, "chem");
  expect(options()).toEqual(["Bonds"]);
  await userEvent.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledWith("b");
  await userEvent.type(search, "zzz");
  expect(screen.getByText("No matching topics.")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  expect(options()).toHaveLength(3);
});

it("moves with the arrow keys without changing the timer", async () => {
  const timerKeys = vi.fn((e: KeyboardEvent) => e.defaultPrevented);
  window.addEventListener("keydown", timerKeys);
  screen.getByRole("listbox").focus();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  window.removeEventListener("keydown", timerKeys);
  expect(onSelect).toHaveBeenCalledWith("b");
  expect(timerKeys).toHaveNthReturnedWith(1, true); // The timer ignores handled keys.
});

it("keeps roadmaps with the same name apart", () => {
  cleanup();
  const twins = [topic("a", "Math", "Limits"), { ...topic("b", "Math", "Sets"), roadmapId: "2" }];
  render(<TopicPicker topics={twins} selectedId="" onSelect={onSelect} />);
  expect(screen.getAllByRole("group", { name: "Math" })).toHaveLength(2);
});
