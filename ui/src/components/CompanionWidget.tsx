import { getCurrentWindow } from "@tauri-apps/api/window";
import { useMemo, useState, type MouseEvent } from "react";
import { api } from "../api";
import type {
  NextUpOneOffItem,
  NextUpScheduleItem,
  NextUpTopicItem,
  RoadmapSummary,
  TimerSyncPayload,
  TodayOverview,
} from "../types";

interface CompanionWidgetProps {
  timer: TimerSyncPayload | null;
  displaySecs: number;
  overview: TodayOverview | null;
  roadmaps: RoadmapSummary[];
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onStartOrPause: () => void;
  onStop: () => void;
  onToggleOneOff: (taskId: string, done: boolean) => void;
  onToggleSchedule: (scheduleId: string, date: string, done: boolean) => void;
  onToggleTopic: (topicId: string, done: boolean) => void;
  onSelectTopic?: (topic: NextUpTopicItem | null) => void;
}

function formatWidgetClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function CompanionWidget({
  timer,
  displaySecs,
  overview,
  roadmaps,
  theme,
  onToggleTheme,
  onStartOrPause,
  onStop,
  onToggleOneOff,
  onToggleSchedule,
  onToggleTopic,
  onSelectTopic,
}: CompanionWidgetProps) {
  const [expanded, setExpanded] = useState(false);

  const activeRoadmap = useMemo(
    () => (timer?.roadmapId ? roadmaps.find((r) => r.id === timer.roadmapId) : undefined),
    [roadmaps, timer?.roadmapId],
  );

  const scheduleItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem =>
          e.itemType === "schedule" &&
          (e.kind === "task" || e.kind === "work" || e.kind === "study"),
      ),
    [overview?.nextUp],
  );

  const oneOffItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter((e): e is NextUpOneOffItem => e.itemType === "oneOff"),
    [overview?.nextUp],
  );

  const topicGoalItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpTopicItem & { itemType: "topic" } => e.itemType === "topic",
      ),
    [overview?.nextUp],
  );

  const remainingCount =
    scheduleItems.filter((i) => !i.done).length +
    oneOffItems.filter((i) => !i.done).length +
    topicGoalItems.filter((i) => !i.done).length;

  const phaseLabel = !timer
    ? "Loading"
    : timer.phase === "idle"
      ? "Ready"
      : timer.isRunning
        ? timer.phase === "break"
          ? "Break"
          : "Focusing"
        : "Paused";

  const handleDragMouseDown = (e: MouseEvent<HTMLElement>) => {
    if (e.buttons !== 1) return;
    if ((e.target as HTMLElement).closest("button, input, a")) return;
    void getCurrentWindow().startDragging().catch(() => {});
  };

  const handleToggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    void api.setFloatExpanded(next).catch(() => {});
  };

  return (
    <main className="sn-widget-shell" data-expanded={expanded ? "true" : "false"}>
      {/* Drag Header */}
      <header
        className="sn-widget-header"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        <div className="flex items-center gap-1.5 min-w-0" data-tauri-drag-region>
          {timer?.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
          <span
            className="font-mono text-[0.6875rem] uppercase tracking-[0.08em]"
            style={{
              color: timer?.isRunning ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            {phaseLabel}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            className="sn-widget-icon-btn"
            aria-expanded={expanded}
            title={expanded ? "Collapse Today's Plan" : "Expand Today's Plan"}
            aria-label={expanded ? "Collapse Today's Plan" : "Expand Today's Plan"}
            onClick={handleToggleExpand}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {expanded ? (
                <polyline points="18 15 12 9 6 15" />
              ) : (
                <polyline points="6 9 12 15 18 9" />
              )}
            </svg>
            {remainingCount > 0 && (
              <span className="font-mono text-[0.625rem] tabular-nums leading-none">
                {remainingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="sn-widget-icon-btn"
            title={`Switch to ${theme === "dark" ? "Warm Alabaster Light" : "Matte Charcoal Dark"} theme`}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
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
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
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
            className="sn-widget-icon-btn sn-widget-close"
            title="Close widget and return to StudyNexus"
            aria-label="Close widget and return to StudyNexus"
            onClick={() => void api.closeFloatWindow()}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </div>
      </header>

      {/* Active Topic Row + Quick Switcher */}
      <div
        className="sn-widget-topic"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        <span
          className="sn-widget-swatch"
          style={{
            backgroundColor: activeRoadmap?.color ?? "var(--border-strong)",
          }}
          aria-hidden="true"
        />
        {onSelectTopic ? (
          <select
            aria-label="Active focus topic"
            className="min-w-0 flex-1 bg-transparent text-[0.8125rem] font-medium text-[var(--text-primary)] outline-none cursor-pointer truncate"
            value={timer?.topicId ?? ""}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) {
                onSelectTopic(null);
                return;
              }
              const match = (overview?.availableTopics ?? []).find((t) => t.topicId === id);
              if (match) onSelectTopic(match);
            }}
          >
            <option value="" className="bg-[var(--surface)] text-[var(--text-primary)]">
              Personal study session
            </option>
            {(overview?.availableTopics ?? []).map((t) => (
              <option
                key={t.topicId}
                value={t.topicId}
                className="bg-[var(--surface)] text-[var(--text-primary)]"
              >
                {t.title} — {t.roadmapName}
              </option>
            ))}
          </select>
        ) : (
          <span className="truncate text-[0.8125rem] font-medium text-[var(--text-primary)]">
            {timer?.title || "Personal study session"}
          </span>
        )}
      </div>

      {/* Compact Timer & Primary Controls */}
      <div className="sn-widget-controls">
        <div
          className="font-mono text-[1.6875rem] font-semibold tabular-nums tracking-[-0.03em] leading-none"
          style={{ color: timer?.isRunning ? "var(--accent)" : "var(--text-primary)" }}
        >
          {formatWidgetClock(displaySecs)}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!timer}
            className={`sn-btn sn-widget-btn ${
              timer?.isRunning ? "sn-btn-running" : "sn-btn-primary"
            }`}
            onClick={onStartOrPause}
          >
            {!timer
              ? "…"
              : timer.isRunning
                ? "Pause"
                : timer.phase === "idle"
                  ? "Start"
                  : "Resume"}
          </button>

          {timer && timer.phase !== "idle" && (
            <button
              type="button"
              className="sn-btn sn-widget-btn"
              onClick={onStop}
            >
              Stop &amp; Log
            </button>
          )}
        </div>
      </div>

      {/* Thin bottom progress bar */}
      {(() => {
        let pct = 0;
        if (timer && timer.phase !== "idle") {
          if (timer.mode === "continuous") {
            pct = timer.isRunning ? 100 : 0;
          } else if (timer.phaseTargetSecs > 0) {
            const elapsed = Math.max(0, timer.phaseTargetSecs - displaySecs);
            pct = Math.min(100, Math.max(0, Math.round((elapsed / timer.phaseTargetSecs) * 100)));
          }
        }
        return (
          <div
            className="h-[2px] w-full bg-[var(--border-subtle)] overflow-hidden"
            aria-hidden="true"
          >
            <div
              className="h-full transition-[width] duration-300"
              style={{
                width: `${pct}%`,
                backgroundColor: timer?.isRunning ? "var(--accent)" : "var(--text-muted)",
              }}
            />
          </div>
        );
      })()}

      {/* Expanded Checklist: TODAY'S PLAN */}
      {expanded && (
        <section className="sn-widget-plan" aria-label="Today's Plan checklist">
          <div className="sn-widget-plan-title">Today&apos;s Plan</div>

          {scheduleItems.length === 0 &&
          oneOffItems.length === 0 &&
          topicGoalItems.length === 0 ? (
            <p className="text-[0.75rem] text-[var(--text-muted)] py-2">
              Nothing scheduled for today.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {scheduleItems.map((entry) => {
                const date = overview?.todayDate ?? "";
                return (
                  <li key={`w-sched-${entry.id}`} className="sn-widget-plan-row">
                    <button
                      type="button"
                      className="sn-widget-chk-btn"
                      aria-label={`Mark ${entry.title} ${entry.done ? "undone" : "done"}`}
                      aria-pressed={entry.done}
                      onClick={() => onToggleSchedule(entry.id, date, !entry.done)}
                    >
                      <span className="sn-chk-box" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-[0.8125rem] ${
                          entry.done
                            ? "line-through text-[var(--text-muted)]"
                            : "text-[var(--text-primary)]"
                        }`}
                      >
                        {entry.title}
                      </span>
                      <span className="block font-mono text-[0.6875rem] text-[var(--text-muted)] tabular-nums">
                        {entry.startTime}–{entry.endTime}
                      </span>
                    </div>
                  </li>
                );
              })}

              {oneOffItems.map((entry) => (
                <li key={`w-task-${entry.id}`} className="sn-widget-plan-row">
                  <button
                    type="button"
                    className="sn-widget-chk-btn"
                    aria-label={`Mark ${entry.title} ${entry.done ? "undone" : "done"}`}
                    aria-pressed={entry.done}
                    onClick={() => onToggleOneOff(entry.id, !entry.done)}
                  >
                    <span className="sn-chk-box" />
                  </button>
                  <span
                    className={`min-w-0 flex-1 truncate text-[0.8125rem] ${
                      entry.done
                        ? "line-through text-[var(--text-muted)]"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    {entry.title}
                  </span>
                </li>
              ))}

              {topicGoalItems.map((entry) => (
                <li key={`w-topic-${entry.topicId}`} className="sn-widget-plan-row">
                  <button
                    type="button"
                    className="sn-widget-chk-btn"
                    aria-label={`Mark ${entry.title} ${entry.done ? "undone" : "done"}`}
                    aria-pressed={entry.done}
                    onClick={() => onToggleTopic(entry.topicId, !entry.done)}
                  >
                    <span className="sn-chk-box" />
                  </button>
                  <span
                    className="sn-widget-swatch"
                    style={{ backgroundColor: entry.color || "var(--accent)" }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[0.8125rem] ${
                        entry.done
                          ? "line-through text-[var(--text-muted)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {entry.title}
                    </span>
                    <span className="block truncate text-[0.6875rem] text-[var(--text-muted)]">
                      {entry.roadmapName}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
