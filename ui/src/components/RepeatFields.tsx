import { useEffect, useId, useState } from "react";
import { api } from "../api";
import type { ScheduleRepeat } from "../types";
import { formatDay } from "../utils/repeat";

const PRESETS = [
  { label: "Every 2 weeks", unit: "day", every: 14 },
  { label: "Every month", unit: "month", every: 1 },
  { label: "Every 2 months", unit: "month", every: 2 },
] as const;

/** What the custom interval counts in. Weeks are saved as days. */
const CUSTOM_UNITS = {
  days: { unit: "day", size: 1, max: 365 },
  weeks: { unit: "day", size: 7, max: 52 },
  months: { unit: "month", size: 1, max: 24 },
} as const;
type CustomUnit = keyof typeof CUSTOM_UNITS;

const presetIndex = (repeat: ScheduleRepeat) =>
  PRESETS.findIndex((p) => p.unit === repeat.unit && p.every === repeat.every);

interface RepeatFieldsProps {
  date: string;
  repeat: ScheduleRepeat | null;
  /** Dates to leave out of the preview, when editing. */
  skippedDates?: string[];
  onDateChange: (date: string) => void;
  onRepeatChange: (repeat: ScheduleRepeat | null) => void;
}

/** The date of a routine, and how it repeats from there. */
export function RepeatFields({
  date,
  repeat,
  skippedDates = [],
  onDateChange,
  onRepeatChange,
}: RepeatFieldsProps) {
  const [isCustom, setIsCustom] = useState(() => repeat !== null && presetIndex(repeat) < 0);
  const [customUnit, setCustomUnit] = useState<CustomUnit>(() => {
    if (repeat?.unit === "month") return "months";
    return repeat && repeat.every % 7 !== 0 ? "days" : "weeks";
  });
  const [preview, setPreview] = useState<string[] | null>(null);

  const dateId = useId();
  const repeatId = useId();
  const everyId = useId();
  const untilId = useId();

  const { unit, every, until } = repeat ?? { unit: null, every: 0, until: null };
  const skipped = skippedDates.join();
  useEffect(() => {
    let isCurrent = true;
    setPreview(null);
    if (date && unit && every > 0 && (!until || until >= date)) {
      api
        .previewRepeatDates(date, { unit, every, until }, skipped ? skipped.split(",") : [])
        .then((dates) => isCurrent && setPreview(dates))
        // Saving reports what is wrong, so an unfinished date only hides the preview.
        .catch(() => {});
    }
    return () => {
      isCurrent = false;
    };
  }, [date, unit, every, until, skipped]);

  const selectRepeat = (value: string) => {
    setIsCustom(value === "custom");
    if (value === "never") {
      onRepeatChange(null);
    } else if (value === "custom") {
      setCustomUnit("weeks");
      onRepeatChange({ unit: "day", every: 21, until });
    } else {
      const preset = PRESETS[Number(value)];
      onRepeatChange({ unit: preset.unit, every: preset.every, until });
    }
  };

  const setCustom = (nextUnit: CustomUnit, count: number) => {
    const { unit: savedUnit, size } = CUSTOM_UNITS[nextUnit];
    setCustomUnit(nextUnit);
    onRepeatChange({ unit: savedUnit, every: count * size, until });
  };

  const customCount = every / CUSTOM_UNITS[customUnit].size;
  const selected = repeat === null ? "never" : isCustom ? "custom" : String(presetIndex(repeat));
  const labelClass = "block text-[0.75rem] text-[var(--muted)] mb-1";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <label htmlFor={dateId} className={labelClass}>
            {repeat ? "Starts" : "Date"}
          </label>
          <input
            id={dateId}
            type="date"
            required
            className="sn-input tabular-nums"
            value={date}
            onChange={(e) => onDateChange(e.target.value)}
          />
        </div>
        <div className="w-40">
          <label htmlFor={repeatId} className={labelClass}>
            Repeat
          </label>
          <select
            id={repeatId}
            className="sn-input"
            value={selected}
            onChange={(e) => selectRepeat(e.target.value)}
          >
            <option value="never">Never</option>
            {PRESETS.map((preset, i) => (
              <option key={preset.label} value={i}>
                {preset.label}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </div>
        {repeat && isCustom && (
          <div>
            <label htmlFor={everyId} className={labelClass}>
              Every
            </label>
            <div className="flex gap-2">
              <input
                autoComplete="off"
                id={everyId}
                type="number"
                required
                min={1}
                max={CUSTOM_UNITS[customUnit].max}
                className="sn-input w-20 tabular-nums"
                value={customCount || ""}
                onChange={(e) => setCustom(customUnit, Math.floor(Number(e.target.value)))}
              />
              <select
                aria-label="Repeat unit"
                className="sn-input w-28"
                value={customUnit}
                onChange={(e) => setCustom(e.target.value as CustomUnit, customCount)}
              >
                {Object.keys(CUSTOM_UNITS).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        {repeat && (
          <div className="w-40">
            <label htmlFor={untilId} className={labelClass}>
              Ends (optional)
            </label>
            <input
              id={untilId}
              type="date"
              min={date}
              className="sn-input tabular-nums"
              value={until ?? ""}
              onChange={(e) => onRepeatChange({ ...repeat, until: e.target.value || null })}
            />
          </div>
        )}
      </div>
      {repeat && (
        <p role="status" className="min-h-[1.25rem] text-[0.75rem] text-[var(--muted)]">
          {preview &&
            (preview.length > 0
              ? `Next: ${preview.map(formatDay).join(", ")}.`
              : "No dates left. Choose a later end date.")}
          {preview && unit === "month" && Number(date.slice(8)) > 28 &&
            " Shorter months use their last day."}
        </p>
      )}
    </div>
  );
}
