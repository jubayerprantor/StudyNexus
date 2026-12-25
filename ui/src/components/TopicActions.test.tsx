import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TopicActions } from "./TopicActions";

it("offers the quick icons, and removes a topic only on a separate second click", () => {
  vi.useFakeTimers();
  const run = vi.fn();
  render(
    <TopicActions
      title="Graphs"
      isFirst
      isLast={false}
      otherMilestones={[]}
      onRename={() => run("rename")}
      onMove={(delta) => run(delta)}
      onMoveToMilestone={run}
      onRemove={() => run("remove")}
    >
      <span />
    </TopicActions>,
  );
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  expect(screen.getByRole("button", { name: "Move Graphs up" })).toBeDisabled();
  click("Rename Graphs");
  click("Move Graphs down");
  expect(run.mock.calls).toEqual([["rename"], [1]]);

  click("Remove Graphs");
  click("Click again to remove");
  expect(run).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(600);
  click("Click again to remove");
  expect(run).toHaveBeenLastCalledWith("remove");
  vi.useRealTimers();
});
