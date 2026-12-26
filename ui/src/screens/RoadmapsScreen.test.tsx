import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { RoadmapSummary } from "../types";
import { RoadmapsScreen } from "./RoadmapsScreen";

const roadmap = (id: string, name: string, extra: Partial<RoadmapSummary> = {}): RoadmapSummary => ({
  id,
  subjectId: null,
  name,
  description: null,
  color: "#4A7C59",
  status: "active",
  targetDays: 30,
  defaultTimerStyle: "focus",
  scratchpad: null,
  isPinned: false,
  archivedAt: null,
  totalMilestones: 2,
  completedMilestones: 0,
  totalTopics: 5,
  completedTopics: 0,
  totalMinutes: 0,
  ...extra,
});

let db: RoadmapSummary[];
const onNotify = vi.fn();
const onError = vi.fn();
const onSelectRoadmap = vi.fn();

const change = (id: string, patch: Partial<RoadmapSummary>) => {
  db = db.map((r) => (r.id === id ? { ...r, ...patch } : r));
};

function Harness() {
  const [version, setVersion] = useState(0);
  return (
    <RoadmapsScreen
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      selectedRoadmapId={null}
      refreshSignal={version}
      onSelectRoadmap={onSelectRoadmap}
      onDataChanged={async () => setVersion((v) => v + 1)}
      onFocusTopic={vi.fn()}
      canAddTime={() => true}
      onNotify={onNotify}
      onError={onError}
    />
  );
}

beforeEach(() => {
  db = [
    roadmap("a", "Algorithms", { isPinned: true }),
    roadmap("b", "Biology"),
    roadmap("x", "Old test", { archivedAt: "2026-12-01T00:00:00Z" }),
    roadmap("y", "Older test", { archivedAt: "2026-12-01T00:00:00Z" }),
  ];
  onNotify.mockReset();
  onError.mockReset();
  mockApi({
    listRoadmaps: (async (tab: string) =>
      db.filter((r) => Boolean(r.archivedAt) === (tab === "archived"))) as never,
    // Like the database, archiving also unpins.
    archiveRoadmap: (async (id: string) =>
      change(id, { archivedAt: "2026-12-25T00:00:00Z", isPinned: false })) as never,
    restoreRoadmap: (async (id: string) => change(id, { archivedAt: null })) as never,
    updateRoadmap: (async (id: string, input: Partial<RoadmapSummary>) => change(id, input)) as never,
    deleteRoadmapPermanently: (async (id: string) => {
      db = db.filter((r) => r.id !== id);
    }) as never,
  });
  render(<Harness />);
});

const press = async (name: string) =>
  userEvent.click(await screen.findByRole("button", { name }));
const pastDoubleClick = () => new Promise((resolve) => setTimeout(resolve, 550));

it("archives from the row, and Undo brings the pin back", async () => {
  await screen.findByText("Algorithms");
  expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
  await press("Archive Algorithms");
  await waitFor(() => expect(screen.queryByText("Algorithms")).toBeNull());
  expect(onNotify).toHaveBeenCalledWith('Archived "Algorithms"', expect.any(Function), expect.objectContaining({ count: 1 }));

  await onNotify.mock.calls[0][1]();
  await screen.findByText("Algorithms");
  expect(db.find((r) => r.id === "a")).toMatchObject({ archivedAt: null, isPinned: true });
});

it("deletes an archived roadmap only after a second click, and says what goes", async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Archived" }));
  await userEvent.dblClick(
    await screen.findByRole("button", { name: "Delete Old test permanently" }),
  );
  expect(db.some((r) => r.id === "x")).toBe(true);
  expect(screen.getByText(/5 topics and 2 milestones/)).toBeInTheDocument();
  await pastDoubleClick();
  await press("Click again to delete.");
  await waitFor(() => expect(screen.queryByText("Old test")).toBeNull());
  expect(db.map((r) => r.id)).toEqual(["a", "b", "y"]);
});

it("forgets the first delete click with Escape", async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Archived" }));
  await press("Delete Old test permanently");
  await userEvent.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Delete Old test permanently" })).toHaveFocus();
});

it("opens a roadmap from its row", async () => {
  await press("Open Algorithms");
  expect(onSelectRoadmap).toHaveBeenCalledWith("a");
});

it("archives the selected roadmaps together with one Undo", async () => {
  await screen.findByText("Biology");
  await userEvent.click(screen.getByRole("button", { name: "Select" }));
  await userEvent.click(screen.getByRole("button", { name: "Select all" }));
  await userEvent.click(screen.getByRole("button", { name: "Archive" }));
  await screen.findByText("No active roadmaps yet.");
  expect(onNotify).toHaveBeenCalledTimes(1);
  await onNotify.mock.calls[0][1]();
  await screen.findByText("Biology");
  expect(db.filter((r) => !r.archivedAt).map((r) => [r.id, r.isPinned])).toEqual([
    ["a", true],
    ["b", false],
  ]);
});

it("asks again when the selection changes before the second delete click", async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Archived" }));
  await screen.findByText("Old test");
  await userEvent.click(screen.getByRole("button", { name: "Select" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Select Old test" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByText(/Deletes this roadmap/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: "Select Older test" }));
  expect(screen.queryByText(/This can't be undone/)).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByText(/Deletes 2 roadmaps with 10 topics/)).toBeInTheDocument();
  await pastDoubleClick();
  await userEvent.click(screen.getByRole("button", { name: "Delete 2?" }));
  await screen.findByText("No archived roadmaps.");
  expect(db.map((r) => r.id)).toEqual(["a", "b"]);
});

it("keeps working when one of the selected roadmaps fails", async () => {
  mockApi({
    listRoadmaps: (async () => db.filter((r) => !r.archivedAt)) as never,
    archiveRoadmap: (async (id: string) => {
      if (id === "b") throw { code: "db", message: "disk full" };
      change(id, { archivedAt: "2026-12-25T00:00:00Z" });
    }) as never,
  });
  await screen.findByText("Biology");
  await userEvent.click(screen.getByRole("button", { name: "Select" }));
  await userEvent.click(screen.getByRole("button", { name: "Select all" }));
  await userEvent.click(screen.getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(screen.queryByText("Algorithms")).toBeNull());
  expect(onError).toHaveBeenCalledWith(expect.stringContaining("disk full"));
  expect(onNotify).toHaveBeenCalledWith('Archived "Algorithms"', expect.any(Function), expect.objectContaining({ count: 1 }));
  expect(within(screen.getByRole("list")).getByText("Biology")).toBeInTheDocument();
});

it("exports a fresh copy or one with the ticked topics", async () => {
  const exportRoadmapMarkdown = vi.fn(async (_id: string, _withProgress: boolean) => "# Biology");
  mockApi({ exportRoadmapMarkdown, saveMarkdownFile: (async () => null) as never });
  await press("Export Biology");
  await userEvent.click(screen.getByRole("menuitem", { name: /Fresh copy/ }));
  await press("Export Biology");
  await userEvent.click(screen.getByRole("menuitem", { name: /With my progress/ }));
  expect(exportRoadmapMarkdown.mock.calls).toEqual([
    ["b", false],
    ["b", true],
  ]);
});
