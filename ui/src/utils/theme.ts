import type { ActiveThemeState, InstalledTheme } from "../types";

const MANAGED_VARS = [
  "--topbar-bg",
  "--canvas-bg",
  "--sidebar-bg",
  "--sidebar-active",
  "--surface",
  "--surface-hover",
  "--surface-active",
  "--border-subtle",
  "--border",
  "--border-strong",
  "--text-primary",
  "--text-main",
  "--text-secondary",
  "--text-muted",
  "--accent",
  "--accent-hover",
  "--accent-soft",
  "--btn-primary-bg",
  "--btn-primary-hover",
  "--card-bg",
  "--surface-subtle",
  "--hover-bg",
  "--active-nav-bg",
  "--ink",
  "--ink-secondary",
  "--ink-muted",
  "--muted-soft",
  "--sidebar-surface",
  "--sidebar-ink",
  "--sidebar-secondary",
  "--sidebar-muted",
  "--sidebar-hover",
  "--sidebar-border",
  "--sidebar-border-strong",
  "--bg",
  "--bg-subtle",
  "--bg-hover",
  "--bg-active",
  "--muted",
  "--running",
  "--surface-inverse",
  "--ink-inverse",
  "--swatch-1",
  "--swatch-2",
  "--swatch-3",
  "--swatch-4",
  "--swatch-5",
  "--swatch-6",
  "--swatch-7",
  "--swatch-8",
] as const;

export function resolveThemeState(
  activeThemeId: string,
  installed: InstalledTheme[],
): ActiveThemeState {
  if (activeThemeId === "light") {
    return { id: "light", base: "light" };
  }
  if (activeThemeId === "dark") {
    return { id: "dark", base: "dark" };
  }
  const match = installed.find((t) => t.id === activeThemeId);
  if (match) {
    return {
      id: match.id,
      base: match.base,
      colors: match.colors,
      swatches: match.swatches,
    };
  }
  return { id: "dark", base: "dark" };
}

const ALLOWED_THEME_COLOR_TOKENS = new Set([
  "--topbar-bg",
  "--canvas-bg",
  "--sidebar-bg",
  "--sidebar-active",
  "--surface",
  "--surface-hover",
  "--border-subtle",
  "--border-strong",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--accent",
  "--swatch-1",
  "--swatch-2",
  "--swatch-3",
  "--swatch-4",
  "--swatch-5",
  "--swatch-6",
  "--swatch-7",
  "--swatch-8",
]);

function isSafeCssColor(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 64) return false;
  if (/[;{}<>]|url\(|var\(|expression\(/i.test(v)) return false;
  return (
    /^#[0-9a-fA-F]{3,8}$/.test(v) ||
    /^rgba?\(\s*[0-9.%\s,/]+\)$/i.test(v) ||
    /^hsla?\(\s*[0-9.%\s,/+-]+(?:deg|rad|grad|turn)?[0-9.%\s,/]*\)$/i.test(v)
  );
}

export function applyThemeToDocument(state: ActiveThemeState): void {
  const root = document.documentElement;
  for (const key of MANAGED_VARS) {
    root.style.removeProperty(key);
  }
  root.dataset.theme = state.base === "light" ? "light" : "dark";
  root.style.colorScheme = state.base === "light" ? "light" : "dark";

  if (state.colors) {
    for (const [token, value] of Object.entries(state.colors)) {
      if (!ALLOWED_THEME_COLOR_TOKENS.has(token) || typeof value !== "string" || !isSafeCssColor(value)) {
        continue;
      }
      root.style.setProperty(token, value);
      switch (token) {
        case "--canvas-bg":
          root.style.setProperty("--bg", value);
          root.style.setProperty("--sidebar-surface", value);
          root.style.setProperty("--ink-inverse", value);
          break;
        case "--sidebar-active":
          root.style.setProperty("--surface-active", value);
          root.style.setProperty("--active-nav-bg", value);
          root.style.setProperty("--bg-active", value);
          break;
        case "--surface":
          root.style.setProperty("--card-bg", value);
          root.style.setProperty("--surface-subtle", value);
          root.style.setProperty("--bg-subtle", value);
          break;
        case "--surface-hover":
          root.style.setProperty("--hover-bg", value);
          root.style.setProperty("--bg-hover", value);
          root.style.setProperty("--sidebar-hover", value);
          break;
        case "--border-subtle":
          root.style.setProperty("--border", value);
          root.style.setProperty("--sidebar-border", value);
          break;
        case "--border-strong":
          root.style.setProperty("--sidebar-border-strong", value);
          break;
        case "--text-primary":
          root.style.setProperty("--text-main", value);
          root.style.setProperty("--ink", value);
          root.style.setProperty("--sidebar-ink", value);
          root.style.setProperty("--surface-inverse", value);
          break;
        case "--text-secondary":
          root.style.setProperty("--ink-secondary", value);
          root.style.setProperty("--sidebar-secondary", value);
          break;
        case "--text-muted":
          root.style.setProperty("--ink-muted", value);
          root.style.setProperty("--muted", value);
          root.style.setProperty("--muted-soft", value);
          root.style.setProperty("--sidebar-muted", value);
          break;
        case "--accent":
          root.style.setProperty("--running", value);
          root.style.setProperty("--btn-primary-bg", value);
          root.style.setProperty(
            "--accent-hover",
            `color-mix(in srgb, ${value} 88%, ${state.base === "light" ? "black" : "white"})`,
          );
          root.style.setProperty(
            "--btn-primary-hover",
            `color-mix(in srgb, ${value} 88%, ${state.base === "light" ? "black" : "white"})`,
          );
          root.style.setProperty(
            "--accent-soft",
            `color-mix(in srgb, ${value} 14%, transparent)`,
          );
          break;
      }
    }
  }

  if (state.swatches) {
    for (const [token, value] of Object.entries(state.swatches)) {
      root.style.setProperty(token, value);
    }
  }
}
