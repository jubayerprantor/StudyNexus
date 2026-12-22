import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import {
  CURATED_SWATCHES,
  type NextUpOneOffItem,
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
import { useDelayedDelete } from "../utils/delayedDelete";
import {
  formatClock,
  formatClockTime,
  formatError,
  getCurrentHhMmInTz,
  groupTopicsByRoadmap,
} from "../utils/format";
import { SmartTimeInput } from "../components/SmartTimeInput";

const MODE_OPTIONS: { id: TimerMode; label: string }[] = [
  { id: "focus", label: "Focus" },
  { id: "pomodoro", label: "Pomodoro" },
  { id: "continuous", label: "Continuous" },
];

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
  onDiscardTimer: () => void;
  onUpdateDurations?: (focusMins: number, breakMins: number) => Promise<void>;
  showStreakProgress?: boolean;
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
  onCreateOneOff: (title: string, time?: string | null) => Promise<void>;
  onDeleteOneOff?: (taskId: string, label: string) => void;
  onClearCompletedOneOffs: () => void;
  onCreateFirstRoadmap: (input: {
    name: string;
    color: string;
    targetDays: number;
    topicsText: string;
  }) => Promise<void>;
  onDataChanged: () => Promise<void>;
  onNotify: (message: string, undo?: () => void | Promise<void>) => void;
  onError: (message: string) => void;
}

export function TodayScreen({
  settings,
  stats,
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
  onDiscardTimer,
  onUpdateDurations,
  showStreakProgress = true,
  onAddTime,
  onSkipBreak,
  onEnterFullscreen,
  onConfigureSession,
  onFocusTopic,
  onToggleTopic,
  onToggleOneOff,
  onToggleSchedule,
  onCreateOneOff,
  onClearCompletedOneOffs,
  onCreateFirstRoadmap,
  onDataChanged,
  onNotify,
  onError,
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
  const [newTaskTime, setNewTaskTime] = useState("");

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

  const availableTopics = overview?.allAvailableTopics ?? overview?.availableTopics ?? [];

  const groupedTopics = useMemo(
    () => groupTopicsByRoadmap(availableTopics),
    [availableTopics],
  );

  const activeRoadmap = timer?.roadmapId ? roadmapById.get(timer.roadmapId) : undefined;
  const linkedTopicMatch = timer?.topicId
    ? availableTopics.find((t) => t.topicId === timer.topicId)
    : undefined;

  const incrementMins = settings?.timerIncrementMins ?? 10;
  const timeFormat = settings?.timeFormat ?? "12h";
  const [nowHhMm, setNowHhMm] = useState(() =>
    getCurrentHhMmInTz(settings?.timezone ?? "UTC"),
  );
  const displayName = settings?.nickname?.trim() || settings?.name?.trim() || "";
  const greetingPeriod = overview?.greetingPeriod ?? "afternoon";
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [expandedGoalRm, setExpandedGoalRm] = useState<string | null>(null);
  const goalPickerRef = useRef<HTMLDivElement | null>(null);
  const [editingClock, setEditingClock] = useState(false);
  const [clockDraft, setClockDraft] = useState(() => String(settings?.focusDurationMins ?? 25));
  const clockCancelRef = useRef(false);
  const clockInputRef = useRef<HTMLInputElement | null>(null);

  const commitInlineClock = () => {
    if (clockCancelRef.current) {
      clockCancelRef.current = false;
      setEditingClock(false);
      return;
    }
    setEditingClock(false);
    const currentFocus = settings?.focusDurationMins ?? 25;
    const trimmed = clockDraft.trim();
    let parsed = currentFocus;
    const hm = /^(\d{1,2}):(\d{1,2})$/.exec(trimmed);
    if (hm) {
      parsed = Math.min(240, Math.max(1, Number(hm[1]) * 60 + Number(hm[2])));
    } else if (/^\d+$/.test(trimmed)) {
      parsed = Math.min(240, Math.max(1, Number(trimmed)));
    }
    if (parsed !== currentFocus && onUpdateDurations) {
      void onUpdateDurations(parsed, settings?.breakDurationMins ?? 5);
    }
  };

  useEffect(() => {
    setNowHhMm(getCurrentHhMmInTz(settings?.timezone ?? "UTC"));
    const id = window.setInterval(() => {
      setNowHhMm(getCurrentHhMmInTz(settings?.timezone ?? "UTC"));
    }, 60_000);
    return () => window.clearInterval(id);
  }, [settings?.timezone]);

  useEffect(() => {
    if (!goalPickerOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (goalPickerRef.current && !goalPickerRef.current.contains(e.target as Node)) {
        setGoalPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setGoalPickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [goalPickerOpen]);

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
    await onCreateOneOff(trimmed, newTaskTime.trim() || null);
    setNewTaskTitle("");
    setNewTaskTime("");
    setShowAddTask(false);
  };

  const [planFilter, setPlanFilter] = useState<"all" | "classes" | "tasks" | "goals">("all");
  const [showCompletedTasks, setShowCompletedTasks] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskTime, setEditTaskTime] = useState("");

  const { hiddenIds: hiddenTaskIds, scheduleDelete: scheduleTaskDelete } = useDelayedDelete(
    onNotify,
    onError,
  );

  const handleSaveTaskEdit = async (e: FormEvent, taskId: string) => {
    e.preventDefault();
    const trimmed = editTaskTitle.trim();
    if (!trimmed) return;
    try {
      await api.updateOneOffTask(taskId, {
        title: trimmed,
        time: editTaskTime.trim() ? editTaskTime.trim() : null,
      });
      setEditingTaskId(null);
      await onDataChanged();
      onNotify(`Updated "${trimmed}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveTaskTomorrow = async (taskId: string, label: string) => {
    try {
      await api.moveOneOffTaskToTomorrow(taskId);
      await onDataChanged();
      onNotify(`Moved "${label}" to tomorrow`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveAllUnfinishedTomorrow = async () => {
    try {
      const moved = await api.moveUnfinishedTasksToTomorrow();
      await onDataChanged();
      if (moved > 0) {
        onNotify(`Moved ${moved} unfinished task${moved === 1 ? "" : "s"} to tomorrow`);
      }
    } catch (err) {
      onError(formatError(err));
    }
  };

  const classItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem | TimetableIcsItem =>
          e.itemType === "ics" || (e.itemType === "schedule" && e.kind === "class"),
      ),
    [overview?.nextUp],
  );
  const eventItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem => e.itemType === "schedule" && e.kind === "event",
      ),
    [overview?.nextUp],
  );
  const scheduleItems = useMemo(
    () => [...classItems, ...eventItems],
    [classItems, eventItems],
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
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpOneOffItem => e.itemType === "oneOff" && !hiddenTaskIds.has(e.id),
      ),
    [overview?.nextUp, hiddenTaskIds],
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
                    max={730}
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
          className="sn-banner-warning mb-6 flex flex-wrap items-center justify-between gap-4 text-sm"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[var(--ink)]">
              Recovered{" "}
              {timer.mode === "pomodoro"
                ? "Pomodoro"
                : timer.mode === "continuous"
                  ? "Continuous"
                  : "Focus"}{" "}
              session
            </span>
            <span className="text-[var(--muted)]">·</span>
            <span className="font-mono text-xs text-[var(--muted)] tabular">
              {formatClock(displaySecs)}
            </span>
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
              className="sn-btn-quiet text-[var(--danger)]"
              onClick={() => setConfirmDiscard(true)}
            >
              Discard
            </button>
          )}
        </div>
      )}

      <div className="sn-today-grid">
        {/* LEFT COLUMN: UNBOXED FOCUS TIMER */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="sn-eyebrow">{overview?.dateLabel ?? ""}</div>
            {showStreakProgress && stats && (
              <span
                className="font-mono text-[11px] tabular-nums"
                style={{ color: stats.todayQualified ? "var(--swatch-5)" : "var(--text-muted)" }}
              >
                {stats.todayQualified
                  ? "Streak safe"
                  : `${Math.max(0, stats.minDailyMinutes - stats.todayMinutes)}m left for streak`}
              </span>
            )}
          </div>
          <h1 id={headingId} className="sn-today-greeting mb-2">
            Good {greetingPeriod}
            {displayName ? `, ${displayName}.` : "."}
          </h1>
          {quote && (() => {
            const isRtlQuote = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(quote.text);
            return (
              <p className="sn-quote-line mb-7">
                <span dir="auto">
                  {isRtlQuote ? `«${quote.text}»` : `“${quote.text}”`}
                </span>
                {quote.author && (
                  <span> — {quote.author}</span>
                )}
              </p>
            );
          })()}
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
            <div className="inline-flex flex-wrap items-center justify-end gap-3 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--muted)]">
              {timer?.mode === "pomodoro" && (
                <>
                  <span className="tracking-[0.06em] inline-flex items-center gap-1">
                    <span>{settings?.focusDurationMins ?? 25}m focus ·</span>
                    {timer.phase === "idle" && onUpdateDurations ? (
                      <button
                        type="button"
                        className="border-b border-dashed border-[var(--border-strong)] text-[var(--ink)] hover:text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer transition-colors"
                        title="Click to cycle break duration (5 / 10 / 15m)"
                        onClick={() => {
                          const cur = settings?.breakDurationMins ?? 5;
                          const cycle = [5, 10, 15];
                          const idx = cycle.indexOf(cur);
                          const next = cycle[(idx + 1) % cycle.length];
                          void onUpdateDurations(settings?.focusDurationMins ?? 25, next);
                        }}
                      >
                        {settings?.breakDurationMins ?? 5}m break
                      </button>
                    ) : (
                      <span>{settings?.breakDurationMins ?? 5}m break</span>
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="inline-flex items-center gap-1.5">
                {timer?.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
                <span>{statusText}</span>
              </span>
            </div>
          </div>

          {!editingTitle ? (
            <div className="flex flex-wrap items-center gap-2.5 mb-4">
              <label htmlFor={topicPickerId} className="visually-hidden">
                Link session to topic
              </label>
              <div className="relative flex items-center gap-2 min-w-0 max-w-md flex-1">
                {activeRoadmap && (
                  <span
                    className="sn-swatch-dot shrink-0"
                    style={{ backgroundColor: activeRoadmap.color }}
                    aria-hidden="true"
                  />
                )}
                <button
                  ref={(el) => {
                    goalPickerRef.current = el?.parentElement as HTMLDivElement | null;
                  }}
                  id={topicPickerId}
                  type="button"
                  aria-expanded={goalPickerOpen}
                  aria-haspopup="listbox"
                  className="sn-input flex items-center justify-between gap-2 text-left min-w-0 w-full"
                  onClick={() => setGoalPickerOpen((v) => !v)}
                >
                  <span className="truncate">
                    {linkedTopicMatch
                      ? `${linkedTopicMatch.roadmapName} · ${linkedTopicMatch.title}`
                      : activeRoadmap
                        ? `${activeRoadmap.name} · ${timer?.title || "Session"}`
                        : "Personal study (unlinked)"}
                  </span>
                  <span className="text-[11px] text-[var(--muted)] shrink-0" aria-hidden="true">
                    {goalPickerOpen ? "▴" : "▾"}
                  </span>
                </button>

                {goalPickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Link session to roadmap topic"
                    className="absolute left-0 top-full z-30 mt-1.5 w-full max-h-64 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-lg p-1.5 space-y-1"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={!linkedTopicMatch && !activeRoadmap}
                      className={`w-full text-left px-2.5 py-1.5 rounded-[var(--radius-sm)] text-[0.8125rem] truncate cursor-pointer ${
                        !linkedTopicMatch && !activeRoadmap
                          ? "bg-[var(--sidebar-active)] font-medium text-[var(--ink)]"
                          : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                      }`}
                      onClick={() => {
                        handleTopicSelection("");
                        setGoalPickerOpen(false);
                      }}
                    >
                      Personal study (unlinked)
                    </button>
                    {groupedTopics.map(([rmName, items]) => {
                      const isExpanded = expandedGoalRm === rmName;
                      return (
                        <div key={rmName} className="border-t border-[var(--border-subtle)] pt-1">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1 text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                            onClick={() =>
                              setExpandedGoalRm((prev) => (prev === rmName ? null : rmName))
                            }
                          >
                            <span className="truncate">{rmName}</span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <span className="opacity-70">{items.length}</span>
                              <span>{isExpanded ? "▾" : "▸"}</span>
                            </span>
                          </button>
                          {isExpanded && (
                            <div className="space-y-0.5 pl-2 pb-1">
                              {items.map((topic) => (
                                <button
                                  key={topic.topicId}
                                  type="button"
                                  role="option"
                                  aria-selected={linkedTopicMatch?.topicId === topic.topicId}
                                  className={`w-full text-left px-2.5 py-1 rounded-[var(--radius-sm)] text-[0.8125rem] truncate cursor-pointer ${
                                    linkedTopicMatch?.topicId === topic.topicId
                                      ? "bg-[var(--sidebar-active)] font-medium text-[var(--ink)]"
                                      : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                                  }`}
                                  onClick={() => {
                                    handleTopicSelection(topic.topicId);
                                    setGoalPickerOpen(false);
                                  }}
                                >
                                  {topic.title}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="sn-btn-quiet"
                onClick={() => {
                  setTitleDraft(timer?.title ?? "Personal study session");
                  setTitleError(null);
                  setEditingTitle(true);
                }}
              >
                Rename
              </button>
            </div>
          ) : (
            <form
              className="mb-4 flex flex-col gap-1.5 max-w-md"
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
              <div className="flex items-center gap-2">
                <label htmlFor={titleInputId} className="visually-hidden">
                  Session title
                </label>
                <input
                  id={titleInputId}
                  type="text"
                  autoFocus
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
                <button type="submit" className="sn-btn sn-btn-primary shrink-0">
                  Save
                </button>
                <button
                  type="button"
                  className="sn-btn shrink-0"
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

          {timer && timer.phase === "idle" && timer.mode !== "continuous" && onUpdateDurations ? (
            editingClock ? (
              <div className="sn-timer-digits tabular inline-flex items-baseline">
                <input
                  ref={clockInputRef}
                  type="text"
                  inputMode="text"
                  maxLength={5}
                  aria-label="Timer duration in minutes"
                  className="w-[3.1ch] bg-transparent border-0 border-b-2 border-[var(--accent)] text-[var(--accent)] font-inherit leading-none text-center outline-none p-0 m-0"
                  value={clockDraft}
                  onChange={(e) => setClockDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitInlineClock();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      clockCancelRef.current = true;
                      setEditingClock(false);
                    }
                  }}
                  onBlur={commitInlineClock}
                />
                <span className="text-[var(--muted)]">:00</span>
              </div>
            ) : (
              <button
                type="button"
                className="sn-timer-digits tabular text-left cursor-pointer hover:opacity-80 transition-opacity"
                data-running="false"
                title="Click to edit minutes (e.g. 25, 90, or 1:30)"
                onClick={() => {
                  clockCancelRef.current = false;
                  setClockDraft(String(settings?.focusDurationMins ?? 25));
                  setEditingClock(true);
                  window.setTimeout(() => {
                    clockInputRef.current?.focus();
                    clockInputRef.current?.select();
                  }, 0);
                }}
              >
                {formatClock(displaySecs)}
              </button>
            )
          ) : (
            <div
              className="sn-timer-digits tabular"
              data-running={timer?.isRunning ? "true" : "false"}
            >
              {formatClock(displaySecs)}
            </div>
          )}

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

            {timer?.mode === "pomodoro" && timer.phase === "break" && (
              <button type="button" className="sn-btn" onClick={onSkipBreak}>
                Skip break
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
              confirmReset ? (() => {
                const elapsedFocusSecs =
                  timer.mode === "continuous"
                    ? displaySecs
                    : timer.phase === "focus"
                      ? Math.floor((timer.sessionFocusMs ?? 0) / 1000) +
                        Math.max(0, timer.phaseTargetSecs - displaySecs)
                      : Math.floor((timer.sessionFocusMs ?? 0) / 1000);
                if (elapsedFocusSecs >= 60) {
                  const mins = Math.max(1, Math.round(elapsedFocusSecs / 60));
                  return (
                    <div
                      role="alert"
                      className="inline-flex items-center gap-1.5"
                    >
                      <button
                        type="button"
                        className="sn-btn sn-btn-danger"
                        title={`Discard ${mins}m session without logging`}
                        onClick={() => {
                          setConfirmReset(false);
                          onDiscardTimer();
                        }}
                      >
                        Discard {mins}m
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        onClick={() => setConfirmReset(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  );
                }
                return (
                  <div className="inline-flex items-center gap-1.5">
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
                );
              })() : (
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
                · Strict focus: {settings?.strictFocus ? "On" : "Off"} · Sessions 60s or longer log automatically.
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
                <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
                  {classItems.length > 0 && (
                    <div>
                      <div className="sn-plan-section-title">Classes</div>
                      <ul className="space-y-1.5">
                        {classItems.map((entry) => {
                          if (entry.itemType === "ics") {
                            const isPast = !entry.isAllDay && nowHhMm > entry.endTime;
                            return (
                              <li key={`ics-${entry.id}`} className="sn-plan-row items-start">
                                <span
                                  className="sn-event-square"
                                  style={{ backgroundColor: entry.color }}
                                  aria-hidden="true"
                                />
                                <div className={`min-w-0 flex-1 ${isPast ? "opacity-55" : ""}`}>
                                  <div
                                    className={`text-[13px] font-medium leading-snug ${
                                      isPast ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                                    }`}
                                  >
                                    {entry.title}
                                  </div>
                                  <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                                    {entry.isAllDay
                                      ? "All day"
                                      : `${formatClockTime(entry.startTime, timeFormat)}–${formatClockTime(entry.endTime, timeFormat)}`}
                                    {` · ${entry.sourceName}`}
                                  </div>
                                </div>
                              </li>
                            );
                          }
                          const isPast = nowHhMm > entry.endTime;
                          return (
                            <li key={`sched-${entry.id}`} className="sn-plan-row items-start">
                              <span
                                className="sn-event-square"
                                style={entry.color ? { backgroundColor: entry.color } : undefined}
                                aria-hidden="true"
                              />
                              <div className={`min-w-0 flex-1 ${isPast ? "opacity-55" : ""}`}>
                                <div
                                  className={`text-[13px] font-medium leading-snug ${
                                    entry.done || isPast
                                      ? "line-through text-[var(--muted)]"
                                      : "text-[var(--ink)]"
                                  }`}
                                >
                                  {entry.title}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                                  {formatClockTime(entry.startTime, timeFormat)}–
                                  {formatClockTime(entry.endTime, timeFormat)}
                                  {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {eventItems.length > 0 && (
                    <div>
                      <div className="sn-plan-section-title">Events</div>
                      <ul className="space-y-1.5">
                        {eventItems.map((entry) => {
                          const isPast = nowHhMm > entry.endTime;
                          return (
                            <li key={`event-${entry.id}`} className="sn-plan-row items-start">
                              <span
                                className="sn-event-square"
                                style={entry.color ? { backgroundColor: entry.color } : undefined}
                                aria-hidden="true"
                              />
                              <div className={`min-w-0 flex-1 ${isPast ? "opacity-55" : ""}`}>
                                <div
                                  className={`text-[13px] font-medium leading-snug ${
                                    entry.done || isPast
                                      ? "line-through text-[var(--muted)]"
                                      : "text-[var(--ink)]"
                                  }`}
                                >
                                  {entry.title}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                                  {formatClockTime(entry.startTime, timeFormat)}–
                                  {formatClockTime(entry.endTime, timeFormat)}
                                  {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tasks */}
          {(planFilter === "all" || planFilter === "tasks") && (
            <div className="sn-plan-section">
              <div className="sn-plan-section-title flex items-center justify-between gap-2">
                <span>Tasks</span>
                {activeTasks.length > 0 && (
                  <button
                    type="button"
                    className="sn-btn-quiet text-[11px] font-normal normal-case tracking-normal"
                    onClick={() => void handleMoveAllUnfinishedTomorrow()}
                  >
                    Move unfinished to tomorrow
                  </button>
                )}
              </div>
              {taskScheduleItems.length > 0 && (
                <ul className="space-y-1.5 mb-2">
                  {taskScheduleItems.map((entry) => {
                    if (entry.itemType !== "schedule") return null;
                    const date = overview?.todayDate ?? "";
                    return (
                      <li key={`sched-task-${entry.id}`} className="sn-plan-row items-start">
                        <button
                          type="button"
                          role="checkbox"
                          className="sn-chk-btn -mt-1.5"
                          aria-label={`Mark ${entry.title} done`}
                          aria-checked={entry.done}
                          onClick={() =>
                            onToggleSchedule(entry.id, date, !entry.done, entry.title)
                          }
                        >
                          <span className="sn-chk-box" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span
                              className={`text-[13px] font-medium leading-snug ${
                                entry.done ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                              }`}
                            >
                              {entry.title}
                            </span>
                            {!entry.done && nowHhMm > entry.endTime && (
                              <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--muted)] shrink-0">
                                Past
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                            {formatClockTime(entry.startTime, timeFormat)}–
                            {formatClockTime(entry.endTime, timeFormat)}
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
                      {editingTaskId === entry.id ? (
                        <form
                          onSubmit={(e) => void handleSaveTaskEdit(e, entry.id)}
                          className="flex flex-1 flex-wrap items-center gap-2 py-1"
                        >
                          <input
                            type="text"
                            className="sn-input flex-1 min-w-[140px]"
                            value={editTaskTitle}
                            onChange={(e) => setEditTaskTitle(e.target.value)}
                            aria-label="Edit task title"
                            required
                          />
                          <SmartTimeInput
                            className="sn-input w-[112px] tabular-nums"
                            value={editTaskTime}
                            onChange={setEditTaskTime}
                            timeFormat={timeFormat}
                            allowEmpty
                            aria-label="Edit task time"
                          />
                          <button type="submit" className="sn-btn sn-btn-primary">
                            Save
                          </button>
                          <button
                            type="button"
                            className="sn-btn"
                            onClick={() => setEditingTaskId(null)}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            role="checkbox"
                            className="sn-chk-btn"
                            aria-label={`Mark ${entry.title} done`}
                            aria-checked={entry.done}
                            onClick={() => onToggleOneOff(entry.id, !entry.done, entry.title)}
                          >
                            <span className="sn-chk-box" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-[13px] text-[var(--ink)] leading-snug">
                                {entry.title}
                              </span>
                              {!entry.done && entry.time && nowHhMm > entry.time && (
                                <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--muted)] shrink-0">
                                  Past
                                </span>
                              )}
                            </div>
                            {entry.time && (
                              <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular">
                                {formatClockTime(entry.time, timeFormat)}
                              </div>
                            )}
                          </div>
                          <div className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              className="sn-btn-quiet text-[11px] px-1.5"
                              title="Edit task"
                              onClick={() => {
                                setEditingTaskId(entry.id);
                                setEditTaskTitle(entry.title);
                                setEditTaskTime(entry.time ?? "");
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="sn-btn-quiet text-[11px] px-1.5"
                              title="Move to tomorrow"
                              onClick={() => void handleMoveTaskTomorrow(entry.id, entry.title)}
                            >
                              Tomorrow
                            </button>
                            <button
                              type="button"
                              className="inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                              aria-label={`Delete ${entry.title}`}
                              title="Delete task"
                              onClick={() =>
                                scheduleTaskDelete(entry.id, entry.title, async () => {
                                  await api.deleteOneOffTask(entry.id);
                                  await onDataChanged();
                                })
                              }
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                                <line x1="6" y1="6" x2="18" y2="18" />
                                <line x1="18" y1="6" x2="6" y2="18" />
                              </svg>
                            </button>
                          </div>
                        </>
                      )}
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
                  <div className="flex flex-wrap gap-2">
                    <input
                      id={taskInputId}
                      type="text"
                      className="sn-input flex-1 min-w-[140px]"
                      placeholder="e.g., Review lecture slides"
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      required
                    />
                    <SmartTimeInput
                      className="sn-input w-[112px] tabular-nums"
                      aria-label="Optional reminder time"
                      value={newTaskTime}
                      onChange={setNewTaskTime}
                      timeFormat={timeFormat}
                      allowEmpty
                    />
                    <button type="submit" className="sn-btn sn-btn-primary">
                      Add
                    </button>
                  </div>
                  <p className="mt-1 text-[10.5px] text-[var(--muted)]">
                    Time tip: shorthand like <code className="font-mono">9</code>,{" "}
                    <code className="font-mono">930</code>, <code className="font-mono">1430</code>,
                    or <code className="font-mono">230p</code> converts automatically.
                  </p>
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
                            role="checkbox"
                            className="sn-chk-btn"
                            aria-label={`Mark ${entry.title} incomplete`}
                            aria-checked={entry.done}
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
                            onClick={() =>
                              scheduleTaskDelete(entry.id, entry.title, async () => {
                                await api.deleteOneOffTask(entry.id);
                                await onDataChanged();
                              })
                            }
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
                        role="checkbox"
                        className="sn-chk-btn"
                        aria-label={`Mark ${entry.title} done`}
                        aria-checked={entry.done}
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
