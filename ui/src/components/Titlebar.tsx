import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MouseEvent } from "react";
import type { AppScreen } from "../types";

interface TitlebarProps {
  activeScreen: AppScreen;
  displayStreak: number;
  freezesRemaining: number;
  showStreakPill?: boolean;
  showFreezes?: boolean;
  floatOpen?: boolean;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onToggleFloat: () => void;
  onOpenAnalytics: () => void;
  onOpenSettings: () => void;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function Titlebar({
  activeScreen,
  displayStreak,
  freezesRemaining,
  showStreakPill = true,
  showFreezes = true,
  floatOpen = false,
  theme,
  onToggleTheme,
  onToggleFloat,
  onOpenAnalytics,
  onOpenSettings,
}: TitlebarProps) {
  const handleStartDrag = (e: MouseEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 || !isTauriRuntime()) return;
    if (e.detail === 2) {
      void getCurrentWindow().toggleMaximize().catch(() => {});
      return;
    }
    void getCurrentWindow().startDragging().catch(() => {});
  };

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().minimize().catch(() => {});
  };

  const handleMaximize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <header className="sn-topbar">
      {/* Top-Left Concave Tab — seamlessly merges into sidebar */}
      <div className="sn-tab-left" data-tauri-drag-region>
        <div className="sn-brand-mark" aria-hidden="true">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
          >
            <path d="M17 5H9L5 9v2l14 2v2l-4 4H7" />
          </svg>
        </div>
        <span className="sn-brand-name">StudyNexus</span>
      </div>

      {/* Center Drag Region */}
      <div
        className="sn-drag-region"
        data-tauri-drag-region
        title="Drag window"
        onMouseDown={handleStartDrag}
      />

      {/* Top-Right Concave Tab — seamlessly merges into main canvas */}
      <div className="sn-tab-right">
        {showStreakPill && (
          <button
            type="button"
            className="sn-streak-pill"
            title={
              showFreezes
                ? `${displayStreak} day streak · ${freezesRemaining} freezes available`
                : `${displayStreak} day streak`
            }
            aria-label={
              showFreezes
                ? `${displayStreak} day streak, ${freezesRemaining} freezes available`
                : `${displayStreak} day streak`
            }
            onClick={onOpenAnalytics}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ color: displayStreak > 0 ? "var(--accent)" : "var(--text-muted)" }}
              aria-hidden="true"
            >
              <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
            </svg>
            <span>{displayStreak}</span>
            {showFreezes && (
              <>
                <span className="opacity-40" aria-hidden="true">
                  ·
                </span>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ color: "var(--text-muted)" }}
                  aria-hidden="true"
                >
                  <line x1="2" y1="12" x2="22" y2="12" />
                  <line x1="12" y1="2" x2="12" y2="22" />
                  <path d="M20 16l-4-4 4-4" />
                  <path d="M4 8l4 4-4 4" />
                  <path d="M16 4l-4 4-4-4" />
                  <path d="M8 20l4-4 4 4" />
                </svg>
                <span>{freezesRemaining}</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          className="sn-topbar-icon-btn"
          data-active={floatOpen ? "true" : "false"}
          aria-pressed={floatOpen}
          title="Toggle Floating Companion Widget"
          aria-label="Toggle Floating Companion Widget"
          onClick={onToggleFloat}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <rect x="12" y="10" width="7" height="7" rx="1" />
          </svg>
        </button>

        <button
          type="button"
          className="sn-topbar-icon-btn"
          title={`Switch to ${theme === "dark" ? "Warm Alabaster Light" : "Matte Charcoal Dark"} theme`}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          onClick={onToggleTheme}
        >
          {theme === "dark" ? (
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
          ) : (
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="sn-topbar-icon-btn"
          data-active={activeScreen === "settings" ? "true" : "false"}
          aria-current={activeScreen === "settings" ? "page" : undefined}
          title="Settings & Instance Control"
          aria-label="Settings"
          onClick={onOpenSettings}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>

        <div className="sn-topbar-divider" aria-hidden="true" />

        <div className="sn-win-controls">
          <button
            type="button"
            className="sn-win-btn"
            title="Minimize"
            aria-label="Minimize window"
            onClick={handleMinimize}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <line x1="2" y1="6" x2="10" y2="6" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
          <button
            type="button"
            className="sn-win-btn"
            title="Maximize"
            aria-label="Maximize or restore window"
            onClick={handleMaximize}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <rect
                x="2"
                y="2"
                width="8"
                height="8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            </svg>
          </button>
          <button
            type="button"
            className="sn-win-btn close"
            title="Close"
            aria-label="Close window"
            onClick={handleClose}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}
