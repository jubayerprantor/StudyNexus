import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { api } from "../api";
import type { Update } from "@tauri-apps/plugin-updater";
import type {
  BackupImportSummary,
  BackupSyncStatus,
  CompletedTaskRetention,
  DesktopPrefs,
  DiagnosticsInfo,
  InstalledTheme,
  SettingsRecord,
  StreakPolicyState,
  TimerMode,
} from "../types";
import { formatError } from "../utils/format";
import {
  APP_DISPLAY_VERSION,
  checkForAppUpdate,
  downloadAppUpdate,
  formatUpdateBytes,
  installAndRestartUpdate,
  isTauriRuntime,
  type UpdateCheckState,
} from "../utils/updater";

export interface StreakPrefs {
  showTitlebarStreak: boolean;
  showFreezes: boolean;
}

interface SettingsScreenProps {
  settings: SettingsRecord | null;
  timerActive?: boolean;
  activeThemeId: string;
  customThemes: InstalledTheme[];
  onSelectTheme: (themeId: string, installedOverride?: InstalledTheme[]) => void;
  onRefreshThemes: () => Promise<InstalledTheme[]>;
  streakPrefs: StreakPrefs;
  onStreakPrefsChange: (next: StreakPrefs) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

const FALLBACK_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Dhaka",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function getAvailableTimezones(currentTz: string): string[] {
  const intlAny = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };
  const base =
    typeof intlAny.supportedValuesOf === "function"
      ? intlAny.supportedValuesOf("timeZone")
      : FALLBACK_TIMEZONES;
  if (currentTz && !base.includes(currentTz)) {
    return [currentTz, ...base];
  }
  return base;
}

export function SettingsScreen({
  settings,
  timerActive = false,
  activeThemeId,
  customThemes,
  onSelectTheme,
  onRefreshThemes,
  streakPrefs,
  onStreakPrefsChange,
  onDirtyChange,
  onSaved,
  onNotify,
  onError,
}: SettingsScreenProps) {
  const [settingsTab, setSettingsTab] = useState<
    "general" | "focus" | "desktop" | "streaks" | "data"
  >("general");
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [timeFormat, setTimeFormat] = useState<"12h" | "24h">("24h");
  const [defaultTimerStyle, setDefaultTimerStyle] = useState<TimerMode>("focus");
  const [focusDurationMins, setFocusDurationMins] = useState("25");
  const [breakDurationMins, setBreakDurationMins] = useState("5");
  const [timerIncrementMins, setTimerIncrementMins] = useState("5");
  const [strictFocus, setStrictFocus] = useState(false);
  const [autoConsumeFreeze, setAutoConsumeFreeze] = useState(true);
  const [autoStartPomodoro, setAutoStartPomodoro] = useState(false);
  const [showQuote, setShowQuote] = useState(true);
  const [customQuoteText, setCustomQuoteText] = useState("");
  const [customQuoteAuthor, setCustomQuoteAuthor] = useState("");
  const [dashboardMetric, setDashboardMetric] = useState<"topics" | "milestones">("topics");
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState("120");
  const [yearlyGoalHours, setYearlyGoalHours] = useState("300");
  const [completedTaskRetention, setCompletedTaskRetention] =
    useState<CompletedTaskRetention>("next_day");
  const [saving, setSaving] = useState(false);

  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [busyBackup, setBusyBackup] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    rawJson: string;
    mode: "merge" | "replace";
  } | null>(null);
  const [lastImport, setLastImport] = useState<BackupImportSummary | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const themeInputRef = useRef<HTMLInputElement>(null);

  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefs | null>(null);
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [busyDesktop, setBusyDesktop] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<"Saved" | "Saving…">("Saved");
  const autoSaveTimerRef = useRef<number | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const [updateState, setUpdateState] = useState<UpdateCheckState>({ status: "idle" });
  const pendingUpdateRef = useRef<Update | null>(null);
  const [syncStatus, setSyncStatus] = useState<BackupSyncStatus | null>(null);
  const [busySync, setBusySync] = useState(false);
  const [pendingCloudRestore, setPendingCloudRestore] = useState<"local" | "gdrive" | null>(null);

  const [policyState, setPolicyState] = useState<StreakPolicyState | null>(null);
  const [streakMode, setStreakMode] = useState<"standard" | "strict" | "flexible">("standard");
  const [minDailyMinutes, setMinDailyMinutes] = useState("15");
  const [restWeekdays, setRestWeekdays] = useState<number[]>([]);

  function syncDraftFromSettings(src: SettingsRecord) {
    setName(src.name ?? "");
    setNickname(src.nickname ?? "");
    setTimezone(src.timezone);
    setTimeFormat(src.timeFormat);
    setDefaultTimerStyle(src.defaultTimerStyle);
    setFocusDurationMins(String(src.focusDurationMins));
    setBreakDurationMins(String(src.breakDurationMins));
    setTimerIncrementMins(String(src.timerIncrementMins));
    setStrictFocus(src.strictFocus);
    setAutoConsumeFreeze(src.autoConsumeFreeze);
    setAutoStartPomodoro(src.autoStartPomodoro);
    setShowQuote(src.showQuote);
    setCustomQuoteText(src.customQuoteText ?? "");
    setCustomQuoteAuthor(src.customQuoteAuthor ?? "");
    setDashboardMetric(src.dashboardMetric);
    setDailyGoalMinutes(String(src.dailyGoalMinutes));
    setYearlyGoalHours(String(src.yearlyGoalHours));
    setCompletedTaskRetention(src.completedTaskRetention ?? "next_day");
  }

  useEffect(() => {
    if (!settings) return;
    syncDraftFromSettings(settings);
  }, [settings]);

  useEffect(() => {
    let active = true;
    let unlistenPrefs: (() => void) | undefined;
    let unlistenSync: (() => void) | undefined;
    void Promise.all([
      api.getDesktopPrefs(),
      api.getDiagnosticsInfo(),
      api.getBackupSyncStatus(),
      api.getStreakPolicy(),
    ])
      .then(([prefs, diag, sync, pol]) => {
        if (!active) return;
        setDesktopPrefs(prefs);
        setDiagnostics(diag);
        setSyncStatus(sync);
        setPolicyState(pol);
        setStreakMode(pol.streakMode);
        setMinDailyMinutes(String(pol.minDailyMinutes));
        setRestWeekdays(pol.restWeekdays);
      })
      .catch(() => {
        // Ignore if running outside Tauri shell
      });
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void api
        .onDesktopPrefsChanged((prefs) => {
          if (active) {
            setDesktopPrefs(prefs);
          }
        })
        .then((fn) => {
          unlistenPrefs = fn;
        })
        .catch(() => {});
      void api
        .onBackupSyncChanged(() => {
          if (!active) return;
          void api
            .getBackupSyncStatus()
            .then((s) => {
              if (active) setSyncStatus(s);
            })
            .catch(() => {});
        })
        .then((fn) => {
          unlistenSync = fn;
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      unlistenPrefs?.();
      unlistenSync?.();
    };
  }, []);

  const parsedNumeric = useMemo(() => {
    const parsePos = (raw: string, min: number, max: number): number | null => {
      if (!raw.trim()) return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      const rounded = Math.round(n);
      if (rounded < min || rounded > max) return null;
      return rounded;
    };
    return {
      focus: parsePos(focusDurationMins, 1, 360),
      brk: parsePos(breakDurationMins, 1, 120),
      inc: parsePos(timerIncrementMins, 1, 60),
      daily: parsePos(dailyGoalMinutes, 1, 1440),
      yearly: parsePos(yearlyGoalHours, 1, 8760),
      minDaily: parsePos(minDailyMinutes, 10, 240),
    };
  }, [
    breakDurationMins,
    dailyGoalMinutes,
    focusDurationMins,
    minDailyMinutes,
    timerIncrementMins,
    yearlyGoalHours,
  ]);

  const isSettingsDirty = useMemo(() => {
    if (!settings) return false;
    if (
      parsedNumeric.focus === null ||
      parsedNumeric.brk === null ||
      parsedNumeric.inc === null ||
      parsedNumeric.daily === null ||
      parsedNumeric.yearly === null
    ) {
      return false;
    }
    return (
      name !== (settings.name ?? "") ||
      nickname !== (settings.nickname ?? "") ||
      timezone !== settings.timezone ||
      timeFormat !== settings.timeFormat ||
      defaultTimerStyle !== settings.defaultTimerStyle ||
      parsedNumeric.focus !== settings.focusDurationMins ||
      parsedNumeric.brk !== settings.breakDurationMins ||
      parsedNumeric.inc !== settings.timerIncrementMins ||
      strictFocus !== settings.strictFocus ||
      autoConsumeFreeze !== settings.autoConsumeFreeze ||
      autoStartPomodoro !== settings.autoStartPomodoro ||
      showQuote !== settings.showQuote ||
      customQuoteText !== (settings.customQuoteText ?? "") ||
      customQuoteAuthor !== (settings.customQuoteAuthor ?? "") ||
      dashboardMetric !== settings.dashboardMetric ||
      parsedNumeric.daily !== settings.dailyGoalMinutes ||
      parsedNumeric.yearly !== settings.yearlyGoalHours ||
      completedTaskRetention !== (settings.completedTaskRetention ?? "next_day")
    );
  }, [
    autoConsumeFreeze,
    autoStartPomodoro,
    completedTaskRetention,
    customQuoteAuthor,
    customQuoteText,
    dashboardMetric,
    defaultTimerStyle,
    name,
    nickname,
    parsedNumeric,
    settings,
    showQuote,
    strictFocus,
    timeFormat,
    timezone,
  ]);

  const isPolicyDirty = useMemo(() => {
    if (!policyState) return false;
    return (
      streakMode !== policyState.streakMode ||
      (parsedNumeric.minDaily ?? policyState.minDailyMinutes) !== policyState.minDailyMinutes ||
      JSON.stringify([...restWeekdays].sort()) !==
        JSON.stringify([...policyState.restWeekdays].sort())
    );
  }, [parsedNumeric.minDaily, policyState, restWeekdays, streakMode]);

  useEffect(() => {
    onDirtyChange?.(isPolicyDirty);
  }, [isPolicyDirty, onDirtyChange]);

  const timezones = useMemo(() => getAvailableTimezones(timezone), [timezone]);

  const headingId = useId();
  const nameId = useId();
  const nickId = useId();
  const tzId = useId();
  const tzListId = useId();
  const fmtId = useId();
  const styleId = useId();
  const focusId = useId();
  const breakId = useId();
  const incId = useId();
  const dailyId = useId();
  const yearlyId = useId();
  const metricId = useId();
  const taskRetentionId = useId();
  const quoteTextId = useId();
  const quoteAuthorId = useId();
  const importModeId = useId();
  const importFileId = useId();
  const freezeCapId = useId();
  const themeSelectId = useId();
  const defaultDarkId = useId();
  const defaultLightId = useId();

  const commitSettings = useCallback(async () => {
    if (!settings) return;
    try {
      setAutoSaveState("Saving…");
      await api.updateSettings({
        name: name.trim() || null,
        nickname: nickname.trim() || null,
        timezone,
        timeFormat,
        defaultTimerStyle,
        focusDurationMins: parsedNumeric.focus ?? settings.focusDurationMins,
        breakDurationMins: parsedNumeric.brk ?? settings.breakDurationMins,
        timerIncrementMins: parsedNumeric.inc ?? settings.timerIncrementMins,
        strictFocus,
        autoConsumeFreeze: streakMode !== "strict",
        autoStartPomodoro,
        showQuote,
        customQuoteText: customQuoteText.trim() || null,
        customQuoteAuthor: customQuoteAuthor.trim() || null,
        dashboardMetric,
        dailyGoalMinutes: parsedNumeric.daily ?? settings.dailyGoalMinutes,
        yearlyGoalHours: parsedNumeric.yearly ?? settings.yearlyGoalHours,
        completedTaskRetention,
      });
      await onSaved();
      setAutoSaveState("Saved");
    } catch (err) {
      setAutoSaveState("Saved");
      onError(formatError(err));
    }
  }, [
    autoStartPomodoro,
    completedTaskRetention,
    customQuoteAuthor,
    customQuoteText,
    dashboardMetric,
    defaultTimerStyle,
    name,
    nickname,
    onError,
    onSaved,
    parsedNumeric,
    settings,
    showQuote,
    streakMode,
    strictFocus,
    timeFormat,
    timezone,
  ]);

  useEffect(() => {
    if (!isSettingsDirty) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    setAutoSaveState("Saving…");
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void commitSettings();
    }, 400);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [commitSettings, isSettingsDirty]);

  async function handleApplyPolicy(e: FormEvent) {
    e.preventDefault();
    try {
      setSaving(true);
      const nextPolicy = await api.updateStreakPolicy({
        streakMode,
        minDailyMinutes: Math.max(10, parsedNumeric.minDaily ?? 15),
        restWeekdays,
      });
      setPolicyState(nextPolicy);
      setStreakMode(nextPolicy.streakMode);
      setMinDailyMinutes(String(nextPolicy.minDailyMinutes));
      setRestWeekdays(nextPolicy.restWeekdays);
      await onSaved();
      onNotify("Streak policy updated.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="pb-2.5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="sn-kicker">Settings</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Preferences &amp; defaults
          </h1>
          <p className="mt-1 text-[0.8125rem] text-[var(--muted)]">
            Stored locally in SQLite. Settings auto-save; Streak Policy changes use Apply.
          </p>
        </div>
        <span className="inline-flex items-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--muted)]">
          {autoSaveState}
        </span>
      </header>

      <div role="tablist" aria-label="Settings sections" className="sn-mode-bar mb-4">
        {(
          [
            { id: "general", label: "General" },
            { id: "focus", label: "Focus" },
            { id: "desktop", label: "Desktop" },
            { id: "streaks", label: "Streaks" },
            { id: "data", label: "Data & Backup" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={settingsTab === t.id}
            className="sn-mode-tab"
            onClick={() => setSettingsTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="sn-settings-body">
        {settingsTab === "general" && (
          <div className="sn-settings-form">
            <div className="sn-settings-grid">
              {/* LEFT COLUMN: PROFILE */}
              <section className="min-w-0" aria-label="Profile">
                <h2 className="sn-settings-heading">Profile</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor={nameId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Full name
                    </label>
                    <input
                      id={nameId}
                      type="text"
                      className="sn-input"
                      placeholder="Optional"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>

                  <div>
                    <label htmlFor={nickId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Greeting nickname
                    </label>
                    <input
                      id={nickId}
                      type="text"
                      className="sn-input"
                      placeholder="Shown on Today screen"
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                    />
                  </div>
                </div>
              </section>

              <div className="sn-vertical-rule" aria-hidden="true" />

              {/* RIGHT COLUMN: TIMEZONE & GOALS */}
              <section className="min-w-0" aria-label="Timezone and goals">
                <h2 className="sn-settings-heading">Timezone &amp; goals</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor={tzId} className="block text-[0.75rem] text-[var(--muted)]">
                        IANA Timezone
                      </label>
                      <button
                        type="button"
                        className="text-[0.75rem] text-[var(--accent)] hover:underline cursor-pointer"
                        onClick={() => {
                          const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
                          if (sysTz) setTimezone(sysTz);
                        }}
                      >
                        Use system timezone
                      </button>
                    </div>
                    <input
                      id={tzId}
                      type="text"
                      list={tzListId}
                      required
                      className="sn-input"
                      placeholder="e.g. America/New_York or UTC"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    />
                    <datalist id={tzListId}>
                      {timezones.map((tz) => (
                        <option key={tz} value={tz} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label htmlFor={fmtId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Clock format
                    </label>
                    <select
                      id={fmtId}
                      className="sn-input"
                      value={timeFormat}
                      onChange={(e) => setTimeFormat(e.target.value as "12h" | "24h")}
                    >
                      <option value="24h">24-hour (14:30)</option>
                      <option value="12h">12-hour (2:30 PM)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor={dailyId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Daily goal (minutes)
                    </label>
                    <input
                      id={dailyId}
                      type="text"
                      inputMode="numeric"
                      required
                      className="sn-input tabular-nums"
                      value={dailyGoalMinutes}
                      onChange={(e) => setDailyGoalMinutes(e.target.value.replace(/\D+/g, ""))}
                      onBlur={() => {
                        if (!dailyGoalMinutes.trim() && settings) {
                          setDailyGoalMinutes(String(settings.dailyGoalMinutes));
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor={yearlyId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Yearly goal (hours)
                    </label>
                    <input
                      id={yearlyId}
                      type="text"
                      inputMode="numeric"
                      required
                      className="sn-input tabular-nums"
                      value={yearlyGoalHours}
                      onChange={(e) => setYearlyGoalHours(e.target.value.replace(/\D+/g, ""))}
                      onBlur={() => {
                        if (!yearlyGoalHours.trim() && settings) {
                          setYearlyGoalHours(String(settings.yearlyGoalHours));
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor={metricId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Sidebar progress metric
                    </label>
                    <select
                      id={metricId}
                      className="sn-input"
                      value={dashboardMetric}
                      onChange={(e) =>
                        setDashboardMetric(e.target.value as "topics" | "milestones")
                      }
                    >
                      <option value="topics">Topics completed</option>
                      <option value="milestones">Milestones completed</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor={taskRetentionId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Auto-clear completed tasks
                    </label>
                    <select
                      id={taskRetentionId}
                      className="sn-input"
                      value={completedTaskRetention}
                      onChange={(e) =>
                        setCompletedTaskRetention(e.target.value as CompletedTaskRetention)
                      }
                    >
                      <option value="next_day">Next day</option>
                      <option value="after_7_days">After 7 days</option>
                      <option value="never">Never</option>
                    </select>
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}

        {settingsTab === "focus" && (
          <div className="sn-settings-form">
            <div className="sn-settings-grid">
              {/* LEFT COLUMN: TIMER DEFAULTS */}
              <section className="min-w-0" aria-label="Timer defaults">
                <h2 className="sn-settings-heading">Timer defaults</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor={styleId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Default timer style
                    </label>
                    <select
                      id={styleId}
                      className="sn-input"
                      value={defaultTimerStyle}
                      onChange={(e) => setDefaultTimerStyle(e.target.value as TimerMode)}
                    >
                      <option value="focus">Focus</option>
                      <option value="pomodoro">Pomodoro</option>
                      <option value="continuous">Continuous</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor={incId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Quick increment (+minutes)
                    </label>
                    <input
                      id={incId}
                      type="text"
                      inputMode="numeric"
                      required
                      className="sn-input tabular-nums"
                      value={timerIncrementMins}
                      onChange={(e) => setTimerIncrementMins(e.target.value.replace(/\D+/g, ""))}
                      onBlur={() => {
                        if (!timerIncrementMins.trim() && settings) {
                          setTimerIncrementMins(String(settings.timerIncrementMins));
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor={focusId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Focus duration (minutes)
                    </label>
                    <input
                      id={focusId}
                      type="text"
                      inputMode="numeric"
                      required
                      className="sn-input tabular-nums"
                      value={focusDurationMins}
                      onChange={(e) => setFocusDurationMins(e.target.value.replace(/\D+/g, ""))}
                      onBlur={() => {
                        if (!focusDurationMins.trim() && settings) {
                          setFocusDurationMins(String(settings.focusDurationMins));
                        }
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor={breakId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                      Pomodoro break (minutes)
                    </label>
                    <input
                      id={breakId}
                      type="text"
                      inputMode="numeric"
                      required
                      className="sn-input tabular-nums"
                      value={breakDurationMins}
                      onChange={(e) => setBreakDurationMins(e.target.value.replace(/\D+/g, ""))}
                      onBlur={() => {
                        if (!breakDurationMins.trim() && settings) {
                          setBreakDurationMins(String(settings.breakDurationMins));
                        }
                      }}
                    />
                  </div>
                </div>

                <div className="mt-3 flex flex-col gap-0.5">
                  <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={autoStartPomodoro}
                        onChange={(e) => setAutoStartPomodoro(e.target.checked)}
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">
                      Auto-start next Pomodoro focus phase after break ends
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={strictFocus}
                        onChange={(e) => setStrictFocus(e.target.checked)}
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">
                      Strict focus mode (fullscreen + track window focus losses)
                    </span>
                  </label>
                </div>
              </section>

              <div className="sn-vertical-rule" aria-hidden="true" />

              {/* RIGHT COLUMN: DAILY QUOTE */}
              <section className="min-w-0" aria-label="Daily quote">
                <h2 className="sn-settings-heading">Daily quote</h2>
                <label className="flex items-center gap-2 cursor-pointer min-h-[44px] mb-2">
                  <span className="sn-chk">
                    <input
                      type="checkbox"
                      checked={showQuote}
                      onChange={(e) => setShowQuote(e.target.checked)}
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span className="text-[0.875rem]">Show daily quote on Today screen</span>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor={quoteTextId}
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Custom quote text (optional)
                    </label>
                    <input
                      id={quoteTextId}
                      type="text"
                      className="sn-input"
                      placeholder="Leave blank to rotate bundled quotes"
                      value={customQuoteText}
                      onChange={(e) => setCustomQuoteText(e.target.value)}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={quoteAuthorId}
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Author
                    </label>
                    <input
                      id={quoteAuthorId}
                      type="text"
                      className="sn-input"
                      placeholder="Optional"
                      value={customQuoteAuthor}
                      onChange={(e) => setCustomQuoteAuthor(e.target.value)}
                    />
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}

        {settingsTab === "desktop" && (
          <div className="sn-settings-grid">
            {/* LEFT COLUMN: DESKTOP & STARTUP */}
            <section className="min-w-0" aria-label="Desktop and startup">
              <h2 className="sn-settings-heading">Desktop &amp; startup</h2>
              <div className="flex flex-col gap-0.5">
                <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                  <span className="sn-chk">
                    <input
                      type="checkbox"
                      disabled={busyDesktop || !desktopPrefs}
                      checked={desktopPrefs?.launchAtStartup ?? false}
                      onChange={(e) =>
                        void updateDesktopPref({ launchAtStartup: e.target.checked })
                      }
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span className="text-[0.875rem]">Launch StudyNexus at OS startup</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                  <span className="sn-chk">
                    <input
                      type="checkbox"
                      disabled={busyDesktop || !desktopPrefs}
                      checked={desktopPrefs?.startMinimizedToTray ?? false}
                      onChange={(e) =>
                        void updateDesktopPref({ startMinimizedToTray: e.target.checked })
                      }
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span className="text-[0.875rem]">Start minimized to system tray</span>
                </label>
              </div>

              <div className="mt-3">
                <div className="block text-[0.75rem] text-[var(--muted)] mb-1">
                  Companion widget global shortcut
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`sn-btn font-mono text-[0.8125rem] min-w-[180px] justify-center ${
                      recordingShortcut ? "sn-btn-primary" : ""
                    }`}
                    disabled={busyDesktop || !desktopPrefs}
                    onClick={() => setRecordingShortcut((r) => !r)}
                    onBlur={() => setRecordingShortcut(false)}
                    onKeyDown={(e: ReactKeyboardEvent<HTMLButtonElement>) => {
                      if (!recordingShortcut) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        setRecordingShortcut(false);
                        return;
                      }
                      const modifierOnly = ["Control", "Shift", "Alt", "Meta"].includes(e.key);
                      if (modifierOnly) return;
                      if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return;
                      const parts: string[] = [];
                      if (e.ctrlKey) parts.push("Ctrl");
                      if (e.altKey) parts.push("Alt");
                      if (e.shiftKey) parts.push("Shift");
                      if (e.metaKey) parts.push("Super");
                      const keyLabel =
                        e.key === " "
                          ? "Space"
                          : e.key.length === 1
                            ? e.key.toUpperCase()
                            : e.key;
                      parts.push(keyLabel);
                      const combo = parts.join("+");
                      setRecordingShortcut(false);
                      void updateDesktopPref({ widgetShortcut: combo });
                    }}
                  >
                    {recordingShortcut
                      ? "Click, then press keys… (Esc cancels)"
                      : desktopPrefs?.widgetShortcut || "Ctrl+Shift+Space"}
                  </button>
                  <button
                    type="button"
                    className="sn-btn"
                    disabled={
                      busyDesktop ||
                      !desktopPrefs ||
                      desktopPrefs.widgetShortcut === "Ctrl+Shift+Space"
                    }
                    onClick={() =>
                      void updateDesktopPref({ widgetShortcut: "Ctrl+Shift+Space" })
                    }
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className="sn-settings-divider space-y-3" aria-label="Notifications and reminders">
                <h3 className="sn-settings-heading">Notifications</h3>
                <div>
                  <label className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    Class &amp; .ics event pre-reminder
                  </label>
                  <select
                    className="sn-input max-w-[14rem]"
                    disabled={busyDesktop || !desktopPrefs}
                    value={desktopPrefs?.classReminderMinutes ?? 10}
                    onChange={(e) =>
                      void updateDesktopPref({ classReminderMinutes: Number(e.target.value) })
                    }
                  >
                    <option value={0}>Off</option>
                    <option value={5}>5 minutes before</option>
                    <option value={10}>10 minutes before</option>
                    <option value={15}>15 minutes before</option>
                  </select>
                </div>

                <label className="flex items-center gap-2.5 text-sm cursor-pointer min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={desktopPrefs?.taskRemindersEnabled ?? true}
                    disabled={busyDesktop || !desktopPrefs}
                    onChange={(e) =>
                      void updateDesktopPref({ taskRemindersEnabled: e.target.checked })
                    }
                  />
                  <span>Timed one-off task reminders (Windows popup)</span>
                </label>

                <div className="space-y-1">
                  <label className="flex items-center gap-2.5 text-sm cursor-pointer min-h-[44px]">
                    <input
                      type="checkbox"
                      checked={desktopPrefs?.streakNudgeEnabled ?? false}
                      disabled={busyDesktop || !desktopPrefs}
                      onChange={(e) =>
                        void updateDesktopPref({ streakNudgeEnabled: e.target.checked })
                      }
                    />
                    <span>Daily streak reminder</span>
                  </label>
                  <p className="pl-6 text-xs text-[var(--muted)]">
                    Desktop notification at {desktopPrefs?.streakNudgeTime ?? "20:00"} if you haven&apos;t hit today&apos;s streak minimum yet.
                  </p>
                  {(desktopPrefs?.streakNudgeEnabled ?? false) && (
                    <div className="pl-6 pt-1 flex items-center gap-2">
                      <label className="text-xs text-[var(--muted)]">Reminder time</label>
                      <input
                        type="time"
                        className="sn-input w-[116px] tabular-nums"
                        disabled={busyDesktop || !desktopPrefs}
                        value={desktopPrefs?.streakNudgeTime ?? "20:00"}
                        onChange={(e) =>
                          void updateDesktopPref({ streakNudgeTime: e.target.value })
                        }
                      />
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2.5 text-sm cursor-pointer min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={desktopPrefs?.completionChimeEnabled ?? true}
                    disabled={busyDesktop || !desktopPrefs}
                    onChange={(e) =>
                      void updateDesktopPref({ completionChimeEnabled: e.target.checked })
                    }
                  />
                  <span>Play subtle completion chime on focus/break end</span>
                </label>
              </div>
            </section>

            <div className="sn-vertical-rule" aria-hidden="true" />

            {/* RIGHT COLUMN: APPEARANCE */}
            <section className="min-w-0" aria-label="Appearance">
              <h2 className="sn-settings-heading">Appearance</h2>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor={themeSelectId}
                    className="block text-[0.75rem] text-[var(--muted)]"
                  >
                    Color theme
                  </label>
                  <button
                    type="button"
                    className="text-[0.75rem] text-[var(--accent)] hover:underline cursor-pointer"
                    onClick={() => void handleRefreshThemes()}
                  >
                    Refresh list
                  </button>
                </div>
                <select
                  id={themeSelectId}
                  className="sn-input"
                  value={activeThemeId}
                  onChange={(e) => onSelectTheme(e.target.value)}
                >
                  <option value="dark">Warm Carbon (Dark)</option>
                  <option value="light">Warm Alabaster (Light)</option>
                  {customThemes.length > 0 && (
                    <optgroup label="Custom (.sntheme)">
                      {customThemes.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.author ? ` — ${t.author}` : ""} ({t.base})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor={defaultDarkId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    Default Dark
                  </label>
                  <select
                    id={defaultDarkId}
                    className="sn-input"
                    value={desktopPrefs?.defaultDarkTheme ?? "dark"}
                    onChange={(e) => {
                      const next = e.target.value;
                      void api
                        .updateDesktopPrefs({ defaultDarkTheme: next })
                        .then((prefs) => {
                          setDesktopPrefs(prefs);
                          if (activeThemeId === "dark" || customThemes.some((t) => t.id === activeThemeId && t.base === "dark")) {
                            onSelectTheme(next);
                          }
                        })
                        .catch((err) => onError(formatError(err)));
                    }}
                  >
                    <option value="dark">Warm Carbon</option>
                    {customThemes
                      .filter((t) => t.base === "dark")
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label htmlFor={defaultLightId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    Default Light
                  </label>
                  <select
                    id={defaultLightId}
                    className="sn-input"
                    value={desktopPrefs?.defaultLightTheme ?? "light"}
                    onChange={(e) => {
                      const next = e.target.value;
                      void api
                        .updateDesktopPrefs({ defaultLightTheme: next })
                        .then((prefs) => {
                          setDesktopPrefs(prefs);
                          if (activeThemeId === "light" || customThemes.some((t) => t.id === activeThemeId && t.base === "light")) {
                            onSelectTheme(next);
                          }
                        })
                        .catch((err) => onError(formatError(err)));
                    }}
                  >
                    <option value="light">Warm Alabaster</option>
                    {customThemes
                      .filter((t) => t.base === "light")
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <input
                ref={themeInputRef}
                type="file"
                accept=".sntheme,.json,application/json"
                className="hidden"
                onChange={(e) => void handleLoadThemeFile(e)}
              />

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="sn-btn"
                  disabled={busyDesktop}
                  onClick={() => themeInputRef.current?.click()}
                >
                  Load .sntheme
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  disabled={busyDesktop}
                  onClick={() => void handleOpenThemesFolder()}
                >
                  Open themes folder
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  disabled={busyDesktop}
                  onClick={() => void handleExportThemeTemplate()}
                >
                  Export starter template
                </button>
              </div>

              {customThemes.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  <div className="text-[0.75rem] text-[var(--muted)]">
                    Installed custom packs
                  </div>
                  <ul className="max-h-56 overflow-y-auto divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
                    {customThemes.map((t) => {
                      const isActive = t.id === activeThemeId;
                      return (
                        <li
                          key={t.id}
                          className="flex min-h-[44px] items-center justify-between gap-2 px-3 py-1 text-xs"
                        >
                          <span className="truncate">
                            <span className="font-medium text-[var(--ink)]">{t.name}</span>{" "}
                            <span className="text-[var(--muted)]">({t.base})</span>
                          </span>
                          {isActive ? (
                            <span className="inline-flex min-h-[44px] items-center font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--accent)]">
                              Active
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="sn-btn-quiet text-[var(--danger)]"
                              disabled={busyDesktop}
                              onClick={() => {
                                void (async () => {
                                  try {
                                    setBusyDesktop(true);
                                    const updated = await api.deleteCustomTheme(t.fileName);
                                    setDesktopPrefs(updated);
                                    await onRefreshThemes();
                                    onNotify(`Deleted theme "${t.name}".`);
                                  } catch (err) {
                                    onError(formatError(err));
                                  } finally {
                                    setBusyDesktop(false);
                                  }
                                })();
                              }}
                            >
                              Delete
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="sn-settings-divider">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[0.75rem] text-[var(--muted)]">Interface zoom</span>
                  <span className="font-mono text-[0.75rem] text-[var(--muted)]">
                    Ctrl/Cmd + / - / 0 · Scroll
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="sn-btn"
                    aria-label="Zoom out"
                    disabled={
                      busyDesktop ||
                      !desktopPrefs ||
                      desktopPrefs.zoomFactor <= 0.8
                    }
                    onClick={() =>
                      void updateDesktopPref({
                        zoomFactor:
                          Math.round(((desktopPrefs?.zoomFactor ?? 1) - 0.1) * 10) / 10,
                      })
                    }
                  >
                    −
                  </button>
                  <span className="font-mono text-[0.875rem] font-medium tabular-nums min-w-[3.5rem] text-center">
                    {Math.round((desktopPrefs?.zoomFactor ?? 1) * 100)}%
                  </span>
                  <button
                    type="button"
                    className="sn-btn"
                    aria-label="Zoom in"
                    disabled={
                      busyDesktop ||
                      !desktopPrefs ||
                      desktopPrefs.zoomFactor >= 1.5
                    }
                    onClick={() =>
                      void updateDesktopPref({
                        zoomFactor:
                          Math.round(((desktopPrefs?.zoomFactor ?? 1) + 0.1) * 10) / 10,
                      })
                    }
                  >
                    +
                  </button>
                  {desktopPrefs && Math.abs(desktopPrefs.zoomFactor - 1.0) > 0.01 && (
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={busyDesktop}
                      onClick={() => void updateDesktopPref({ zoomFactor: 1.0 })}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {settingsTab === "streaks" && (
          <form onSubmit={(e) => void handleApplyPolicy(e)} className="sn-settings-form">
            <div className="sn-settings-grid">
              <div className="min-w-0">
                <h2 className="sn-settings-heading">Titlebar visibility</h2>
                <div className="flex flex-col gap-0.5">
                  <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={streakPrefs.showTitlebarStreak}
                        onChange={(e) =>
                          onStreakPrefsChange({
                            ...streakPrefs,
                            showTitlebarStreak: e.target.checked,
                          })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">
                      Show streak counter in the titlebar
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={streakPrefs.showFreezes}
                        onChange={(e) =>
                          onStreakPrefsChange({
                            ...streakPrefs,
                            showFreezes: e.target.checked,
                          })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">
                      Show earned freeze bank in the titlebar
                    </span>
                  </label>
                </div>
                <p className="mt-2 text-[0.8125rem] text-[var(--muted)]">
                  Visibility toggles apply immediately without affecting streak rules.
                </p>
              </div>

              <div className="sn-vertical-rule" aria-hidden="true" />

              <div className="min-w-0 space-y-4">
                <div>
                  <h2 className="sn-settings-heading">Streak policy</h2>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: "standard", label: "Standard", hint: "1 freeze / 7d (max 3), 1 rest day" },
                        { id: "strict", label: "Strict", hint: "0 freezes, 0 rest days" },
                        { id: "flexible", label: "Flexible", hint: "Up to 2 rest days/wk, max 1 freeze" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`sn-btn ${streakMode === m.id ? "sn-btn-primary" : ""}`}
                        title={m.hint}
                        onClick={() => {
                          setStreakMode(m.id);
                          const cap = m.id === "strict" ? 0 : m.id === "standard" ? 1 : 2;
                          if (restWeekdays.length > cap) {
                            setRestWeekdays(restWeekdays.slice(0, cap));
                          }
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="max-w-xs">
                  <label htmlFor={freezeCapId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    Minimum daily minutes (floor 10m)
                  </label>
                  <input
                    id={freezeCapId}
                    type="text"
                    inputMode="numeric"
                    className="sn-input tabular-nums"
                    value={minDailyMinutes}
                    onChange={(e) => setMinDailyMinutes(e.target.value.replace(/\D+/g, ""))}
                    onBlur={() => {
                      const n = Number(minDailyMinutes);
                      if (!minDailyMinutes.trim() || Number.isNaN(n) || n < 10) {
                        setMinDailyMinutes(String(Math.max(10, policyState?.minDailyMinutes ?? 15)));
                      }
                    }}
                  />
                </div>

                <div>
                  <div className="text-[0.75rem] text-[var(--muted)] mb-1.5">
                    Scheduled rest days (max {streakMode === "strict" ? 0 : streakMode === "standard" ? 1 : 2})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, idx) => {
                      const activeDay = restWeekdays.includes(idx);
                      const maxDays = streakMode === "strict" ? 0 : streakMode === "standard" ? 1 : 2;
                      const disabled = !activeDay && restWeekdays.length >= maxDays;
                      return (
                        <button
                          key={label}
                          type="button"
                          disabled={disabled}
                          className={`sn-btn px-2.5 py-1 text-[0.75rem] ${
                            activeDay ? "sn-btn-primary" : ""
                          }`}
                          onClick={() => {
                            if (activeDay) {
                              setRestWeekdays(restWeekdays.filter((d) => d !== idx));
                            } else if (restWeekdays.length < maxDays) {
                              setRestWeekdays([...restWeekdays, idx].sort((a, b) => a - b));
                            }
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="text-[0.8125rem] text-[var(--muted)]">
                  Loosening rules (lower threshold, looser mode, or added rest days) takes effect tomorrow to keep streaks honest.
                  {policyState?.pendingPolicy
                    ? ` Pending from ${policyState.pendingPolicy.effectiveFrom}: ${policyState.pendingPolicy.streakMode} (${policyState.pendingPolicy.minDailyMinutes}m).`
                    : ""}
                </p>
              </div>
            </div>

            <div className="pt-3.5 border-t border-[var(--border)] flex flex-wrap items-center gap-3">
              <button
                type="submit"
                className="sn-btn sn-btn-primary"
                disabled={saving || !isPolicyDirty}
              >
                {saving ? "Applying…" : "Apply streak policy"}
              </button>
              {isPolicyDirty && policyState && (
                <button
                  type="button"
                  className="sn-btn"
                  disabled={saving}
                  onClick={() => {
                    setStreakMode(policyState.streakMode);
                    setMinDailyMinutes(String(policyState.minDailyMinutes));
                    setRestWeekdays(policyState.restWeekdays);
                  }}
                >
                  Reset
                </button>
              )}
            </div>
          </form>
        )}

        {settingsTab === "data" && (
          <div className="sn-settings-grid">
            {/* LEFT: MANUAL EXPORT/IMPORT + CRASH LOGS */}
            <div className="min-w-0">
              <section aria-label="Export local database">
                <h2 className="sn-settings-heading">Export snapshot</h2>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[0.8125rem] text-[var(--muted)]">
                    Download a portable JSON snapshot of your local SQLite database.
                  </p>
                  <button
                    type="button"
                    className="sn-btn sn-btn-primary shrink-0"
                    disabled={busyBackup}
                    onClick={() => void handleExportBackup()}
                  >
                    {busyBackup ? "Working…" : "Export JSON backup"}
                  </button>
                </div>
              </section>

              <section className="sn-settings-divider" aria-label="Import and restore">
                <h2 className="sn-settings-heading">Import &amp; restore</h2>
                <p className="text-[0.8125rem] text-[var(--muted)] mb-2.5">
                  Restore a StudyNexus JSON backup to merge with or replace your local data.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label
                      htmlFor={importModeId}
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Import mode
                    </label>
                    <select
                      id={importModeId}
                      className="sn-input"
                      value={importMode}
                      onChange={(e) => setImportMode(e.target.value as "merge" | "replace")}
                    >
                      <option value="merge">Merge with existing data</option>
                      <option value="replace">Replace all local data</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={importFileId}
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Choose backup (.json)
                    </label>
                    <input
                      ref={backupInputRef}
                      id={importFileId}
                      type="file"
                      accept=".json,application/json"
                      className="sn-input py-2 text-[0.8125rem]"
                      disabled={busyBackup}
                      onChange={(e) => void handleImportBackup(e)}
                    />
                  </div>
                </div>

                {pendingImport && (
                  <div
                    className={`mt-3 border ${
                      pendingImport.mode === "replace"
                        ? "border-[var(--danger)]"
                        : "border-[var(--border)]"
                    } bg-[var(--bg-subtle)] p-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-sm)]`}
                  >
                    <div className="text-[0.8125rem] min-w-0 break-words">
                      {pendingImport.mode === "replace" ? (
                        <>
                          <strong>Replace all local data</strong> with &ldquo;{pendingImport.fileName}&rdquo;?
                        </>
                      ) : (
                        <>
                          <strong>Merge backup</strong> &ldquo;{pendingImport.fileName}&rdquo;?
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        className={
                          pendingImport.mode === "replace"
                            ? "sn-btn sn-btn-danger"
                            : "sn-btn sn-btn-primary"
                        }
                        disabled={busyBackup}
                        onClick={() => void executeImport(pendingImport.rawJson, pendingImport.mode)}
                      >
                        {busyBackup
                          ? pendingImport.mode === "replace"
                            ? "Replacing…"
                            : "Merging…"
                          : pendingImport.mode === "replace"
                            ? "Confirm replace"
                            : "Confirm merge"}
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        disabled={busyBackup}
                        onClick={() => setPendingImport(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {lastImport && (
                  <div className="mt-2.5 text-[0.75rem] text-[var(--muted)] border-t border-[var(--border)] pt-2 tabular-nums">
                    Imported ({lastImport.format}, {lastImport.mode}): {lastImport.roadmapsImported}{" "}
                    roadmaps, {lastImport.milestonesImported} milestones, {lastImport.topicsImported}{" "}
                    topics, {lastImport.sessionsImported} sessions.
                  </div>
                )}
              </section>

              <section className="sn-settings-divider" aria-label="Diagnostics and crash logs">
                <h2 className="sn-settings-heading">Diagnostics &amp; crash logs</h2>
                <p className="text-[0.8125rem] text-[var(--muted)] mb-2">
                  Sanitized panic dumps (OS, version, backtrace only — zero study data) in app-data logs.
                  {diagnostics ? ` Recorded: ${diagnostics.crashCount}.` : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() => void handleOpenLogsFolder()}
                  >
                    Open logs folder
                  </button>
                  {diagnostics?.latestCrashPreview && (
                    <button
                      type="button"
                      className="sn-btn"
                      onClick={() => void handleCopyLatestCrash()}
                    >
                      Copy latest crash report
                    </button>
                  )}
                </div>
              </section>

              <section className="sn-settings-divider" aria-label="App updates">
                <h2 className="sn-settings-heading">App updates</h2>
                <p className="text-[0.8125rem] text-[var(--muted)] mb-2">
                  Current version:{" "}
                  <span className="font-mono text-[var(--text)]">{APP_DISPLAY_VERSION}</span>.
                  Checks GitHub Releases for signed desktop updates.{" "}
                  <span className="text-[0.75rem]">
                    Linux in-app updates apply to .AppImage (.deb / .rpm update via package download).
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    className="sn-btn"
                    disabled={
                      updateState.status === "checking" || updateState.status === "downloading"
                    }
                    onClick={() => void handleCheckForUpdates()}
                  >
                    {updateState.status === "checking" ? "Checking…" : "Check for updates"}
                  </button>

                  {updateState.status === "available" && (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      onClick={() => void handleDownloadUpdate()}
                    >
                      Download v{updateState.version}
                    </button>
                  )}

                  {updateState.status === "ready" && (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      onClick={() => void handleInstallUpdate()}
                    >
                      {timerActive
                        ? `Checkpoint & restart (v${updateState.version})`
                        : `Restart to install v${updateState.version}`}
                    </button>
                  )}
                </div>

                {updateState.status === "up-to-date" && (
                  <p className="text-[0.8125rem] text-[var(--muted)] mt-2">
                    You&apos;re up to date (checked {updateState.checkedAt}).
                  </p>
                )}

                {updateState.status === "available" && (
                  <div className="mt-2 text-[0.8125rem] text-[var(--text)]">
                    <span className="font-medium">v{updateState.version}</span> is ready to download.
                    {updateState.body && (
                      <p className="text-[0.75rem] text-[var(--muted)] mt-1 line-clamp-3 whitespace-pre-line">
                        {updateState.body}
                      </p>
                    )}
                  </div>
                )}

                {updateState.status === "downloading" && (
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[0.75rem] text-[var(--muted)]">
                      <span>Downloading v{updateState.version}…</span>
                      <span className="font-mono">
                        {updateState.total
                          ? `${Math.min(100, Math.round((updateState.downloaded / updateState.total) * 100))}% (${formatUpdateBytes(updateState.downloaded)} / ${formatUpdateBytes(updateState.total)})`
                          : formatUpdateBytes(updateState.downloaded)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-[3px] bg-[var(--surface-2)]">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-150"
                        style={{
                          width: updateState.total
                            ? `${Math.min(100, Math.round((updateState.downloaded / updateState.total) * 100))}%`
                            : "35%",
                        }}
                      />
                    </div>
                  </div>
                )}

                {updateState.status === "ready" && (
                  <p className="text-[0.8125rem] text-[var(--text)] mt-2">
                    v{updateState.version} downloaded.{" "}
                    {timerActive
                      ? "A study timer is currently active — restarting will checkpoint your session and relaunch."
                      : <>Click <strong>Restart to install</strong> to apply.</>}
                  </p>
                )}

                {updateState.status === "error" && (
                  <p className="text-[0.8125rem] text-[var(--danger)] mt-2">
                    {updateState.message}
                  </p>
                )}
              </section>
            </div>

            <div className="sn-vertical-rule" aria-hidden="true" />

            {/* RIGHT: AUTOMATIC BACKUP (PHASE D) */}
            <section className="min-w-0" aria-label="Automatic backup">
              <h2 className="sn-settings-heading">Automatic backup</h2>
              <p className="text-[0.8125rem] text-[var(--muted)] mb-2">
                Compressed snapshots run on exit and daily after sessions — restores are always explicit.
              </p>

              <div className="mb-3">
                <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                  <span className="sn-chk">
                    <input
                      type="checkbox"
                      checked={desktopPrefs?.syncThemes ?? true}
                      onChange={(e) => {
                        const next = e.target.checked;
                        void api
                          .updateDesktopPrefs({ syncThemes: next })
                          .then((prefs) => setDesktopPrefs(prefs))
                          .catch((err) => onError(formatError(err)));
                      }}
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span className="text-[0.8125rem]">
                    Include custom themes &amp; appearance in backups/sync
                  </span>
                </label>
                <p className="text-[0.75rem] text-[var(--muted)] mt-0.5">
                  Device-specific settings like local sync paths and window positions always stay local.
                </p>
              </div>

              {/* Destination 1: Local Sync Folder */}
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[0.875rem] font-medium">Local sync folder</span>
                    {syncStatus?.localSyncDir && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-[0.75rem] text-[var(--muted)]">
                        <span className="sn-chk">
                          <input
                            type="checkbox"
                            disabled={busySync}
                            checked={syncStatus.localSyncEnabled}
                            onChange={(e) =>
                              void handleToggleLocalSync(e.target.checked)
                            }
                          />
                          <span className="sn-chk-box" aria-hidden="true" />
                        </span>
                        <span>Auto</span>
                      </label>
                    )}
                  </div>
                  <span className="font-mono text-[0.6875rem] text-[var(--muted)] tabular-nums">
                    {syncStatus?.lastLocalSyncedAt
                      ? `Synced ${new Date(syncStatus.lastLocalSyncedAt).toLocaleString()}`
                      : "Never synced"}
                    {syncStatus?.localSyncDir ? ` · ${syncStatus.localSnapshotCount}/7` : ""}
                  </span>
                </div>

                {syncStatus?.localSyncDir ? (
                  <p
                    className="font-mono text-[0.75rem] text-[var(--text-secondary)] truncate mb-2"
                    title={syncStatus.localSyncDir}
                  >
                    {syncStatus.localSyncDir}
                  </p>
                ) : (
                  <div className="mb-2">
                    <p className="text-[0.75rem] text-[var(--muted)] mb-1.5">
                      Pick any folder (keeps latest 7 snapshots).
                    </p>
                    {syncStatus && syncStatus.suggestedFolders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {syncStatus.suggestedFolders.map((s) => (
                          <button
                            key={s.path}
                            type="button"
                            className="sn-btn text-[0.75rem] py-1 px-2.5 min-h-[32px]"
                            disabled={busySync}
                            title={s.path}
                            onClick={() => void handleSelectSuggestedFolder(s.path, s.label)}
                          >
                            Use {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="sn-btn"
                    disabled={busySync}
                    onClick={() => void handleChooseLocalSyncFolder()}
                  >
                    {syncStatus?.localSyncDir ? "Change folder…" : "Choose folder…"}
                  </button>
                  {syncStatus?.localSyncDir && (
                    <>
                      <button
                        type="button"
                        className="sn-btn"
                        disabled={busySync}
                        onClick={() => void handleSyncTarget("local")}
                      >
                        Sync now
                      </button>
                      {syncStatus.localSnapshotCount > 0 && (
                        <button
                          type="button"
                          className="sn-btn"
                          disabled={busySync}
                          onClick={() => setPendingCloudRestore("local")}
                        >
                          Restore latest
                        </button>
                      )}
                      <button
                        type="button"
                        className="sn-btn"
                        disabled={busySync}
                        onClick={() => void handleOpenLocalSyncFolder()}
                      >
                        Open
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Destination 2: Google Drive (appData) */}
              <div className="sn-settings-divider">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <span className="text-[0.875rem] font-medium">Google Drive (appData)</span>
                    {syncStatus?.gdriveConnected && syncStatus.gdriveAccountEmail && (
                      <span className="ml-2 text-[0.75rem] text-[var(--muted)] truncate">
                        {syncStatus.gdriveAccountEmail}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[0.6875rem] text-[var(--muted)] tabular-nums">
                    {syncStatus?.gdriveConnected
                      ? syncStatus.lastGdriveSyncedAt
                        ? `Synced ${new Date(syncStatus.lastGdriveSyncedAt).toLocaleString()}`
                        : "Connected · Not synced yet"
                      : syncStatus?.gdriveCredentialsConfigured
                        ? "Not connected"
                        : "OAuth unconfigured"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!syncStatus?.gdriveConnected ? (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      disabled={busySync || !syncStatus?.gdriveCredentialsConfigured}
                      title={
                        syncStatus?.gdriveCredentialsConfigured
                          ? "Sign in with Google (scoped strictly to hidden drive.appdata)"
                          : "Configure STUDYNEXUS_GDRIVE_CLIENT_ID and STUDYNEXUS_GDRIVE_CLIENT_SECRET in .env or build secrets to enable."
                      }
                      onClick={() => void handleConnectGoogleDrive()}
                    >
                      {busySync ? "Connecting…" : "Connect Google Drive"}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="sn-btn sn-btn-primary"
                        disabled={busySync}
                        onClick={() => void handleSyncTarget("gdrive")}
                      >
                        {busySync ? "Syncing…" : "Sync now"}
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        disabled={busySync}
                        onClick={() => setPendingCloudRestore("gdrive")}
                      >
                        Restore latest backup
                      </button>
                      <button
                        type="button"
                        className="sn-btn sn-btn-danger"
                        disabled={busySync}
                        onClick={() => void handleDisconnectGoogleDrive()}
                      >
                        Disconnect
                      </button>
                    </>
                  )}
                </div>
              </div>

              {pendingCloudRestore && (
                <div className="mt-3 border border-[var(--border)] bg-[var(--bg-subtle)] p-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-sm)]">
                  <span className="text-[0.8125rem]">
                    Restore latest{" "}
                    <strong>
                      {pendingCloudRestore === "local" ? "local folder" : "Google Drive"}
                    </strong>{" "}
                    snapshot?
                  </span>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      disabled={busySync}
                      onClick={() => void handleConfirmCloudRestore(pendingCloudRestore, "merge")}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      className="sn-btn sn-btn-danger"
                      disabled={busySync}
                      onClick={() => void handleConfirmCloudRestore(pendingCloudRestore, "replace")}
                    >
                      Replace all
                    </button>
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={busySync}
                      onClick={() => setPendingCloudRestore(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </section>
  );

  async function updateDesktopPref(patch: Partial<DesktopPrefs>) {
    try {
      setBusyDesktop(true);
      const next = await api.updateDesktopPrefs(patch);
      setDesktopPrefs(next);
      onNotify("Desktop preference updated.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyDesktop(false);
    }
  }

  async function handleOpenLogsFolder() {
    try {
      await api.openLogsFolder();
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleCopyLatestCrash() {
    if (!diagnostics?.latestCrashPreview) return;
    try {
      await navigator.clipboard.writeText(diagnostics.latestCrashPreview);
      onNotify("Copied latest crash report.");
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleRefreshThemes() {
    try {
      const list = await onRefreshThemes();
      onNotify(`Detected ${list.length} custom theme${list.length === 1 ? "" : "s"}.`);
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleOpenThemesFolder() {
    try {
      await api.openThemesFolder();
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleExportThemeTemplate() {
    try {
      const raw = await api.getStarterThemeTemplate();
      const blob = new Blob([raw], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "template.sntheme";
      a.click();
      URL.revokeObjectURL(url);
      onNotify("Exported template.sntheme.");
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleLoadThemeFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      onError("Theme file exceeds 512 KB limit.");
      if (themeInputRef.current) themeInputRef.current.value = "";
      return;
    }
    try {
      setBusyDesktop(true);
      const raw = await file.text();
      const installed = await api.installCustomTheme(file.name, raw);
      const list = await onRefreshThemes();
      onSelectTheme(installed.id, list);
      onNotify(`Loaded theme "${installed.name}".`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyDesktop(false);
      if (themeInputRef.current) themeInputRef.current.value = "";
    }
  }

  async function handleChooseLocalSyncFolder() {
    try {
      setBusySync(true);
      const picked = await api.pickLocalSyncFolder();
      if (!picked) return;
      const next = await api.configureLocalSync(true, picked);
      setSyncStatus(next);
      onNotify("Local sync folder enabled.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleSelectSuggestedFolder(path: string, label: string) {
    try {
      setBusySync(true);
      const next = await api.configureLocalSync(true, path);
      setSyncStatus(next);
      onNotify(`Local sync set to ${label}.`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleToggleLocalSync(enabled: boolean) {
    try {
      setBusySync(true);
      const next = await api.configureLocalSync(enabled, syncStatus?.localSyncDir);
      setSyncStatus(next);
      onNotify(enabled ? "Automatic local sync enabled." : "Automatic local sync paused.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleOpenLocalSyncFolder() {
    try {
      await api.openLocalSyncFolder();
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleSyncTarget(target: "local" | "gdrive") {
    try {
      setBusySync(true);
      const res = await api.syncBackupsNow(target);
      setSyncStatus(res.status);
      onNotify(
        target === "local"
          ? "Saved compressed snapshot to local folder."
          : "Uploaded compressed snapshot to Google Drive.",
      );
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleConnectGoogleDrive() {
    try {
      setBusySync(true);
      const next = await api.connectGoogleDrive();
      setSyncStatus(next);
      onNotify("Connected Google Drive (appData).");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleDisconnectGoogleDrive() {
    try {
      setBusySync(true);
      const next = await api.disconnectGoogleDrive();
      setSyncStatus(next);
      onNotify("Disconnected Google Drive.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleConfirmCloudRestore(
    source: "local" | "gdrive",
    mode: "merge" | "replace",
  ) {
    try {
      setBusySync(true);
      const summary =
        source === "local"
          ? await api.restoreLatestLocalBackup(mode)
          : await api.restoreLatestGdriveBackup(mode);
      setLastImport(summary);
      setPendingCloudRestore(null);
      await onSaved();
      const next = await api.getBackupSyncStatus();
      setSyncStatus(next);
      onNotify(
        `Restored ${summary.roadmapsImported} roadmaps and ${summary.sessionsImported} sessions.`,
      );
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  useEffect(() => {
    return () => {
      if (pendingUpdateRef.current) {
        void pendingUpdateRef.current.close().catch(() => {});
        pendingUpdateRef.current = null;
      }
    };
  }, []);

  async function handleCheckForUpdates() {
    if (!isTauriRuntime()) {
      setUpdateState({
        status: "error",
        message: "In-app updates are only available in the desktop app.",
      });
      return;
    }
    try {
      setUpdateState({ status: "checking" });
      if (pendingUpdateRef.current) {
        await pendingUpdateRef.current.close().catch(() => {});
        pendingUpdateRef.current = null;
      }
      const update = await checkForAppUpdate(10000);
      if (!update) {
        const now = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        setUpdateState({ status: "up-to-date", checkedAt: now });
        return;
      }
      pendingUpdateRef.current = update;
      setUpdateState({
        status: "available",
        version: update.version,
        body: update.body,
        date: update.date,
      });
    } catch (err) {
      setUpdateState({ status: "error", message: formatError(err) });
    }
  }

  async function handleDownloadUpdate() {
    const update = pendingUpdateRef.current;
    if (!update) return;
    try {
      setUpdateState({
        status: "downloading",
        version: update.version,
        downloaded: 0,
        total: undefined,
      });
      await downloadAppUpdate(update, (downloaded, total) => {
        setUpdateState({
          status: "downloading",
          version: update.version,
          downloaded,
          total,
        });
      });
      setUpdateState({ status: "ready", version: update.version });
    } catch (err) {
      if (pendingUpdateRef.current) {
        await pendingUpdateRef.current.close().catch(() => {});
        pendingUpdateRef.current = null;
      }
      setUpdateState({ status: "error", message: formatError(err) });
    }
  }

  async function handleInstallUpdate() {
    const update = pendingUpdateRef.current;
    if (!update) return;
    try {
      await installAndRestartUpdate(update);
    } catch (err) {
      setUpdateState({ status: "error", message: formatError(err) });
    }
  }

  async function handleExportBackup() {
    try {
      setBusyBackup(true);
      const raw = await api.exportBackupJson();
      const blob = new Blob([raw], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `studynexus-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify("Exported JSON backup.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyBackup(false);
    }
  }

  async function executeImport(raw: string, mode: "merge" | "replace") {
    try {
      setBusyBackup(true);
      const summary = await api.importBackupJson(raw, mode);
      setLastImport(summary);
      setPendingImport(null);
      if (backupInputRef.current) {
        backupInputRef.current.value = "";
      }
      await onSaved();
      onNotify(
        `Imported ${summary.roadmapsImported} roadmaps and ${summary.sessionsImported} sessions.`,
      );
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyBackup(false);
    }
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      onError("Backup file exceeds 25 MB limit.");
      if (backupInputRef.current) backupInputRef.current.value = "";
      return;
    }
    try {
      const raw = await file.text();
      setPendingImport({ fileName: file.name, rawJson: raw, mode: importMode });
      if (backupInputRef.current) backupInputRef.current.value = "";
    } catch (err) {
      onError(formatError(err));
    }
  }
}
