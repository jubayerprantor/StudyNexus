import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useDurationStepper } from "./useDurationStepper";

const onSave = vi.fn(async (_minutes: number) => {});
const onError = vi.fn();

function Harness({ enabled = true, minutes = 25 }: { enabled?: boolean; minutes?: number }) {
  const targetRef = useRef<HTMLButtonElement | null>(null);
  const { pendingMins } = useDurationStepper({
    enabled,
    minutes,
    stepMins: 10,
    targetRef,
    onSave,
    onError,
  });
  return (
    <>
      <button ref={targetRef}>{pendingMins ?? minutes} min</button>
      <p>page</p>
      <input aria-label="Task" />
      <input type="checkbox" aria-label="Done" />
      <select aria-label="Pick" />
    </>
  );
}

const shown = () => screen.getByRole("button").textContent;
const key = (name: string, init = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { key: name, ...init });
/** Returns false when the wheel was used for the timer instead of scrolling the page. */
const wheel = (target: Element, deltaY: number, init = {}) =>
  fireEvent.wheel(target, { deltaY, ...init });
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(600)));

beforeEach(() => {
  vi.useFakeTimers();
  onSave.mockReset().mockResolvedValue(undefined);
  onError.mockReset();
});

it("steps with the arrow keys and saves once after the last step", async () => {
  render(<Harness />);
  key("ArrowUp");
  key("ArrowUp");
  key("ArrowDown", { shiftKey: true });
  expect(shown()).toBe("44 min");
  expect(onSave).not.toHaveBeenCalled();
  await settle();
  expect(onSave.mock.calls).toEqual([[44]]);
});

it("stays between 1 and 360 minutes", () => {
  render(<Harness minutes={5} />);
  key("ArrowDown");
  expect(shown()).toBe("1 min");
  for (let i = 0; i < 40; i++) key("ArrowUp");
  expect(shown()).toBe("360 min");
});

it("ignores arrow keys while typing, in a dropdown, in a dialog or once a session started", () => {
  const { rerender } = render(<Harness />);
  key("ArrowUp", {}, screen.getByLabelText("Task"));
  key("ArrowUp", {}, screen.getByLabelText("Pick"));
  const popup = document.body.appendChild(document.createElement("div"));
  popup.setAttribute("role", "dialog");
  key("ArrowUp");
  popup.remove();
  rerender(<Harness enabled={false} />);
  key("ArrowUp");
  expect(shown()).toBe("25 min");

  rerender(<Harness />);
  key("ArrowUp", {}, screen.getByLabelText("Done"));
  expect(shown()).toBe("35 min");
});

it("uses the wheel only over the timer", async () => {
  render(<Harness />);
  expect(wheel(screen.getByText("page"), -100)).toBe(true);
  // The same scroll now has the timer under the pointer.
  expect(wheel(screen.getByRole("button"), -100)).toBe(true);
  expect(shown()).toBe("25 min");

  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(wheel(screen.getByRole("button"), -100)).toBe(false);
  expect(shown()).toBe("35 min");
  expect(wheel(screen.getByRole("button"), 100)).toBe(false);
  expect(shown()).toBe("25 min");
  expect(wheel(screen.getByRole("button"), -100, { ctrlKey: true })).toBe(true); // App zoom.
  expect(shown()).toBe("25 min");
});

it("adds up small touchpad movements into one step", () => {
  render(<Harness />);
  for (let i = 0; i < 9; i++) wheel(screen.getByRole("button"), -10);
  expect(shown()).toBe("25 min");
  wheel(screen.getByRole("button"), -10);
  expect(shown()).toBe("35 min");
});

it("saves a waiting change when the screen closes", async () => {
  const { unmount } = render(<Harness />);
  key("ArrowUp");
  unmount();
  await settle();
  expect(onSave.mock.calls).toEqual([[35]]);
});

it("reports a failed save and shows the old length again", async () => {
  onSave.mockRejectedValue(new Error("disk full"));
  render(<Harness />);
  key("ArrowUp");
  await settle();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(shown()).toBe("25 min");
});
