import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type {
  CommandError,
  OverallStats,
  RoadmapSummary,
  SessionRecord,
  SettingsRecord,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
} from "./types";

const MODE_OPTIONS: { id: TimerMode; label: string }[] = [
  { id: "focus", label: "Focus" },
  { id: "pomodoro", label: "Pomodoro" },
  { id: "continuous", label: "Continuous" },
];

function formatDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hrs === 0 ? `${mins}m` : `${hrs}h ${mins}m`;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function computeDisplaySeconds(
  payload: TimerSyncPayload,
  receivedAtPerfMs: number,
  nowPerfMs: number,
): number {
  const deltaMs = payload.isRunning ? Math.max(0, nowPerfMs - receivedAtPerfMs) : 0;
  const livePhaseElapsedMs = payload.phaseElapsedMs + deltaMs;

  if (payload.mode === "continuous") {
    return payload.phase === "idle" ? 0 : Math.floor(livePhaseElapsedMs / 1000);
  }
  const remainingMs = Math.max(0, payload.phaseTargetSecs * 1000 - livePhaseElapsedMs);
  return Math.ceil(remainingMs / 1000);
}

function formatError(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as CommandError).message);
  }
  return String(err);
}

export function App() {
  const [settings, setSettings] = useState<SettingsRecord | null>(null);
  const [stats, setStats] = useState<OverallStats | null>(null);
  const [roadmaps, setRoadmaps] = useState<RoadmapSummary[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [timer, setTimer] = useState<TimerSyncPayload | null>(null);
  const [titleDraft, setTitleDraft] = useState("Personal study session");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [nowPerfMs, setNowPerfMs] = useState<number>(() => performance.now());

  const anchorRef = useRef<{ payload: TimerSyncPayload; receivedAtPerfMs: number } | null>(null);

  const syncTimerState = useCallback((next: TimerSyncPayload) => {
    anchorRef.current = { payload: next, receivedAtPerfMs: performance.now() };
    setNowPerfMs(performance.now());
    setTimer(next);
    setTitleDraft(next.title);
  }, []);

  const refreshStatsAndSessions = useCallback(async () => {
    const [nextStats, nextSessions, nextRoadmaps] = await Promise.all([
      api.getStats(),
      api.listSessions(12),
      api.listRoadmaps(),
    ]);
    setStats(nextStats);
    setSessions(nextSessions);
    setRoadmaps(nextRoadmaps);
  }, []);

  useEffect(() => {
    let mounted = true;
    let unlistenState: (() => void) | undefined;
    let unlistenLogged: (() => void) | undefined;

    async function bootstrap() {
      try {
        const [s, st, rms, sess, t] = await Promise.all([
          api.getSettings(),
          api.getStats(),
          api.listRoadmaps(),
          api.listSessions(12),
          api.timerGetState(),
        ]);
        if (!mounted) return;
        setSettings(s);
        setStats(st);
        setRoadmaps(rms);
        setSessions(sess);
        syncTimerState(t);
        if (t.recovered) {
          setStatusMessage("Recovered an interrupted timer session from disk.");
        }

        unlistenState = await api.onTimerState((payload) => {
          if (mounted) syncTimerState(payload);
        });
        unlistenLogged = await api.onSessionLogged((logged) => {
          if (!mounted) return;
          setStatusMessage(`Logged session: ${logged.durationMinutes}m (${logged.title}).`);
          void refreshStatsAndSessions();
        });
      } catch (err) {
        if (mounted) setErrorBanner(formatError(err));
      }
    }

    void bootstrap();
    return () => {
      mounted = false;
      unlistenState?.();
      unlistenLogged?.();
    };
  }, [refreshStatsAndSessions, syncTimerState]);

  // Compute MM:SS locally on a 250 ms cadence while running (zero IPC per tick).
  useEffect(() => {
    if (!timer?.isRunning) return;
    const id = window.setInterval(() => {
      setNowPerfMs(performance.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [timer?.isRunning]);

  const applyActionResult = useCallback(
    async (res: TimerActionResult) => {
      setErrorBanner(null);
      syncTimerState(res.timer);
      if (res.loggedSession) {
        setStatusMessage(
          `Logged session: ${res.loggedSession.durationMinutes}m (${res.loggedSession.title}).`,
        );
        await refreshStatsAndSessions();
      } else if (res.discardedShortSecs !== null) {
        setStatusMessage(
          `Discarded ${res.discardedShortSecs}s session (minimum 60s required to log).`,
        );
      }
    },
    [refreshStatsAndSessions, syncTimerState],
  );

  const runTimerCommand = useCallback(
    async (fn: () => Promise<TimerActionResult>) => {
      try {
        const res = await fn();
        await applyActionResult(res);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [applyActionResult],
  );

  const handleTitleBlur = useCallback(() => {
    if (!timer || titleDraft.trim() === timer.title) return;
    void runTimerCommand(() => api.timerConfigureSession({ title: titleDraft }));
  }, [runTimerCommand, timer, titleDraft]);

  const handleRoadmapChange = useCallback(
    (roadmapId: string) => {
      const nextId = roadmapId || null;
      const chosen = roadmaps.find((r) => r.id === nextId);
      const nextTitle = chosen ? `${chosen.name} study` : "Personal study session";
      void runTimerCommand(() =>
        api.timerConfigureSession({
          roadmapId: nextId,
          topicId: null,
          title: nextTitle,
        }),
      );
    },
    [roadmaps, runTimerCommand],
  );

  const handleCreateSampleRoadmap = useCallback(async () => {
    try {
      setErrorBanner(null);
      await api.createQuickRoadmap("Systems Foundations", "#3D6FB3");
      await refreshStatsAndSessions();
      setStatusMessage("Created roadmap: Systems Foundations.");
    } catch (err) {
      setErrorBanner(formatError(err));
    }
  }, [refreshStatsAndSessions]);

  const roadmapById = useMemo(
    () => new Map(roadmaps.map((r) => [r.id, r])),
    [roadmaps],
  );

  const displaySecs = useMemo(() => {
    if (!timer || !anchorRef.current) return 25 * 60;
    return computeDisplaySeconds(
      anchorRef.current.payload,
      anchorRef.current.receivedAtPerfMs,
      nowPerfMs,
    );
  }, [timer, nowPerfMs]);

  const incrementMins = settings?.timerIncrementMins ?? 10;
  const phaseLabel = !timer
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

  return (
    <div className="sn-shell">
      <header className="sn-header">
        <div className="flex items-baseline gap-4">
          <span className="wordmark text-2xl tracking-tight">StudyNexus</span>
          <span className="text-xs uppercase tracking-widest text-[var(--muted)]">
            Vertical Slice
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-6 tabular text-sm">
          <span>
            Streak:{" "}
            <strong>{stats ? `${stats.displayStreak}d` : "—"}</strong>
          </span>
          <span>
            Total:{" "}
            <strong>{stats ? formatDuration(stats.totalMinutes) : "—"}</strong>
          </span>
          <span>
            Today:{" "}
            <strong>
              {stats ? `${stats.todayMinutes}m / ${stats.dailyGoalMinutes}m` : "—"}
            </strong>
          </span>
          <span>
            Freezes:{" "}
            <strong>{stats ? stats.freezesRemainingInMonth : "—"}</strong>
          </span>
        </div>
      </header>

      <main className="sn-main">
        <div aria-live="polite" className="visually-hidden">
          {statusMessage}
        </div>

        <section aria-labelledby="today-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h1 id="today-heading" className="page-greeting text-3xl">
              Today
            </h1>
            <p className="text-xs text-[var(--muted)]">
              Timezone: {settings?.timezone ?? "UTC"}
            </p>
          </div>
        </section>

        {errorBanner && (
          <div role="alert" className="sn-banner-error">
            <strong>Error:</strong> {errorBanner}
          </div>
        )}

        {timer?.recovered && (
          <div role="status" className="sn-banner-warning flex flex-wrap items-center justify-between gap-4">
            <div>
              <strong>Session recovered from checkpoint:</strong>{" "}
              <span className="tabular">{formatClock(displaySecs)}</span>{" "}
              ({timer.mode} / {timer.phase}). Resume or Stop &amp; Log.
            </div>
            <button
              type="button"
              className="sn-btn sn-btn-danger"
              onClick={() => void runTimerCommand(api.timerReset)}
            >
              Discard recovered
            </button>
          </div>
        )}

        <section className="sn-section" aria-labelledby="timer-heading">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
            <div>
              <h2 id="timer-heading" className="text-xs font-semibold uppercase tracking-widest text-[var(--muted)]">
                Focus Timer
              </h2>
              <p className="mt-1 text-sm font-medium">{phaseLabel}</p>
            </div>

            <div role="tablist" aria-label="Timer mode" className="flex flex-wrap gap-2">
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
                    className="sn-tab"
                    onClick={() => void runTimerCommand(() => api.timerSetMode(opt.id))}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-6">
            <div>
              <div
                className="sn-timer-readout tabular"
                data-running={timer?.isRunning ? "true" : "false"}
              >
                {formatClock(displaySecs)}
              </div>
              <p className="mt-2 text-xs text-[var(--muted)] tabular">
                Interruptions: {timer?.interruptions ?? 0}
                {timer && timer.sessionFocusMs > 0
                  ? ` · Accumulated focus: ${Math.floor(timer.sessionFocusMs / 60000)}m`
                  : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {timer?.isRunning ? (
                <button
                  type="button"
                  className="sn-btn sn-btn-primary"
                  onClick={() => void runTimerCommand(api.timerPause)}
                >
                  Pause
                </button>
              ) : (
                <button
                  type="button"
                  className="sn-btn sn-btn-primary"
                  onClick={() => void runTimerCommand(api.timerStart)}
                >
                  {timer?.phase === "idle" ? "Start" : "Resume"}
                </button>
              )}

              <button
                type="button"
                className="sn-btn"
                disabled={!timer || timer.phase === "idle"}
                onClick={() => void runTimerCommand(api.timerStop)}
              >
                Stop &amp; Log
              </button>

              {timer?.mode !== "continuous" && (
                <button
                  type="button"
                  className="sn-btn"
                  disabled={!timer}
                  onClick={() => void runTimerCommand(() => api.timerAddTime(incrementMins))}
                >
                  +{incrementMins}m
                </button>
              )}

              <button
                type="button"
                className="sn-btn"
                disabled={!timer || timer.phase === "idle"}
                onClick={() => void runTimerCommand(api.timerReset)}
              >
                Reset
              </button>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 border-t border-[var(--border)] pt-5 md:grid-cols-2">
            <div>
              <label htmlFor="session-title" className="mb-1.5 block text-xs font-medium text-[var(--muted)]">
                Session title
              </label>
              <input
                id="session-title"
                type="text"
                className="sn-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={handleTitleBlur}
              />
            </div>

            <div>
              <div className="mb-1.5 flex min-h-[44px] items-center justify-between gap-2">
                <label htmlFor="session-roadmap" className="text-xs font-medium text-[var(--muted)]">
                  Linked roadmap (optional)
                </label>
                {roadmaps.length === 0 && (
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] items-center px-2 text-xs underline text-[var(--ink)]"
                    onClick={() => void handleCreateSampleRoadmap()}
                  >
                    Create sample roadmap
                  </button>
                )}
              </div>
              <select
                id="session-roadmap"
                className="sn-input"
                value={timer?.roadmapId ?? ""}
                onChange={(e) => handleRoadmapChange(e.target.value)}
              >
                <option value="">Personal study session</option>
                {roadmaps.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    {rm.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {statusMessage && (
            <p className="mt-4 text-xs text-[var(--muted)]">{statusMessage}</p>
          )}
        </section>

        <section className="sn-section" aria-labelledby="recent-sessions-heading">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <h2 id="recent-sessions-heading" className="text-xs font-semibold uppercase tracking-widest text-[var(--muted)]">
              Recent Logged Sessions
            </h2>
            <span className="text-xs text-[var(--muted)] tabular">
              {sessions.length} shown
            </span>
          </div>

          {sessions.length === 0 ? (
            <p className="pt-4 text-sm text-[var(--muted)]">
              No sessions logged yet. Run the timer for at least 60 seconds and click Stop &amp; Log.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {sessions.map((s) => {
                const rm = s.roadmapId ? roadmapById.get(s.roadmapId) : undefined;
                return (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-3 text-sm"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="sn-swatch-dot"
                        style={{
                          backgroundColor: rm ? rm.color : "var(--border-strong)",
                        }}
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-medium">{s.title}</span>
                        <span className="ml-2 text-xs text-[var(--muted)]">
                          {rm ? rm.name : "General"} · {s.mode}
                        </span>
                      </div>
                    </div>
                    <div className="tabular text-xs text-[var(--muted)]">
                      <strong className="text-[var(--ink)]">{s.durationMinutes}m</strong> ·{" "}
                      {s.localDate}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
