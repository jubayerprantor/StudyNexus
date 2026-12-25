import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
import { addMonths, monthGrid } from "../utils/calendar";
import { DateField } from "./DateField";

function Harness(props: { initial?: string; min?: string; allowEmpty?: boolean }) {
  const [date, setDate] = useState(props.initial ?? "");
  return (
    <>
      <label htmlFor="d">Date</label>
      <DateField id="d" value={date} onChange={setDate} min={props.min} allowEmpty={props.allowEmpty} />
      <output>{date}</output>
    </>
  );
}

const open = () => userEvent.click(screen.getByLabelText("Date"));
const day = (name: string) => screen.getByRole("button", { name });

it("chooses a day with the mouse and returns the focus", async () => {
  render(<Harness initial="2026-12-25" />);
  await open();
  await userEvent.click(day("Next month"));
  await userEvent.click(day("8 Jan 2027"));
  expect(screen.getByRole("status")).toHaveTextContent("2027-01-08");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Date")).toHaveFocus();
  expect(screen.getByLabelText("Date")).toHaveAccessibleDescription("8 Jan 2027");
});

it("moves with the keyboard, and Escape changes nothing", async () => {
  render(<Harness initial="2026-12-31" />);
  await open();
  await userEvent.keyboard("{ArrowRight}{ArrowDown}{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("2027-01-08");
  await open();
  await userEvent.keyboard("{PageUp}{Escape}");
  expect(screen.getByRole("status")).toHaveTextContent("2027-01-08");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not offer days before the first allowed one", async () => {
  render(<Harness initial="2026-12-16" min="2026-12-15" />);
  await open();
  expect(day("14 Dec 2026")).toBeDisabled();
  expect(day("Previous month")).toBeDisabled();
  await userEvent.keyboard("{ArrowUp}{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("2026-12-15");
});

it("clears the date only when that is allowed", async () => {
  const { unmount } = render(<Harness initial="2026-12-16" />);
  await open();
  expect(screen.queryByText("Clear")).toBeNull();
  unmount();
  render(<Harness initial="2026-12-16" allowEmpty />);
  await open();
  await userEvent.click(screen.getByText("Clear"));
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(screen.getByLabelText("Date")).toHaveAccessibleDescription("Choose a date");
});

it("keeps month steps inside short months", () => {
  expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  expect(addMonths("2028-02-29", -12)).toBe("2027-02-28");
  expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  expect(monthGrid("2026-12")[0]).toBe("2026-11-30");
  expect(monthGrid("2027-02")[0]).toBe("2027-02-01");
});
