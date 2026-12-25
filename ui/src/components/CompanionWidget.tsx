import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api } from "../api";
import { ContrastThemeIcon } from "./Icons";
import { formatClock, formatClockTime, groupTopicsByRoadmap } from "../utils/format";
import { blockLateLabel, isTaskOverdue, useNowHhMm } from "../utils/lateness";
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
  timeFormat?: "12h" | "24h";
  timezone: string;
  error: string | null;
  onDismissError: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onStartOrPause: () => void;
  onStop: () => void;
  onToggleOneOff: (taskId: string, done: boolean) => void;
  onToggleSchedule: (scheduleId: string, date: string, done: boolean) => void;
  onToggleTopic: (topicId: string, done: boolean) => void;
  onSelectTopic?: (topic: NextUpTopicItem | null) => void;
}

export function CompanionWidget({
  timer,
  displaySecs,
  overview,
  roadmaps,
  timeFormat = "12h",
  timezone,
  error,
  onDismissError,
  theme,
  onToggleTheme,
  onStartOrPause,
  onStop,
  onToggleOneOff,
  onToggleSchedule,
  onToggleTopic,
  onSelectTopic,
}: CompanionWidgetProps) {
  const nowHhMm = useNowHhMm(timezone);
  const [expanded, setExpanded] = useState(false);
  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  const [expandedRm, setExpandedRm] = useState<string | null>(null);
  const topicMenuRef = useRef<HTMLDivElement | null>(null);

  const allTopics = useMemo(
    () => overview?.allAvailableTopics ?? overview?.availableTopics ?? [],
    [overview?.allAvailableTopics, overview?.availableTopics],
  );

  const groupedTopics = useMemo(
    () => groupTopicsByRoadmap(allTopics),
    [allTopics],
  );

  const linkedTopicMatch = timer?.topicId
    ? allTopics.find((t) => t.topicId === timer.topicId)
    : undefined;

  useEffect(() => {
    if (!topicMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (topicMenuRef.current && !topicMenuRef.current.contains(e.target as Node)) {
        setTopicMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTopicMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [topicMenuOpen]);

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
    <main className="sn-widget-shell relative" data-expanded={expanded ? "true" : "false"}>
      {/* Drawn over the header, because the compact widget has no free space. */}
      {error && (
        <div
          role="alert"
          className="absolute inset-x-0 top-0 z-10 flex items-start gap-1.5 border-b border-[var(--danger)] bg-[var(--surface)] px-3 py-1.5 text-[0.6875rem] leading-snug text-[var(--danger)]"
        >
          <span className="min-w-0 flex-1 line-clamp-2 break-words" title={error}>
            {error}
          </span>
          <button
            type="button"
            className="sn-widget-icon-btn shrink-0"
            aria-label="Dismiss error"
            onClick={onDismissError}
          >
            ×
          </button>
        </div>
      )}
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
            <ContrastThemeIcon size={13} />
          </button>

          <button
            type="button"
            className="sn-widget-icon-btn sn-widget-close"
            title="Close widget and return to StudyNexus"
            aria-label="Close widget and return to StudyNexus"
            onClick={() => void api.closeFloatWindow().catch(() => {})}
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
      <div className="sn-widget-topic relative" ref={topicMenuRef}>
        <span
          className="sn-widget-swatch"
          style={{
            backgroundColor: activeRoadmap?.color ?? "var(--border-strong)",
          }}
          aria-hidden="true"
        />
        {onSelectTopic ? (
          <>
            <button
              type="button"
              aria-label="Active focus topic"
              aria-haspopup="listbox"
              aria-expanded={topicMenuOpen}
              className="min-w-0 flex-1 flex items-center justify-between gap-1.5 bg-transparent text-left text-[0.8125rem] font-medium text-[var(--text-primary)] outline-none cursor-pointer"
              onClick={() => setTopicMenuOpen((v) => !v)}
            >
              <span className="truncate">
                {linkedTopicMatch
                  ? `${linkedTopicMatch.title} — ${linkedTopicMatch.roadmapName}`
                  : activeRoadmap
                    ? `${timer?.title || "Session"} — ${activeRoadmap.name}`
                    : "Personal study (unlinked)"}
              </span>
              <span className="text-[10px] text-[var(--text-muted)] shrink-0" aria-hidden="true">
                {topicMenuOpen ? "▴" : "▾"}
              </span>
            </button>
            {topicMenuOpen && (
              <div
                role="listbox"
                aria-label="Select focus topic"
                className="absolute left-2 right-2 top-full z-40 mt-1 max-h-52 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-lg p-1 space-y-0.5"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={!linkedTopicMatch && !activeRoadmap}
                  className={`w-full text-left px-2 py-1 rounded-[var(--radius-sm)] text-[0.75rem] truncate cursor-pointer ${
                    !linkedTopicMatch && !activeRoadmap
                      ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
                      : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                  }`}
                  onClick={() => {
                    onSelectTopic(null);
                    setTopicMenuOpen(false);
                  }}
                >
                  Personal study (unlinked)
                </button>
                {groupedTopics.map(([rmName, items]) => {
                  const isOpen = expandedRm === rmName;
                  return (
                    <div key={rmName} className="border-t border-[var(--border-subtle)] pt-0.5">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        className="w-full flex items-center justify-between gap-1.5 px-2 py-1 text-[10px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        onClick={() => setExpandedRm((prev) => (prev === rmName ? null : rmName))}
                      >
                        <span className="truncate">{rmName}</span>
                        <span className="flex items-center gap-1 shrink-0">
                          <span className="opacity-70">{items.length}</span>
                          <span>{isOpen ? "▾" : "▸"}</span>
                        </span>
                      </button>
                      {isOpen && (
                        <div className="space-y-0.5 pl-1.5 pb-0.5">
                          {items.map((t) => (
                            <button
                              key={t.topicId}
                              type="button"
                              role="option"
                              aria-selected={linkedTopicMatch?.topicId === t.topicId}
                              className={`w-full text-left px-2 py-1 rounded-[var(--radius-sm)] text-[0.75rem] truncate cursor-pointer ${
                                linkedTopicMatch?.topicId === t.topicId
                                  ? "bg-[var(--sidebar-active)] font-medium text-[var(--text-primary)]"
                                  : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                              }`}
                              onClick={() => {
                                onSelectTopic(t);
                                setTopicMenuOpen(false);
                              }}
                            >
                              {t.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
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
          {formatClock(displaySecs)}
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
            className="h-[2px] w-full shrink-0 bg-[var(--border-subtle)] overflow-hidden"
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
                const lateLabel = blockLateLabel(entry, overview?.todayDate ?? "", nowHhMm);
                return (
                  <li key={`w-sched-${entry.id}`} className="sn-widget-plan-row">
                    <button
                      type="button"
                      className="sn-widget-chk-btn"
                      aria-label={`Mark ${entry.title} ${entry.done ? "undone" : "done"}`}
                      aria-pressed={entry.done}
                      onClick={() => onToggleSchedule(entry.id, entry.date, !entry.done)}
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
                        {formatClockTime(entry.startTime, timeFormat)}–{formatClockTime(entry.endTime, timeFormat)}
                        {lateLabel && ` · ${lateLabel}`}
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
                  {isTaskOverdue(entry, overview?.todayDate ?? "", nowHhMm) && (
                    <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--danger)] shrink-0">
                      Overdue
                    </span>
                  )}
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
