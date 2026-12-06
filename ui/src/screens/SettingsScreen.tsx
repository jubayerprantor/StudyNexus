import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { api } from "../api";
import type { BackupImportSummary, SettingsRecord, TimerMode } from "../types";
import { formatError } from "../utils/format";

interface SettingsScreenProps {
  settings: SettingsRecord | null;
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
  onDirtyChange,
  onSaved,
  onNotify,
  onError,
}: SettingsScreenProps) {
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [timeFormat, setTimeFormat] = useState<"12h" | "24h">("24h");
  const [defaultTimerStyle, setDefaultTimerStyle] = useState<TimerMode>("focus");
  const [focusDurationMins, setFocusDurationMins] = useState(25);
  const [breakDurationMins, setBreakDurationMins] = useState(5);
  const [timerIncrementMins, setTimerIncrementMins] = useState(5);
  const [strictFocus, setStrictFocus] = useState(false);
  const [autoConsumeFreeze, setAutoConsumeFreeze] = useState(true);
  const [autoStartPomodoro, setAutoStartPomodoro] = useState(false);
  const [showQuote, setShowQuote] = useState(true);
  const [customQuoteText, setCustomQuoteText] = useState("");
  const [customQuoteAuthor, setCustomQuoteAuthor] = useState("");
  const [dashboardMetric, setDashboardMetric] = useState<"topics" | "milestones">("topics");
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState(120);
  const [yearlyGoalHours, setYearlyGoalHours] = useState(300);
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

  function syncDraftFromSettings(src: SettingsRecord) {
    setName(src.name ?? "");
    setNickname(src.nickname ?? "");
    setTimezone(src.timezone);
    setTimeFormat(src.timeFormat);
    setDefaultTimerStyle(src.defaultTimerStyle);
    setFocusDurationMins(src.focusDurationMins);
    setBreakDurationMins(src.breakDurationMins);
    setTimerIncrementMins(src.timerIncrementMins);
    setStrictFocus(src.strictFocus);
    setAutoConsumeFreeze(src.autoConsumeFreeze);
    setAutoStartPomodoro(src.autoStartPomodoro);
    setShowQuote(src.showQuote);
    setCustomQuoteText(src.customQuoteText ?? "");
    setCustomQuoteAuthor(src.customQuoteAuthor ?? "");
    setDashboardMetric(src.dashboardMetric);
    setDailyGoalMinutes(src.dailyGoalMinutes);
    setYearlyGoalHours(src.yearlyGoalHours);
  }

  useEffect(() => {
    if (!settings) return;
    syncDraftFromSettings(settings);
  }, [settings]);

  const isDirty = useMemo(() => {
    if (!settings) return false;
    return (
      name !== (settings.name ?? "") ||
      nickname !== (settings.nickname ?? "") ||
      timezone !== settings.timezone ||
      timeFormat !== settings.timeFormat ||
      defaultTimerStyle !== settings.defaultTimerStyle ||
      focusDurationMins !== settings.focusDurationMins ||
      breakDurationMins !== settings.breakDurationMins ||
      timerIncrementMins !== settings.timerIncrementMins ||
      strictFocus !== settings.strictFocus ||
      autoConsumeFreeze !== settings.autoConsumeFreeze ||
      autoStartPomodoro !== settings.autoStartPomodoro ||
      showQuote !== settings.showQuote ||
      customQuoteText !== (settings.customQuoteText ?? "") ||
      customQuoteAuthor !== (settings.customQuoteAuthor ?? "") ||
      dashboardMetric !== settings.dashboardMetric ||
      dailyGoalMinutes !== settings.dailyGoalMinutes ||
      yearlyGoalHours !== settings.yearlyGoalHours
    );
  }, [
    autoConsumeFreeze,
    autoStartPomodoro,
    breakDurationMins,
    customQuoteAuthor,
    customQuoteText,
    dailyGoalMinutes,
    dashboardMetric,
    defaultTimerStyle,
    focusDurationMins,
    name,
    nickname,
    settings,
    showQuote,
    strictFocus,
    timeFormat,
    timerIncrementMins,
    timezone,
    yearlyGoalHours,
  ]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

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
  const quoteTextId = useId();
  const quoteAuthorId = useId();
  const importModeId = useId();
  const importFileId = useId();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      setSaving(true);
      await api.updateSettings({
        name: name.trim() || null,
        nickname: nickname.trim() || null,
        timezone,
        timeFormat,
        defaultTimerStyle,
        focusDurationMins: Math.max(1, Number(focusDurationMins) || 25),
        breakDurationMins: Math.max(1, Number(breakDurationMins) || 5),
        timerIncrementMins: Math.max(1, Number(timerIncrementMins) || 5),
        strictFocus,
        autoConsumeFreeze,
        autoStartPomodoro,
        showQuote,
        customQuoteText: customQuoteText.trim() || null,
        customQuoteAuthor: customQuoteAuthor.trim() || null,
        dashboardMetric,
        dailyGoalMinutes: Math.max(1, Number(dailyGoalMinutes) || 120),
        yearlyGoalHours: Math.max(1, Number(yearlyGoalHours) || 300),
      });
      await onSaved();
      onNotify("Settings saved.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <header className="mb-6 pb-4 border-b border-[var(--border)]">
        <p className="sn-kicker">Settings</p>
        <h1 id={headingId} className="sn-page-title mt-1">
          Preferences &amp; defaults
        </h1>
        <p className="mt-1 text-[0.8125rem] text-[var(--muted)]">
          Stored locally in SQLite. Timezone changes immediately recalculate week and streak boundaries.
        </p>
      </header>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-8 max-w-3xl">
        <fieldset className="sn-card p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Profile</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
        </fieldset>

        <fieldset className="sn-card p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Timezone &amp; goals</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                type="number"
                min={1}
                max={1440}
                required
                className="sn-input tabular-nums"
                value={dailyGoalMinutes}
                onChange={(e) => setDailyGoalMinutes(Number(e.target.value))}
              />
            </div>

            <div>
              <label htmlFor={yearlyId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                Yearly goal (hours)
              </label>
              <input
                id={yearlyId}
                type="number"
                min={1}
                max={8760}
                required
                className="sn-input tabular-nums"
                value={yearlyGoalHours}
                onChange={(e) => setYearlyGoalHours(Number(e.target.value))}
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
          </div>

          <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
            <span className="sn-chk">
              <input
                type="checkbox"
                checked={autoConsumeFreeze}
                onChange={(e) => setAutoConsumeFreeze(e.target.checked)}
              />
              <span className="sn-chk-box" aria-hidden="true" />
            </span>
            <span className="text-[0.875rem]">
              Automatically consume monthly streak freezes across 2–4 day gaps
            </span>
          </label>
        </fieldset>

        <fieldset className="sn-card p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Timer defaults</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                type="number"
                min={1}
                max={60}
                required
                className="sn-input tabular-nums"
                value={timerIncrementMins}
                onChange={(e) => setTimerIncrementMins(Number(e.target.value))}
              />
            </div>

            <div>
              <label htmlFor={focusId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                Focus duration (minutes)
              </label>
              <input
                id={focusId}
                type="number"
                min={1}
                max={360}
                required
                className="sn-input tabular-nums"
                value={focusDurationMins}
                onChange={(e) => setFocusDurationMins(Number(e.target.value))}
              />
            </div>

            <div>
              <label htmlFor={breakId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                Pomodoro break (minutes)
              </label>
              <input
                id={breakId}
                type="number"
                min={1}
                max={120}
                required
                className="sn-input tabular-nums"
                value={breakDurationMins}
                onChange={(e) => setBreakDurationMins(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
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
                Strict focus mode (track window focus losses as interruptions)
              </span>
            </label>
          </div>
        </fieldset>

        <fieldset className="sn-card p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Daily quote</legend>

          <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="sn-btn sn-btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </button>
          {isDirty && settings && (
            <>
              <button
                type="button"
                className="sn-btn"
                disabled={saving}
                onClick={() => syncDraftFromSettings(settings)}
              >
                Discard changes
              </button>
              <span className="text-[0.8125rem] text-[var(--amber)] font-medium">
                Unsaved changes
              </span>
            </>
          )}
        </div>
      </form>

      <section className="mt-10 pt-8 border-t border-[var(--border)] max-w-3xl">
        <div className="mb-4">
          <h2 className="sn-section-label">Backup &amp; import</h2>
          <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
            Export a portable JSON snapshot of your SQLite database, or import a StudyNexus
            Desktop backup or Legacy Web v3.0 JSON export.
          </p>
        </div>

        <div className="sn-card p-5 flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
            <div>
              <div className="text-[0.875rem] font-semibold">Export local database</div>
              <div className="text-[0.75rem] text-[var(--muted)]">
                Includes settings, roadmaps, milestones, topics, sessions, and schedules.
              </div>
            </div>
            <button
              type="button"
              className="sn-btn"
              disabled={busyBackup}
              onClick={() => void handleExportBackup()}
            >
              {busyBackup ? "Working…" : "Export JSON backup"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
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
              className={`border ${
                pendingImport.mode === "replace"
                  ? "border-[var(--danger)]"
                  : "border-[var(--border)]"
              } bg-[var(--bg-subtle)] p-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)]`}
            >
              <div className="text-[0.8125rem] min-w-0 break-words">
                {pendingImport.mode === "replace" ? (
                  <>
                    <strong>Replace all local data</strong> with &ldquo;{pendingImport.fileName}&rdquo;?
                    Existing roadmaps, sessions, and schedules will be overwritten.
                  </>
                ) : (
                  <>
                    <strong>Merge backup</strong> &ldquo;{pendingImport.fileName}&rdquo; into your
                    existing local database?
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
            <div className="text-[0.8125rem] text-[var(--muted)] border-t border-[var(--border)] pt-3 tabular-nums">
              Imported ({lastImport.format}, {lastImport.mode}): {lastImport.roadmapsImported}{" "}
              roadmaps, {lastImport.milestonesImported} milestones, {lastImport.topicsImported}{" "}
              topics, {lastImport.sessionsImported} sessions, {lastImport.schedulesImported}{" "}
              schedules, {lastImport.oneOffTasksImported} one-off tasks.
            </div>
          )}
        </div>
      </section>
    </section>
  );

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
