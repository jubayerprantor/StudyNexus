import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { SmartTimeInput } from "./SmartTimeInput";

it("saves a shorthand time on Enter", async () => {
  const onChange = vi.fn();
  render(
    <SmartTimeInput value="14:00" onChange={onChange} timeFormat="24h" aria-label="Start time" />,
  );
  const input = screen.getByLabelText("Start time");
  await userEvent.clear(input);
  await userEvent.type(input, "930{Enter}");
  expect(onChange).toHaveBeenLastCalledWith("09:30");
});

function setup(value: string) {
  const onChange = vi.fn();
  render(
    <SmartTimeInput value={value} onChange={onChange} timeFormat="24h" aria-label="Start time" />,
  );
  return { onChange, input: screen.getByLabelText("Start time") };
}

it("drops the draft on Escape", async () => {
  const { onChange, input } = setup("14:00");
  await userEvent.clear(input);
  await userEvent.type(input, "930{Escape}");
  expect(onChange).not.toHaveBeenCalled();
  expect(input).toHaveValue("14:00");
  expect(input).not.toHaveFocus();

  // Escape only cancels that one edit.
  await userEvent.clear(input);
  await userEvent.type(input, "1015");
  await userEvent.tab();
  expect(onChange).toHaveBeenLastCalledWith("10:15");
});

it("keeps the error visible after an invalid time until the next edit", async () => {
  const { onChange, input } = setup("14:00");
  await userEvent.clear(input);
  await userEvent.type(input, "99x");
  await userEvent.tab();
  expect(onChange).not.toHaveBeenCalled();
  expect(input).toHaveValue("14:00");
  expect(screen.getByRole("status")).toHaveTextContent("Invalid time");

  await userEvent.click(input);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("shows no error when an empty field is only passed through", async () => {
  const { onChange, input } = setup("");
  await userEvent.click(input);
  await userEvent.tab();
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});
