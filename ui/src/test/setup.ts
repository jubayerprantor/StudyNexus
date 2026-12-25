import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// jsdom has no layout, so it lacks this method. The command palette calls it.
Element.prototype.scrollIntoView = () => {};

// jsdom hides popovers but cannot show them. The calendar calls this method.
HTMLElement.prototype.showPopover = function () {
  this.style.display = "block";
};
