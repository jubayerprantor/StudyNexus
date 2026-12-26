import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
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
import type { PendingDeletes } from "../utils/delayedDelete";
import {
  clampFocusMinutes,
  formatClock,
  formatClockTime,
  formatError,
  parseClockMinutes,
} from "../utils/format";
import { blockLateLabel, isTaskOverdue, useNowHhMm } from "../utils/lateness";
import { clearRoutines, routineKey, useClearedRoutines } from "../utils/clearedRoutines";
import { formatDay } from "../utils/repeat";
import {
  isChecklistRoutine,
  PERSONAL_SESSION_TITLE,
  TIMER_MODES,
  timerStatusText,
} from "../utils/sessions";
import { movedTomorrow, type Notify } from "../utils/toasts";
import { useDurationStepper } from "../utils/useDurationStepper";
import { useTickedTopics } from "../utils/useTickedTopics";
import { AddTime } from "../components/AddTime";
import { CheckButton } from "../components/CheckButton";
import { ColorSwatches } from "../components/ColorSwatches";
import { ConfirmButton } from "../components/ConfirmButton";
import { CloseIcon } from "../components/Icons";
import { SmartTimeInput } from "../components/SmartTimeInput";
import { TopicPicker } from "../components/TopicPicker";

interface TodayScreenProps {
  pendingDeletes: PendingDeletes;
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
  onSetSessionDurations?: (focusMins: number, breakMins: number) => Promise<void>;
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
  canAddTime: (topicId: string) => boolean;
  onToggleOneOff: (taskId: string, done: boolean) => void;
  onToggleSchedule: (scheduleId: string, date: string, done: boolean) => void;
  /** These two resolve to false if the item could not be created. */
  onCreateOneOff: (title: string, time?: string | null) => Promise<boolean>;
  onCreateFirstRoadmap: (input: {
    name: string;
    color: string;
    targetDays: number;
    topicsText: string;
  }) => Promise<boolean>;
  onDataChanged: () => Promise<void>;
  onNotify: Notify;
  onError: (message: string) => void;
}

export function TodayScreen({
  pendingDeletes,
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
  onSetSessionDurations,
  showStreakProgress = true,
  onAddTime,
  onSkipBreak,
  onEnterFullscreen,
  onConfigureSession,
  onFocusTopic,
  canAddTime,
  onToggleOneOff,
  onToggleSchedule,
  onCreateOneOff,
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
  const [showAddTask, setShowAddTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskTime, setNewTaskTime] = useState("");
  const addFormRef = useRef<HTMLFormElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const addTitleRef = useRef<HTMLInputElement | null>(null);

  const headingId = useId();
  const rmNameId = useId();
  const rmDaysId = useId();
  const rmTopicsId = useId();
  const taskInputId = useId();

  const roadmapById = useMemo(
    () => new Map(roadmaps.map((r) => [r.id, r])),
    [roadmaps],
  );

  const availableTopics = overview?.allAvailableTopics ?? overview?.availableTopics ?? [];

  const activeRoadmap = timer?.roadmapId ? roadmapById.get(timer.roadmapId) : undefined;

  const incrementMins = settings?.timerIncrementMins ?? 10;
  const timeFormat = settings?.timeFormat ?? "12h";
  const nowHhMm = useNowHhMm(settings?.timezone ?? "UTC");
  const displayName = settings?.nickname?.trim() || settings?.name?.trim() || "";
  const greetingPeriod = overview?.greetingPeriod ?? "afternoon";
  const [editingClock, setEditingClock] = useState(false);
  const [clockDraft, setClockDraft] = useState(() => String(settings?.focusDurationMins ?? 25));
  const clockCancelRef = useRef(false);
  const clockInputRef = useRef<HTMLInputElement | null>(null);
  const clockRef = useRef<HTMLDivElement | null>(null);

  const breakMins = timer
    ? Math.round(timer.breakDurationSecs / 60)
    : (settings?.breakDurationMins ?? 5);
  const canEditClock = Boolean(
    timer && timer.phase === "idle" && timer.mode !== "continuous" && onSetSessionDurations,
  );
  const { pendingMins, flush: flushDuration } = useDurationStepper({
    enabled: canEditClock,
    minutes: Math.round(displaySecs / 60),
    stepMins: incrementMins,
    targetRef: clockRef,
    onSave: async (mins) => onSetSessionDurations?.(mins, breakMins),
    onError: (err) => onError(formatError(err)),
    onStepDraft: editingClock
      ? (delta) =>
          setClockDraft((draft) =>
            String(clampFocusMinutes((parseClockMinutes(draft) ?? shownMins) + delta)),
          )
      : undefined,
  });
  const shownSecs = canEditClock && pendingMins !== null ? pendingMins * 60 : displaySecs;
  const shownMins = Math.round(shownSecs / 60);
  /** The focus length of this session, which can differ from the one in Settings. */
  const focusMins =
    timer && timer.phase !== "idle" ? Math.round(timer.focusDurationSecs / 60) : shownMins;

  /** Runs a timer action after any length change that is still waiting to be saved. */
  const afterDurationSave = (action: () => void) => {
    if (pendingMins === null) {
      action();
      return;
    }
    void flushDuration().then((saved) => {
      if (saved) action();
    });
  };

  const setDurations = (focus: number, rest: number) => {
    void onSetSessionDurations?.(focus, rest).catch((err) => onError(formatError(err)));
  };

  const commitInlineClock = () => {
    if (clockCancelRef.current) {
      clockCancelRef.current = false;
      setEditingClock(false);
      return;
    }
    setEditingClock(false);
    const parsed = parseClockMinutes(clockDraft) ?? shownMins;
    if (parsed !== shownMins && onSetSessionDurations) {
      setDurations(parsed, breakMins);
    }
  };

  const elapsedFocusSecs = !timer
    ? 0
    : timer.mode === "continuous"
      ? displaySecs
      : Math.floor((timer.sessionFocusMs ?? 0) / 1000) +
        (timer.phase === "focus" ? Math.max(0, timer.phaseTargetSecs - displaySecs) : 0);
  const sessionNotes = [
    timer && timer.sessionFocusMs >= 60_000 && `${Math.floor(timer.sessionFocusMs / 60_000)}m focused`,
    timer &&
      timer.interruptions > 0 &&
      `${timer.interruptions} interruption${timer.interruptions === 1 ? "" : "s"}`,
    settings?.strictFocus && "Strict focus is on",
  ].filter(Boolean);
  const hasFocusToDiscard = elapsedFocusSecs >= 60;

  const handleTopicSelection = (selectedTopicId: string) => {
    if (selectedTopicId && selectedTopicId === timer?.topicId) return;
    if (!selectedTopicId) {
      onConfigureSession({
        roadmapId: null,
        topicId: null,
        title: PERSONAL_SESSION_TITLE,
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

  const handleNamePersonal = (title: string) =>
    onConfigureSession({ roadmapId: null, topicId: null, title });

  const handleCreateRmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newRmName.trim();
    if (!trimmed) return;
    const created = await onCreateFirstRoadmap({
      name: trimmed,
      color: newRmColor,
      targetDays: Math.max(1, newRmDays || 45),
      topicsText: newRmTopics,
    });
    if (!created) return;
    setNewRmName("");
    setNewRmTopics("");
    setShowCreateRm(false);
  };

  const handleAddTaskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed) return;
    if (!(await onCreateOneOff(trimmed, newTaskTime.trim() || null))) return;
    setNewTaskTitle("");
    setNewTaskTime("");
    // Ready for the next one.
    addTitleRef.current?.focus();
  };

  const closeAddTask = () => {
    setNewTaskTitle("");
    setNewTaskTime("");
    setShowAddTask(false);
    addButtonRef.current?.focus();
  };

  // A click elsewhere closes the empty form. Text that was typed is kept.
  useEffect(() => {
    if (!showAddTask) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const form = addFormRef.current;
      if (!form || form.contains(target) || addButtonRef.current?.contains(target)) return;
      const typed = [...form.querySelectorAll("input")].some((input) => input.value.trim());
      if (!typed) setShowAddTask(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [showAddTask]);

  const [showCompletedTasks, setShowCompletedTasks] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskTime, setEditTaskTime] = useState("");

  const { hiddenKeys, scheduleDelete } = pendingDeletes;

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
    } catch (err) {
      onError(formatError(err));
    }
  };

  /** Undo for "tomorrow": puts tasks back on the days they came from. */
  const moveBack = (tasks: NextUpOneOffItem[]) => async () => {
    for (const task of tasks) await api.updateOneOffTask(task.id, { date: task.date });
    await onDataChanged();
  };

  const handleMoveTaskTomorrow = async (task: NextUpOneOffItem) => {
    try {
      await api.moveOneOffTaskToTomorrow(task.id);
      await onDataChanged();
      onNotify(`Moved "${task.title}" to tomorrow`, moveBack([task]), movedTomorrow(1));
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveAllUnfinishedTomorrow = async () => {
    try {
      const moved = await api.moveUnfinishedTasksToTomorrow();
      await onDataChanged();
      if (moved > 0) {
        onNotify(
          `Moved ${moved} unfinished task${moved === 1 ? "" : "s"} to tomorrow`,
          moveBack(activeTasks),
          movedTomorrow(moved),
        );
      }
    } catch (err) {
      onError(formatError(err));
    }
  };

  const scheduleItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpScheduleItem | TimetableIcsItem =>
          e.itemType === "ics" ||
          (e.itemType === "schedule" && (e.kind === "class" || e.kind === "event")),
      ),
    [overview?.nextUp],
  );
  const isCleared = useClearedRoutines(overview);
  const routines = useMemo(
    () =>
      (overview?.nextUp ?? [])
        .filter(isChecklistRoutine)
        .filter((e) => !isCleared(e) && !(e.done && hiddenKeys.has(`routine:${routineKey(e)}`))),
    [overview?.nextUp, hiddenKeys, isCleared],
  );
  const activeRoutines = useMemo(() => routines.filter((e) => !e.done), [routines]);
  const completedRoutines = useMemo(() => routines.filter((e) => e.done), [routines]);
  const oneOffItems = useMemo(
    () =>
      (overview?.nextUp ?? []).filter(
        (e): e is NextUpOneOffItem => e.itemType === "oneOff" && !hiddenKeys.has(`oneOff:${e.id}`),
      ),
    [overview?.nextUp, hiddenKeys],
  );
  const todayDate = overview?.todayDate ?? "";
  const activeTasks = useMemo(() => oneOffItems.filter((e) => !e.done), [oneOffItems]);
  const completedTasks = useMemo(() => oneOffItems.filter((e) => e.done), [oneOffItems]);
  const { ticked, toggleTopic, addTime, undoTime, expire } = useTickedTopics({
    onChanged: onDataChanged,
    onError,
  });
  const tickedIndexRef = useRef(new Map<string, number>());
  /** One topic per roadmap. A ticked one keeps its place for a while, then the next one shows. */
  const topicGoalItems = useMemo(() => {
    const next = (overview?.nextUp ?? [])
      .filter((e) => e.itemType === "topic")
      .map((e) => ticked[e.roadmapId]?.row ?? e);
    // The last topic of a roadmap has no next one.
    const finished = Object.values(ticked)
      .map(({ row }) => ({ row, index: tickedIndexRef.current.get(row.roadmapId) ?? next.length }))
      .filter(({ row }) => !next.some((e) => e.roadmapId === row.roadmapId))
      .sort((a, b) => a.index - b.index);
    for (const { row, index } of finished) next.splice(index, 0, row);
    return next;
  }, [overview?.nextUp, ticked]);

  const completedCount = completedRoutines.length + completedTasks.length;
  const hasTasks = oneOffItems.length > 0 || routines.length > 0;

  /** Deletes finished one-off tasks and hides finished routines until their next date. */
  const handleClear = (doneRoutines: NextUpScheduleItem[], doneTasks: NextUpOneOffItem[]) => {
    const ids = doneTasks.map((task) => task.id);
    const all = [...doneRoutines, ...doneTasks];
    scheduleDelete(
      [
        ...doneRoutines.map((e) => `routine:${routineKey(e)}` as const),
        ...ids.map((id) => `oneOff:${id}` as const),
      ],
      all[0].title,
      async () => {
        if (ids.length > 0) await api.bulkDeleteTimetableItems([], ids);
        if (doneRoutines.length > 0) clearRoutines(todayDate, doneRoutines);
      },
      "Cleared",
    );
  };

  return (
    <section className="sn-today-shell" aria-labelledby={headingId}>
      {overview?.isEmpty && (
        <div className="sn-empty-block mb-8">
          <h2 className="mb-1.5 text-sm font-semibold">
            Ready for your first study session.
          </h2>
          <p className="mb-4 max-w-xl text-sm text-[var(--text-secondary)]">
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
                    autoComplete="off"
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
                    autoComplete="off"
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
                  autoComplete="off"
                  id={rmTopicsId}
                  type="text"
                  className="sn-input"
                  placeholder="Ownership, Lifetimes, Async traits"
                  value={newRmTopics}
                  onChange={(e) => setNewRmTopics(e.target.value)}
                />
              </div>

              <div>
                <div className="section-lbl mb-1">Color</div>
                <ColorSwatches value={newRmColor} onChange={setNewRmColor} />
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
            <span className="text-xs text-[var(--muted)] tabular">
              {formatClock(displaySecs)}
            </span>
          </div>
          <ConfirmButton
            quiet
            label="Discard"
            confirmLabel="Confirm discard"
            onConfirm={onDiscardTimer}
          />
        </div>
      )}

      <div className="sn-today-grid">
        {/* LEFT COLUMN: UNBOXED FOCUS TIMER */}
        <div className="sn-today-timer">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="sn-eyebrow">{overview?.dateLabel ?? ""}</div>
            {showStreakProgress && stats && (
              <span
                className="text-[0.75rem] tabular-nums"
                style={{ color: stats.todayQualified ? "var(--success)" : "var(--text-muted)" }}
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
              {TIMER_MODES.map((opt) => {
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
                    onClick={() => afterDurationSave(() => onSetMode(opt.id))}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <div className="inline-flex flex-wrap items-center justify-end gap-3 text-[0.75rem] text-[var(--muted)]">
              {timer?.mode === "pomodoro" && (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span>{focusMins}m focus ·</span>
                    {timer.phase === "idle" && onSetSessionDurations ? (
                      <button
                        type="button"
                        className="border-b border-dashed border-[var(--border-strong)] text-[var(--ink)] hover:text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer transition-colors"
                        data-tip="Click to change the break for this session: 5, 10 or 15 minutes"
                        onClick={() => {
                          const cycle = [5, 10, 15];
                          const idx = cycle.indexOf(breakMins);
                          const next = cycle[(idx + 1) % cycle.length];
                          afterDurationSave(() => setDurations(focusMins, next));
                        }}
                      >
                        {breakMins}m break
                      </button>
                    ) : (
                      <span>{breakMins}m break</span>
                    )}
                  </span>
                </>
              )}
              {timer && (timer.phase !== "idle" || timer.recovered) && (
                <span className="inline-flex items-center gap-1.5">
                  {timer.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
                  <span>{timerStatusText(timer)}</span>
                </span>
              )}
            </div>
          </div>

          <TopicPicker
            topics={availableTopics}
            selectedId={timer?.topicId ?? ""}
            title={timer?.title || PERSONAL_SESSION_TITLE}
            roadmap={activeRoadmap}
            onSelect={handleTopicSelection}
            onNamePersonal={handleNamePersonal}
          />

          <div className="sn-timer-row">
            <div
              ref={clockRef}
              className="sn-timer-clock"
              style={{ "--clock-chars": editingClock ? 6.2 : formatClock(shownSecs).length } as CSSProperties}
            >
              {canEditClock ? (
                editingClock ? (
                  <div className="sn-timer-digits tabular inline-flex items-baseline">
                    <input
                      autoComplete="off"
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
                    data-tip="This session only: scroll, press ↑ ↓ or click to type"
                    onClick={() => {
                      void flushDuration();
                      clockCancelRef.current = false;
                      setClockDraft(String(shownMins));
                      setEditingClock(true);
                      window.setTimeout(() => {
                        clockInputRef.current?.focus();
                        clockInputRef.current?.select();
                      }, 0);
                    }}
                  >
                    {formatClock(shownSecs)}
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
            </div>

            <div className="sn-timer-actions" role="group" aria-label="Timer controls">
              {timer?.isRunning ? (
                <button type="button" className="sn-btn sn-btn-running" onClick={onPauseTimer}>
                  Pause
                </button>
              ) : (
                <button
                  type="button"
                  className="sn-btn sn-btn-primary"
                  onClick={() => afterDurationSave(onStartTimer)}
                >
                  {!timer || timer.phase === "idle" ? "Start session" : "Resume"}
                </button>
              )}
              <button
                type="button"
                className="sn-btn"
                disabled={!timer || timer.phase === "idle"}
                onClick={onStopTimer}
              >
                Stop &amp; Log
              </button>
              <button
                type="button"
                className="sn-btn tabular"
                disabled={!timer || timer.mode === "continuous"}
                onClick={() => afterDurationSave(() => onAddTime(incrementMins))}
              >
                +{incrementMins} min
              </button>
              <button
                type="button"
                className="sn-btn"
                disabled={timer?.mode !== "pomodoro" || timer.phase !== "break"}
                onClick={onSkipBreak}
              >
                Skip break
              </button>
              <ConfirmButton
                label="Reset"
                disarmAfterMs={4000}
                disabled={!timer || timer.phase === "idle"}
                confirmLabel={
                  hasFocusToDiscard
                    ? `Discard ${Math.round(elapsedFocusSecs / 60)}m?`
                    : "Confirm reset"
                }
                onConfirm={hasFocusToDiscard ? onDiscardTimer : onResetTimer}
              />
              <button
                type="button"
                className="sn-btn"
                onClick={() => afterDurationSave(onEnterFullscreen)}
              >
                Fullscreen
              </button>
            </div>
          </div>

          {sessionNotes.length > 0 && (
            <p className="mt-3 text-xs text-[var(--muted)] tabular">{sessionNotes.join(" · ")}</p>
          )}
        </div>

        {/* 1PX VERTICAL HAIRLINE */}
        <div className="sn-vertical-rule" aria-hidden="true" />

        {/* RIGHT COLUMN: TODAY'S PLAN */}
        <section className="sn-plan-rail" aria-label="Today's plan">
          <div className="sn-plan-header">
            <h2>Today&apos;s plan</h2>
            <button
              ref={addButtonRef}
              type="button"
              className="sn-btn-quiet -my-2"
              aria-expanded={showAddTask}
              onClick={() => setShowAddTask((v) => !v)}
            >
              + Add a task
            </button>
          </div>

          {showAddTask && (
            <form
              ref={addFormRef}
              onSubmit={(e) => void handleAddTaskSubmit(e)}
              onKeyDown={(e) => {
                if (e.key === "Escape") closeAddTask();
              }}
              className="mb-3.5 border-b border-[var(--border)] pb-3.5"
            >
              <label htmlFor={taskInputId} className="section-lbl mb-1.5 block">
                New one-off task
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  autoComplete="off"
                  ref={addTitleRef}
                  id={taskInputId}
                  type="text"
                  autoFocus
                  className="sn-input flex-1 min-w-[140px]"
                  placeholder="e.g. Review notes"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  required
                />
                <SmartTimeInput
                  compact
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
            </form>
          )}

          <div className="sn-plan-body">
            {/* Classes, events and calendar feeds */}
            {overview && (
              <div className="sn-plan-section">
                <div className="sn-plan-section-title">Schedule</div>
                {scheduleItems.length === 0 && (
                  <p className="sn-plan-empty">Nothing scheduled today.</p>
                )}
                <ul className="space-y-1.5" hidden={scheduleItems.length === 0}>
                  {scheduleItems.map((entry) => {
                    if (entry.itemType === "ics") {
                      const isPast = !entry.isAllDay && nowHhMm > entry.endTime;
                      return (
                        <li key={`ics-${entry.id}`} className="sn-plan-row items-start">
                          <span
                            className="sn-event-square"
                            style={{ backgroundColor: entry.color }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-[0.875rem] font-medium leading-snug ${
                                isPast ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                              }`}
                            >
                              {entry.title}
                            </div>
                            <div className="mt-0.5 text-[0.75rem] text-[var(--muted)] tabular">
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
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[0.875rem] font-medium leading-snug ${
                              entry.done || isPast
                                ? "line-through text-[var(--muted)]"
                                : "text-[var(--ink)]"
                            }`}
                          >
                            {entry.title}
                          </div>
                          <div className="mt-0.5 text-[0.75rem] text-[var(--muted)] tabular">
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

            {/* Tasks */}
            {overview && (
              <div className="sn-plan-section">
                <div className="sn-plan-section-title flex items-center justify-between gap-2">
                  <span>Tasks</span>
                  {activeTasks.length > 0 && (
                    <button
                      type="button"
                      className="sn-btn-quiet sn-reveal -my-3"
                      onClick={() => void handleMoveAllUnfinishedTomorrow()}
                    >
                      Move unfinished to tomorrow
                    </button>
                  )}
                </div>
                {!hasTasks && <p className="sn-plan-empty">No tasks for today.</p>}
                {activeRoutines.length > 0 && (
                  <ul className="space-y-1.5 mb-2">
                    {activeRoutines.map((entry) => {
                      const lateLabel = blockLateLabel(entry, todayDate, nowHhMm);
                      return (
                        <li key={`sched-task-${entry.id}`} className="sn-plan-row items-start">
                          <CheckButton
                            className="sn-chk-btn -mt-1.5"
                            title={entry.title}
                            checked={entry.done}
                            onToggle={(done) => onToggleSchedule(entry.id, entry.date, done)}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[0.875rem] font-medium leading-snug text-[var(--ink)]">
                              {entry.title}
                            </div>
                            <div className="mt-0.5 text-[0.75rem] text-[var(--muted)] tabular">
                              {entry.date !== todayDate && (
                                <>
                                  <span className="whitespace-nowrap">{formatDay(entry.date)}</span>
                                  {" · "}
                                </>
                              )}
                              <span className="whitespace-nowrap">
                                {formatClockTime(entry.startTime, timeFormat)}–
                                {formatClockTime(entry.endTime, timeFormat)}
                              </span>
                              {entry.roadmapName ? ` · ${entry.roadmapName}` : ""}
                              {lateLabel && (
                                <>
                                  {" · "}
                                  <span
                                    className={
                                      lateLabel === "Overdue" ? "text-[var(--danger)]" : undefined
                                    }
                                  >
                                    {lateLabel}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {activeTasks.length > 0 && (
                  <ul className="mb-1">
                    {activeTasks.map((entry) => (
                      <li key={`oneoff-${entry.id}`} className="sn-plan-row">
                        {editingTaskId === entry.id ? (
                          <form
                            onSubmit={(e) => void handleSaveTaskEdit(e, entry.id)}
                            className="flex flex-1 flex-wrap items-center gap-2 py-1"
                          >
                            <input
                              autoComplete="off"
                              type="text"
                              className="sn-input flex-1 min-w-[140px]"
                              value={editTaskTitle}
                              onChange={(e) => setEditTaskTitle(e.target.value)}
                              aria-label="Edit task title"
                              required
                            />
                            <SmartTimeInput
                              compact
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
                            <CheckButton
                            title={entry.title}
                            checked={entry.done}
                            onToggle={(done) => onToggleOneOff(entry.id, done)}
                          />
                            <div className="min-w-0 flex-1">
                              <div className="text-[0.875rem] text-[var(--ink)] leading-snug">
                                {entry.title}
                              </div>
                              {(entry.time || entry.date < todayDate) && (
                                <div className="mt-0.5 text-[0.75rem] text-[var(--muted)] tabular">
                                  {[
                                    entry.date < todayDate && formatDay(entry.date),
                                    entry.time && formatClockTime(entry.time, timeFormat),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  {isTaskOverdue(entry, todayDate, nowHhMm) && (
                                    <>
                                      {" · "}
                                      <span className="text-[var(--danger)]">Overdue</span>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="sn-reveal flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                className="sn-btn-quiet text-[0.75rem] px-1.5"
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
                                className="sn-btn-quiet text-[0.75rem] px-1.5"
                                onClick={() => void handleMoveTaskTomorrow(entry)}
                              >
                                Tomorrow
                              </button>
                              <button
                                type="button"
                                className="inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                                aria-label={`Delete ${entry.title}`}
                                data-tip="Delete task"
                                onClick={() =>
                                  scheduleDelete(`oneOff:${entry.id}`, entry.title, () =>
                                    api.deleteOneOffTask(entry.id),
                                  )
                                }
                              >
                                <CloseIcon />
                              </button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {completedCount > 0 && (
                  <div
                    className={
                      activeRoutines.length + activeTasks.length > 0
                        ? "mt-2 pt-2 border-t border-[var(--border-subtle)]"
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        className="flex items-center gap-1.5 text-[0.75rem] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer py-1"
                        aria-expanded={showCompletedTasks}
                        onClick={() => setShowCompletedTasks((v) => !v)}
                      >
                        <span>{showCompletedTasks ? "▾" : "▸"}</span>
                        <span>Completed ({completedCount})</span>
                      </button>
                      <button
                        type="button"
                        className="text-[0.75rem] text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer px-1.5 py-0.5 rounded-[var(--radius-sm)] transition-colors"
                        data-tip="Clear finished tasks. Repeating ones return on their next day."
                        onClick={() => handleClear(completedRoutines, completedTasks)}
                      >
                        Clear
                      </button>
                    </div>

                    {showCompletedTasks && (
                      <ul className="mt-1">
                        {completedRoutines.map((entry) => (
                          <CompletedRow
                            key={`sched-done-${routineKey(entry)}`}
                            title={entry.title}
                            onUntick={() => onToggleSchedule(entry.id, entry.date, false)}
                            removeTip="Hide until next time"
                            onRemove={() => handleClear([entry], [])}
                          />
                        ))}
                        {completedTasks.map((entry) => (
                          <CompletedRow
                            key={`oneoff-done-${entry.id}`}
                            title={entry.title}
                            onUntick={() => onToggleOneOff(entry.id, false)}
                            removeTip="Delete task"
                            onRemove={() =>
                              scheduleDelete(`oneOff:${entry.id}`, entry.title, () =>
                                api.deleteOneOffTask(entry.id),
                              )
                            }
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Roadmap Goals */}
            {overview && (
              <div className="sn-plan-section">
                <div className="sn-plan-section-title">Roadmap goals</div>
                {topicGoalItems.length === 0 && <p className="sn-plan-empty">{noGoalsText(roadmaps)}</p>}
                <ul hidden={topicGoalItems.length === 0}>
                  {topicGoalItems.map((entry, index) => {
                    const added = ticked[entry.roadmapId];
                    const done = added?.topics.length > 0;
                    const source = (
                      <div className="mt-0.5 flex items-center gap-1.5 text-[0.75rem] text-[var(--muted)]">
                        <span
                          className="sn-swatch-dot"
                          style={{ backgroundColor: entry.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {entry.roadmapName} · {entry.milestoneTitle}
                        </span>
                      </div>
                    );
                    return (
                    <li key={`topic-${entry.topicId}`} className="sn-plan-row">
                      <CheckButton
                          title={entry.title}
                          checked={done}
                          onToggle={(next) => {
                            tickedIndexRef.current.set(entry.roadmapId, index);
                            void toggleTopic(entry, next, canAddTime(entry.topicId));
                          }}
                        />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-[0.875rem] leading-snug ${
                            done ? "line-through text-[var(--muted)]" : "text-[var(--ink)]"
                          }`}
                        >
                          {entry.title}
                        </div>
                        {added ? (
                          <AddTime
                            ticked={added}
                            canAdd={canAddTime(entry.topicId)}
                            onAdd={(mins) => void addTime(added, mins)}
                            onUndo={() => void undoTime(added)}
                            onExpire={() => expire(added)}
                          >
                            {source}
                          </AddTime>
                        ) : (
                          source
                        )}
                      </div>
                      {!done && (
                        <button
                          type="button"
                          className="sn-btn-quiet sn-reveal shrink-0"
                          onClick={() => afterDurationSave(() => onFocusTopic(entry))}
                        >
                          Focus
                        </button>
                      )}
                    </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}

/** Says why no roadmap has a next topic. */
function noGoalsText(roadmaps: RoadmapSummary[]): string {
  const current = roadmaps.filter((r) => !r.archivedAt);
  if (current.length === 0) return "No active roadmaps.";
  const total = current.reduce((sum, r) => sum + r.totalTopics, 0);
  if (total === 0) return "No topics yet.";
  const done = current.reduce((sum, r) => sum + r.completedTopics, 0);
  return done === total ? "All topics finished." : "No active roadmaps.";
}

function CompletedRow({
  title,
  onUntick,
  removeTip,
  onRemove,
}: {
  title: string;
  onUntick: () => void;
  removeTip: string;
  onRemove: () => void;
}) {
  return (
    <li className="sn-plan-row">
      <CheckButton title={title} checked onToggle={onUntick} />
      <div className="min-w-0 flex-1 text-[0.875rem] line-through text-[var(--muted)] leading-snug">
        {title}
      </div>
      <button
        type="button"
        className="sn-reveal inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-[var(--radius-sm)] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
        aria-label={`${removeTip}: ${title}`}
        data-tip={removeTip}
        onClick={onRemove}
      >
        <CloseIcon />
      </button>
    </li>
  );
}
