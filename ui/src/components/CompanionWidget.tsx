import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api } from "../api";
import { CheckButton } from "./CheckButton";
import { CloseIcon, ContrastThemeIcon, FullscreenIcon } from "./Icons";
import { WidgetGoals } from "./WidgetGoals";
import { formatClock, formatClockTime } from "../utils/format";
import {
  isChecklistRoutine,
  PERSONAL_SESSION_TITLE,
  timerStatusText,
} from "../utils/sessions";
import { useClearedRoutines } from "../utils/clearedRoutines";
import { formatDay } from "../utils/repeat";
import { blockLateLabel, isTaskOverdue, useNowHhMm } from "../utils/lateness";
import type {
  NextUpOneOffItem,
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
  /** Puts a topic on the timer and starts it, as on Home. */
  onFocusTopic: (topic: NextUpTopicItem) => void;
  /** Names the next session, which is not about a roadmap topic. */
  onNamePersonal: (title: string) => void;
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
  onFocusTopic,
  onNamePersonal,
}: CompanionWidgetProps) {
  const nowHhMm = useNowHhMm(timezone);
  const [expanded, setExpanded] = useState(false);
  const [searchRequests, setSearchRequests] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);

  const canChoose = timer?.phase === "idle";
  const sessionTitle = timer?.title || PERSONAL_SESSION_TITLE;
  const isPersonal = !timer?.topicId && !timer?.roadmapId && sessionTitle === PERSONAL_SESSION_TITLE;

  // After the checklist has opened, which is when the search exists.
  useEffect(() => {
    if (searchRequests > 0) searchRef.current?.focus();
  }, [searchRequests]);

  const activeRoadmap = useMemo(
    () => (timer?.roadmapId ? roadmaps.find((r) => r.id === timer.roadmapId) : undefined),
    [roadmaps, timer?.roadmapId],
  );

  const isCleared = useClearedRoutines(overview);
  const scheduleItems = useMemo(
    () => (overview?.nextUp ?? []).filter(isChecklistRoutine).filter((e) => !isCleared(e)),
    [isCleared, overview?.nextUp],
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


  const handleDragMouseDown = (e: MouseEvent<HTMLElement>) => {
    if (e.buttons !== 1) return;
    if ((e.target as HTMLElement).closest("button, input, a")) return;
    void getCurrentWindow().startDragging().catch(() => {});
  };

  const showPlan = (next: boolean) => {
    setExpanded(next);
    void api.setFloatExpanded(next).catch(() => {});
  };

  const handleOpenSearch = () => {
    if (!expanded) showPlan(true);
    setSearchRequests((n) => n + 1);
  };

  // The button that was pressed is gone afterwards, so these move on to Start.
  const focusTopic = (topic: NextUpTopicItem) => {
    onFocusTopic(topic);
    startRef.current?.focus();
  };
  const namePersonal = (title: string) => {
    onNamePersonal(title);
    startRef.current?.focus();
  };

  return (
    <main className="sn-widget-shell relative" data-expanded={expanded ? "true" : "false"}>
      {/* Drawn over the header, because the compact widget has no free space. */}
      {error && (
        <div
          role="alert"
          className="absolute inset-x-0 top-0 z-10 flex items-start gap-1.5 border-b border-[var(--danger)] bg-[var(--surface)] px-3 py-1.5 text-[0.75rem] leading-snug text-[var(--danger)]"
        >
          <span className="min-w-0 flex-1 line-clamp-2 break-words" data-tip={error}>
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
            className="text-[0.75rem]"
            style={{
              color: timer?.isRunning ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            {timerStatusText(timer)}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            className="sn-widget-icon-btn"
            data-tip="Fullscreen timer"
            aria-label="Fullscreen timer"
            onClick={() => void api.requestFullscreen().catch(() => {})}
          >
            <FullscreenIcon />
          </button>

          <button
            type="button"
            className="sn-widget-icon-btn"
            aria-expanded={expanded}
            data-tip={expanded ? "Collapse Today's Plan" : "Expand Today's Plan"}
            aria-label={expanded ? "Collapse Today's Plan" : "Expand Today's Plan"}
            onClick={() => showPlan(!expanded)}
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
              <span className="text-[0.75rem] tabular-nums leading-none">
                {remainingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="sn-widget-icon-btn"
            data-tip={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            onClick={onToggleTheme}
          >
            <ContrastThemeIcon size={13} />
          </button>

          <button
            type="button"
            className="sn-widget-icon-btn sn-widget-close"
            data-tip="Close widget and return to StudyNexus"
            aria-label="Close widget and return to StudyNexus"
            onClick={() => void api.closeFloatWindow().catch(() => {})}
          >
            <CloseIcon />
          </button>
        </div>
      </header>

      {/* What the session is about */}
      <div className="sn-widget-topic">
        <span
          className="sn-widget-swatch"
          style={{
            backgroundColor: activeRoadmap?.color ?? "var(--border-strong)",
          }}
          aria-hidden="true"
        />
        <button
          type="button"
          className="sn-widget-studying"
          data-tip={canChoose ? "Search for a topic" : undefined}
          disabled={!canChoose}
          onClick={handleOpenSearch}
        >
          <span className="text-[var(--text-muted)]">Studying: </span>
          <span className="font-medium" dir="auto">
            {sessionTitle}
          </span>
        </button>
        {canChoose && !isPersonal && (
          <button
            type="button"
            className="sn-widget-icon-btn"
            data-tip="Switch to personal study"
            aria-label="Switch to personal study"
            onClick={() => namePersonal(PERSONAL_SESSION_TITLE)}
          >
            <CloseIcon />
          </button>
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
            ref={startRef}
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
          {scheduleItems.length + oneOffItems.length > 0 && (
            <>
              <div className="sn-widget-plan-title">Tasks</div>
              <ul className="mb-2 divide-y divide-[var(--border-subtle)]">
              {scheduleItems.map((entry) => {
                const lateLabel = blockLateLabel(entry, overview?.todayDate ?? "", nowHhMm);
                return (
                  <li key={`w-sched-${entry.id}`} className="sn-widget-plan-row">
                    <CheckButton
                    className="sn-widget-chk-btn"
                    title={entry.title}
                    checked={entry.done}
                    onToggle={(done) => onToggleSchedule(entry.id, entry.date, done)}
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
                      <span className="block text-[0.75rem] text-[var(--text-muted)] tabular-nums">
                        {entry.date !== overview?.todayDate && `${formatDay(entry.date)} · `}
                        {formatClockTime(entry.startTime, timeFormat)}–{formatClockTime(entry.endTime, timeFormat)}
                        {lateLabel && (
                          <>
                            {" · "}
                            <span
                              className={lateLabel === "Overdue" ? "text-[var(--danger)]" : undefined}
                            >
                              {lateLabel}
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}

              {oneOffItems.map((entry) => (
                <li key={`w-task-${entry.id}`} className="sn-widget-plan-row">
                  <CheckButton
                    className="sn-widget-chk-btn"
                    title={entry.title}
                    checked={entry.done}
                    onToggle={(done) => onToggleOneOff(entry.id, done)}
                  />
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
                    <span className="text-[0.75rem] text-[var(--danger)] shrink-0">
                      Overdue
                    </span>
                  )}
                </li>
              ))}
              </ul>
            </>
          )}
          <WidgetGoals
            goals={topicGoalItems}
            topics={overview?.allAvailableTopics ?? overview?.availableTopics ?? []}
            activeTopicId={timer?.topicId ?? null}
            canChoose={canChoose}
            searchRef={searchRef}
            onToggle={onToggleTopic}
            onChoose={focusTopic}
            onNamePersonal={namePersonal}
          />
        </section>
      )}
    </main>
  );
}
