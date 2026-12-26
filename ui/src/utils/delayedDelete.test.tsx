import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { usePendingDeletes } from "./delayedDelete";
import { useToasts } from "./toasts";

const onDeleted = vi.fn(async () => {});
const onError = vi.fn();

function setup() {
  return renderHook(
    ({ screen }) => {
      const toasts = useToasts();
      const deletes = usePendingDeletes({
        screen,
        showToast: toasts.showToast,
        onDeleted,
        onError,
      });
      return { ...toasts, ...deletes };
    },
    { initialProps: { screen: "logs" } },
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  onDeleted.mockClear();
  onError.mockClear();
});

it("undoes a delete at any time while the toast is visible", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "Graphs", commit));
  expect(result.current.hiddenKeys.has("session:1")).toBe(true);

  await wait(7900);
  expect(commit).not.toHaveBeenCalled();
  await act(() => result.current.undoToast(result.current.toast!.id));
  await wait(20_000);

  expect(commit).not.toHaveBeenCalled();
  expect(result.current.hiddenKeys.size).toBe(0);
  expect(result.current.toast).toBeNull();
});

it("deletes once when the toast times out", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "Graphs", commit));
  await wait(8000);

  expect(commit).toHaveBeenCalledTimes(1);
  expect(onDeleted).toHaveBeenCalledTimes(1);
  expect(result.current.toast).toBeNull();
  expect(result.current.hiddenKeys.has("session:1")).toBe(true);
});

it("waits while the pointer holds the toast open", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "Graphs", commit));
  const { id } = result.current.toast!;
  act(() => result.current.pauseToast(id));
  await wait(60_000);
  expect(commit).not.toHaveBeenCalled();

  act(() => result.current.resumeToast(id, 4000));
  await wait(4000);
  expect(commit).toHaveBeenCalledTimes(1);
});

it("keeps the delete pending and undoable after changing screen", async () => {
  const { result, rerender } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("oneOff:1", "Submit lab", commit));
  rerender({ screen: "timetable" });
  expect(commit).not.toHaveBeenCalled();
  expect(result.current.hiddenKeys.has("oneOff:1")).toBe(true);

  await act(() => result.current.undoToast(result.current.toast!.id));
  await wait(20_000);
  expect(commit).not.toHaveBeenCalled();
  expect(result.current.hiddenKeys.size).toBe(0);
});

it("deletes at once when the toast is dismissed or another action takes its place", async () => {
  const { result } = setup();
  const first = vi.fn(async () => {});
  const second = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "First", first));
  act(() => result.current.scheduleDelete("resource:1", "Second", second));
  await act(async () => {});
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  expect(result.current.toast?.message).toBe('Deleted "Second"');

  await act(async () => result.current.dismissToast(result.current.toast!.id));
  expect(second).toHaveBeenCalledTimes(1);
});

it("counts deletes of the same kind in one toast, with one Undo for all", async () => {
  const { result } = setup();
  const commits = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})];
  const deleteAll = () =>
    commits.forEach((commit, i) =>
      act(() => result.current.scheduleDelete(`session:${i}`, `Session ${i}`, commit)),
    );
  deleteAll();
  expect(result.current.toast?.message).toBe("Deleted 3 sessions");
  await act(() => result.current.undoToast(result.current.toast!.id));
  await wait(20_000);
  expect(result.current.hiddenKeys.size).toBe(0);
  for (const commit of commits) expect(commit).not.toHaveBeenCalled();

  deleteAll();
  await wait(8000);
  for (const commit of commits) expect(commit).toHaveBeenCalledTimes(1);
});

it("makes other messages wait until Undo is gone, and keeps only the newest plain one", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "Graphs", commit));
  act(() => {
    result.current.showToast({ message: "Zoom 110%" }, 5000);
    result.current.showToast({ message: "Done?", markDoneTopic: { topicId: "t", title: "T" } }, 5000);
    result.current.showToast({ message: "Zoom 120%" }, 5000);
  });
  expect(result.current.toast?.message).toBe('Deleted "Graphs"');
  await wait(8000);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(result.current.toast?.message).toBe("Done?");
  await wait(5000);
  expect(result.current.toast?.message).toBe("Zoom 120%");
  act(() => result.current.showToast({ message: "Saved" }, 5000));
  expect(result.current.toast?.message).toBe("Saved");
  await wait(5000);
  expect(result.current.toast).toBeNull();
});

it("shows the item again when the delete fails", async () => {
  const { result } = setup();
  const error = { code: "internal", message: "database is locked" };
  act(() => result.current.scheduleDelete("session:1", "Graphs", () => Promise.reject(error)));
  await wait(8000);
  expect(onError).toHaveBeenCalledWith(error);
  expect(result.current.hiddenKeys.size).toBe(0);
});

it("does not report an item that was already gone", async () => {
  const { result } = setup();
  const gone = { code: "not_found", message: "not found" };
  act(() => result.current.scheduleDelete("resource:1", "Notes", () => Promise.reject(gone)));
  await wait(8000);
  expect(onError).not.toHaveBeenCalled();
});

it("forgets deleted items on the next screen change, so restored ones are visible", async () => {
  const { result, rerender } = setup();
  act(() => result.current.scheduleDelete("session:1", "Graphs", async () => {}));
  await wait(8000);
  rerender({ screen: "settings" });
  expect(result.current.hiddenKeys.size).toBe(0);
});

it("deletes what is pending when the app closes", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  act(() => result.current.scheduleDelete("session:1", "Graphs", commit));
  await act(async () => {
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(commit).toHaveBeenCalledTimes(1);
});

it("deletes several items together and undoes them together", async () => {
  const { result } = setup();
  const commit = vi.fn(async () => {});
  const keys = ["oneOff:1", "oneOff:2"] as const;
  act(() => result.current.scheduleDelete([...keys], "Submit lab", commit));
  expect(result.current.toast!.message).toBe("Deleted 2 tasks");
  expect([...result.current.hiddenKeys]).toEqual(keys);
  await act(() => result.current.undoToast(result.current.toast!.id));
  expect(result.current.hiddenKeys.size).toBe(0);

  act(() => result.current.scheduleDelete([...keys], "Submit lab", commit));
  await wait(8000);
  expect(commit).toHaveBeenCalledTimes(1);
});
