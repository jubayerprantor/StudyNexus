import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-600.css";
import "katex/dist/katex.min.css";
import "./styles/app.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TooltipHost } from "./components/Tooltip";

window.addEventListener("contextmenu", (e) => {
  const target = e.target;
  if (
    target instanceof Element &&
    target.closest('input, textarea, [contenteditable="true"]') !== null
  ) {
    return;
  }
  if ((window.getSelection()?.toString().trim().length ?? 0) > 0) {
    return;
  }
  e.preventDefault();
});

// An empty title keeps the browser from showing "Please fill out this field." on hover.
// The message still appears when a form is sent without the field.
document.addEventListener("pointerover", (e) => {
  const field = e.target;
  if (field instanceof Element && field.matches(":required:not([title])")) {
    field.setAttribute("title", "");
  }
});

if (!import.meta.env.DEV) {
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (
      e.key === "F5" ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "r" || key === "p"))
    ) {
      e.preventDefault();
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary isRoot>
      <App />
    </ErrorBoundary>
    <TooltipHost />
  </StrictMode>,
);
