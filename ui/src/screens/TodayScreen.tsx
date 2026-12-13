import { useId, useMemo, useState, type FormEvent } from "react";
import {
  CURATED_SWATCHES,
  type NextUpScheduleItem,
  type NextUpTopicItem,
  type OverallStats,
  type QuoteOutput,
  type RoadmapSummary,
  type SettingsRecord,
  type TimerMode,
  type TimerSyncPayload,
  type TimetableIcsItem,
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
  onSkipBreak: () => void;
  onEnterFullscreen: () => void;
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
  onDeleteOneOff: (taskId: string, label: string) => void;
  onClearCompletedOneOffs: () => void;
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
  onSkipBreak,
  onEnterFullscreen,
  onConfigureSession,
  onFocusTopic,
  onToggleTopic,
  onToggleOneOff,
  onToggleSchedule,
  onCreateOneOff,
  onDeleteOneOff,
  onClearCompletedOneOffs,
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

  const [planFilter, setPlanFilter] = useState<"all" | "classes" | "tasks" | "goals">("all");
  const [showCompletedTasks, setShowCompletedTasks] = useState(false);

  const scheduleItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem | TimetableIcsItem =>
          e.itemType === "ics" ||
          (e.itemType === "schedule" && (e.kind === "class" || e.kind === "event")),
      ),
    [overview?.nextUp],
  );
  const taskScheduleItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem =>
          e.itemType === "schedule" &&
          (e.kind === "task" || e.kind === "work" || e.kind === "study"),
      ),
    [overview?.nextUp],
  );
  const oneOffItems = useMemo(
    () => (overview?.nextUp ?? []).filter((e) => e.itemType === "oneOff"),
    [overview?.nextUp],
  );
  const activeTasks = useMemo(() => oneOffItems.filter((e) => !e.done), [oneOffItems]);
  const completedTasks = useMemo(() => oneOffItems.filter((e) => e.done), [oneOffItems]);
  const topicGoalItems = useMemo(
    () => (overview?.nextUp ?? []).filter((e) => e.itemType === "topic"),
    [overview?.nextUp],
  );

  return (
    <section className="sn-today-shell" aria-labelledby={headingId}>
      {overview?.isEmpty && (
        <div className="sn-empty-block mb-8">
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
        {/* LEFT COLUMN: UNBOXED FOCUS TIMER */}
        <div className="min-w-0">
          <div className="sn-eyebrow mb-2.5">{overview?.dateLabel ?? ""}</div>
          <h1 id={headingId} className="sn-today-greeting mb-2">
            Good {greetingPeriod}
            {displayName ? `, ${displayName}.` : "."}
          </h1>
          {quote && (
            <p className="sn-quote-line mb-7">
              &ldquo;{quote.text}&rdquo;{quote.author ? ` — ${quote.author}` : ""}
            </p>
          )}
          {!quote && <div className="mb-7" />}

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] mb-4">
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
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--muted)]">
              {timer?.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
              <span>{statusText}</span>
            </span>
          </div>

          {timer?.mode === "pomodoro" && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">
              <span>
                Cycle: {settings?.focusDurationMins ?? 25}m focus ·{" "}
                {settings?.breakDurationMins ?? 5}m break
                {timer.phase === "break" ? " (Break active)" : ""}
              </span>
              {timer.phase === "break" && (
                <button type="button" className="sn-btn-quiet" onClick={onSkipBreak}>
                  Skip break
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 mb-4">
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

            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="sn-btn" onClick={onEnterFullscreen}>
                Fullscreen
              </button>
            </div>
          </div>

            {timer && (timer.interruptions > 0 || timer.sessionFocusMs > 0) ? (
              <p className="mt-5 text-xs text-[var(--muted)] tabular">
                Interruptions: {timer.interruptions}
                {timer.sessionFocusMs > 0
                  ? ` · Accumulated focus: ${Math.floor(timer.sessionFocusMs / 60000)}m`
                  : ""}{" "}
                · Strict focus: {settings?.strictFocus ? "On" : "Off"} · Sessions under 60s are discarded on stop.
              </p>
            ) : (
              <p className="mt-5 text-xs text-[var(--muted)]">
                Strict focus: {settings?.strictFocus ? "On" : "Off"} · Sessions 60s or longer log automatically.
              </p>
            )}
          </div>

        {/* 1PX VERTICAL HAIRLINE */}
        <div className="sn-vertical-rule" aria-hidden="true" />

        {/* RIGHT COLUMN: TODAY'S PLAN */}
        <section className="sn-plan-rail" aria-label="Today's plan">
          <div className="sn-plan-header">
            <span>Today&apos;s Plan</span>
            <div className="sn-plan-filter" role="group" aria-label="Filter plan">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "classes", label: "Classes" },
                  { id: "tasks", label: "Tasks" },
                  { id: "goals", label: "Goals" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="sn-plan-filter-btn"
                  aria-pressed={planFilter === f.id}
                  onClick={() => setPlanFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Classes & Events */}
          {(planFilter === "all" || planFilter === "classes") && (
            <div className={scheduleItems.length === 0 ? "pb-3 mb-3 border-b border-[var(--border)]" : "sn-plan-section"}>
              {scheduleItems.length === 0 ? (
                <p className="text-[12px] text-[var(--muted)]">
                  No classes or events today.
                </p>
              ) : (
                <>
                  <div className="sn-plan-section-title">Classes &amp; Events</div>
                  <ul className="space-y-1.5">
                    {scheduleItems.map((entry) => {
                      if (entry.itemType === "ics") {
                        return (
                          <li key={`ics-${entry.id}`} className="sn-plan-row items-start">
                            <span
                              className="sn-event-square"
                              style={{ backgroundColor: entry.color }}
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium leading-snug text-[var(--ink)]">
                                {entry.title}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                                {entry.isAllDay ? "All day" : `${entry.startTime}–${entry.endTime}`}
                                {` · ${entry.sourceName}`}
                              </div>
                            </div>
                          </li>
                        );
                      }
                      const isCheckable = entry.kind === "task" || entry.kind === "study";
                      const date = overview?.todayDate ?? "";
                      return (
                        <li key={`sched-${entry.id}`} className="sn-plan-row items-start">
                          {isCheckable ? (
                            <button
                              type="button"
                              className="sn-chk-btn -mt-1.5"
                              aria-label={`Mark ${entry.title} done`}
                              aria-pressed={entry.done}
                              onClick={() =>
                                onToggleSchedule(entry.id, date, !entry.done, entry.title)
                              }
                            >
                              <span className="sn-chk-box" />
                            </button>
                          ) : (
                            <span
                              className="sn-event-square"
                              style={entry.color ? { backgroundColor: entry.color } : undefined}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-[13px] font-medium leading-snug ${
                                entry.done ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                              }`}
                            >
                              {entry.title}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                              {entry.startTime}–{entry.endTime}
                              {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}

          {/* Tasks */}
          {(planFilter === "all" || planFilter === "tasks") && (
            <div className="sn-plan-section">
              <div className="sn-plan-section-title">Tasks</div>
              {taskScheduleItems.length > 0 && (
                <ul className="space-y-1.5 mb-2">
                  {taskScheduleItems.map((entry) => {
                    if (entry.itemType !== "schedule") return null;
                    const date = overview?.todayDate ?? "";
                    return (
                      <li key={`sched-task-${entry.id}`} className="sn-plan-row items-start">
                        <button
                          type="button"
                          className="sn-chk-btn -mt-1.5"
                          aria-label={`Mark ${entry.title} done`}
                          aria-pressed={entry.done}
                          onClick={() =>
                            onToggleSchedule(entry.id, date, !entry.done, entry.title)
                          }
                        >
                          <span className="sn-chk-box" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[13px] font-medium leading-snug ${
                              entry.done ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                            }`}
                          >
                            {entry.title}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                            {entry.startTime}–{entry.endTime}
                            {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {taskScheduleItems.length === 0 && activeTasks.length === 0 && completedTasks.length === 0 ? (
                <p className="text-[12px] text-[var(--muted)] mb-1">
                  A blank slate for today.
                </p>
              ) : activeTasks.length === 0 && completedTasks.length === 0 ? null : activeTasks.length === 0 ? (
                <p className="text-[12px] text-[var(--muted)] mb-1">
                  All tasks completed.
                </p>
              ) : (
                <ul className="mb-1">
                  {activeTasks.map((entry) => (
                    <li key={`oneoff-${entry.id}`} className="sn-plan-row group">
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
                        <div className="text-[13px] text-[var(--ink)] leading-snug">
                          {entry.title}
                        </div>
                        {entry.time && (
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                            {entry.time}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                        aria-label={`Delete ${entry.title}`}
                        title="Delete task"
                        onClick={() => onDeleteOneOff(entry.id, entry.title)}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                          <line x1="6" y1="6" x2="18" y2="18" />
                          <line x1="18" y1="6" x2="6" y2="18" />
                        </svg>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <button
                type="button"
                className="flex min-h-[38px] w-full items-center text-left text-[12.5px] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                onClick={() => setShowAddTask((v) => !v)}
              >
                + Add a task
              </button>

              {showAddTask && (
                <form
                  onSubmit={(e) => void handleAddTaskSubmit(e)}
                  className="mt-2 border-t border-[var(--border)] pt-2.5"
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

              {completedTasks.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      className="flex items-center gap-1.5 text-[11.5px] font-mono text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer py-1"
                      aria-expanded={showCompletedTasks}
                      onClick={() => setShowCompletedTasks((v) => !v)}
                    >
                      <span>{showCompletedTasks ? "▾" : "▸"}</span>
                      <span>Completed ({completedTasks.length})</span>
                    </button>
                    <button
                      type="button"
                      className="text-[11px] font-mono text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer px-1.5 py-0.5 rounded-[var(--radius-sm)] transition-colors"
                      title="Delete all completed one-off tasks"
                      onClick={onClearCompletedOneOffs}
                    >
                      Clear
                    </button>
                  </div>

                  {showCompletedTasks && (
                    <ul className="mt-1">
                      {completedTasks.map((entry) => (
                        <li key={`oneoff-done-${entry.id}`} className="sn-plan-row group opacity-70">
                          <button
                            type="button"
                            className="sn-chk-btn"
                            aria-label={`Mark ${entry.title} incomplete`}
                            aria-pressed={entry.done}
                            onClick={() => onToggleOneOff(entry.id, !entry.done, entry.title)}
                          >
                            <span className="sn-chk-box" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] line-through text-[var(--muted)] leading-snug">
                              {entry.title}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                            aria-label={`Delete ${entry.title}`}
                            title="Delete task"
                            onClick={() => onDeleteOneOff(entry.id, entry.title)}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                              <line x1="6" y1="6" x2="18" y2="18" />
                              <line x1="18" y1="6" x2="6" y2="18" />
                            </svg>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Roadmap Goals */}
          {(planFilter === "all" || planFilter === "goals") && (
            <div className="sn-plan-section">
              <div className="sn-plan-section-title">Roadmap Goals</div>
              {topicGoalItems.length === 0 ? (
                <p className="text-[12px] text-[var(--muted)]">
                  No active roadmap topics queued.
                </p>
              ) : (
                <ul>
                  {topicGoalItems.map((entry) => (
                    <li key={`topic-${entry.topicId}`} className="sn-plan-row">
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
                        <div className="text-[13px] text-[var(--ink)] leading-snug">
                          {entry.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                          <span
                            className="sn-swatch-dot"
                            style={{ backgroundColor: entry.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {entry.roadmapName} · {entry.milestoneTitle}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="sn-btn-quiet shrink-0"
                        onClick={() => onFocusTopic(entry)}
                      >
                        Focus
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
