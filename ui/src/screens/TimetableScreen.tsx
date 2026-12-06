import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
} from "react";
import { api } from "../api";
import {
  CURATED_SWATCHES,
  type CalendarSourceRecord,
  type NextUpOneOffItem,
  type NextUpScheduleItem,
  type RoadmapSummary,
  type ScheduleKind,
  type SettingsRecord,
  type TimetableDayEntry,
  type TimetableIcsItem,
  type TimetableWeekView,
} from "../types";
import { formatClockTime, formatError } from "../utils/format";

interface TimetableScreenProps {
  settings: SettingsRecord | null;
  roadmaps: RoadmapSummary[];
  onDataChanged: () => Promise<void>;
  onNotify: (message: string, undo?: () => void | Promise<void>) => void;
  onError: (message: string) => void;
}

const WEEKDAY_OPTIONS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
] as const;

const KIND_LABELS: Record<ScheduleKind, string> = {
  class: "Class",
  study: "Study",
  task: "Task",
  event: "Event",
};

export function TimetableScreen({
  settings,
  roadmaps,
  onDataChanged,
  onNotify,
  onError,
}: TimetableScreenProps) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [weekView, setWeekView] = useState<TimetableWeekView | null>(null);
  const [loading, setLoading] = useState(true);

  const loadWeek = useCallback(
    async (offset: number) => {
      try {
        setLoading(true);
        const data = await api.getTimetableWeek(offset);
        setWeekView(data);
      } catch (err) {
        onError(formatError(err));
      } finally {
        setLoading(false);
      }
    },
    [onError],
  );

  useEffect(() => {
    void loadWeek(weekOffset);
  }, [loadWeek, weekOffset]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadWeek(weekOffset), onDataChanged()]);
  }, [loadWeek, onDataChanged, weekOffset]);

  const timeFormat = weekView?.timeFormat ?? settings?.timeFormat ?? "24h";

  const handleToggleSchedule = useCallback(
    async (item: NextUpScheduleItem, date: string, done: boolean) => {
      try {
        await api.toggleScheduleCompletion(item.id, date, done);
        await reloadAll();
        if (done) {
          onNotify(`Completed "${item.title}"`, async () => {
            await api.toggleScheduleCompletion(item.id, date, false);
            await reloadAll();
          });
        }
      } catch (err) {
        onError(formatError(err));
      }
    },
    [onError, onNotify, reloadAll],
  );

  const handleToggleOneOff = useCallback(
    async (item: NextUpOneOffItem, done: boolean) => {
      try {
        await api.toggleOneOffTask(item.id, done);
        await reloadAll();
        if (done) {
          onNotify(`Completed "${item.title}"`, async () => {
            await api.toggleOneOffTask(item.id, false);
            await reloadAll();
          });
        }
      } catch (err) {
        onError(formatError(err));
      }
    },
    [onError, onNotify, reloadAll],
  );

  const handleDeleteSchedule = useCallback(
    async (item: NextUpScheduleItem) => {
      try {
        await api.deleteSchedule(item.id);
        await reloadAll();
        onNotify(`Removed routine "${item.title}"`);
      } catch (err) {
        onError(formatError(err));
      }
    },
    [onError, onNotify, reloadAll],
  );

  const handleDeleteOneOff = useCallback(
    async (item: NextUpOneOffItem) => {
      try {
        await api.deleteOneOffTask(item.id);
        await reloadAll();
        onNotify(`Removed task "${item.title}"`);
      } catch (err) {
        onError(formatError(err));
      }
    },
    [onError, onNotify, reloadAll],
  );

  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <header className="flex flex-wrap items-end justify-between gap-4 mb-6 pb-4 border-b border-[var(--border)]">
        <div>
          <p className="sn-kicker">Timetable</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Weekly schedule &amp; feeds
          </h1>
          <p className="mt-1 text-[0.8125rem] text-[var(--muted)]">
            {weekView
              ? `${weekView.rangeLabel} · ${weekView.timezone}`
              : "Loading schedule…"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Week navigation">
          <button
            type="button"
            className="sn-btn"
            onClick={() => setWeekOffset((prev) => prev - 1)}
          >
            &larr; Prev
          </button>
          <button
            type="button"
            className="sn-btn"
            disabled={weekOffset === 0}
            onClick={() => setWeekOffset(0)}
          >
            Today
          </button>
          <button
            type="button"
            className="sn-btn"
            onClick={() => setWeekOffset((prev) => prev + 1)}
          >
            Next &rarr;
          </button>
        </div>
      </header>

      {loading && !weekView ? (
        <div className="sn-empty-block text-[0.875rem] text-[var(--muted)]">
          Loading timetable…
        </div>
      ) : weekView ? (
        <div className="sn-tt-grid mb-10">
          {weekView.days.map((col) => (
            <div
              key={col.date}
              className="sn-tt-col"
              data-today={col.isToday}
            >
              <div className="sn-tt-head">
                <span>
                  {col.weekdayLabel} {col.dayNumberLabel} {col.monthLabel}
                </span>
                {col.isToday && (
                  <span className="text-[0.6875rem] uppercase tracking-[0.06em] font-semibold text-[var(--ink)]">
                    Today
                  </span>
                )}
              </div>

              <div className="sn-tt-body">
                {col.entries.length === 0 ? (
                  <p className="text-[0.75rem] text-[var(--muted-soft)] py-2">
                    Open day
                  </p>
                ) : (
                  col.entries.map((entry) => (
                    <TimetableEntryCard
                      key={`${entry.itemType}:${entry.id}:${col.date}`}
                      entry={entry}
                      date={col.date}
                      timeFormat={timeFormat}
                      onToggleSchedule={handleToggleSchedule}
                      onToggleOneOff={handleToggleOneOff}
                      onDeleteSchedule={handleDeleteSchedule}
                      onDeleteOneOff={handleDeleteOneOff}
                    />
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start mb-10">
        <AddRoutinePanel
          roadmaps={roadmaps}
          defaultDate={weekView?.todayDate ?? ""}
          onCreated={reloadAll}
          onNotify={onNotify}
          onError={onError}
        />

        <AddQuickTaskPanel
          defaultDate={weekView?.todayDate ?? ""}
          onCreated={reloadAll}
          onNotify={onNotify}
          onError={onError}
        />
      </div>

      <CalendarSourcesPanel
        sources={weekView?.sources ?? []}
        onUpdated={reloadAll}
        onNotify={onNotify}
        onError={onError}
      />
    </section>
  );
}

interface TimetableEntryCardProps {
  entry: TimetableDayEntry;
  date: string;
  timeFormat: "12h" | "24h";
  onToggleSchedule: (item: NextUpScheduleItem, date: string, done: boolean) => Promise<void>;
  onToggleOneOff: (item: NextUpOneOffItem, done: boolean) => Promise<void>;
  onDeleteSchedule: (item: NextUpScheduleItem) => Promise<void>;
  onDeleteOneOff: (item: NextUpOneOffItem) => Promise<void>;
}

function TimetableEntryCard({
  entry,
  date,
  timeFormat,
  onToggleSchedule,
  onToggleOneOff,
  onDeleteSchedule,
  onDeleteOneOff,
}: TimetableEntryCardProps) {
  if (entry.itemType === "ics") {
    return <IcsEntryCard entry={entry} timeFormat={timeFormat} />;
  }

  const accentStyle =
    entry.itemType === "schedule" && entry.color
      ? ({ "--entry-color": entry.color } as CSSProperties)
      : undefined;

  const timeLabel =
    entry.itemType === "schedule"
      ? `${formatClockTime(entry.startTime, timeFormat)}–${formatClockTime(entry.endTime, timeFormat)}`
      : entry.time
        ? formatClockTime(entry.time, timeFormat)
        : "Task";

  const metaTag =
    entry.itemType === "schedule"
      ? entry.roadmapName ?? KIND_LABELS[(entry.kind as ScheduleKind) ?? "class"] ?? entry.kind
      : "One-off";

  return (
    <div
      className="sn-tt-entry"
      data-done={entry.done}
      style={accentStyle}
    >
      <div className="flex items-start justify-between gap-1">
        <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0 py-0.5">
          <span className="sn-chk" style={{ minInlineSize: "auto", minBlockSize: "auto" }}>
            <input
              type="checkbox"
              checked={entry.done}
              onChange={(e) => {
                if (entry.itemType === "schedule") {
                  void onToggleSchedule(entry, date, e.target.checked);
                } else {
                  void onToggleOneOff(entry, e.target.checked);
                }
              }}
              aria-label={`Mark ${entry.title} complete`}
            />
            <span className="sn-chk-box" aria-hidden="true" />
          </span>
          <span className="sn-tt-entry-title">{entry.title}</span>
        </label>

        <button
          type="button"
          className="sn-btn-quiet px-1"
          aria-label={`Remove ${entry.title}`}
          onClick={() => {
            if (entry.itemType === "schedule") {
              void onDeleteSchedule(entry);
            } else {
              void onDeleteOneOff(entry);
            }
          }}
        >
          &times;
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1 text-[0.6875rem] text-[var(--muted)] tabular-nums">
        <span>{timeLabel}</span>
        <span>{metaTag}</span>
      </div>
    </div>
  );
}

function IcsEntryCard({
  entry,
  timeFormat,
}: {
  entry: TimetableIcsItem;
  timeFormat: "12h" | "24h";
}) {
  const timeLabel = entry.isAllDay
    ? "All day"
    : `${formatClockTime(entry.startTime, timeFormat)}–${formatClockTime(entry.endTime, timeFormat)}`;

  return (
    <div
      className="sn-tt-entry"
      style={{ "--entry-color": entry.color } as CSSProperties}
    >
      <div className="sn-tt-entry-title">{entry.title}</div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[0.6875rem] text-[var(--muted)] tabular-nums">
        <span>{timeLabel}</span>
        <span>{entry.sourceName}</span>
      </div>
      {entry.location && (
        <div className="text-[0.6875rem] text-[var(--muted)] break-words">
          {entry.location}
        </div>
      )}
    </div>
  );
}

interface AddRoutinePanelProps {
  roadmaps: RoadmapSummary[];
  defaultDate: string;
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

function AddRoutinePanel({
  roadmaps,
  defaultDate,
  onCreated,
  onNotify,
  onError,
}: AddRoutinePanelProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<ScheduleKind>("study");
  const [scheduleMode, setScheduleMode] = useState<"weekly" | "date">("weekly");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 3, 5]);
  const [specificDate, setSpecificDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [roadmapId, setRoadmapId] = useState("");
  const [color, setColor] = useState<string>(CURATED_SWATCHES[0].hex);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!specificDate && defaultDate) {
      setSpecificDate(defaultDate);
    }
  }, [defaultDate, specificDate]);

  const titleId = useId();
  const kindId = useId();
  const startId = useId();
  const endId = useId();
  const dateId = useId();
  const roadmapSelectId = useId();

  function toggleWeekday(day: number) {
    setDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      onError("Enter a routine title.");
      return;
    }
    if (scheduleMode === "weekly" && daysOfWeek.length === 0) {
      onError("Select at least one weekday.");
      return;
    }
    if (scheduleMode === "date" && !specificDate) {
      onError("Choose a date for the one-time schedule.");
      return;
    }

    try {
      setSubmitting(true);
      await api.createSchedule({
        title: trimmed,
        kind,
        daysOfWeek: scheduleMode === "weekly" ? daysOfWeek : [],
        date: scheduleMode === "date" ? specificDate : null,
        startTime,
        endTime,
        roadmapId: roadmapId || null,
        color: roadmapId ? null : color,
      });
      setTitle("");
      await onCreated();
      onNotify(`Added routine "${trimmed}"`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4"
    >
      <div>
        <h2 className="sn-section-label">Add routine or class</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Recurring weekly blocks or dated sessions shown across your timetable and Today view.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor={kindId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Kind
          </label>
          <select
            id={kindId}
            className="sn-input"
            value={kind}
            onChange={(e) => setKind(e.target.value as ScheduleKind)}
          >
            <option value="class">Class</option>
            <option value="study">Study</option>
            <option value="task">Task</option>
            <option value="event">Event</option>
          </select>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor={titleId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Title
          </label>
          <input
            id={titleId}
            type="text"
            required
            className="sn-input"
            placeholder="e.g. Algorithms Lecture"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor={startId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Start
          </label>
          <input
            id={startId}
            type="time"
            required
            className="sn-input tabular-nums"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={endId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            End
          </label>
          <input
            id={endId}
            type="time"
            required
            className="sn-input tabular-nums"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
          />
        </div>

        <div>
          <label
            htmlFor={roadmapSelectId}
            className="block text-[0.75rem] text-[var(--muted)] mb-1"
          >
            Roadmap (optional)
          </label>
          <select
            id={roadmapSelectId}
            className="sn-input"
            value={roadmapId}
            onChange={(e) => setRoadmapId(e.target.value)}
          >
            <option value="">None</option>
            {roadmaps.map((rm) => (
              <option key={rm.id} value={rm.id}>
                {rm.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Repeat cadence">
          <button
            type="button"
            className="sn-mode-tab"
            aria-pressed={scheduleMode === "weekly"}
            onClick={() => setScheduleMode("weekly")}
          >
            Weekly repeat
          </button>
          <button
            type="button"
            className="sn-mode-tab"
            aria-pressed={scheduleMode === "date"}
            onClick={() => setScheduleMode("date")}
          >
            Specific date
          </button>
        </div>

        {scheduleMode === "weekly" ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekdays">
            {WEEKDAY_OPTIONS.map((wd) => {
              const active = daysOfWeek.includes(wd.value);
              return (
                <button
                  key={wd.value}
                  type="button"
                  className="sn-tt-day-toggle"
                  aria-pressed={active}
                  onClick={() => toggleWeekday(wd.value)}
                >
                  {wd.label}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="max-w-[14rem]">
            <label htmlFor={dateId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
              Date
            </label>
            <input
              id={dateId}
              type="date"
              required
              className="sn-input tabular-nums"
              value={specificDate}
              onChange={(e) => setSpecificDate(e.target.value)}
            />
          </div>
        )}
      </div>

      {!roadmapId && (
        <div>
          <span className="block text-[0.75rem] text-[var(--muted)] mb-1.5">Accent color</span>
          <div className="flex flex-wrap gap-2">
            {CURATED_SWATCHES.map((swatch) => (
              <button
                key={swatch.hex}
                type="button"
                className="sn-btn px-2.5 gap-2"
                aria-label={swatch.name}
                aria-pressed={color === swatch.hex}
                onClick={() => setColor(swatch.hex)}
              >
                <span
                  aria-hidden="true"
                  className="inline-block w-3 h-3"
                  style={{ backgroundColor: swatch.hex }}
                />
                <span className="text-[0.75rem]">{swatch.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <button type="submit" className="sn-btn sn-btn-primary" disabled={submitting}>
          {submitting ? "Saving…" : "Add routine"}
        </button>
      </div>
    </form>
  );
}

interface AddQuickTaskPanelProps {
  defaultDate: string;
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

function AddQuickTaskPanel({
  defaultDate,
  onCreated,
  onNotify,
  onError,
}: AddQuickTaskPanelProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!date && defaultDate) {
      setDate(defaultDate);
    }
  }, [date, defaultDate]);

  const titleId = useId();
  const dateId = useId();
  const timeId = useId();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      onError("Enter a task title.");
      return;
    }

    try {
      setSubmitting(true);
      await api.createOneOffTask(trimmed, time || null, date || null);
      setTitle("");
      setTime("");
      await onCreated();
      onNotify(`Added task "${trimmed}"`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-4"
    >
      <div>
        <h2 className="sn-section-label">One-off task</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Pin a single dated reminder or deadline onto any day column.
        </p>
      </div>

      <div>
        <label htmlFor={titleId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
          Task
        </label>
        <input
          id={titleId}
          type="text"
          required
          className="sn-input"
          placeholder="e.g. Submit Problem Set 4"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={dateId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Date
          </label>
          <input
            id={dateId}
            type="date"
            required
            className="sn-input tabular-nums"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={timeId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Time (optional)
          </label>
          <input
            id={timeId}
            type="time"
            className="sn-input tabular-nums"
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </div>
      </div>

      <div>
        <button type="submit" className="sn-btn sn-btn-primary" disabled={submitting}>
          {submitting ? "Adding…" : "Add task"}
        </button>
      </div>
    </form>
  );
}

interface CalendarSourcesPanelProps {
  sources: CalendarSourceRecord[];
  onUpdated: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

function CalendarSourcesPanel({
  sources,
  onUpdated,
  onNotify,
  onError,
}: CalendarSourcesPanelProps) {
  const [urlName, setUrlName] = useState("");
  const [icalUrl, setIcalUrl] = useState("");
  const [urlColor, setUrlColor] = useState<string>(CURATED_SWATCHES[2].hex);
  const [subscribing, setSubscribing] = useState(false);

  const [fileName, setFileName] = useState("");
  const [fileColor, setFileColor] = useState<string>(CURATED_SWATCHES[1].hex);
  const [importingFile, setImportingFile] = useState(false);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const urlNameId = useId();
  const urlInputId = useId();
  const fileNameId = useId();
  const filePickerId = useId();

  async function handleUrlSubscribe(e: FormEvent) {
    e.preventDefault();
    const trimmedName = urlName.trim();
    const trimmedUrl = icalUrl.trim();
    if (!trimmedName || !trimmedUrl) {
      onError("Provide both a calendar name and .ics URL.");
      return;
    }

    try {
      setSubscribing(true);
      const created = await api.addIcsUrlSource({
        name: trimmedName,
        icalUrl: trimmedUrl,
        color: urlColor,
      });
      setUrlName("");
      setIcalUrl("");
      await onUpdated();
      onNotify(`Subscribed to "${created.name}" (${created.eventCount} events)`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSubscribing(false);
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setImportingFile(true);
      const rawIcs = await file.text();
      const derivedName =
        fileName.trim() || file.name.replace(/\.ics$/i, "") || "Imported calendar";
      const created = await api.addIcsFileSource({
        name: derivedName,
        rawIcs,
        color: fileColor,
      });
      setFileName("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await onUpdated();
      onNotify(`Imported "${created.name}" (${created.eventCount} events)`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setImportingFile(false);
    }
  }

  async function handleRefresh(source: CalendarSourceRecord) {
    try {
      setBusySourceId(source.id);
      const refreshed = await api.refreshIcsSource(source.id);
      await onUpdated();
      onNotify(`Refreshed "${refreshed.name}" (${refreshed.eventCount} events)`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySourceId(null);
    }
  }

  async function handleToggle(source: CalendarSourceRecord) {
    try {
      setBusySourceId(source.id);
      await api.toggleCalendarSource(source.id, !source.active);
      await onUpdated();
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySourceId(null);
    }
  }

  async function handleDelete(source: CalendarSourceRecord) {
    try {
      setBusySourceId(source.id);
      await api.deleteCalendarSource(source.id);
      await onUpdated();
      onNotify(`Removed calendar "${source.name}"`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setBusySourceId(null);
    }
  }

  return (
    <section className="border-t border-[var(--border)] pt-7">
      <div className="mb-5">
        <h2 className="sn-section-label">Calendar sources (.ics)</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Feeds are cached locally in SQLite so recurring events stay visible offline.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <form
          onSubmit={(e) => void handleUrlSubscribe(e)}
          className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-3"
        >
          <h3 className="text-[0.875rem] font-semibold">Subscribe via URL</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={urlNameId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                Feed name
              </label>
              <input
                id={urlNameId}
                type="text"
                required
                className="sn-input"
                placeholder="University Classes"
                value={urlName}
                onChange={(e) => setUrlName(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor={urlInputId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                iCalendar URL
              </label>
              <input
                id={urlInputId}
                type="url"
                required
                className="sn-input text-[0.8125rem]"
                placeholder="https://example.edu/schedule.ics"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={icalUrl}
                onChange={(e) => setIcalUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5">
              {CURATED_SWATCHES.slice(0, 4).map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  className="sn-btn px-2.5"
                  aria-label={`Feed color ${sw.name}`}
                  aria-pressed={urlColor === sw.hex}
                  onClick={() => setUrlColor(sw.hex)}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block w-3 h-3"
                    style={{ backgroundColor: sw.hex }}
                  />
                </button>
              ))}
            </div>

            <button type="submit" className="sn-btn sn-btn-primary" disabled={subscribing}>
              {subscribing ? "Fetching…" : "Subscribe"}
            </button>
          </div>
        </form>

        <div className="border border-[var(--border)] bg-[var(--bg)] p-5 flex flex-col gap-3">
          <h3 className="text-[0.875rem] font-semibold">Import .ics file</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={fileNameId}
                className="block text-[0.75rem] text-[var(--muted)] mb-1"
              >
                Label (optional)
              </label>
              <input
                id={fileNameId}
                type="text"
                className="sn-input"
                placeholder="Defaults to filename"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor={filePickerId}
                className="block text-[0.75rem] text-[var(--muted)] mb-1"
              >
                Choose .ics file
              </label>
              <input
                ref={fileInputRef}
                id={filePickerId}
                type="file"
                accept=".ics,text/calendar"
                className="sn-input py-2 text-[0.8125rem]"
                disabled={importingFile}
                onChange={(e) => void handleFileChange(e)}
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 pt-1">
            {CURATED_SWATCHES.slice(0, 4).map((sw) => (
              <button
                key={sw.hex}
                type="button"
                className="sn-btn px-2.5"
                aria-label={`File color ${sw.name}`}
                aria-pressed={fileColor === sw.hex}
                onClick={() => setFileColor(sw.hex)}
              >
                <span
                  aria-hidden="true"
                  className="inline-block w-3 h-3"
                  style={{ backgroundColor: sw.hex }}
                />
              </button>
            ))}
          </div>
        </div>
      </div>

      {sources.length === 0 ? (
        <p className="text-[0.8125rem] text-[var(--muted)]">
          No external calendars imported yet.
        </p>
      ) : (
        <ul className="border border-[var(--border)] bg-[var(--bg)] divide-y divide-[var(--border)]">
          {sources.map((src) => {
            const isBusy = busySourceId === src.id;
            return (
              <li
                key={src.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5 h-3.5 mt-1 shrink-0"
                    style={{ backgroundColor: src.color }}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-[0.875rem] break-words">
                      {src.name}
                    </div>
                    <div className="text-[0.75rem] text-[var(--muted)] tabular-nums">
                      {src.sourceKind.toUpperCase()} · {src.eventCount} base events
                      {src.icalUrl ? ` · ${src.icalUrl}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="sn-btn"
                    aria-pressed={src.active}
                    disabled={isBusy}
                    onClick={() => void handleToggle(src)}
                  >
                    {src.active ? "Visible" : "Hidden"}
                  </button>

                  {src.sourceKind === "url" && (
                    <button
                      type="button"
                      className="sn-btn"
                      disabled={isBusy}
                      onClick={() => void handleRefresh(src)}
                    >
                      {isBusy ? "Refreshing…" : "Refresh"}
                    </button>
                  )}

                  <button
                    type="button"
                    className="sn-btn sn-btn-danger"
                    disabled={isBusy}
                    onClick={() => void handleDelete(src)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
