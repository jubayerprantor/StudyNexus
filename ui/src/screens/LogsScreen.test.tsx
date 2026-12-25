import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { SessionRecord } from "../types";
import { LogsScreen } from "./LogsScreen";

const session: SessionRecord = {
  id: "s1",
  roadmapId: null,
  subjectId: null,
  topicId: null,
  title: "Graph practice",
  mode: "focus",
  durationMinutes: 25,
  interruptions: 0,
  notes: null,
  localDate: "2026-12-20",
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
};

function renderLogs(rows: SessionRecord[]) {
  const onError = vi.fn();
  const saveLogsFile = vi.fn(async (_name: string, _content: string, _format: string) => "logs");
  const bulkDeleteSessions = vi.fn(async (ids: string[]) => ids.length);
  mockApi({
    // Like the backend, which returns at most 2000 rows per request.
    listSessions: async (filter) => {
      const { limit = 200, offset = 0 } = typeof filter === "object" ? filter : {};
      return rows.slice(offset, offset + Math.min(limit, 2000));
    },
    listRoadmaps: async () => [],
    saveLogsFile: saveLogsFile as never,
    bulkDeleteSessions,
  });
  render(
    <LogsScreen
      pendingDeletes={{ hiddenKeys: new Set(), scheduleDelete: vi.fn() }}
      roadmaps={[]}
      todayDate="2026-12-20"
      refreshSignal={0}
      onDataChanged={async () => {}}
      onNotify={vi.fn()}
      onError={onError}
    />,
  );
  return { onError, saveLogsFile, bulkDeleteSessions };
}

const search = () => screen.getByPlaceholderText(/Title, notes, roadmap/);

it("lists sessions from the backend", async () => {
  const { onError } = renderLogs([session]);
  expect(await screen.findByText("Graph practice")).toBeInTheDocument();
  expect(onError).not.toHaveBeenCalled();
});

it("searches and exports every session, not only the rows on screen", async () => {
  const many = Array.from({ length: 2500 }, (_, i) => ({
    ...session,
    id: `s${i}`,
    title: `Session ${i}.`,
  }));
  const { saveLogsFile } = renderLogs(many);
  expect(await screen.findByText("Session 0.")).toBeInTheDocument();
  expect(screen.queryByText("Session 200.")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  await userEvent.click(screen.getByRole("menuitem", { name: /Spreadsheet/ }));
  await waitFor(() => expect(saveLogsFile).toHaveBeenCalled());
  expect(saveLogsFile.mock.calls[0][1].split("\n")).toHaveLength(2501);

  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(screen.getByText("Session 200.")).toBeInTheDocument();

  await userEvent.type(search(), "2499.");
  expect(screen.getByText("Session 2499.")).toBeInTheDocument();
}, 20_000);

it("clears the selection when the search changes", async () => {
  const { bulkDeleteSessions } = renderLogs([session, { ...session, id: "s2", title: "Trees" }]);
  await screen.findByText("Trees");
  await userEvent.click(screen.getByRole("button", { name: "Select" }));
  await userEvent.click(screen.getByRole("button", { name: "Select all" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));

  await userEvent.type(search(), "Trees");
  expect(screen.queryByRole("button", { name: "Delete 2?" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  expect(bulkDeleteSessions).not.toHaveBeenCalled();
});
