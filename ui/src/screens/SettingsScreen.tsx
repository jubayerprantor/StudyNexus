import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { api } from "../api";
import type { SettingsRecord, TimerMode } from "../types";
import { formatError } from "../utils/format";

interface SettingsScreenProps {
  settings: SettingsRecord | null;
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

  useEffect(() => {
    if (!settings) return;
    setName(settings.name ?? "");
    setNickname(settings.nickname ?? "");
    setTimezone(settings.timezone);
    setTimeFormat(settings.timeFormat);
    setDefaultTimerStyle(settings.defaultTimerStyle);
    setFocusDurationMins(settings.focusDurationMins);
    setBreakDurationMins(settings.breakDurationMins);
    setTimerIncrementMins(settings.timerIncrementMins);
    setStrictFocus(settings.strictFocus);
    setAutoConsumeFreeze(settings.autoConsumeFreeze);
    setAutoStartPomodoro(settings.autoStartPomodoro);
    setShowQuote(settings.showQuote);
    setCustomQuoteText(settings.customQuoteText ?? "");
    setCustomQuoteAuthor(settings.customQuoteAuthor ?? "");
    setDashboardMetric(settings.dashboardMetric);
    setDailyGoalMinutes(settings.dailyGoalMinutes);
    setYearlyGoalHours(settings.yearlyGoalHours);
  }, [settings]);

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
  const quoteTextId = useId();
  const quoteAuthorId = useId();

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
        <fieldset className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4">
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

        <fieldset className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Timezone &amp; goals</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={tzId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                IANA Timezone
              </label>
              <select
                id={tzId}
                className="sn-input"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              >
                {timezones.map((tz) => (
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

          <label className="flex items-center gap-3 cursor-pointer min-h-[44px]">
            <span className="sn-chk" style={{ minInlineSize: "auto", minBlockSize: "auto" }}>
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

        <fieldset className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4">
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
            <label className="flex items-center gap-3 cursor-pointer min-h-[44px]">
              <span className="sn-chk" style={{ minInlineSize: "auto", minBlockSize: "auto" }}>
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

            <label className="flex items-center gap-3 cursor-pointer min-h-[44px]">
              <span className="sn-chk" style={{ minInlineSize: "auto", minBlockSize: "auto" }}>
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

        <fieldset className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4">
          <legend className="sn-section-label px-1">Daily quote</legend>

          <label className="flex items-center gap-3 cursor-pointer min-h-[44px]">
            <span className="sn-chk" style={{ minInlineSize: "auto", minBlockSize: "auto" }}>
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

        <div>
          <button type="submit" className="sn-btn sn-btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </button>
        </div>
      </form>
    </section>
  );
}
