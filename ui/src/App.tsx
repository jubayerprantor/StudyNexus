import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { CommandPalette } from "./components/CommandPalette";
import { Sidebar } from "./components/Sidebar";
import { AnalyticsScreen } from "./screens/AnalyticsScreen";
import { LogsScreen } from "./screens/LogsScreen";
import { RoadmapsScreen } from "./screens/RoadmapsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { TimetableScreen } from "./screens/TimetableScreen";
import { TodayScreen } from "./screens/TodayScreen";
import type {
  AppScreen,
  NextUpTopicItem,
  OverallStats,
  QuoteOutput,
  RoadmapSummary,
  SettingsRecord,
  TimerActionResult,
  TimerMode,
  TimerSyncPayload,
  TodayOverview,
} from "./types";
import { formatError } from "./utils/format";

interface ToastItem {
  id: number;
  message: string;
  undo?: () => void | Promise<void>;
}

const SCREEN_TITLES: Record<AppScreen, string> = {
  today: "Today",
  roadmaps: "Roadmaps",
  timetable: "Timetable",
  analytics: "Analytics",
  logs: "Logs",
  settings: "Settings",
};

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

export function App() {
  const [screen, setScreen] = useState<AppScreen>("today");
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [settings, setSettings] = useState<SettingsRecord | null>(null);
  const [stats, setStats] = useState<OverallStats | null>(null);
  const [overview, setOverview] = useState<TodayOverview | null>(null);
  const [quote, setQuote] = useState<QuoteOutput | null>(null);
  const [roadmaps, setRoadmaps] = useState<RoadmapSummary[]>([]);
  const [timer, setTimer] = useState<TimerSyncPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [nowPerfMs, setNowPerfMs] = useState<number>(() => performance.now());

  const anchorRef = useRef<{ payload: TimerSyncPayload; receivedAtPerfMs: number } | null>(null);
  const toastSeqRef = useRef(0);

  const pushToast = useCallback((message: string, undo?: () => void | Promise<void>) => {
    const id = ++toastSeqRef.current;
    setToasts((prev) => [...prev.slice(-2), { id, message, undo }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const syncTimerState = useCallback((next: TimerSyncPayload) => {
    anchorRef.current = { payload: next, receivedAtPerfMs: performance.now() };
    setNowPerfMs(performance.now());
    setTimer(next);
  }, []);

  const refreshData = useCallback(async () => {
    const [nextSettings, nextStats, nextOverview, nextRoadmaps, nextQuote] = await Promise.all([
      api.getSettings(),
      api.getStats(),
      api.getTodayOverview(),
      api.listRoadmaps(),
      api.getQuote(),
    ]);
    setSettings(nextSettings);
    setStats(nextStats);
    setOverview(nextOverview);
    setRoadmaps(nextRoadmaps);
    setQuote(nextQuote);
  }, []);

  useEffect(() => {
    document.title = `${SCREEN_TITLES[screen]} | StudyNexus`;
  }, [screen]);

  useEffect(() => {
    let mounted = true;
    let unlistenState: (() => void) | undefined;
    let unlistenLogged: (() => void) | undefined;

    async function bootstrap() {
      try {
        const [, t] = await Promise.all([refreshData(), api.timerGetState()]);
        if (!mounted) return;
        syncTimerState(t);

        unlistenState = await api.onTimerState((payload) => {
          if (mounted) syncTimerState(payload);
        });
        unlistenLogged = await api.onSessionLogged((logged) => {
          if (!mounted) return;
          pushToast(`Logged ${logged.durationMinutes}m — ${logged.title}`);
          void refreshData();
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
  }, [pushToast, refreshData, syncTimerState]);

  // Bind Ctrl+K / Cmd+K globally for Command Palette.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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
        pushToast(`Logged ${res.loggedSession.durationMinutes}m — ${res.loggedSession.title}`);
        await refreshData();
      } else if (res.discardedShortSecs !== null) {
        pushToast(`Discarded ${res.discardedShortSecs}s session (< 60s)`);
      }
    },
    [pushToast, refreshData, syncTimerState],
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

  const handleFocusTopic = useCallback(
    async (topic: NextUpTopicItem) => {
      try {
        setErrorBanner(null);
        await api.timerConfigureSession({
          roadmapId: topic.roadmapId,
          topicId: topic.topicId,
          title: topic.title,
        });
        if (!timer?.isRunning) {
          const started = await api.timerStart();
          await applyActionResult(started);
        } else {
          syncTimerState(await api.timerGetState());
        }
        setScreen("today");
        pushToast(`Focusing on ${topic.roadmapName} · ${topic.title}`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [applyActionResult, pushToast, syncTimerState, timer?.isRunning],
  );

  const handleToggleTopic = useCallback(
    async (topicId: string, done: boolean, label: string) => {
      try {
        await api.toggleTopic(topicId, done);
        await refreshData();
        if (done) {
          pushToast(`Completed "${label}"`, async () => {
            await api.toggleTopic(topicId, false);
            await refreshData();
          });
        }
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleToggleOneOff = useCallback(
    async (taskId: string, done: boolean, label: string) => {
      try {
        await api.toggleOneOffTask(taskId, done);
        await refreshData();
        if (done) {
          pushToast(`Completed "${label}"`, async () => {
            await api.toggleOneOffTask(taskId, false);
            await refreshData();
          });
        }
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleToggleSchedule = useCallback(
    async (scheduleId: string, date: string, done: boolean, label: string) => {
      try {
        await api.toggleScheduleCompletion(scheduleId, date, done);
        await refreshData();
        if (done) {
          pushToast(`Completed "${label}"`, async () => {
            await api.toggleScheduleCompletion(scheduleId, date, false);
            await refreshData();
          });
        }
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleCreateOneOff = useCallback(
    async (title: string) => {
      try {
        await api.createOneOffTask(title);
        await refreshData();
        pushToast(`Added "${title}"`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleCreateFirstRoadmap = useCallback(
    async (input: { name: string; color: string; targetDays: number; topicsText: string }) => {
      try {
        const topics = input.topicsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .map((title) => ({ title }));

        await api.createRoadmap({
          name: input.name,
          color: input.color,
          targetDays: input.targetDays,
          isPinned: true,
          milestones:
            topics.length > 0
              ? [{ title: "Milestone 1", topics }]
              : [{ title: "Getting Started", topics: [{ title: "First topic" }] }],
        });
        await refreshData();
        pushToast(`Created roadmap "${input.name}"`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const pinnedRoadmaps = useMemo(
    () => roadmaps.filter((r) => r.isPinned && !r.archivedAt),
    [roadmaps],
  );

  const displaySecs = useMemo(() => {
    if (!timer || !anchorRef.current) return (settings?.focusDurationMins ?? 25) * 60;
    return computeDisplaySeconds(
      anchorRef.current.payload,
      anchorRef.current.receivedAtPerfMs,
      nowPerfMs,
    );
  }, [timer, nowPerfMs, settings?.focusDurationMins]);

  const isFloatWindow =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("window") === "float";

  if (isFloatWindow) {
    const mins = Math.floor(Math.max(0, displaySecs) / 60);
    const secs = Math.max(0, displaySecs) % 60;
    const clockStr = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    const phaseLabel = !timer
      ? "Loading"
      : timer.phase === "idle"
        ? "Ready"
        : timer.isRunning
          ? timer.phase === "break"
            ? "Break"
            : "Focusing"
          : "Paused";

    return (
      <main className="min-h-screen bg-[var(--bg)] text-[var(--ink)] p-3 flex flex-col justify-between gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[0.6875rem] uppercase tracking-[0.08em] text-[var(--muted)]">
            {phaseLabel}
          </span>
          <span className="text-[0.75rem] font-medium truncate">
            {timer?.title || "Personal study"}
          </span>
        </div>

        <div
          className="text-[2.25rem] font-medium tabular-nums leading-none"
          style={{ color: timer?.isRunning ? "var(--running)" : "var(--ink)" }}
        >
          {clockStr}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className={`sn-btn flex-1 ${timer?.isRunning ? "sn-btn-running" : "sn-btn-primary"}`}
            onClick={() =>
              void runTimerCommand(timer?.isRunning ? api.timerPause : api.timerStart)
            }
          >
            {timer?.isRunning ? "Pause" : timer?.phase === "idle" ? "Start" : "Resume"}
          </button>
          {timer && timer.phase !== "idle" && (
            <button
              type="button"
              className="sn-btn"
              onClick={() => void runTimerCommand(api.timerStop)}
            >
              Stop
            </button>
          )}
          <button
            type="button"
            className="sn-btn"
            onClick={() => void api.focusMainWindow()}
          >
            Main
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="sn-app-shell">
      <Sidebar
        activeScreen={screen}
        onSelectScreen={(next) => {
          if (next === "roadmaps") setSelectedRoadmapId(null);
          setScreen(next);
        }}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        pinnedRoadmaps={pinnedRoadmaps}
        dashboardMetric={settings?.dashboardMetric ?? "topics"}
        displayStreak={stats?.displayStreak ?? 0}
        onOpenRoadmap={(id) => {
          setSelectedRoadmapId(id);
          setScreen("roadmaps");
        }}
      />

      <main className="sn-main">
        {errorBanner && (
          <div role="alert" className="sn-banner-error mb-6">
            <strong>Error:</strong> {errorBanner}
          </div>
        )}

        {screen === "today" && (
          <TodayScreen
            settings={settings}
            stats={stats}
            overview={overview}
            quote={quote}
            roadmaps={roadmaps}
            timer={timer}
            displaySecs={displaySecs}
            onSetMode={(mode: TimerMode) =>
              void runTimerCommand(() => api.timerSetMode(mode))
            }
            onStartTimer={() => void runTimerCommand(api.timerStart)}
            onPauseTimer={() => void runTimerCommand(api.timerPause)}
            onStopTimer={() => void runTimerCommand(api.timerStop)}
            onResetTimer={() => void runTimerCommand(api.timerReset)}
            onAddTime={(mins) => void runTimerCommand(() => api.timerAddTime(mins))}
            onOpenFloat={() =>
              void api.openFloatWindow().catch((err) => setErrorBanner(formatError(err)))
            }
            onConfigureSession={(inp) =>
              void runTimerCommand(() => api.timerConfigureSession(inp))
            }
            onFocusTopic={(topic) => void handleFocusTopic(topic)}
            onToggleTopic={(id, done, label) => void handleToggleTopic(id, done, label)}
            onToggleOneOff={(id, done, label) => void handleToggleOneOff(id, done, label)}
            onToggleSchedule={(id, date, done, label) =>
              void handleToggleSchedule(id, date, done, label)
            }
            onCreateOneOff={handleCreateOneOff}
            onCreateFirstRoadmap={handleCreateFirstRoadmap}
          />
        )}

        {screen === "roadmaps" && (
          <RoadmapsScreen
            selectedRoadmapId={selectedRoadmapId}
            onSelectRoadmap={setSelectedRoadmapId}
            onDataChanged={refreshData}
            onFocusTopic={(topic) => void handleFocusTopic(topic)}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "timetable" && (
          <TimetableScreen
            settings={settings}
            roadmaps={roadmaps}
            onDataChanged={refreshData}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "analytics" && (
          <AnalyticsScreen
            refreshSignal={(stats?.totalMinutes ?? 0) + (stats?.allTimeCompletedTopics ?? 0)}
            onOpenRoadmap={(id) => {
              setSelectedRoadmapId(id);
              setScreen("roadmaps");
            }}
            onError={setErrorBanner}
          />
        )}

        {screen === "logs" && (
          <LogsScreen
            roadmaps={roadmaps}
            refreshSignal={(stats?.totalMinutes ?? 0) + roadmaps.length}
            onDataChanged={refreshData}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "settings" && (
          <SettingsScreen
            settings={settings}
            onSaved={async () => {
              await refreshData();
              syncTimerState(await api.timerGetState());
            }}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectScreen={(next) => {
          if (next === "roadmaps") setSelectedRoadmapId(null);
          setScreen(next);
        }}
        onOpenRoadmap={(id) => {
          setSelectedRoadmapId(id);
          setScreen("roadmaps");
        }}
        roadmaps={roadmaps}
        availableTopics={overview?.availableTopics ?? []}
        timer={timer}
        onStartOrPauseTimer={() =>
          void runTimerCommand(timer?.isRunning ? api.timerPause : api.timerStart)
        }
        onStopTimer={() => void runTimerCommand(api.timerStop)}
        onFocusTopic={(topic) => void handleFocusTopic(topic)}
        onAddQuickTask={handleCreateOneOff}
      />

      <div className="sn-toast-host" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="sn-toast">
            <span>{t.message}</span>
            {t.undo && (
              <button
                type="button"
                className="sn-btn-quiet"
                onClick={() => {
                  const fn = t.undo;
                  setToasts((prev) => prev.filter((x) => x.id !== t.id));
                  if (fn) void fn();
                }}
              >
                Undo
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
