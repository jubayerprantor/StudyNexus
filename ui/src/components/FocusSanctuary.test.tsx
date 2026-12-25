import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import { FocusSanctuary } from "./FocusSanctuary";

it("leaves keyboard focus alone while the clock ticks", async () => {
  mockApi({
    setDisplayAwake: (async () => {}) as never,
    onPhaseTransition: async () => () => {},
  });
  // App re-renders every second and passes a new onExitFullscreen each time.
  const view = (open: boolean, secs: number) => (
    <>
      <button type="button">Open</button>
      <FocusSanctuary
        open={open}
        timer={null}
        settings={null}
        displaySecs={secs}
        onStartTimer={vi.fn()}
        onPauseTimer={vi.fn()}
        onStopTimer={vi.fn()}
        onAddTime={vi.fn()}
        onSkipBreak={vi.fn()}
        theme="light"
        onToggleTheme={vi.fn()}
        onExitFullscreen={() => {}}
      />
    </>
  );
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

  const { rerender } = render(view(false, 1500));
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  rerender(view(true, 1500));
  await settle();
  const buttons = Array.from(screen.getByRole("dialog").querySelectorAll<HTMLElement>("button:enabled"));
  expect(buttons[0]).toHaveFocus();

  const last = buttons[buttons.length - 1];
  last.focus();
  rerender(view(true, 1499));
  await settle();
  expect(last).toHaveFocus();

  rerender(view(false, 1498));
  expect(opener).toHaveFocus();
});
