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
  GdriveSnapshotInfo,
  InstalledTheme,
  RestoreDiffPreview,
  SettingsRecord,
  StreakPolicyState,
  TimerMode,
} from "../types";
import { formatError, formatImportSummary } from "../utils/format";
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
  saveActionRef?: { current: (() => Promise<boolean>) | null };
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

/** Saving trims text. Keeps the draft if only its outer spaces differ, so typing is not disturbed. */
function keepSpaces(draft: string, saved: string | null): string {
  return draft.trim() === (saved ?? "") ? draft : (saved ?? "");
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
  saveActionRef,
  onSaved,
  onNotify,
  onError,
}: SettingsScreenProps) {
  const [settingsTab, setSettingsTab] = useState<
    "general" | "appearance" | "focus" | "streaks" | "system" | "data"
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
    preview?: RestoreDiffPreview;
  } | null>(null);
  const [lastImport, setLastImport] = useState<BackupImportSummary | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const themeInputRef = useRef<HTMLInputElement>(null);

  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefs | null>(null);
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);
  const [confirmDeleteTheme, setConfirmDeleteTheme] = useState<string | null>(null);
  const [confirmDisconnectDrive, setConfirmDisconnectDrive] = useState(false);
  const [confirmUndoReplace, setConfirmUndoReplace] = useState(false);
  const [nudgeTimeDraft, setNudgeTimeDraft] = useState("20:00");
  const nudgeTimerRef = useRef<number | null>(null);
  const gdrivePreviewRef = useRef<HTMLDivElement | null>(null);
  const prevGdriveFocusRef = useRef<HTMLElement | null>(null);
  const [tzSearch, setTzSearch] = useState("");
  const [clearDataConfirm, setClearDataConfirm] = useState("");
  const [busyClearData, setBusyClearData] = useState(false);
  const [busyDesktop, setBusyDesktop] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<
    "Saved" | "Saving…" | "Save failed" | "Invalid value"
  >("Saved");
  const hydratedSettingsRef = useRef(false);
  const isSettingsDirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const [updateState, setUpdateState] = useState<UpdateCheckState>({ status: "idle" });
  const pendingUpdateRef = useRef<Update | null>(null);
  const [syncStatus, setSyncStatus] = useState<BackupSyncStatus | null>(null);
  const [busySync, setBusySync] = useState(false);
  const [pendingCloudRestore, setPendingCloudRestore] = useState<"local" | "gdrive" | null>(null);
  const [gdriveSnapshots, setGdriveSnapshots] = useState<GdriveSnapshotInfo[]>([]);
  const [showGdriveHistory, setShowGdriveHistory] = useState(false);
  const [loadingGdriveSnapshots, setLoadingGdriveSnapshots] = useState(false);
  const [pendingGdrivePreview, setPendingGdrivePreview] = useState<{
    fileId: string | null;
    preview: RestoreDiffPreview;
  } | null>(null);

  const [policyState, setPolicyState] = useState<StreakPolicyState | null>(null);
  const [streakMode, setStreakMode] = useState<"standard" | "strict" | "flexible">("standard");
  const [minDailyMinutes, setMinDailyMinutes] = useState("15");
  const [restWeekdays, setRestWeekdays] = useState<number[]>([]);

  function syncDraftFromSettings(src: SettingsRecord) {
    setName((draft) => keepSpaces(draft, src.name));
    setNickname((draft) => keepSpaces(draft, src.nickname));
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
    setCustomQuoteText((draft) => keepSpaces(draft, src.customQuoteText));
    setCustomQuoteAuthor((draft) => keepSpaces(draft, src.customQuoteAuthor));
    setDashboardMetric(src.dashboardMetric);
    setDailyGoalMinutes(String(src.dailyGoalMinutes));
    setYearlyGoalHours(String(src.yearlyGoalHours));
    setCompletedTaskRetention(src.completedTaskRetention ?? "next_day");
  }

  useEffect(() => {
    if (!settings) return;
    if (!hydratedSettingsRef.current || !isSettingsDirtyRef.current) {
      hydratedSettingsRef.current = true;
      syncDraftFromSettings(settings);
    }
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
      if (nudgeTimerRef.current !== null) {
        window.clearTimeout(nudgeTimerRef.current);
      }
      unlistenPrefs?.();
      unlistenSync?.();
    };
  }, []);

  useEffect(() => {
    if (desktopPrefs?.streakNudgeTime) {
      setNudgeTimeDraft(desktopPrefs.streakNudgeTime);
    }
  }, [desktopPrefs?.streakNudgeTime]);

  useEffect(() => {
    if (!pendingGdrivePreview) {
      prevGdriveFocusRef.current?.focus();
      prevGdriveFocusRef.current = null;
      return;
    }
    prevGdriveFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      const first = gdrivePreviewRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      first?.focus();
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPendingGdrivePreview(null);
      } else if (e.key === "Tab" && gdrivePreviewRef.current) {
        const focusables = Array.from(
          gdrivePreviewRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pendingGdrivePreview]);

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

  const hasInvalidNumeric =
    parsedNumeric.focus === null ||
    parsedNumeric.brk === null ||
    parsedNumeric.inc === null ||
    parsedNumeric.daily === null ||
    parsedNumeric.yearly === null;
  const hasInvalidValue = hasInvalidNumeric || parsedNumeric.minDaily === null;

  const isSettingsDirty = useMemo(() => {
    if (!settings || hasInvalidNumeric) return false;
    return (
      name.trim() !== (settings.name ?? "") ||
      nickname.trim() !== (settings.nickname ?? "") ||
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
      customQuoteText.trim() !== (settings.customQuoteText ?? "") ||
      customQuoteAuthor.trim() !== (settings.customQuoteAuthor ?? "") ||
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
    hasInvalidNumeric,
    name,
    nickname,
    parsedNumeric,
    settings,
    showQuote,
    strictFocus,
    timeFormat,
    timezone,
  ]);

  isSettingsDirtyRef.current = isSettingsDirty;

  useEffect(() => {
    if (hasInvalidNumeric) {
      setAutoSaveState("Invalid value");
    } else if (!isSettingsDirty && (autoSaveState === "Invalid value" || autoSaveState === "Saving…")) {
      setAutoSaveState("Saved");
    }
  }, [autoSaveState, hasInvalidNumeric, isSettingsDirty]);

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
    // An invalid value cannot be saved, so leaving would drop it.
    onDirtyChange?.(isPolicyDirty || isSettingsDirty || hasInvalidValue);
  }, [hasInvalidValue, isPolicyDirty, isSettingsDirty, onDirtyChange]);

  const timezones = useMemo(() => getAvailableTimezones(timezone), [timezone]);

  const headingId = useId();
  const nameId = useId();
  const nickId = useId();
  const tzId = useId();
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

  /** Resolves to false if saving failed. */
  const commitSettings = useCallback(async (): Promise<boolean> => {
    if (!settings || hasInvalidNumeric) return false;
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
        autoConsumeFreeze,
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
      return true;
    } catch (err) {
      setAutoSaveState("Save failed");
      onError(formatError(err));
      return false;
    }
  }, [
    autoConsumeFreeze,
    autoStartPomodoro,
    completedTaskRetention,
    customQuoteAuthor,
    customQuoteText,
    dashboardMetric,
    defaultTimerStyle,
    hasInvalidNumeric,
    name,
    nickname,
    onError,
    onSaved,
    parsedNumeric,
    settings,
    showQuote,
    strictFocus,
    timeFormat,
    timezone,
  ]);

  const commitSettingsRef = useRef(commitSettings);
  commitSettingsRef.current = commitSettings;

  useEffect(() => {
    if (!hydratedSettingsRef.current || !isSettingsDirty) return;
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

  useEffect(() => {
    return () => {
      if (isSettingsDirtyRef.current) {
        void commitSettingsRef.current();
      }
    };
  }, []);

  /** Resolves to false if anything could not be saved. */
  async function saveDirtyChanges(): Promise<boolean> {
    if (hasInvalidValue) {
      onError("Some values are out of range. Correct them before saving.");
      return false;
    }
    if (isSettingsDirtyRef.current && !(await commitSettingsRef.current())) return false;
    return !isPolicyDirty || savePolicy();
  }

  async function savePolicy(): Promise<boolean> {
    if (parsedNumeric.minDaily === null) {
      onError("Minimum daily minutes must be between 10 and 240.");
      return false;
    }
    try {
      setSaving(true);
      const nextPolicy = await api.updateStreakPolicy({
        streakMode,
        minDailyMinutes: parsedNumeric.minDaily,
        restWeekdays,
      });
      setPolicyState(nextPolicy);
      setStreakMode(nextPolicy.streakMode);
      setMinDailyMinutes(String(nextPolicy.minDailyMinutes));
      setRestWeekdays(nextPolicy.restWeekdays);
      await onSaved();
      onNotify("Streak policy updated.");
      return true;
    } catch (err) {
      onError(formatError(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!saveActionRef) return;
    saveActionRef.current = saveDirtyChanges;
    return () => {
      saveActionRef.current = null;
    };
  });

  function handleApplyPolicy(e: FormEvent) {
    e.preventDefault();
    void savePolicy();
  }

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="pb-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="sn-kicker">Settings</p>
          <h1 id={headingId} className="sn-page-title mt-0.5">
            Preferences &amp; defaults
          </h1>
          <p className="mt-0.5 text-[0.8125rem] text-[var(--muted)]">
            Stored on this device (SQLite). Settings auto-save; Streak Policy changes use Apply.
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-[var(--radius-sm)] border px-2.5 py-1 font-mono text-[11px] ${
            autoSaveState === "Save failed" || autoSaveState === "Invalid value"
              ? "border-[var(--danger)] bg-[var(--surface)] text-[var(--danger)]"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"
          }`}
        >
          {autoSaveState}
        </span>
      </header>

      <div role="tablist" aria-label="Settings sections" className="sn-mode-bar mb-3">
        {(
          [
            { id: "general", label: "General" },
            { id: "appearance", label: "Appearance" },
            { id: "focus", label: "Focus" },
            { id: "streaks", label: "Streaks" },
            { id: "system", label: "System" },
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
              {/* LEFT COLUMN: PROFILE + DAILY QUOTE */}
              <div className="min-w-0 space-y-4">
                <section className="min-w-0" aria-label="Profile">
                  <h2 className="sn-settings-heading">Profile</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={nameId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                        Full name
                      </label>
                      <input
                        autoComplete="off"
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
                        autoComplete="off"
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

                <section className="sn-settings-divider min-w-0" aria-label="Daily quote">
                  <h2 className="sn-settings-heading">Daily quote</h2>
                  <label className="flex items-center gap-2 cursor-pointer min-h-[36px] mb-2">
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

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={quoteTextId}
                        className="block text-[0.75rem] text-[var(--muted)] mb-1"
                      >
                        Custom quote text (optional)
                      </label>
                      <input
                        autoComplete="off"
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
                        autoComplete="off"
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

              <div className="sn-vertical-rule" aria-hidden="true" />

              {/* RIGHT COLUMN: TIMEZONE & GOALS */}
              <section className="min-w-0" aria-label="Timezone and goals">
                <h2 className="sn-settings-heading">Timezone &amp; goals</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor={tzId} className="block text-[0.75rem] text-[var(--muted)]">
                        Timezone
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
                      autoComplete="off"
                      type="text"
                      className="sn-input mb-1.5 text-xs"
                      placeholder="Filter timezones (e.g. Chicago, Tokyo, Europe)…"
                      aria-label="Filter timezones"
                      value={tzSearch}
                      onChange={(e) => setTzSearch(e.target.value)}
                    />
                    <select
                      id={tzId}
                      className="sn-input"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                    >
                      {timezones
                        .filter(
                          (tz) =>
                            !tzSearch.trim() ||
                            tz.toLowerCase().includes(tzSearch.trim().toLowerCase()) ||
                            tz === timezone,
                        )
                        .map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                    </select>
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
                      autoComplete="off"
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
                      autoComplete="off"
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

            <div className="sn-settings-divider sn-settings-grid">
              <section className="min-w-0" aria-label="About StudyNexus">
                <h2 className="sn-settings-heading">About</h2>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[0.875rem] font-medium text-[var(--text-primary)]">
                      StudyNexus{" "}
                      <span className="font-mono text-[0.8125rem]">{APP_DISPLAY_VERSION}</span>
                    </div>
                    <p className="text-[0.75rem] text-[var(--muted)]">
                      Signed desktop updates from GitHub Releases. Linux in-app updates apply to
                      .AppImage (.deb / .rpm update via package download).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={
                        updateState.status === "checking" || updateState.status === "downloading"
                      }
                      onClick={() => void handleCheckForUpdates()}
                    >
                      {updateState.status === "checking" ? "Checking…" : "Check Updates"}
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
                </div>

                {updateState.status === "up-to-date" && (
                  <p className="text-[0.8125rem] text-[var(--muted)] mt-2">
                    You&apos;re up to date (checked {updateState.checkedAt}).
                  </p>
                )}

                {updateState.status === "available" && (
                  <div className="mt-2 text-[0.8125rem] text-[var(--text-primary)]">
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
                    <div className="h-1.5 w-full overflow-hidden rounded-[3px] bg-[var(--surface-subtle)]">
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
                  <p className="text-[0.8125rem] text-[var(--text-primary)] mt-2">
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

              <div className="sn-vertical-rule" aria-hidden="true" />

              <section className="min-w-0" aria-label="Links and community">
                <h2 className="sn-settings-heading">Links &amp; community</h2>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className="sn-btn justify-center"
                    onClick={() => void api.openExternalUrl("https://www.studynexus.app/")}
                  >
                    Website
                  </button>
                  <button
                    type="button"
                    className="sn-btn justify-center"
                    onClick={() => void api.openExternalUrl("https://discord.gg/7aNbtjsSSM")}
                  >
                    Discord
                  </button>
                  <button
                    type="button"
                    className="sn-btn justify-center"
                    onClick={() =>
                      void api.openExternalUrl("https://github.com/jubayerprantor/StudyNexus")
                    }
                  >
                    Source (Desktop)
                  </button>
                  <button
                    type="button"
                    className="sn-btn justify-center"
                    onClick={() =>
                      void api.openExternalUrl("https://github.com/jubayerprantor/StudyNexus-mobile")
                    }
                  >
                    Source (Mobile)
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}

        {settingsTab === "appearance" && (
          <div className="sn-settings-grid">
            {/* LEFT COLUMN: COLOR THEME + INTERFACE ZOOM */}
            <div className="min-w-0 space-y-4">
              <section className="min-w-0" aria-label="Color theme">
                <h2 className="sn-settings-heading">Color theme</h2>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor={themeSelectId}
                      className="block text-[0.75rem] text-[var(--muted)]"
                    >
                      Active color theme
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
                      Dark mode theme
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
                      Light mode theme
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
              </section>

              <section className="sn-settings-divider" aria-label="Interface zoom">
                <h2 className="sn-settings-heading">Interface zoom</h2>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[0.75rem] text-[var(--muted)]">Scale UI</span>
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
              </section>
            </div>

            <div className="sn-vertical-rule" aria-hidden="true" />

            {/* RIGHT COLUMN: CUSTOM THEME PACKS */}
            <section className="min-w-0" aria-label="Custom theme packs">
              <h2 className="sn-settings-heading">Custom theme packs</h2>
              <input
                ref={themeInputRef}
                type="file"
                accept=".sntheme,.json,application/json"
                className="hidden"
                onChange={(e) => void handleLoadThemeFile(e)}
              />

              <div className="flex flex-wrap items-center gap-2">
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
                  Starter template
                </button>
              </div>

              {customThemes.length > 0 ? (
                <div className="mt-3 space-y-1.5">
                  <div className="text-[0.75rem] text-[var(--muted)]">
                    Installed custom packs
                  </div>
                  <ul className="max-h-72 overflow-y-auto divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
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
                          ) : confirmDeleteTheme === t.fileName ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                className="sn-btn-quiet sn-btn-quiet-danger"
                                disabled={busyDesktop}
                                onClick={() => {
                                  setConfirmDeleteTheme(null);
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
                                Confirm
                              </button>
                              <button
                                type="button"
                                className="sn-btn-quiet"
                                disabled={busyDesktop}
                                onClick={() => setConfirmDeleteTheme(null)}
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="sn-btn-quiet sn-btn-quiet-danger"
                              disabled={busyDesktop}
                              onClick={() => setConfirmDeleteTheme(t.fileName)}
                            >
                              Delete
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <p className="mt-3 text-[0.8125rem] text-[var(--muted)]">
                  No custom <code className="font-mono">.sntheme</code> packs installed yet. Export the starter template or drop a theme file into your themes folder.
                </p>
              )}
            </section>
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
                      autoComplete="off"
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
                      autoComplete="off"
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
                      autoComplete="off"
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
                  <label className="flex items-center gap-2 cursor-pointer min-h-[40px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={autoStartPomodoro}
                        onChange={(e) => setAutoStartPomodoro(e.target.checked)}
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">
                      Auto-start next Focus after Break
                    </span>
                  </label>
                  <p className="pl-6 -mt-1 mb-1 text-[0.75rem] text-[var(--muted)]">
                    Focus → Break always starts automatically; toggle this to auto-start the next Focus phase when Break ends.
                  </p>

                  <label className="flex items-center gap-2 cursor-pointer min-h-[40px]">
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

              {/* RIGHT COLUMN: FOCUS AUDIO & SCREEN */}
              <section className="min-w-0" aria-label="Focus audio and screen">
                <h2 className="sn-settings-heading">Focus audio &amp; screen</h2>
                <div className="flex flex-col gap-0.5">
                  <label className="flex items-center gap-2 cursor-pointer min-h-[40px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        disabled={busyDesktop || !desktopPrefs}
                        checked={desktopPrefs?.keepAwakeFullscreen ?? true}
                        onChange={(e) =>
                          void updateDesktopPref({ keepAwakeFullscreen: e.target.checked })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">Keep display awake in Fullscreen Focus</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer min-h-[40px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={desktopPrefs?.completionChimeEnabled ?? true}
                        disabled={busyDesktop || !desktopPrefs}
                        onChange={(e) =>
                          void updateDesktopPref({ completionChimeEnabled: e.target.checked })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">Completion chime on focus/break end</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer min-h-[40px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={desktopPrefs?.pomodoroNotificationsEnabled ?? true}
                        disabled={busyDesktop || !desktopPrefs}
                        onChange={(e) =>
                          void updateDesktopPref({ pomodoroNotificationsEnabled: e.target.checked })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">Pomodoro Focus ↔ Break notifications</span>
                  </label>
                </div>
                <p className="mt-2 text-[0.75rem] text-[var(--muted)]">
                  Fullscreen Pomodoro transitions also display a subtle in-app banner so Focus Assist never hides a break or focus switch.
                </p>
              </section>
            </div>
          </div>
        )}

        {settingsTab === "system" && (
          <div className="sn-settings-grid">
            {/* LEFT COLUMN: WINDOW & STARTUP + SCHEDULE REMINDERS */}
            <div className="min-w-0 space-y-4">
              <section className="min-w-0" aria-label="Window and startup">
                <h2 className="sn-settings-heading">Window &amp; startup</h2>
                <div className="flex flex-col gap-0.5">
                  <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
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

                  <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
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

                  <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        disabled={busyDesktop || !desktopPrefs}
                        checked={desktopPrefs?.minimizeToTrayOnClose ?? false}
                        onChange={(e) =>
                          void updateDesktopPref({ minimizeToTrayOnClose: e.target.checked })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">Minimize to tray on close</span>
                  </label>
                </div>
              </section>

              <section className="sn-settings-divider space-y-2.5" aria-label="Schedule reminders">
                <h2 className="sn-settings-heading">Schedule reminders</h2>

                <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                  <span className="sn-chk">
                    <input
                      type="checkbox"
                      checked={desktopPrefs?.taskRemindersEnabled ?? true}
                      disabled={busyDesktop || !desktopPrefs}
                      onChange={(e) =>
                        void updateDesktopPref({ taskRemindersEnabled: e.target.checked })
                      }
                    />
                    <span className="sn-chk-box" aria-hidden="true" />
                  </span>
                  <span className="text-[0.875rem]">Timed one-off task reminders</span>
                </label>

                <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                  <div>
                    <label
                      htmlFor="sn-pre-reminder"
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Class &amp; .ics event pre-reminder
                    </label>
                    <select
                      id="sn-pre-reminder"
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
                  <button
                    type="button"
                    className="sn-btn"
                    disabled={busyDesktop}
                    onClick={() => void handleTestNotification()}
                  >
                    Test Notification
                  </button>
                </div>
              </section>
            </div>

            <div className="sn-vertical-rule" aria-hidden="true" />

            {/* RIGHT COLUMN: COMPANION WIDGET + DIAGNOSTICS */}
            <div className="min-w-0 space-y-4">
              <section className="min-w-0 space-y-2" aria-label="Companion widget">
                <h2 className="sn-settings-heading">Companion widget</h2>
                <div>
                  <div className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    Global toggle shortcut
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const isMac =
                        typeof navigator !== "undefined" &&
                        /Mac|iPhone|iPad/i.test(navigator.userAgent);
                      const defaultShortcut = isMac ? "Super+Shift+Space" : "Ctrl+Shift+Space";
                      return (
                        <>
                    <button
                      type="button"
                      className={`sn-btn font-mono text-[0.8125rem] min-w-[180px] justify-center ${
                        recordingShortcut ? "sn-btn-primary" : ""
                      }`}
                      disabled={busyDesktop || !desktopPrefs}
                      onClick={() => {
                        setShortcutNotice(null);
                        setRecordingShortcut((r) => !r);
                      }}
                      onBlur={() => {
                        if (recordingShortcut) {
                          setRecordingShortcut(false);
                          setShortcutNotice("Shortcut recording cancelled.");
                        }
                      }}
                      onKeyDown={(e: ReactKeyboardEvent<HTMLButtonElement>) => {
                        if (!recordingShortcut) return;
                        if (e.key === "Tab") {
                          setRecordingShortcut(false);
                          return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === "Escape") {
                          setRecordingShortcut(false);
                          setShortcutNotice("Shortcut recording cancelled.");
                          return;
                        }
                        const modifierOnly = [
                          "ControlLeft",
                          "ControlRight",
                          "ShiftLeft",
                          "ShiftRight",
                          "AltLeft",
                          "AltRight",
                          "MetaLeft",
                          "MetaRight",
                        ].includes(e.code);
                        if (modifierOnly) return;
                        if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return;
                        const parts: string[] = [];
                        if (e.ctrlKey) parts.push("Ctrl");
                        if (e.altKey) parts.push("Alt");
                        if (e.shiftKey) parts.push("Shift");
                        if (e.metaKey) parts.push("Super");
                        const code = e.code;
                        const keyLabel = code.startsWith("Key")
                          ? code.slice(3)
                          : code.startsWith("Digit")
                            ? code.slice(5)
                            : code === "Space"
                              ? "Space"
                              : e.key.length === 1
                                ? e.key.toUpperCase()
                                : e.key;
                        parts.push(keyLabel);
                        const combo = parts.join("+");
                        setRecordingShortcut(false);
                        setShortcutNotice(null);
                        void updateDesktopPref({ widgetShortcut: combo });
                      }}
                    >
                      {recordingShortcut
                        ? "Press shortcut… (Esc cancels)"
                        : desktopPrefs?.widgetShortcut || defaultShortcut}
                    </button>
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={
                        busyDesktop ||
                        !desktopPrefs ||
                        desktopPrefs.widgetShortcut === defaultShortcut
                      }
                      onClick={() => {
                        setShortcutNotice(null);
                        void updateDesktopPref({ widgetShortcut: defaultShortcut });
                      }}
                    >
                      Reset
                    </button>
                    {shortcutNotice && (
                      <span className="text-[0.75rem] text-[var(--muted)]" role="status">
                        {shortcutNotice}
                      </span>
                    )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </section>

              <section className="sn-settings-divider space-y-2.5" aria-label="Diagnostics">
                <h2 className="sn-settings-heading">Diagnostics</h2>
                <p className="text-[0.8125rem] text-[var(--muted)]">
                  Sanitized panic dumps (OS, version, backtrace only — zero study data) in app-data logs.
                  {diagnostics ? ` Recorded: ${diagnostics.crashCount}.` : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() => void handleOpenLogsFolder()}
                  >
                    Open logs folder
                  </button>
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() => void handleExportDiagnosticLogs()}
                  >
                    Export diagnostic logs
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
            </div>
          </div>
        )}

        {settingsTab === "streaks" && (
          <form onSubmit={(e) => handleApplyPolicy(e)} className="sn-settings-form">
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

                <div className="sn-settings-divider space-y-1">
                  <h3 className="sn-settings-heading">Daily streak reminder</h3>
                  <label className="flex items-center gap-2 cursor-pointer min-h-[36px]">
                    <span className="sn-chk">
                      <input
                        type="checkbox"
                        checked={desktopPrefs?.streakNudgeEnabled ?? false}
                        disabled={busyDesktop || !desktopPrefs}
                        onChange={(e) =>
                          void updateDesktopPref({ streakNudgeEnabled: e.target.checked })
                        }
                      />
                      <span className="sn-chk-box" aria-hidden="true" />
                    </span>
                    <span className="text-[0.875rem]">Daily streak reminder</span>
                  </label>
                  <p className="pl-6 text-xs text-[var(--muted)]">
                    Desktop notification at {desktopPrefs?.streakNudgeTime ?? "20:00"} if today&apos;s streak minimum isn&apos;t met.
                  </p>
                  {(desktopPrefs?.streakNudgeEnabled ?? false) && (
                    <div className="pl-6 pt-1 flex items-center gap-2">
                      <label htmlFor="sn-nudge-time" className="text-xs text-[var(--muted)]">
                        Reminder time
                      </label>
                      <input
                        id="sn-nudge-time"
                        type="time"
                        className="sn-input w-[116px] tabular-nums"
                        disabled={!desktopPrefs}
                        value={nudgeTimeDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNudgeTimeDraft(val);
                          if (nudgeTimerRef.current !== null) {
                            window.clearTimeout(nudgeTimerRef.current);
                          }
                          nudgeTimerRef.current = window.setTimeout(() => {
                            nudgeTimerRef.current = null;
                            if (val) {
                              void api
                                .updateDesktopPrefs({ streakNudgeTime: val })
                                .then((next) => setDesktopPrefs(next))
                                .catch((err) => onError(formatError(err)));
                            }
                          }, 400);
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="mt-3 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-subtle)] p-3 space-y-1 text-[0.8125rem]">
                  <h3 className="sn-section-label">How Streaks &amp; Freezes Work</h3>
                  <ul className="space-y-1 text-[var(--muted)] list-disc pl-4">
                    <li>
                      A day qualifies once logged focus time reaches your{" "}
                      <strong className="text-[var(--text-primary)]">minimum daily minutes</strong> (floor{" "}
                      <code className="font-mono">10m</code>).
                    </li>
                    <li>
                      <strong className="text-[var(--text-primary)]">Standard:</strong> earn 1 freeze per 7
                      consecutive qualified days (up to 3 banked), bridging up to 2 missed non-rest
                      days.
                    </li>
                    <li>
                      <strong className="text-[var(--text-primary)]">Strict / Flexible:</strong> Strict uses
                      0 freezes &amp; 0 rest days; Flexible allows up to 2 scheduled rest days/week
                      and 1 freeze.
                    </li>
                    <li>
                      Loosening policy rules takes effect tomorrow so past streaks stay tamper-proof.
                    </li>
                  </ul>
                </div>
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
                        aria-pressed={streakMode === m.id}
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
                    autoComplete="off"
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

                <p className="text-[0.8125rem] text-[var(--muted)] leading-relaxed">
                  <strong>Why changes wait until tomorrow:</strong> Tightening rules takes effect
                  immediately, while loosening rules (lower daily minimum, looser mode, or extra
                  rest days) waits until tomorrow so you cannot retroactively rescue a streak after
                  a missed day.
                  {policyState?.pendingPolicy ? (
                    <span className="block mt-1 font-mono text-[0.75rem] text-[var(--amber)]">
                      Pending from {policyState.pendingPolicy.effectiveFrom}:{" "}
                      {policyState.pendingPolicy.streakMode} (
                      {policyState.pendingPolicy.minDailyMinutes}m). Tightening back today clears
                      this pending change.
                    </span>
                  ) : null}
                </p>

                <div className="pt-2 flex flex-wrap items-center gap-3">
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
              </div>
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
                    } bg-[var(--bg-subtle)] p-3 space-y-2.5 rounded-[var(--radius-sm)]`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                    {pendingImport.preview && (
                      <div className="space-y-1.5 border-t border-[var(--border)] pt-2">
                        {pendingImport.preview.warnsFewerData && (
                          <div className="rounded-[var(--radius-sm)] border border-[var(--amber)] bg-[var(--surface)] px-2.5 py-1.5 text-[0.75rem] text-[var(--amber)]">
                            Warning: This backup has fewer roadmaps or study sessions than your local database.
                          </div>
                        )}
                        <div className="grid grid-cols-3 gap-1 text-[0.72rem] font-mono tabular-nums">
                          <span className="text-[var(--muted)]">Entity</span>
                          <span className="text-[var(--muted)]">Local</span>
                          <span className="text-[var(--muted)]">Backup</span>
                          <span>Roadmaps</span>
                          <span>{pendingImport.preview.local.roadmaps}</span>
                          <span>{pendingImport.preview.snapshot.roadmaps}</span>
                          <span>Topics</span>
                          <span>{pendingImport.preview.local.topics}</span>
                          <span>{pendingImport.preview.snapshot.topics}</span>
                          <span>Sessions</span>
                          <span>{pendingImport.preview.local.sessions}</span>
                          <span>{pendingImport.preview.snapshot.sessions}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {lastImport && (
                  <div className="mt-2.5 text-[0.75rem] text-[var(--muted)] border-t border-[var(--border)] pt-2 tabular-nums">
                    Imported ({lastImport.format}, {lastImport.mode}): {lastImport.roadmapsImported}{" "}
                    roadmaps, {lastImport.milestonesImported} milestones, {lastImport.topicsImported}{" "}
                    topics, {lastImport.sessionsImported} sessions.
                    {lastImport.rowsUpdated > 0 &&
                      ` ${lastImport.rowsUpdated} existing items updated with newer edits.`}
                  </div>
                )}
              </section>

              <section className="sn-settings-divider" aria-label="Clear all local data">
                <h2 className="sn-settings-heading text-[var(--danger)]">Clear all local data</h2>
                <p className="text-[0.8125rem] text-[var(--muted)] mb-2">
                  Permanently deletes all roadmaps, topics, sessions, routines, and streak history
                  from your local SQLite database. Type{" "}
                  <code className="font-mono text-[var(--text-primary)]">DELETE</code> to confirm.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    autoComplete="off"
                    type="text"
                    className="sn-input max-w-[140px] font-mono text-xs"
                    placeholder="Type DELETE"
                    aria-label="Type DELETE to confirm clearing local data"
                    value={clearDataConfirm}
                    onChange={(e) => setClearDataConfirm(e.target.value)}
                  />
                  <button
                    type="button"
                    className="sn-btn sn-btn-danger"
                    disabled={clearDataConfirm.trim() !== "DELETE" || busyClearData}
                    onClick={() => void handleClearAllLocalData()}
                  >
                    {busyClearData ? "Clearing…" : "Clear All Local Data"}
                  </button>
                </div>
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
                    <span className="text-[0.875rem] font-medium">Google Drive (hidden app folder)</span>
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
                <p className="mb-2 text-[0.75rem] text-[var(--muted)]">
                  Manual restore only (no cloud server) — click <strong>Sync now</strong> before
                  switching devices.
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!syncStatus?.gdriveConnected ? (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      disabled={busySync || !syncStatus?.gdriveCredentialsConfigured}
                      title={
                        syncStatus?.gdriveCredentialsConfigured
                          ? "Sign in with Google (StudyNexus can only open its own hidden app folder)"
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
                        className="sn-btn sn-btn-primary px-2.5 text-[0.75rem]"
                        disabled={busySync}
                        onClick={() => void handleSyncTarget("gdrive")}
                      >
                        {busySync ? "Syncing…" : "Sync now"}
                      </button>
                      <button
                        type="button"
                        className="sn-btn px-2.5 text-[0.75rem]"
                        disabled={busySync}
                        aria-expanded={Boolean(pendingGdrivePreview)}
                        title={
                          pendingGdrivePreview
                            ? "Close snapshot preview"
                            : "Preview & restore latest Google Drive snapshot"
                        }
                        onClick={() => {
                          if (pendingGdrivePreview) {
                            setPendingGdrivePreview(null);
                          } else {
                            void handlePreviewGdriveRestore(null, null);
                          }
                        }}
                      >
                        {pendingGdrivePreview ? "Close preview" : "Preview latest"}
                      </button>
                      <button
                        type="button"
                        className="sn-btn px-2.5 text-[0.75rem]"
                        disabled={busySync || loadingGdriveSnapshots}
                        aria-expanded={showGdriveHistory}
                        onClick={() => void handleToggleGdriveHistory()}
                      >
                        {loadingGdriveSnapshots
                          ? "Loading…"
                          : showGdriveHistory
                            ? "Close history"
                            : "History"}
                      </button>
                      {confirmDisconnectDrive ? (
                        <>
                          <button
                            type="button"
                            className="sn-btn sn-btn-danger px-2.5 text-[0.75rem]"
                            disabled={busySync}
                            onClick={() => {
                              setConfirmDisconnectDrive(false);
                              void handleDisconnectGoogleDrive();
                            }}
                          >
                            Confirm disconnect
                          </button>
                          <button
                            type="button"
                            className="sn-btn px-2.5 text-[0.75rem]"
                            disabled={busySync}
                            onClick={() => setConfirmDisconnectDrive(false)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sn-btn sn-btn-danger px-2.5 text-[0.75rem]"
                          disabled={busySync}
                          onClick={() => setConfirmDisconnectDrive(true)}
                        >
                          Disconnect
                        </button>
                      )}
                    </>
                  )}
                </div>

                {syncStatus?.gdriveConnected && showGdriveHistory && gdriveSnapshots.length > 0 && (
                  <div className="mt-3 max-h-56 overflow-y-auto border border-[var(--border)] rounded-[var(--radius-sm)] divide-y divide-[var(--border)]">
                    {gdriveSnapshots.map((snap, idx) => (
                      <div
                        key={snap.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[0.75rem]"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          {idx === 0 && (
                            <span className="rounded-[3px] border border-[var(--accent)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--accent)]">
                              Latest
                            </span>
                          )}
                          <span className="rounded-[3px] border border-[var(--border-strong)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                            {snap.deviceType}
                          </span>
                          <span className="truncate font-mono text-[var(--text-primary)]">{snap.name}</span>
                          {snap.sizeBytes != null && (
                            <span className="text-[var(--muted)] shrink-0">
                              ({Math.max(1, Math.round(snap.sizeBytes / 1024))} KB)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="sn-btn shrink-0"
                          disabled={busySync}
                          onClick={() => void handlePreviewGdriveRestore(snap.id, snap.name)}
                        >
                          Preview
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {pendingGdrivePreview && (
                <div
                  ref={gdrivePreviewRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Pre-restore snapshot comparison"
                  className="mt-3 border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3.5 rounded-[var(--radius-sm)] space-y-2.5"
                >
                  <div className="text-[0.8125rem] font-medium">
                    Restore preview:{" "}
                    <span className="font-mono text-[0.75rem]">
                      {pendingGdrivePreview.preview.snapshotName ?? "Google Drive snapshot"}
                    </span>
                  </div>
                  {pendingGdrivePreview.preview.warnsFewerData && (
                    <div className="rounded-[var(--radius-sm)] border border-[var(--amber)] bg-[var(--surface)] px-2.5 py-1.5 text-[0.75rem] text-[var(--amber)]">
                      Warning: This snapshot has fewer roadmaps or study sessions than your local database.
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-1.5 text-[0.75rem] font-mono tabular-nums">
                    <span className="text-[var(--muted)]">Entity</span>
                    <span className="text-[var(--muted)]">Local</span>
                    <span className="text-[var(--muted)]">Snapshot</span>
                    <span>Roadmaps</span>
                    <span>{pendingGdrivePreview.preview.local.roadmaps}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.roadmaps}</span>
                    <span>Topics</span>
                    <span>{pendingGdrivePreview.preview.local.topics}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.topics}</span>
                    <span>Sessions</span>
                    <span>{pendingGdrivePreview.preview.local.sessions}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.sessions}</span>
                    <span>Schedules</span>
                    <span>{pendingGdrivePreview.preview.local.schedules}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.schedules}</span>
                    <span>Tasks</span>
                    <span>{pendingGdrivePreview.preview.local.oneOffTasks}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.oneOffTasks}</span>
                    <span>Themes</span>
                    <span>{pendingGdrivePreview.preview.local.customThemes}</span>
                    <span>{pendingGdrivePreview.preview.snapshot.customThemes}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      disabled={busySync}
                      onClick={() => void handleConfirmGdrivePreviewRestore("merge")}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      className="sn-btn sn-btn-danger"
                      disabled={busySync}
                      onClick={() => void handleConfirmGdrivePreviewRestore("replace")}
                    >
                      Replace all
                    </button>
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={busySync}
                      onClick={() => setPendingGdrivePreview(null)}
                    >
                      Cancel
                    </button>
                    {gdriveSnapshots.length > 0 && (
                      <button
                        type="button"
                        className="sn-btn ml-auto"
                        disabled={busySync}
                        onClick={() => {
                          setPendingGdrivePreview(null);
                          setShowGdriveHistory(true);
                        }}
                      >
                        ← History
                      </button>
                    )}
                  </div>
                </div>
              )}

              {syncStatus?.hasPreRestoreSafetyBackup && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-[var(--border)] rounded-[var(--radius-sm)] px-3 py-2">
                  <span className="text-[0.75rem] text-[var(--muted)]">
                    Local safety snapshot saved before last Replace all.
                  </span>
                  {confirmUndoReplace ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="sn-btn sn-btn-danger"
                        disabled={busySync}
                        onClick={() => {
                          setConfirmUndoReplace(false);
                          void handleUndoLastReplace();
                        }}
                      >
                        Confirm undo
                      </button>
                      <button
                        type="button"
                        className="sn-btn"
                        disabled={busySync}
                        onClick={() => setConfirmUndoReplace(false)}
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={busySync}
                      onClick={() => setConfirmUndoReplace(true)}
                    >
                      Undo last replace
                    </button>
                  )}
                </div>
              )}

              <details className="mt-3 border border-[var(--border)] rounded-[var(--radius-sm)] px-3 py-2 text-[0.75rem] text-[var(--muted)]">
                <summary className="cursor-pointer font-medium text-[var(--text-primary)]">
                  How sync &amp; privacy work
                </summary>
                <ul className="mt-2 list-disc pl-4 space-y-1.5 leading-relaxed">
                  <li>
                    <strong className="text-[var(--text-primary)]">What&apos;s automatic:</strong>{" "}
                    Desktop uploads a compressed snapshot on a full quit (not when minimized to the
                    tray) and once daily after a completed session. Restores <em>never</em> run
                    automatically on startup, so your local database is never silently overwritten.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">Best multi-device habit:</strong>{" "}
                    Use one device as your primary hub (usually Desktop). Before switching, fully
                    quit Desktop (or click <strong>Sync now</strong> if kept in the tray, or sync
                    from Android), then run <strong>Preview latest</strong> (or{" "}
                    <strong>History → Preview → Replace all</strong>) on the other device so edits
                    and deletions stay 1:1.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Studied offline on both devices?
                    </strong>{" "}
                    Choose <strong>Merge</strong> instead of <em>Replace all</em> to combine
                    roadmaps, sessions, and tasks from both devices. If both devices changed the
                    same item, the newer change is kept. Items deleted on only one device come back.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">Built-in safety net:</strong>{" "}
                    Every <em>Replace all</em> automatically saves a local pre-restore backup first (
                    <strong>Undo last replace</strong>), and <strong>History</strong> keeps up to{" "}
                    <strong>7 snapshots per device</strong> labeled by{" "}
                    <code className="font-mono">Desktop</code> /{" "}
                    <code className="font-mono">Android</code>.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">What backups contain:</strong>{" "}
                    Backups are not encrypted and include the full web address of each calendar
                    feed. Anyone with a private calendar link can read that calendar, so don&apos;t
                    share backup files that contain one.
                  </li>
                </ul>
              </details>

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

  async function handleExportDiagnosticLogs() {
    try {
      const savedPath = await api.exportDiagnosticLogs();
      if (savedPath) {
        onNotify(`Saved diagnostic logs to ${savedPath}`);
      }
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleClearAllLocalData() {
    if (clearDataConfirm.trim() !== "DELETE") return;
    try {
      setBusyClearData(true);
      await api.clearAllLocalData();
      setClearDataConfirm("");
      setLastImport(null);
      setPendingImport(null);
      setPendingCloudRestore(null);
      setGdriveSnapshots([]);
      setShowGdriveHistory(false);
      setPendingGdrivePreview(null);
      await onSaved();
      const [nextSync, nextPolicy] = await Promise.all([
        api.getBackupSyncStatus().catch(() => null),
        api.getStreakPolicy().catch(() => null),
      ]);
      if (nextSync) setSyncStatus(nextSync);
      if (nextPolicy) setPolicyState(nextPolicy);
      onNotify("Cleared all local study data.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusyClearData(false);
    }
  }

  async function handleTestNotification() {
    try {
      await api.testNotification();
      onNotify("Sent test notification.");
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleToggleGdriveHistory() {
    if (showGdriveHistory) {
      setShowGdriveHistory(false);
      return;
    }
    try {
      setLoadingGdriveSnapshots(true);
      setPendingGdrivePreview(null);
      const list = await api.listGdriveSnapshots();
      setGdriveSnapshots(list);
      if (list.length === 0) {
        setShowGdriveHistory(false);
        onNotify("No StudyNexus snapshots found in Google Drive.");
      } else {
        setShowGdriveHistory(true);
      }
    } catch (err) {
      const next = await api.getBackupSyncStatus().catch(() => null);
      if (next) setSyncStatus(next);
      onError(formatError(err));
    } finally {
      setLoadingGdriveSnapshots(false);
    }
  }

  async function handlePreviewGdriveRestore(
    fileId: string | null,
    snapshotName: string | null,
  ) {
    try {
      setBusySync(true);
      setShowGdriveHistory(false);
      const preview = await api.previewGdriveSnapshotDiff(fileId, snapshotName);
      setPendingGdrivePreview({ fileId, preview });
    } catch (err) {
      const next = await api.getBackupSyncStatus().catch(() => null);
      if (next) setSyncStatus(next);
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleConfirmGdrivePreviewRestore(mode: "merge" | "replace") {
    if (!pendingGdrivePreview) return;
    try {
      setBusySync(true);
      const summary = await api.restoreGdriveSnapshot(pendingGdrivePreview.fileId, mode);
      setLastImport(summary);
      setPendingGdrivePreview(null);
      await onSaved();
      const next = await api.getBackupSyncStatus();
      setSyncStatus(next);
      onNotify(
        `Restored ${formatImportSummary(summary)}.`,
      );
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
    }
  }

  async function handleUndoLastReplace() {
    try {
      setBusySync(true);
      const summary = await api.undoLastReplace();
      setLastImport(summary);
      await onSaved();
      const next = await api.getBackupSyncStatus();
      setSyncStatus(next);
      onNotify(
        `Reverted last replace (${formatImportSummary(summary)}).`,
      );
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySync(false);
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
      const savedPath = await api.saveJsonFile(
        "template.sntheme",
        raw,
        "sntheme",
        "Save Starter Theme Template",
      );
      if (savedPath) {
        onNotify(`Saved template to ${savedPath}`);
      }
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleLoadThemeFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 100 * 1024) {
      onError("Theme file exceeds 100 KB limit.");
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
      if (target === "gdrive") {
        if (showGdriveHistory) {
          const fresh = await api.listGdriveSnapshots().catch(() => null);
          if (fresh) setGdriveSnapshots(fresh);
        } else {
          setGdriveSnapshots([]);
        }
      }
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
      onNotify("Connected Google Drive.");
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
      setGdriveSnapshots([]);
      setShowGdriveHistory(false);
      setPendingGdrivePreview(null);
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
        `Restored ${formatImportSummary(summary)}.`,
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
      const fileName = `studynexus-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const savedPath = await api.saveJsonFile(
        fileName,
        raw,
        "json",
        "Export JSON Backup",
      );
      if (savedPath) {
        onNotify(`Saved backup to ${savedPath}`);
      }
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
        `Imported ${formatImportSummary(summary)}.`,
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
      const preview = await api.previewLocalBackupDiff(raw, file.name);
      setPendingImport({ fileName: file.name, rawJson: raw, mode: importMode, preview });
      if (backupInputRef.current) backupInputRef.current.value = "";
    } catch (err) {
      onError(formatError(err));
    }
  }
}
