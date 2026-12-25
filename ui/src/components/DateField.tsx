import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { addDays, addMonths, formatFullDate, monthGrid, todayIso } from "../utils/calendar";
import { ChevronDownIcon } from "./Icons";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const GAP_PX = 4;
const EDGE_PX = 8;

interface DateFieldProps {
  id?: string;
  /** `YYYY-MM-DD`, or "" for no date. */
  value: string;
  onChange: (isoDate: string) => void;
  /** The first day that can be chosen. */
  min?: string;
  /** Lets the date be removed again. */
  allowEmpty?: boolean;
  placeholder?: string;
  "aria-label"?: string;
}

/** A date with the app's own calendar, in place of the one that the system draws. */
export function DateField({
  id,
  value,
  onChange,
  min,
  allowEmpty = false,
  placeholder = "Choose a date",
  "aria-label": ariaLabel,
}: DateFieldProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const valueId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const closeOutside = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    const close = () => setIsOpen(false);
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  const closeAndReturn = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      onBlur={(e) => {
        if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget)) setIsOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="sn-input sn-date-field"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        aria-describedby={valueId}
        onClick={() => setIsOpen((open) => !open)}
      >
        <span id={valueId} className={value ? "tabular-nums" : "text-[var(--text-secondary)]"}>
          {value ? formatFullDate(value) : placeholder}
        </span>
        <ChevronDownIcon size={14} />
      </button>
      {isOpen && (
        <Calendar
          anchor={buttonRef}
          value={value}
          min={min}
          allowEmpty={allowEmpty}
          onChoose={(date) => {
            onChange(date);
            closeAndReturn();
          }}
          onClose={closeAndReturn}
        />
      )}
    </div>
  );
}

interface CalendarProps {
  anchor: React.RefObject<HTMLButtonElement | null>;
  value: string;
  min?: string;
  allowEmpty: boolean;
  onChoose: (isoDate: string) => void;
  onClose: () => void;
}

function Calendar({ anchor, value, min = "", allowEmpty, onChoose, onClose }: CalendarProps) {
  const today = todayIso();
  const [activeDay, setActiveDay] = useState(() => {
    const start = value || today;
    return start < min ? min : start;
  });
  const boxRef = useRef<HTMLDivElement | null>(null);
  const focusDayRef = useRef(true);
  const month = activeDay.slice(0, 7);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const at = anchor.current?.getBoundingClientRect();
    if (!box || !at) return;
    // The top layer keeps scroll areas and other panels from cutting it off.
    box.showPopover?.();
    const below = at.bottom + GAP_PX;
    const fitsBelow = below + box.offsetHeight <= window.innerHeight - EDGE_PX;
    const top = fitsBelow ? below : at.top - box.offsetHeight - GAP_PX;
    const maxLeft = window.innerWidth - box.offsetWidth - EDGE_PX;
    box.style.top = `${Math.max(EDGE_PX, top)}px`;
    box.style.left = `${Math.max(EDGE_PX, Math.min(at.left, maxLeft))}px`;
  }, [anchor]);

  // The arrow keys move the focus along. The month buttons keep it.
  useEffect(() => {
    if (!focusDayRef.current) return;
    focusDayRef.current = false;
    boxRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [activeDay]);

  const moveTo = (day: string, focus: boolean) => {
    focusDayRef.current = focus;
    setActiveDay(day < min ? min : day);
  };

  const handleDayKey = (e: KeyboardEvent) => {
    const weekday = (new Date(`${activeDay}T00:00:00Z`).getUTCDay() + 6) % 7;
    const target: Record<string, () => string> = {
      ArrowLeft: () => addDays(activeDay, -1),
      ArrowRight: () => addDays(activeDay, 1),
      ArrowUp: () => addDays(activeDay, -7),
      ArrowDown: () => addDays(activeDay, 7),
      Home: () => addDays(activeDay, -weekday),
      End: () => addDays(activeDay, 6 - weekday),
      PageUp: () => addMonths(activeDay, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(activeDay, e.shiftKey ? 12 : 1),
    };
    if (!target[e.key]) return;
    e.preventDefault();
    moveTo(target[e.key](), true);
  };

  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });

  return (
    <div
      ref={boxRef}
      popover="manual"
      role="dialog"
      aria-label="Choose a date"
      className="sn-calendar"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="sn-calendar-head">
        <button
          type="button"
          className="sn-calendar-nav"
          aria-label="Previous month"
          disabled={`${month}-01` <= min}
          onClick={() => moveTo(addMonths(activeDay, -1), false)}
        >
          <span className="rotate-90">
            <ChevronDownIcon size={14} />
          </span>
        </button>
        <span className="text-sm font-semibold" aria-live="polite">
          {monthName}
        </span>
        <button
          type="button"
          className="sn-calendar-nav"
          aria-label="Next month"
          onClick={() => moveTo(addMonths(activeDay, 1), false)}
        >
          <span className="-rotate-90">
            <ChevronDownIcon size={14} />
          </span>
        </button>
      </div>
      <div className="sn-calendar-grid" onKeyDown={handleDayKey}>
        {WEEKDAYS.map((name) => (
          <span key={name} className="sn-calendar-weekday" aria-hidden="true">
            {name}
          </span>
        ))}
        {monthGrid(month).map((day) => (
          <button
            key={day}
            type="button"
            className="sn-calendar-day"
            tabIndex={day === activeDay ? 0 : -1}
            aria-label={formatFullDate(day)}
            aria-pressed={day === value}
            aria-current={day === today ? "date" : undefined}
            data-outside={!day.startsWith(month)}
            disabled={day < min}
            onClick={() => onChoose(day)}
          >
            {Number(day.slice(8))}
          </button>
        ))}
      </div>
      <div className="sn-calendar-foot">
        <button
          type="button"
          className="sn-calendar-link"
          disabled={today < min}
          onClick={() => onChoose(today)}
        >
          Today
        </button>
        {allowEmpty && value && (
          <button type="button" className="sn-calendar-link" onClick={() => onChoose("")}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
