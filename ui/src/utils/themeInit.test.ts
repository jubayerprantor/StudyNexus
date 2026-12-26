import themeInit from "../../public/theme-init.js?raw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Runs theme-init.js as the page does, on a computer set to light or dark. */
function start(system: "light" | "dark") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === `(prefers-color-scheme: ${system})`,
  }));
  new Function(themeInit)();
  return document.documentElement.dataset.theme;
}

describe("theme before the app loads", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.colorScheme = "";
  });

  it("follows the computer on the first launch", () => {
    expect(start("light")).toBe("light");
    expect(start("dark")).toBe("dark");
  });

  it("keeps a saved theme whatever the computer uses", () => {
    localStorage.setItem("studynexus_theme", "dark");
    expect(start("light")).toBe("dark");
    localStorage.setItem("studynexus_theme", "light");
    expect(start("dark")).toBe("light");
  });

  it("keeps the base of a saved custom theme", () => {
    localStorage.setItem(
      "studynexus_active_theme_payload",
      JSON.stringify({ id: "midnight", base: "dark" }),
    );
    expect(start("light")).toBe("dark");
  });
});
