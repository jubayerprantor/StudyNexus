import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { RoadmapDetail } from "../types";
import { RoadmapDetailView } from "./RoadmapDetailView";

const detail: RoadmapDetail = {
  roadmap: {
    id: "r1",
    subjectId: null,
    name: "Algorithms",
    description: null,
    color: "#4A7C59",
    status: "active",
    targetDays: 30,
    defaultTimerStyle: "focus",
    scratchpad: null,
    isPinned: false,
    archivedAt: "2026-12-01T00:00:00Z",
    totalMilestones: 0,
    completedMilestones: 0,
    totalTopics: 0,
    completedTopics: 0,
    totalMinutes: 0,
  },
  milestones: [],
  resources: [],
};

it("does not reload a roadmap it has just deleted", async () => {
  let deleted = false;
  mockApi({
    getRoadmap: async () => {
      if (deleted) throw { code: "not_found", message: "not found: roadmap 'r1'" };
      return detail;
    },
    deleteRoadmapPermanently: (async () => {
      deleted = true;
    }) as never,
  });
  const onError = vi.fn();
  const onNotify = vi.fn();

  function Harness() {
    const [open, setOpen] = useState(true);
    const [version, setVersion] = useState(1);
    if (!open) return <p>All roadmaps list</p>;
    return (
      <RoadmapDetailView
        pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
        roadmapId="r1"
        refreshSignal={version}
        onBack={() => setOpen(false)}
        onDataChanged={async () => {
          setVersion((v) => v + 1);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }}
        onFocusTopic={vi.fn()}
        canAddTime={() => true}
        onNotify={onNotify}
        onError={onError}
      />
    );
  }
  render(<Harness />);

  await userEvent.click(await screen.findByRole("button", { name: "Delete Algorithms permanently" }));
  await new Promise((resolve) => setTimeout(resolve, 550)); // Sooner would be a double-click.
  await userEvent.click(screen.getByRole("button", { name: "Click again to delete." }));
  await waitFor(() => expect(screen.getByText("All roadmaps list")).toBeInTheDocument());
  expect(onNotify).toHaveBeenCalledWith('Deleted "Algorithms" permanently');
  expect(onError).not.toHaveBeenCalled();
});

it("keeps unsaved detail edits when the roadmap reloads, on every tab", async () => {
  mockApi({ getRoadmap: async () => ({ ...detail, roadmap: { ...detail.roadmap, archivedAt: null } }) });
  const view = (signal: number) => (
    <RoadmapDetailView
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      roadmapId="r1"
      refreshSignal={signal}
      onBack={vi.fn()}
      onDataChanged={async () => {}}
      onFocusTopic={vi.fn()}
      canAddTime={() => true}
      onNotify={vi.fn()}
      onError={vi.fn()}
    />
  );
  const { rerender } = render(view(1));
  await userEvent.click(await screen.findByRole("tab", { name: "Study Sheet" }));
  await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
  await userEvent.type(screen.getByLabelText("Name"), " II");
  rerender(view(2));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByLabelText("Name")).toHaveValue("Algorithms II");
});

it("edits a milestone, and sends the duration only when it changes", async () => {
  const updateMilestone = vi.fn(async (_id: string, _input: object) => {});
  mockApi({
    getRoadmap: async () => ({
      ...detail,
      milestones: [
        {
          id: "m1",
          roadmapId: "r1",
          dayNumber: 1,
          title: "Graphs",
          objective: "Know BFS",
          status: "pending",
          completedAt: null,
          durationDays: 5,
          loggedMinutes: 0,
          createdAt: "",
          updatedAt: "",
          topics: [],
        },
      ],
    }),
    updateMilestone: updateMilestone as never,
  });
  render(
    <RoadmapDetailView
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      roadmapId="r1"
      onBack={vi.fn()}
      onDataChanged={async () => {}}
      onFocusTopic={vi.fn()}
      canAddTime={() => true}
      onNotify={vi.fn()}
      onError={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Edit milestone" }));
  await userEvent.type(screen.getByLabelText("Title"), " and trees");
  await userEvent.clear(screen.getByLabelText("Objective (optional)"));
  await userEvent.click(screen.getByRole("button", { name: "Save milestone" }));
  expect(updateMilestone).toHaveBeenLastCalledWith("m1", {
    title: "Graphs and trees",
    objective: null,
  });

  await userEvent.click(await screen.findByRole("button", { name: "Edit milestone" }));
  await userEvent.clear(screen.getByLabelText("Duration (days)"));
  await userEvent.type(screen.getByLabelText("Duration (days)"), "9");
  await userEvent.click(screen.getByRole("button", { name: "Save milestone" }));
  expect(updateMilestone).toHaveBeenLastCalledWith("m1", {
    title: "Graphs",
    objective: "Know BFS",
    durationDays: 9,
  });
});

it("adds one total for several topics ticked together, saved to the roadmap", async () => {
  const done = new Set<string>();
  const logSession = vi.fn(async (_input: object) => ({ id: "s1" }) as never);
  const topic = (id: string, title: string) => ({
    id,
    milestoneId: "m1",
    title,
    done: done.has(id),
    position: 0,
    notesMarkdown: null,
    resources: [],
    loggedMinutes: 0,
    completedAt: null,
  });
  mockApi({
    getRoadmap: async () =>
      ({
        ...detail,
        milestones: [
          {
            id: "m1",
            roadmapId: "r1",
            dayNumber: 1,
            title: "Trees",
            objective: null,
            status: "active",
            completedAt: null,
            durationDays: 7,
            topics: [topic("a", "Heaps"), topic("b", "Tries"), topic("c", "Joins")],
          },
        ],
      }) as never,
    toggleTopic: (async (id: string, on: boolean) => void (on ? done.add(id) : done.delete(id))) as never,
    logSession,
  });
  render(
    <RoadmapDetailView
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      roadmapId="r1"
      onBack={vi.fn()}
      onDataChanged={async () => {}}
      onFocusTopic={vi.fn()}
      canAddTime={() => true}
      onNotify={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const tick = async (title: string) =>
    userEvent.click(await screen.findByRole("checkbox", { name: `Mark ${title} done` }));
  await tick("Heaps");
  await tick("Tries");
  await tick("Joins");
  expect(screen.getAllByRole("button", { name: "Add time" })).toHaveLength(1);
  expect(screen.getByText("3 completed").closest("li")).toHaveTextContent("Joins");

  // Unticking one takes it out of the total.
  await userEvent.click(await screen.findByRole("checkbox", { name: "Mark Joins not done" }));
  await waitFor(() => expect(screen.getByText("2 completed").closest("li")).toHaveTextContent("Tries"));
  await userEvent.click(screen.getByRole("button", { name: "Add time" }));
  await userEvent.click(screen.getByRole("button", { name: "Add 1 hour" }));
  expect(logSession).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Algorithms", topicId: null, roadmapId: "r1", durationMinutes: 60 }),
  );
  expect(await screen.findByText("Added 1h")).toBeInTheDocument();
});
