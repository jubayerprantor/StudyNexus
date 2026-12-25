import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { MenuButton } from "./MenuButton";

function renderMenu() {
  const run = vi.fn();
  render(
    <MenuButton
      label="More"
      items={[
        { label: "Rename", onSelect: () => run("rename") },
        { label: "Move up", disabled: true, onSelect: () => run("up") },
        { label: "Move down", staysOpen: true, onSelect: () => run("down") },
        { label: "Move to", items: [{ label: "Week 2", onSelect: () => run("week 2") }] },
        { label: "Remove", confirmLabel: "Click again", onSelect: () => run("remove") },
      ]}
    />,
  );
  return run;
}

const more = () => screen.getByRole("button", { name: "More" });
const item = (name: string) => screen.getByRole("menuitem", { name });

it("runs an action, closes, and returns the focus", async () => {
  const run = renderMenu();
  await userEvent.click(more());
  await userEvent.click(item("Rename"));
  expect(run.mock.calls).toEqual([["rename"]]);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(more()).toHaveFocus();
});

it("works by keyboard, skips disabled items, and stays open where asked", async () => {
  const run = renderMenu();
  await userEvent.click(more());
  expect(item("Rename")).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}{Enter}{Enter}");
  expect(run.mock.calls).toEqual([["down"], ["down"]]);
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(item("← Back")).toHaveFocus();
  await userEvent.keyboard("{Escape}{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(more()).toHaveFocus();
});

it("opens a second list in place, and asks before a destructive action", async () => {
  const run = renderMenu();
  await userEvent.click(more());
  await userEvent.dblClick(item("Remove"));
  expect(run).not.toHaveBeenCalled();
  expect(item("Click again")).toBeInTheDocument();
  await userEvent.click(item("Move to"));
  await userEvent.click(item("Week 2"));
  expect(run.mock.calls).toEqual([["week 2"]]);
});

it("closes on a click elsewhere", async () => {
  renderMenu();
  await userEvent.click(more());
  await userEvent.click(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});
