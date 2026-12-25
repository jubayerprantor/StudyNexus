import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmButton } from "./ConfirmButton";
import { IconButton } from "./IconButton";
import { TooltipHost } from "./Tooltip";

afterEach(() => vi.useRealTimers());
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it("says what an icon is after a short hover, and hides again", () => {
  vi.useFakeTimers();
  render(
    <>
      <IconButton icon="x" tip="Archive" label="Archive Python" />
      <TooltipHost />
    </>,
  );
  fireEvent.pointerOver(screen.getByRole("button", { name: "Archive Python" }));
  expect(screen.queryByText("Archive")).toBeNull();
  wait(300);
  expect(screen.getByText("Archive")).toBeInTheDocument();
  fireEvent.pointerOver(document.body);
  expect(screen.queryByText("Archive")).toBeNull();
});

it("says what a second click deletes, next to the button", () => {
  vi.useFakeTimers();
  render(
    <>
      <ConfirmButton icon="x" label="Delete" confirmLabel="Click again to delete." onConfirm={vi.fn()} />
      <TooltipHost />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  wait(10);
  expect(screen.getByText("Click again to delete.")).toBeInTheDocument();
});
