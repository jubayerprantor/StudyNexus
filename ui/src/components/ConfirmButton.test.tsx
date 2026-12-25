import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ConfirmButton } from "./ConfirmButton";

const onConfirm = vi.fn();
const button = () => screen.getByRole("button");
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  onConfirm.mockReset();
  render(
    <ConfirmButton
      label="Reset"
      confirmLabel="Discard 12m?"
      disabled={false}
      disarmAfterMs={4000}
      onConfirm={onConfirm}
    />,
  );
});

it("acts on a second, separate click", () => {
  fireEvent.click(button());
  expect(button()).toHaveTextContent("Discard 12m?");
  fireEvent.click(button()); // A double-click.
  expect(onConfirm).not.toHaveBeenCalled();
  wait(600);
  fireEvent.click(button());
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(button()).toHaveTextContent("Reset");
});

it("goes back to normal when left alone", () => {
  fireEvent.click(button());
  wait(4100);
  expect(button()).toHaveTextContent("Reset");
  fireEvent.click(button());
  expect(onConfirm).not.toHaveBeenCalled();
});

it("does not confirm while Enter is held down", () => {
  expect(fireEvent.keyDown(button(), { key: "Enter", repeat: true })).toBe(false);
});
