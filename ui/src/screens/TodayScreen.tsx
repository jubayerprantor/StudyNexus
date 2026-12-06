import { useId, useMemo, useState, type FormEvent } from "react";
import {
  CURATED_SWATCHES,
  type NextUpTopicItem,
  type OverallStats,
  type QuoteOutput,
  type RoadmapSummary,
  type SettingsRecord,
  type TimerMode,
  type TimerSyncPayload,
  type TodayOverview,
} from "../types";

const MODE_OPTIONS: { id: TimerMode; label: string }[] = [
  { id: "focus", label: "Focus" },
  { id: "pomodoro", label: "Pomodoro" },
  { id: "continuous", label: "Continuous" },
];

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatHours(minutes: number): string {
  return (minutes / 60).toFixed(1);
}

function formatGoalLabel(minutes: number): string {
  if (minutes % 60 === 0) {
    const hrs = minutes / 60;
    return `${hrs} ${hrs === 1 ? "hr" : "hrs"}`;
  }
  if (minutes > 60) {
    return `${(minutes / 60).toFixed(1)} hrs`;
  }
  return `${minutes} min`;
}

interface TodayScreenProps {
  settings: SettingsRecord | null;
  stats: OverallStats | null;
  overview: TodayOverview | null;
  quote: QuoteOutput | null;
  roadmaps: RoadmapSummary[];
  timer: TimerSyncPayload | null;
  displaySecs: number;
  onSetMode: (mode: TimerMode) => void;
  onStartTimer: () => void;
  onPauseTimer: () => void;
  onStopTimer: () => void;
  onResetTimer: () => void;
  onAddTime: (minutes: number) => void;
  onOpenFloat: () => void;
  onConfigureSession: (input: {
    title?: string;
    roadmapId?: string | null;
    topicId?: string | null;
  }) => void;
  onFocusTopic: (topic: NextUpTopicItem) => void;
  onToggleTopic: (topicId: string, done: boolean, label: string) => void;
  onToggleOneOff: (taskId: string, done: boolean, label: string) => void;
  onToggleSchedule: (scheduleId: string, date: string, done: boolean, label: string) => void;
  onCreateOneOff: (title: string) => Promise<void>;
  onCreateFirstRoadmap: (input: {
    name: string;
    color: string;
    targetDays: number;
    topicsText: string;
  }) => Promise<void>;
}

export function TodayScreen({
  settings,
  overview,
  quote,
  roadmaps,
  timer,
  displaySecs,
  onSetMode,
  onStartTimer,
  onPauseTimer,
  onStopTimer,
  onResetTimer,
  onAddTime,
  onOpenFloat,
  onConfigureSession,
  onFocusTopic,
  onToggleTopic,
  onToggleOneOff,
  onToggleSchedule,
  onCreateOneOff,
  onCreateFirstRoadmap,
}: TodayScreenProps) {
  const [showCreateRm, setShowCreateRm] = useState(false);
  const [newRmName, setNewRmName] = useState("");
  const [newRmDays, setNewRmDays] = useState(45);
  const [newRmColor, setNewRmColor] = useState<string>(CURATED_SWATCHES[0].hex);
  const [newRmTopics, setNewRmTopics] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [showAddTask, setShowAddTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");

  const headingId = useId();
  const rmNameId = useId();
  const rmDaysId = useId();
  const rmTopicsId = useId();
  const titleInputId = useId();
  const topicPickerId = useId();
  const taskInputId = useId();

  const roadmapById = useMemo(
    () => new Map(roadmaps.map((r) => [r.id, r])),
    [roadmaps],
  );

  const availableTopics = overview?.availableTopics ?? [];

  const groupedTopics = useMemo(() => {
    const groups = new Map<string, NextUpTopicItem[]>();
    for (const topic of availableTopics) {
      const list = groups.get(topic.roadmapName) ?? [];
      list.push(topic);
      groups.set(topic.roadmapName, list);
    }
    return Array.from(groups.entries());
  }, [availableTopics]);

  const activeRoadmap = timer?.roadmapId ? roadmapById.get(timer.roadmapId) : undefined;
  const linkedTopicMatch = timer?.topicId
    ? availableTopics.find((t) => t.topicId === timer.topicId)
    : undefined;

  const incrementMins = settings?.timerIncrementMins ?? 10;
  const displayName = settings?.nickname?.trim() || settings?.name?.trim() || "";
  const greetingPeriod = overview?.greetingPeriod ?? "afternoon";

  const statusText = !timer
    ? "Loading"
    : timer.recovered
      ? "Recovered (paused)"
      : timer.phase === "idle"
        ? "Ready"
        : timer.isRunning
          ? timer.phase === "break"
            ? "Break running"
            : "Focusing"
          : `${timer.phase === "break" ? "Break" : "Focus"} paused`;

  const handleTopicSelection = (selectedTopicId: string) => {
    if (!selectedTopicId) {
      onConfigureSession({
        roadmapId: null,
        topicId: null,
        title: "Personal study session",
      });
      return;
    }
    const match = availableTopics.find((t) => t.topicId === selectedTopicId);
    if (match) {
      onConfigureSession({
        roadmapId: match.roadmapId,
        topicId: match.topicId,
        title: match.title,
      });
    }
  };

  const handleCreateRmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newRmName.trim();
    if (!trimmed) return;
    await onCreateFirstRoadmap({
      name: trimmed,
      color: newRmColor,
      targetDays: Math.max(7, newRmDays || 45),
      topicsText: newRmTopics,
    });
    setNewRmName("");
    setNewRmTopics("");
    setShowCreateRm(false);
  };

  const handleAddTaskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed) return;
    await onCreateOneOff(trimmed);
    setNewTaskTitle("");
    setShowAddTask(false);
  };

  // Week bar scale: fit daily goal at ~83% height unless a day exceeds 1.2x goal.
  const dailyGoalMins = overview?.dailyGoalMinutes ?? settings?.dailyGoalMinutes ?? 60;
  const maxDayMins = Math.max(
    ...(overview?.weekDays.map((d) => d.totalMinutes) ?? [0]),
    0,
  );
  const scaleMaxMins = Math.max(dailyGoalMins * 1.2, maxDayMins, 60);
  const goalBottomPx =
    dailyGoalMins > 0 ? Math.min(92, Math.round((dailyGoalMins / scaleMaxMins) * 96)) : null;

  return (
    <section aria-labelledby={headingId}>
      <header className="sn-today-header">
        <div>
          <h1 id={headingId} className="sn-today-greeting page-greeting">
            Good {greetingPeriod}
            {displayName ? (
              <>
                , <em>{displayName}.</em>
              </>
            ) : (
              "."
            )}
          </h1>
          {quote && (
            <p className="sn-quote-line">
              &ldquo;{quote.text}&rdquo;{quote.author ? ` — ${quote.author}` : ""}
            </p>
          )}
        </div>
        <span className="section-lbl">{overview?.dateLabel ?? ""}</span>
      </header>

      {overview?.isEmpty && (
        <div className="sn-empty-block">
          <h2 className="mb-1.5 text-base font-semibold">
            Ready for your first study session.
          </h2>
          <p className="mb-4 max-w-xl text-sm text-[var(--muted)]">
            Start a personal timer below, or create a roadmap to track milestones,
            topics, and weekly study time.
          </p>

          {!showCreateRm ? (
            <button
              type="button"
              className="sn-btn sn-btn-primary"
              onClick={() => setShowCreateRm(true)}
            >
              Create first roadmap
            </button>
          ) : (
            <form
              onSubmit={(e) => void handleCreateRmSubmit(e)}
              className="mt-4 space-y-4 border-t border-[var(--border)] pt-4"
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_140px]">
                <div>
                  <label htmlFor={rmNameId} className="section-lbl mb-1.5 block">
                    Roadmap name
                  </label>
                  <input
                    id={rmNameId}
                    type="text"
                    className="sn-input"
                    placeholder="e.g., Rust Systems"
                    value={newRmName}
                    onChange={(e) => setNewRmName(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor={rmDaysId} className="section-lbl mb-1.5 block">
                    Target days
                  </label>
                  <input
                    id={rmDaysId}
                    type="number"
                    min={1}
                    max={365}
                    className="sn-input tabular"
                    value={newRmDays}
                    onChange={(e) => setNewRmDays(Number(e.target.value))}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={rmTopicsId} className="section-lbl mb-1.5 block">
                  Initial topics (optional, comma-separated)
                </label>
                <input
                  id={rmTopicsId}
                  type="text"
                  className="sn-input"
                  placeholder="Ownership, Lifetimes, Async traits"
                  value={newRmTopics}
                  onChange={(e) => setNewRmTopics(e.target.value)}
                />
              </div>

              <div>
                <div className="section-lbl mb-2">Color swatch</div>
                <div className="flex flex-wrap gap-2">
                  {CURATED_SWATCHES.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      className="sn-btn"
                      aria-pressed={newRmColor === sw.hex}
                      style={{
                        borderColor:
                          newRmColor === sw.hex ? "var(--ink)" : "var(--border)",
                        backgroundColor:
                          newRmColor === sw.hex ? "var(--bg-active)" : "var(--bg)",
                      }}
                      onClick={() => setNewRmColor(sw.hex)}
                    >
                      <span
                        className="sn-swatch-dot"
                        style={{ backgroundColor: sw.hex }}
                        aria-hidden="true"
                      />
                      <span>{sw.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="submit" className="sn-btn sn-btn-primary">
                  Create roadmap
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => setShowCreateRm(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {timer?.recovered && (
        <div
          role="status"
          className="sn-banner-warning mb-6 flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <strong>Session recovered from checkpoint:</strong>{" "}
            <span className="tabular">{formatClock(displaySecs)}</span> ({timer.mode} /{" "}
            {timer.phase}). Resume or Stop &amp; Log.
          </div>
          {confirmDiscard ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="sn-btn sn-btn-danger"
                onClick={() => {
                  setConfirmDiscard(false);
                  onResetTimer();
                }}
              >
                Confirm discard
              </button>
              <button
                type="button"
                className="sn-btn"
                onClick={() => setConfirmDiscard(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="sn-btn sn-btn-danger"
              onClick={() => setConfirmDiscard(true)}
            >
              Discard recovered
            </button>
          )}
        </div>
      )}

      <div className="sn-today-grid">
        {/* LEFT COLUMN: TIMER + THIS WEEK */}
        <div className="min-w-0 space-y-6">
          <div
            className="sn-card sn-timer-card p-6"
            data-running={timer?.isRunning ? "true" : "false"}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)]">
            <div role="tablist" aria-label="Timer mode" className="sn-mode-bar border-b-0">
              {MODE_OPTIONS.map((opt) => {
                const selected = timer?.mode === opt.id;
                const locked = Boolean(timer && timer.phase !== "idle");
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    disabled={locked && !selected}
                    className="sn-mode-tab"
                    onClick={() => onSetMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
              {timer?.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
              <span>{statusText}</span>
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label htmlFor={topicPickerId} className="visually-hidden">
              Link session to topic
            </label>
            <div className="flex items-center gap-2 min-w-0 max-w-md flex-1">
              {activeRoadmap && (
                <span
                  className="sn-swatch-dot shrink-0"
                  style={{ backgroundColor: activeRoadmap.color }}
                  aria-hidden="true"
                />
              )}
              <select
                id={topicPickerId}
                className="sn-input"
                value={linkedTopicMatch?.topicId ?? ""}
                onChange={(e) => handleTopicSelection(e.target.value)}
              >
                <option value="">
                  {activeRoadmap && !linkedTopicMatch
                    ? `${activeRoadmap.name} · ${timer?.title || "Session"}`
                    : "Personal study (unlinked)"}
                </option>
                {groupedTopics.map(([rmName, items]) => (
                  <optgroup key={rmName} label={rmName}>
                    {items.map((topic) => (
                      <option key={topic.topicId} value={topic.topicId}>
                        {topic.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="sn-btn-quiet"
              onClick={() => {
                setTitleDraft(timer?.title ?? "Personal study session");
                setTitleError(null);
                setEditingTitle((v) => !v);
              }}
            >
              {editingTitle ? "Close" : "Rename"}
            </button>
          </div>

          {editingTitle && (
            <form
              className="mt-2 flex flex-col gap-2 max-w-md"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = titleDraft.trim();
                if (!trimmed) {
                  setTitleError("Enter a session title.");
                  return;
                }
                setTitleError(null);
                if (trimmed !== timer?.title) {
                  onConfigureSession({ title: trimmed });
                }
                setEditingTitle(false);
              }}
            >
              <div className="flex flex-wrap gap-2">
                <label htmlFor={titleInputId} className="visually-hidden">
                  Session title
                </label>
                <input
                  id={titleInputId}
                  type="text"
                  className="sn-input flex-1 min-w-[180px]"
                  value={titleDraft}
                  onChange={(e) => {
                    setTitleDraft(e.target.value);
                    setTitleError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setTitleDraft(timer?.title ?? "Personal study session");
                      setTitleError(null);
                      setEditingTitle(false);
                    }
                  }}
                />
                <button type="submit" className="sn-btn sn-btn-primary">
                  Save
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => {
                    setTitleDraft(timer?.title ?? "Personal study session");
                    setTitleError(null);
                    setEditingTitle(false);
                  }}
                >
                  Cancel
                </button>
              </div>
              {titleError && (
                <p role="alert" className="text-xs text-[var(--danger)]">
                  {titleError}
                </p>
              )}
            </form>
          )}

          <div
            className="sn-timer-digits tabular"
            data-running={timer?.isRunning ? "true" : "false"}
          >
            {formatClock(displaySecs)}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {timer?.isRunning ? (
              <button
                type="button"
                className="sn-btn sn-btn-running"
                onClick={onPauseTimer}
              >
                Pause
              </button>
            ) : (
              <button
                type="button"
                className="sn-btn sn-btn-primary"
                onClick={onStartTimer}
              >
                {timer?.phase === "idle" ? "Start session" : "Resume"}
              </button>
            )}

            {timer && timer.phase !== "idle" && (
              <button type="button" className="sn-btn" onClick={onStopTimer}>
                Stop &amp; Log
              </button>
            )}

            {timer?.mode !== "continuous" && (
              <button
                type="button"
                className="sn-btn tabular"
                disabled={!timer}
                onClick={() => onAddTime(incrementMins)}
              >
                +{incrementMins} min
              </button>
            )}

            {timer && timer.phase !== "idle" && (
              confirmReset ? (
                <div className="inline-flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="sn-btn sn-btn-danger"
                    onClick={() => {
                      setConfirmReset(false);
                      onResetTimer();
                    }}
                  >
                    Confirm reset
                  </button>
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="sn-btn sn-btn-danger"
                  onClick={() => setConfirmReset(true)}
                >
                  Reset
                </button>
              )
            )}

            <button type="button" className="sn-btn ml-auto" onClick={onOpenFloat}>
              Float window
            </button>
          </div>

          {timer && (timer.interruptions > 0 || timer.sessionFocusMs > 0) ? (
            <p className="mt-3 text-xs text-[var(--muted)] tabular">
              Interruptions: {timer.interruptions}
              {timer.sessionFocusMs > 0
                ? ` · Accumulated focus: ${Math.floor(timer.sessionFocusMs / 60000)}m`
                : ""}{" "}
              · Strict focus: {settings?.strictFocus ? "On" : "Off"} · Sessions under 60s are discarded on stop.
            </p>
          ) : (
            <p className="mt-3 text-xs text-[var(--muted)]">
              Strict focus: {settings?.strictFocus ? "On" : "Off"} · Sessions 60s or longer log automatically.
            </p>
          )}
          </div>

          {/* THIS WEEK STACKED BAR STRIP */}
          <div className="pt-6 border-t border-[var(--border)]">
            <div className="mb-4 flex items-baseline justify-between">
              <span className="section-lbl">This week</span>
              <span className="tabular text-[0.8125rem] text-[var(--muted)]">
                {formatHours(overview?.weekTotalMinutes ?? 0)} of{" "}
                {formatHours(dailyGoalMins * 7)} hrs
              </span>
            </div>

            <div className="sn-week-bars">
              {goalBottomPx !== null && (
                <div
                  className="sn-week-goal-line"
                  style={{ bottom: `${goalBottomPx}px` }}
                  aria-hidden="true"
                />
              )}
              {(overview?.weekDays ?? []).map((day) => (
                <div key={day.date} className="sn-week-col">
                  {day.segments.map((seg, idx) => {
                    const h = Math.max(4, Math.round((seg.minutes / scaleMaxMins) * 96));
                    return (
                      <i
                        key={`${day.date}-${seg.roadmapId ?? "personal"}-${idx}`}
                        className="sn-week-seg"
                        style={{
                          height: `${h}px`,
                          backgroundColor: seg.color ?? "var(--border-strong)",
                        }}
                        title={`${seg.roadmapName}: ${seg.minutes}m`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="sn-week-days">
              {(overview?.weekDays ?? []).map((day) => (
                <span
                  key={day.date}
                  className={day.isToday ? "font-semibold text-[var(--ink)]" : undefined}
                >
                  {day.weekdayLabel}
                </span>
              ))}
            </div>
            <ul className="visually-hidden" aria-label="Weekly study minutes by day">
              {(overview?.weekDays ?? []).map((day) => (
                <li key={`sr-${day.date}`}>
                  {day.weekdayLabel} ({day.date}): {day.totalMinutes} minutes
                </li>
              ))}
            </ul>

            <p className="mt-2.5 text-xs text-[var(--muted)]">
              {dailyGoalMins > 0
                ? `Dashed line is your daily goal, ${formatGoalLabel(dailyGoalMins)}.`
                : "Set a daily study goal in Settings to see a target line."}
            </p>
          </div>
        </div>

        {/* RIGHT COLUMN: NEXT UP */}
        <section className="sn-today-rail" aria-label="Next up">
          <div className="section-lbl mb-3">Next up</div>

          {!overview || overview.nextUp.length === 0 ? (
            <p className="border-t border-[var(--border)] py-4 text-sm text-[var(--muted)]">
              Nothing pending for today. Add a task below or start a session.
            </p>
          ) : (
            <ul>
              {overview.nextUp.map((entry) => {
                if (entry.itemType === "schedule") {
                  const isCheckable = entry.kind === "task" || entry.kind === "study";
                  const date = overview.todayDate;
                  return (
                    <li key={`sched-${entry.id}`} className="sn-nextup-row">
                      {isCheckable ? (
                        <button
                          type="button"
                          className="sn-chk-btn"
                          aria-label={`Mark ${entry.title} done`}
                          aria-pressed={entry.done}
                          onClick={() =>
                            onToggleSchedule(entry.id, date, !entry.done, entry.title)
                          }
                        >
                          <span className="sn-chk-box" />
                        </button>
                      ) : (
                        <span className="w-11 flex-none text-xs text-[var(--muted)] tabular">
                          {entry.startTime}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className={entry.done ? "line-through text-[var(--muted)]" : undefined}>
                          {entry.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                          {entry.color && (
                            <span
                              className="sn-swatch-dot"
                              style={{ backgroundColor: entry.color }}
                              aria-hidden="true"
                            />
                          )}
                          <span className="tabular">
                            {entry.startTime}–{entry.endTime}
                            {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                }

                if (entry.itemType === "oneOff") {
                  return (
                    <li key={`oneoff-${entry.id}`} className="sn-nextup-row">
                      <button
                        type="button"
                        className="sn-chk-btn"
                        aria-label={`Mark ${entry.title} done`}
                        aria-pressed={entry.done}
                        onClick={() => onToggleOneOff(entry.id, !entry.done, entry.title)}
                      >
                        <span className="sn-chk-box" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className={entry.done ? "line-through text-[var(--muted)]" : undefined}>
                          {entry.title}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--muted)] tabular">
                          {entry.time ? `${entry.time} · One-off task` : "One-off task"}
                        </div>
                      </div>
                    </li>
                  );
                }

                return (
                  <li key={`topic-${entry.topicId}`} className="sn-nextup-row">
                    <button
                      type="button"
                      className="sn-chk-btn"
                      aria-label={`Mark ${entry.title} done`}
                      aria-pressed={entry.done}
                      onClick={() => onToggleTopic(entry.topicId, !entry.done, entry.title)}
                    >
                      <span className="sn-chk-box" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div>{entry.title}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--muted)]">
                        <span
                          className="sn-swatch-dot"
                          style={{ backgroundColor: entry.color }}
                          aria-hidden="true"
                        />
                        <span>
                          {entry.roadmapName} · {entry.milestoneTitle}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sn-btn-quiet"
                      onClick={() => onFocusTopic(entry)}
                    >
                      Focus
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <button
            type="button"
            className="flex min-h-[48px] w-full items-center border-t border-[var(--border)] text-left text-sm text-[var(--muted)] hover:text-[var(--ink)]"
            onClick={() => setShowAddTask((v) => !v)}
          >
            + Add a task
          </button>

          {showAddTask && (
            <form
              onSubmit={(e) => void handleAddTaskSubmit(e)}
              className="border-t border-[var(--border)] pt-3"
            >
              <label htmlFor={taskInputId} className="section-lbl mb-1.5 block">
                New one-off task
              </label>
              <div className="flex gap-2">
                <input
                  id={taskInputId}
                  type="text"
                  className="sn-input"
                  placeholder="e.g., Review lecture slides"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  required
                />
                <button type="submit" className="sn-btn sn-btn-primary">
                  Add
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </section>
  );
}
