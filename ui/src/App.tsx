import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { CommandPalette } from "./components/CommandPalette";
import { CompanionWidget } from "./components/CompanionWidget";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FocusSanctuary } from "./components/FocusSanctuary";
import { Sidebar } from "./components/Sidebar";
import { SplashScreen } from "./components/SplashScreen";
import { Titlebar } from "./components/Titlebar";
import { AnalyticsScreen } from "./screens/AnalyticsScreen";
import { LogsScreen } from "./screens/LogsScreen";
import { RoadmapsScreen } from "./screens/RoadmapsScreen";
import { SettingsScreen, type StreakPrefs } from "./screens/SettingsScreen";
import { TimetableScreen } from "./screens/TimetableScreen";
import { TodayScreen } from "./screens/TodayScreen";
import type {
  ActiveThemeState,
  AppScreen,
  InstalledTheme,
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
import { playCompletionChime } from "./utils/chime";
import { applyThemeToDocument, resolveThemeState } from "./utils/theme";
import { checkForAppUpdate, isTauriRuntime } from "./utils/updater";

interface ToastItem {
  id: number;
  message: string;
  undo?: () => void | Promise<void>;
  quickLogTopic?: {
    topicId: string;
    roadmapId?: string | null;
    title: string;
  };
  markDoneTopic?: {
    topicId: string;
    title: string;
  };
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
  const [showSplash, setShowSplash] = useState(() => {
    try {
      return localStorage.getItem("studynexus_seen_splash") !== "1";
    } catch {
      return false;
    }
  });
  const [screen, setScreen] = useState<AppScreen>("today");
  const [selectedRoadmapId, setSelectedRoadmapId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [customThemes, setCustomThemes] = useState<InstalledTheme[]>([]);
  const [defaultDarkTheme, setDefaultDarkTheme] = useState<string>(() => {
    try {
      return localStorage.getItem("studynexus_default_dark_theme") || "dark";
    } catch {
      return "dark";
    }
  });
  const [defaultLightTheme, setDefaultLightTheme] = useState<string>(() => {
    try {
      return localStorage.getItem("studynexus_default_light_theme") || "light";
    } catch {
      return "light";
    }
  });
  const [resolvedTheme, setResolvedTheme] = useState<ActiveThemeState>(() => {
    try {
      const cached = localStorage.getItem("studynexus_active_theme_payload");
      if (cached) {
        const parsed = JSON.parse(cached) as ActiveThemeState;
        if (parsed && (parsed.base === "light" || parsed.base === "dark")) {
          applyThemeToDocument(parsed);
          return parsed;
        }
      }
      const fallback: ActiveThemeState = {
        id: localStorage.getItem("studynexus_theme") === "light" ? "light" : "dark",
        base: localStorage.getItem("studynexus_theme") === "light" ? "light" : "dark",
      };
      applyThemeToDocument(fallback);
      return fallback;
    } catch {
      return { id: "dark", base: "dark" };
    }
  });
  const baseTheme: "light" | "dark" = resolvedTheme.base;
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("studynexus_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [streakPrefs, setStreakPrefs] = useState<StreakPrefs>(() => {
    try {
      const raw = localStorage.getItem("studynexus_streak_prefs");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StreakPrefs>;
        return {
          showTitlebarStreak: parsed.showTitlebarStreak ?? true,
          showFreezes: parsed.showFreezes ?? true,
        };
      }
    } catch {
      // Ignore storage failures.
    }
    return { showTitlebarStreak: true, showFreezes: true };
  });
  const [customQuickLogId, setCustomQuickLogId] = useState<number | null>(null);
  const [customQuickLogMins, setCustomQuickLogMins] = useState<string>("25");
  const [settingsDirty, setSettingsDirty] = useState(false);
  const settingsSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const [fullscreenFocus, setFullscreenFocus] = useState(false);
  const [floatOpen, setFloatOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{
    screen: AppScreen;
    roadmapId: string | null;
  } | null>(null);

  const applyAndPersistTheme = useCallback((next: ActiveThemeState, persistNative: boolean) => {
    setResolvedTheme((prev) => {
      if (JSON.stringify(prev) === JSON.stringify(next)) return prev;
      return next;
    });
    applyThemeToDocument(next);
    try {
      localStorage.setItem("studynexus_theme", next.base);
      localStorage.setItem("studynexus_active_theme_payload", JSON.stringify(next));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void api.emitThemeChanged(next).catch(() => {});
      if (persistNative) {
        void api
          .updateDesktopPrefs({
            activeTheme: next.id,
            ...(next.base === "light"
              ? { defaultLightTheme: next.id }
              : { defaultDarkTheme: next.id }),
          })
          .catch(() => {});
      }
    }
  }, []);

  const selectThemeById = useCallback(
    (themeId: string, installedOverride?: InstalledTheme[]) => {
      const next = resolveThemeState(themeId, installedOverride ?? customThemes);
      if (next.base === "light") {
        setDefaultLightTheme(next.id);
        try {
          localStorage.setItem("studynexus_default_light_theme", next.id);
        } catch {
          // Ignore storage failures.
        }
      } else {
        setDefaultDarkTheme(next.id);
        try {
          localStorage.setItem("studynexus_default_dark_theme", next.id);
        } catch {
          // Ignore storage failures.
        }
      }
      applyAndPersistTheme(next, true);
    },
    [applyAndPersistTheme, customThemes],
  );

  const toggleBaseTheme = useCallback(() => {
    const targetId = baseTheme === "dark" ? defaultLightTheme : defaultDarkTheme;
    const next = resolveThemeState(targetId, customThemes);
    applyAndPersistTheme(next, true);
  }, [applyAndPersistTheme, baseTheme, customThemes, defaultDarkTheme, defaultLightTheme]);

  useEffect(() => {
    try {
      localStorage.setItem("studynexus_sidebar_collapsed", String(sidebarCollapsed));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem("studynexus_streak_prefs", JSON.stringify(streakPrefs));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [streakPrefs]);

  const [settings, setSettings] = useState<SettingsRecord | null>(null);
  const [stats, setStats] = useState<OverallStats | null>(null);
  const [overview, setOverview] = useState<TodayOverview | null>(null);
  const [quote, setQuote] = useState<QuoteOutput | null>(null);
  const [roadmaps, setRoadmaps] = useState<RoadmapSummary[]>([]);
  const [sessionCount, setSessionCount] = useState(0);
  const [dataVersion, setDataVersion] = useState(0);
  const [timer, setTimer] = useState<TimerSyncPayload | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [nowPerfMs, setNowPerfMs] = useState<number>(() => performance.now());

  const anchorRef = useRef<{ payload: TimerSyncPayload; receivedAtPerfMs: number } | null>(null);
  const lastRenderedSecsRef = useRef<number>(-1);
  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const notifiedSessionIdsRef = useRef<Set<string | number>>(new Set());
  const zoomRef = useRef<number>(1.0);
  const completionChimeEnabledRef = useRef<boolean>(true);
  const [keepAwakeFullscreen, setKeepAwakeFullscreen] = useState<boolean>(true);
  const overviewRef = useRef<TodayOverview | null>(null);
  overviewRef.current = overview;

  const lastBlurMsRef = useRef<number>(0);

  const scheduleToastDismiss = useCallback((id: number, delayMs: number) => {
    const existing = toastTimersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const handle = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, delayMs);
    toastTimersRef.current.set(id, handle);
  }, []);

  const pauseToastDismiss = useCallback((id: number) => {
    const existing = toastTimersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      toastTimersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback((id: number) => {
    pauseToastDismiss(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, [pauseToastDismiss]);

  const pushToast = useCallback(
    (message: string, undo?: () => void | Promise<void>) => {
      const id = ++toastSeqRef.current;
      setToasts((prev) => [...prev.slice(-2), { id, message, undo }]);
      scheduleToastDismiss(id, undo ? 8000 : 5000);
    },
    [scheduleToastDismiss],
  );

  const syncTimerState = useCallback((next: TimerSyncPayload) => {
    const now = performance.now();
    anchorRef.current = { payload: next, receivedAtPerfMs: now };
    lastRenderedSecsRef.current = computeDisplaySeconds(next, now, now);
    setNowPerfMs(now);
    setTimer(next);
  }, []);

  const prevFullscreenRef = useRef(false);
  const prevPhaseRef = useRef<TimerSyncPayload["phase"] | undefined>(undefined);

  // Sync OS fullscreen with FocusSanctuary only when state changes (skip initial mount).
  useEffect(() => {
    if (prevFullscreenRef.current === fullscreenFocus) return;
    prevFullscreenRef.current = fullscreenFocus;
    // Suppress Windows fullscreen transition blur events for 1.2s.
    lastBlurMsRef.current = Date.now() + 400;

    const isFloat =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("window") === "float";
    if (isFloat || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    void getCurrentWindow().setFullscreen(fullscreenFocus).catch(() => {});
  }, [fullscreenFocus]);

  // Auto-exit fullscreen only when an active session stops/completes back to idle.
  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    const nextPhase = timer?.phase;
    prevPhaseRef.current = nextPhase;
    if (prevPhase && prevPhase !== "idle" && nextPhase === "idle" && fullscreenFocus) {
      setFullscreenFocus(false);
    }
  }, [timer?.phase, fullscreenFocus]);

  // Strict Focus: count window blur events as interruptions while focusing.
  useEffect(() => {
    if (!settings?.strictFocus || !timer?.isRunning || timer.phase !== "focus") {
      return;
    }
    const onBlur = () => {
      const now = Date.now();
      if (now - lastBlurMsRef.current < 800) return;
      lastBlurMsRef.current = now;
      void api
        .timerRecordInterruption()
        .then((res) => {
          syncTimerState(res.timer);
          pushToast("Strict focus: window lost focus (interruption recorded)");
        })
        .catch(() => {});
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [settings?.strictFocus, timer?.isRunning, timer?.phase, syncTimerState, pushToast]);

  const isFloatWindow =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("window") === "float";

  const refreshData = useCallback(async () => {
    if (isFloatWindow) {
      const [nextOverview, nextRoadmaps] = await Promise.all([
        api.getTodayOverview(),
        api.listRoadmaps(),
      ]);
      setOverview(nextOverview);
      setRoadmaps(nextRoadmaps);
      setDataVersion((v) => v + 1);
      return;
    }
    const [nextSettings, nextStats, nextOverview, nextRoadmaps, nextQuote] =
      await Promise.all([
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
    setSessionCount(nextStats.totalSessions ?? 0);
    setDataVersion((v) => v + 1);
  }, [isFloatWindow]);

  const handleLoggedSession = useCallback(
    (logged: NonNullable<TimerActionResult["loggedSession"]>) => {
      if (notifiedSessionIdsRef.current.has(logged.id)) {
        return;
      }
      notifiedSessionIdsRef.current.add(logged.id);
      if (notifiedSessionIdsRef.current.size > 30) {
        const oldest = notifiedSessionIdsRef.current.values().next().value;
        if (oldest !== undefined) {
          notifiedSessionIdsRef.current.delete(oldest);
        }
      }

      if (completionChimeEnabledRef.current) {
        playCompletionChime();
      }
      const incompleteTopic =
        logged.durationMinutes >= 5 && logged.topicId
          ? overviewRef.current?.availableTopics.find((t) => t.topicId === logged.topicId)
          : undefined;
      if (incompleteTopic) {
        const id = ++toastSeqRef.current;
        setToasts((prev) => [
          ...prev.slice(-2),
          {
            id,
            message: `Logged ${logged.durationMinutes}m on "${incompleteTopic.title}". Mark topic completed?`,
            markDoneTopic: {
              topicId: incompleteTopic.topicId,
              title: incompleteTopic.title,
            },
          },
        ]);
        scheduleToastDismiss(id, 10000);
      } else {
        pushToast(`Logged ${logged.durationMinutes}m — ${logged.title}`);
      }
      void refreshData();
    },
    [pushToast, refreshData, scheduleToastDismiss],
  );

  useEffect(() => {
    document.title = `${SCREEN_TITLES[screen]} | StudyNexus`;
  }, [screen]);

  // Quiet startup update check (never blocks offline use or surfaces errors).
  useEffect(() => {
    if (isFloatWindow || !isTauriRuntime()) return;
    let cancelled = false;
    const timerId = window.setTimeout(() => {
      void checkForAppUpdate(6000)
        .then((update) => {
          if (!update) return;
          const version = update.version;
          void update.close().catch(() => {});
          if (!cancelled) {
            pushToast(`Update v${version} available — open Settings → General to install.`);
          }
        })
        .catch(() => {
          // Silently ignore offline / unreachable endpoint errors on startup.
        });
    }, 3500);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [isFloatWindow, pushToast]);

  useEffect(() => {
    let mounted = true;
    let unlistenState: (() => void) | undefined;
    let unlistenLogged: (() => void) | undefined;
    let unlistenData: (() => void) | undefined;
    let unlistenFloat: (() => void) | undefined;
    let unlistenTheme: (() => void) | undefined;
    let unlistenThemes: (() => void) | undefined;
    let unlistenPrefs: (() => void) | undefined;

    const onStorage = (e: StorageEvent) => {
      if (e.key === "studynexus_active_theme_payload" && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as ActiveThemeState;
          if (parsed && (parsed.base === "light" || parsed.base === "dark")) {
            setResolvedTheme((prev) =>
              JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed,
            );
            applyThemeToDocument(parsed);
          }
        } catch {
          // Ignore malformed payload.
        }
      }
    };
    window.addEventListener("storage", onStorage);

    const syncThemesFromDesktop = async (overrideActiveId?: string) => {
      try {
        const [prefs, installed] = await Promise.all([
          api.getDesktopPrefs(),
          api.listCustomThemes(),
        ]);
        if (!mounted) return;
        setCustomThemes(installed);
        zoomRef.current = prefs.zoomFactor;
        completionChimeEnabledRef.current = prefs.completionChimeEnabled ?? true;
        setKeepAwakeFullscreen(prefs.keepAwakeFullscreen ?? true);
        const darkPref = prefs.activeDarkThemeId || prefs.defaultDarkTheme || "dark";
        const lightPref = prefs.activeLightThemeId || prefs.defaultLightTheme || "light";
        setDefaultDarkTheme(darkPref);
        setDefaultLightTheme(lightPref);
        try {
          localStorage.setItem("studynexus_default_dark_theme", darkPref);
          localStorage.setItem("studynexus_default_light_theme", lightPref);
        } catch {
          // Ignore storage errors.
        }
        const targetId = overrideActiveId ?? prefs.activeTheme;
        const next = resolveThemeState(targetId, installed);
        setResolvedTheme((prev) =>
          JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
        );
        applyThemeToDocument(next);
        try {
          localStorage.setItem("studynexus_theme", next.base);
          localStorage.setItem("studynexus_active_theme_payload", JSON.stringify(next));
        } catch {
          // Ignore storage errors.
        }
      } catch {
        // Ignore outside Tauri.
      }
    };

    async function bootstrap() {
      try {
        const [, t] = await Promise.all([refreshData(), api.timerGetState()]);
        if (!mounted) return;
        syncTimerState(t);

        if ("__TAURI_INTERNALS__" in window) {
          void api
            .isFloatWindowOpen()
            .then((open) => {
              if (mounted) setFloatOpen(open);
            })
            .catch(() => {});
          void syncThemesFromDesktop();
          if (!isFloatWindow) {
            unlistenPrefs = await api.onDesktopPrefsChanged((prefs) => {
              if (!mounted) return;
              zoomRef.current = prefs.zoomFactor;
              completionChimeEnabledRef.current = prefs.completionChimeEnabled ?? true;
              setKeepAwakeFullscreen(prefs.keepAwakeFullscreen ?? true);
              if (prefs.activeDarkThemeId || prefs.defaultDarkTheme) {
                setDefaultDarkTheme(prefs.activeDarkThemeId || prefs.defaultDarkTheme);
              }
              if (prefs.activeLightThemeId || prefs.defaultLightTheme) {
                setDefaultLightTheme(prefs.activeLightThemeId || prefs.defaultLightTheme);
              }
            });
          }
          unlistenThemes = await api.onThemesChanged(() => {
            if (mounted) void syncThemesFromDesktop();
          });
          unlistenFloat = await api.onFloatState((open) => {
            if (mounted) setFloatOpen(open);
          });
          unlistenData = await api.onDataChanged(() => {
            if (mounted) void refreshData().catch((err) => setErrorBanner(formatError(err)));
          });
          unlistenTheme = await api.onThemeChanged((nextTheme) => {
            if (mounted && nextTheme && (nextTheme.base === "light" || nextTheme.base === "dark")) {
              setResolvedTheme((prev) =>
                JSON.stringify(prev) === JSON.stringify(nextTheme) ? prev : nextTheme,
              );
              applyThemeToDocument(nextTheme);
            }
          });
        }

        unlistenState = await api.onTimerState((payload) => {
          if (mounted) syncTimerState(payload);
        });
        unlistenLogged = await api.onSessionLogged((logged) => {
          if (!mounted) return;
          handleLoggedSession(logged);
        });
      } catch (err) {
        if (mounted) setErrorBanner(formatError(err));
      }
    }

    void bootstrap();
    return () => {
      mounted = false;
      window.removeEventListener("storage", onStorage);
      for (const timerId of toastTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      toastTimersRef.current.clear();
      unlistenState?.();
      unlistenLogged?.();
      unlistenData?.();
      unlistenFloat?.();
      unlistenTheme?.();
      unlistenThemes?.();
      unlistenPrefs?.();
    };
  }, [handleLoggedSession, isFloatWindow, pushToast, refreshData, syncTimerState]);

  const applyZoom = useCallback(
    (next: number) => {
      if (isFloatWindow || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
        return;
      }
      const clamped = Math.round(Math.min(1.5, Math.max(0.8, next)) * 10) / 10;
      if (clamped === zoomRef.current && next !== 1.0) return;
      zoomRef.current = clamped;
      void api
        .updateDesktopPrefs({ zoomFactor: clamped })
        .then((prefs) => {
          zoomRef.current = prefs.zoomFactor;
          pushToast(`Zoom ${Math.round(prefs.zoomFactor * 100)}%`);
        })
        .catch((err) => setErrorBanner(formatError(err)));
    },
    [isFloatWindow, pushToast],
  );

  // Bind Ctrl+K / Cmd+K for Command Palette, [ for sidebar collapse, and Ctrl/Cmd + / - / 0 for native zoom.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isFloatWindow && (e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          applyZoom(zoomRef.current + 0.1);
          return;
        }
        if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          applyZoom(zoomRef.current - 0.1);
          return;
        }
        if ((e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") && !e.shiftKey) {
          e.preventDefault();
          applyZoom(1.0);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (
        e.key === "[" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement) &&
        !(e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      }
    };
    let lastWheelZoomMs = 0;
    const onWheel = (e: WheelEvent) => {
      if (isFloatWindow || !(e.ctrlKey || e.metaKey) || e.altKey || e.deltaY === 0) {
        return;
      }
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelZoomMs < 80) return;
      lastWheelZoomMs = now;
      applyZoom(zoomRef.current + (e.deltaY < 0 ? 0.1 : -0.1));
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
    };
  }, [applyZoom, isFloatWindow]);

  // Compute MM:SS locally on a 250 ms check while running, updating React state only on 1s changes.
  useEffect(() => {
    if (!timer?.isRunning) return;
    const id = window.setInterval(() => {
      const now = performance.now();
      const anchor = anchorRef.current;
      if (!anchor) return;
      const nextSecs = computeDisplaySeconds(anchor.payload, anchor.receivedAtPerfMs, now);
      if (nextSecs !== lastRenderedSecsRef.current) {
        lastRenderedSecsRef.current = nextSecs;
        setNowPerfMs(now);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [timer?.isRunning]);

  const applyActionResult = useCallback(
    async (res: TimerActionResult) => {
      setErrorBanner(null);
      syncTimerState(res.timer);
      if (res.loggedSession) {
        handleLoggedSession(res.loggedSession);
      } else if (res.discardedShortSecs !== null) {
        pushToast(`Discarded ${res.discardedShortSecs}s session (< 60s)`);
      }
    },
    [handleLoggedSession, pushToast, syncTimerState],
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

  const pushQuickLogToast = useCallback(
    (topic: { topicId: string; roadmapId?: string | null; title: string }) => {
      const id = ++toastSeqRef.current;
      setToasts((prev) => [
        ...prev.slice(-2),
        {
          id,
          message: `Forgot timer? Log session for "${topic.title}"`,
          quickLogTopic: topic,
        },
      ]);
      scheduleToastDismiss(id, 10000);
    },
    [scheduleToastDismiss],
  );

  const handleQuickLogSession = useCallback(
    async (
      toastId: number,
      topic: { topicId: string; roadmapId?: string | null; title: string },
      durationMinutes: number,
    ) => {
      const mins = Math.max(1, Math.min(1440, Math.round(durationMinutes)));
      dismissToast(toastId);
      setCustomQuickLogId(null);
      try {
        await api.logSession({
          title: topic.title,
          roadmapId: topic.roadmapId ?? null,
          topicId: topic.topicId,
          durationMinutes: mins,
          mode: "focus",
          interruptions: 0,
        });
        await refreshData();
        pushToast(`Logged ${mins}m — ${topic.title}`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [dismissToast, pushToast, refreshData],
  );

  const handleToggleTopic = useCallback(
    async (topicId: string, done: boolean, label: string) => {
      try {
        const hadZeroToday = (stats?.todayMinutes ?? 0) === 0;
        await api.toggleTopic(topicId, done);
        await refreshData();
        if (done) {
          pushToast(`Completed "${label}"`, async () => {
            await api.toggleTopic(topicId, false);
            await refreshData();
          });
          if (hadZeroToday) {
            const match = (overview?.availableTopics ?? []).find((t) => t.topicId === topicId);
            pushQuickLogToast({
              topicId,
              roadmapId: match?.roadmapId ?? null,
              title: label,
            });
          }
        }
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [overview?.availableTopics, pushQuickLogToast, pushToast, refreshData, stats?.todayMinutes],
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
    async (title: string, time?: string | null) => {
      try {
        await api.createOneOffTask(title, time ?? null);
        await refreshData();
        pushToast(`Added "${title}"`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleDeleteOneOff = useCallback(
    async (taskId: string, label: string) => {
      try {
        await api.deleteOneOffTask(taskId);
        await refreshData();
        pushToast(`Deleted "${label}"`);
      } catch (err) {
        setErrorBanner(formatError(err));
      }
    },
    [pushToast, refreshData],
  );

  const handleClearCompletedOneOffs = useCallback(async () => {
    try {
      const count = await api.clearCompletedOneOffTasks();
      await refreshData();
      if (count > 0) {
        pushToast(`Cleared ${count} completed task${count === 1 ? "" : "s"}`);
      }
    } catch (err) {
      setErrorBanner(formatError(err));
    }
  }, [pushToast, refreshData]);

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

  const navigateTo = useCallback(
    (nextScreen: AppScreen, nextRoadmapId: string | null) => {
      setErrorBanner(null);
      if (screen === "settings" && nextScreen !== "settings" && settingsDirty) {
        setPendingNav({ screen: nextScreen, roadmapId: nextRoadmapId });
        return;
      }
      setPendingNav(null);
      setSelectedRoadmapId(nextRoadmapId);
      setScreen(nextScreen);
    },
    [screen, settingsDirty],
  );

  const handleToggleFloat = useCallback(async () => {
    try {
      const open = await api.toggleFloatWindow();
      setFloatOpen(open);
    } catch (err) {
      setErrorBanner(formatError(err));
    }
  }, []);

  const handleSplashComplete = useCallback(() => {
    try {
      localStorage.setItem("studynexus_seen_splash", "1");
    } catch {
      // ignore storage errors
    }
    setShowSplash(false);
  }, []);

  if (isFloatWindow) {
    return (
      <CompanionWidget
        timer={timer}
        displaySecs={displaySecs}
        overview={overview}
        roadmaps={roadmaps}
        timeFormat={settings?.timeFormat ?? "12h"}
        theme={baseTheme}
        onToggleTheme={toggleBaseTheme}
        onStartOrPause={() =>
          void runTimerCommand(timer?.isRunning ? api.timerPause : api.timerStart)
        }
        onStop={() => void runTimerCommand(api.timerStop)}
        onToggleOneOff={(id, done) =>
          void api
            .toggleOneOffTask(id, done)
            .then(() => refreshData())
            .catch((err) => setErrorBanner(formatError(err)))
        }
        onToggleSchedule={(id, date, done) =>
          void api
            .toggleScheduleCompletion(id, date, done)
            .then(() => refreshData())
            .catch((err) => setErrorBanner(formatError(err)))
        }
        onToggleTopic={(topicId, done) =>
          void api
            .toggleTopic(topicId, done)
            .then(() => refreshData())
            .catch((err) => setErrorBanner(formatError(err)))
        }
        onSelectTopic={(topic) => {
          if (!topic) {
            void runTimerCommand(() =>
              api.timerConfigureSession({
                roadmapId: null,
                topicId: null,
                title: "Personal study session",
              }),
            );
          } else {
            void handleFocusTopic(topic);
          }
        }}
      />
    );
  }

  return (
    <div
      className="sn-app-shell"
      data-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
    >
      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}
      <Titlebar
        activeScreen={screen}
        displayStreak={stats?.displayStreak ?? 0}
        freezesRemaining={stats?.freezesBanked ?? 0}
        showStreakPill={streakPrefs.showTitlebarStreak}
        showFreezes={streakPrefs.showFreezes}
        floatOpen={floatOpen}
        timerActive={Boolean(timer && timer.phase !== "idle")}
        timerRunning={Boolean(timer?.isRunning)}
        timerDisplaySecs={displaySecs}
        onGoToToday={() => navigateTo("today", null)}
        theme={baseTheme}
        onToggleTheme={toggleBaseTheme}
        onToggleFloat={() => void handleToggleFloat()}
        onOpenAnalytics={() => navigateTo("analytics", null)}
        onOpenSettings={() => navigateTo("settings", null)}
      />

      <div className="sn-workspace">
        <Sidebar
          activeScreen={screen}
          onSelectScreen={(next) => navigateTo(next, next === "roadmaps" ? null : selectedRoadmapId)}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onCollapse={() => setSidebarCollapsed(true)}
          pinnedRoadmaps={pinnedRoadmaps}
          dashboardMetric={settings?.dashboardMetric ?? "topics"}
          navCounts={{
            today:
              overview?.nextUp.filter((item) => item.itemType !== "ics" && !item.done).length ?? 0,
            roadmaps: roadmaps.filter((rm) => !rm.archivedAt).length,
            logs: sessionCount,
          }}
          onOpenRoadmap={(id) => navigateTo("roadmaps", id)}
        />

        <main className="sn-main">
        {sidebarCollapsed && (
          <button
            type="button"
            className="sn-sidebar-expand-btn"
            aria-label="Expand sidebar"
            title="Expand sidebar ([)"
            onClick={() => setSidebarCollapsed(false)}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
              <path d="M13 10l2 2-2 2" />
            </svg>
          </button>
        )}
        {pendingNav && (
          <div
            role="alert"
            className="sn-banner-warning mb-6 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <strong>Unsaved Settings changes.</strong> Discard changes and leave this screen?
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="sn-btn sn-btn-primary"
                onClick={() => {
                  const target = pendingNav;
                  void (async () => {
                    const ok = settingsSaveRef.current ? await settingsSaveRef.current() : true;
                    if (!ok) return;
                    setSettingsDirty(false);
                    setPendingNav(null);
                    setSelectedRoadmapId(target.roadmapId);
                    setScreen(target.screen);
                  })();
                }}
              >
                Save &amp; leave
              </button>
              <button
                type="button"
                className="sn-btn sn-btn-danger"
                onClick={() => {
                  const target = pendingNav;
                  setSettingsDirty(false);
                  setPendingNav(null);
                  setSelectedRoadmapId(target.roadmapId);
                  setScreen(target.screen);
                }}
              >
                Discard &amp; leave
              </button>
              <button
                type="button"
                className="sn-btn"
                onClick={() => setPendingNav(null)}
              >
                Stay on Settings
              </button>
            </div>
          </div>
        )}
        {errorBanner && (
          <div
            role="alert"
            className="sn-banner-error mb-6 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="min-w-0 break-words">
              <strong>Error:</strong> {errorBanner}
            </div>
            <button
              type="button"
              className="sn-btn shrink-0"
              onClick={() => setErrorBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        <ErrorBoundary key={screen} onReset={() => void refreshData()}>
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
            onStartTimer={() => {
              if (settings?.strictFocus && timer?.mode !== "continuous") {
                setFullscreenFocus(true);
              }
              void runTimerCommand(api.timerStart);
            }}
            showStreakProgress={streakPrefs.showTitlebarStreak}
            onPauseTimer={() => void runTimerCommand(api.timerPause)}
            onStopTimer={() => void runTimerCommand(api.timerStop)}
            onResetTimer={() => void runTimerCommand(api.timerReset)}
            onDiscardTimer={() => void runTimerCommand(api.timerDiscard)}
            onUpdateDurations={async (focusMins, breakMins) => {
              await api.updateSettings({
                focusDurationMins: focusMins,
                breakDurationMins: breakMins,
              });
              await refreshData();
              syncTimerState(await api.timerGetState());
              pushToast(`Timer updated: ${focusMins}m focus · ${breakMins}m break`);
            }}
            onAddTime={(mins) => void runTimerCommand(() => api.timerAddTime(mins))}
            onSkipBreak={() => void runTimerCommand(api.timerSkipBreak)}
            onEnterFullscreen={() => setFullscreenFocus(true)}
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
            onDeleteOneOff={(id, label) => void handleDeleteOneOff(id, label)}
            onClearCompletedOneOffs={() => void handleClearCompletedOneOffs()}
            onCreateFirstRoadmap={handleCreateFirstRoadmap}
            onDataChanged={refreshData}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "roadmaps" && (
          <RoadmapsScreen
            selectedRoadmapId={selectedRoadmapId}
            refreshSignal={dataVersion}
            onSelectRoadmap={setSelectedRoadmapId}
            onDataChanged={refreshData}
            onFocusTopic={(topic) => void handleFocusTopic(topic)}
            onTopicChecked={(topic) => {
              if ((stats?.todayMinutes ?? 0) === 0) {
                pushQuickLogToast(topic);
              }
            }}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "timetable" && (
          <TimetableScreen
            settings={settings}
            roadmaps={roadmaps}
            refreshSignal={dataVersion}
            onDataChanged={refreshData}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "analytics" && (
          <AnalyticsScreen
            overview={overview}
            roadmaps={roadmaps}
            timezone={settings?.timezone}
            refreshSignal={dataVersion}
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
            todayDate={overview?.todayDate}
            refreshSignal={dataVersion}
            onDataChanged={refreshData}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}

        {screen === "settings" && (
          <SettingsScreen
            settings={settings}
            timerActive={Boolean(timer && timer.phase !== "idle")}
            activeThemeId={resolvedTheme.id}
            customThemes={customThemes}
            onSelectTheme={(id, installedOverride) => selectThemeById(id, installedOverride)}
            onRefreshThemes={async () => {
              const list = await api.listCustomThemes();
              setCustomThemes(list);
              return list;
            }}
            streakPrefs={streakPrefs}
            onStreakPrefsChange={setStreakPrefs}
            onDirtyChange={setSettingsDirty}
            saveActionRef={settingsSaveRef}
            onSaved={async () => {
              setSettingsDirty(false);
              setPendingNav(null);
              await refreshData();
              syncTimerState(await api.timerGetState());
            }}
            onNotify={pushToast}
            onError={setErrorBanner}
          />
        )}
        </ErrorBoundary>
      </main>
      </div>

      <FocusSanctuary
        open={fullscreenFocus}
        keepAwakeFullscreen={keepAwakeFullscreen}
        timer={timer}
        settings={settings}
        activeRoadmap={
          timer?.roadmapId ? roadmaps.find((r) => r.id === timer.roadmapId) : undefined
        }
        displaySecs={displaySecs}
        onStartTimer={() => void runTimerCommand(api.timerStart)}
        onPauseTimer={() => void runTimerCommand(api.timerPause)}
        onStopTimer={() => void runTimerCommand(api.timerStop)}
        onAddTime={(mins) => void runTimerCommand(() => api.timerAddTime(mins))}
        onSkipBreak={() => void runTimerCommand(api.timerSkipBreak)}
        theme={baseTheme}
        onToggleTheme={toggleBaseTheme}
        onExitFullscreen={() => setFullscreenFocus(false)}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectScreen={(next) => {
          navigateTo(next, next === "roadmaps" ? null : selectedRoadmapId);
        }}
        onOpenRoadmap={(id) => {
          navigateTo("roadmaps", id);
        }}
        roadmaps={roadmaps}
        availableTopics={overview?.availableTopics ?? []}
        timer={timer}
        onStartOrPauseTimer={() =>
          void runTimerCommand(timer?.isRunning ? api.timerPause : api.timerStart)
        }
        onStopTimer={() => void runTimerCommand(api.timerStop)}
        onOpenFloat={() => void handleToggleFloat()}
        theme={baseTheme}
        onToggleTheme={toggleBaseTheme}
        onFocusTopic={(topic) => void handleFocusTopic(topic)}
        onAddQuickTask={handleCreateOneOff}
      />

      <div className="sn-toast-host" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="sn-toast"
            onMouseEnter={() => pauseToastDismiss(t.id)}
            onMouseLeave={() => scheduleToastDismiss(t.id, t.undo ? 4000 : 2500)}
            onFocus={() => pauseToastDismiss(t.id)}
            onBlur={() => scheduleToastDismiss(t.id, t.undo ? 4000 : 2500)}
          >
            <span className="min-w-0 break-words">{t.message}</span>
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              {t.quickLogTopic && (
                <>
                  <button
                    type="button"
                    className="sn-btn-quiet"
                    onClick={() => void handleQuickLogSession(t.id, t.quickLogTopic!, 15)}
                  >
                    +15m
                  </button>
                  <button
                    type="button"
                    className="sn-btn-quiet"
                    onClick={() => void handleQuickLogSession(t.id, t.quickLogTopic!, 30)}
                  >
                    +30m
                  </button>
                  {customQuickLogId === t.id ? (
                    <form
                      className="inline-flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = Number(customQuickLogMins);
                        if (Number.isFinite(val) && val >= 1) {
                          void handleQuickLogSession(t.id, t.quickLogTopic!, val);
                        }
                      }}
                    >
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        aria-label="Custom minutes"
                        className="sn-input w-14 py-0.5 px-1.5 text-[11.5px] tabular-nums"
                        value={customQuickLogMins}
                        onChange={(e) => setCustomQuickLogMins(e.target.value)}
                      />
                      <button type="submit" className="sn-btn-quiet">
                        Log
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="sn-btn-quiet"
                      onClick={() => {
                        pauseToastDismiss(t.id);
                        setCustomQuickLogId(t.id);
                      }}
                    >
                      Custom
                    </button>
                  )}
                </>
              )}
              {t.markDoneTopic && (
                <>
                  <button
                    type="button"
                    className="sn-btn-quiet"
                    onClick={() => dismissToast(t.id)}
                  >
                    Keep Active
                  </button>
                  <button
                    type="button"
                    className="sn-btn-quiet font-semibold"
                    onClick={() => {
                      const target = t.markDoneTopic!;
                      dismissToast(t.id);
                      void api
                        .toggleTopic(target.topicId, true)
                        .then(() => {
                          pushToast(`Marked "${target.title}" completed`);
                          void refreshData();
                        })
                        .catch((err) => setErrorBanner(formatError(err)));
                    }}
                  >
                    Mark Done
                  </button>
                </>
              )}
              {t.undo && (
                <button
                  type="button"
                  className="sn-btn-quiet"
                  onClick={() => {
                    const fn = t.undo;
                    dismissToast(t.id);
                    if (fn) {
                      void Promise.resolve(fn()).catch((err) =>
                        setErrorBanner(formatError(err)),
                      );
                    }
                  }}
                >
                  Undo
                </button>
              )}
              <button
                type="button"
                className="sn-btn-quiet"
                aria-label="Dismiss notification"
                onClick={() => {
                  if (customQuickLogId === t.id) setCustomQuickLogId(null);
                  dismissToast(t.id);
                }}
              >
                {t.quickLogTopic ? "Dismiss" : "×"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
