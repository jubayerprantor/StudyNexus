import { useEffect, useState } from "react";
import { formatClockTime, parseSmartTime } from "../utils/format";

interface SmartTimeInputProps {
  id?: string;
  value: string;
  onChange: (hhmm: string) => void;
  timeFormat: "12h" | "24h";
  allowEmpty?: boolean;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
}

export function SmartTimeInput({
  id,
  value,
  onChange,
  timeFormat,
  allowEmpty = false,
  required = false,
  disabled = false,
  className = "sn-input tabular-nums",
  placeholder,
  "aria-label": ariaLabel,
}: SmartTimeInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => (value ? formatClockTime(value, timeFormat) : ""));
  const [invalidHint, setInvalidHint] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value ? formatClockTime(value, timeFormat) : "");
      setInvalidHint(false);
    }
  }, [value, timeFormat, focused]);

  function commitDraft(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed && allowEmpty) {
      onChange("");
      setDraft("");
      setInvalidHint(false);
      return;
    }
    const parsed = parseSmartTime(trimmed);
    if (parsed) {
      onChange(parsed);
      setDraft(formatClockTime(parsed, timeFormat));
      setInvalidHint(false);
    } else {
      setDraft(value ? formatClockTime(value, timeFormat) : "");
      setInvalidHint(true);
    }
  }

  return (
    <div className="inline-flex flex-col">
      <input
        id={id}
        type="text"
        inputMode="text"
        dir="auto"
        required={required}
        disabled={disabled}
        className={className}
        placeholder={placeholder ?? (timeFormat === "12h" ? "e.g. 9:30 am" : "e.g. 09:30")}
        title="Smart time input: type shorthand like 9, 930, 1430, or 230p"
        aria-label={ariaLabel}
        aria-invalid={invalidHint || undefined}
        value={draft}
        onFocus={() => {
          setFocused(true);
          setInvalidHint(false);
          setDraft(value ? formatClockTime(value, timeFormat) : "");
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          if (invalidHint) setInvalidHint(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitDraft(draft);
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            setDraft(value ? formatClockTime(value, timeFormat) : "");
            setInvalidHint(false);
            e.currentTarget.blur();
          }
        }}
        onBlur={() => {
          setFocused(false);
          commitDraft(draft);
        }}
      />
      {invalidHint && (
        <span className="mt-0.5 text-[10px] text-[var(--danger)]" role="status">
          Invalid time (try e.g. 930, 14:30, 2:30p)
        </span>
      )}
    </div>
  );
}
