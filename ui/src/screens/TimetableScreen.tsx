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
  type TimetableWeekView,
} from "../types";
import { formatClockTime, formatError } from "../utils/format";

interface TimetableScreenProps {
  settings: SettingsRecord | null;
  roadmaps: RoadmapSummary[];
  refreshSignal?: number;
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
  work: "Work",
};

interface SelectedTimetableItem {
  entry: TimetableDayEntry;
  date: string;
}

export function TimetableScreen({
  settings,
  roadmaps,
  refreshSignal = 0,
  onDataChanged,
  onNotify,
  onError,
}: TimetableScreenProps) {
  const [ttTab, setTtTab] = useState<"schedule" | "add" | "feeds">("schedule");
  const [dayRange, setDayRange] = useState<"7" | "5">("7");
  const [addKind, setAddKind] = useState<"routine" | "task">("routine");
  const [weekOffset, setWeekOffset] = useState(0);
  const [weekView, setWeekView] = useState<TimetableWeekView | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<SelectedTimetableItem | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);

  const loadWeek = useCallback(
    async (offset: number) => {
      try {
        setLoading(true);
        const data = await api.getTimetableWeek(offset);
        setWeekView(data);
        setSelectedItem((prev) => {
          if (!prev) return null;
          const day = data.days.find((d) => d.date === prev.date);
          const refreshed = day?.entries.find(
            (e) => e.itemType === prev.entry.itemType && e.id === prev.entry.id,
          );
          return refreshed ? { entry: refreshed, date: prev.date } : null;
        });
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
  }, [loadWeek, refreshSignal, weekOffset]);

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
        setSelectedItem(null);
        setConfirmDeleteSelected(false);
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
        setSelectedItem(null);
        setConfirmDeleteSelected(false);
        await reloadAll();
        onNotify(`Removed task "${item.title}"`);
      } catch (err) {
        onError(formatError(err));
      }
    },
    [onError, onNotify, reloadAll],
  );

  const headingId = useId();
  const visibleDays =
    weekView?.days.filter((col) =>
      dayRange === "7" ? true : col.weekdayLabel !== "Sat" && col.weekdayLabel !== "Sun",
    ) ?? [];
  const gridTemplateColumns =
    visibleDays.length > 0
      ? visibleDays
          .map((col) => (col.entries.length === 0 ? "minmax(96px, 0.55fr)" : "minmax(0, 1fr)"))
          .join(" ")
      : undefined;

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="flex flex-wrap items-end justify-between gap-4 pb-3">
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

        {ttTab === "schedule" && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Week navigation">
            <div className="inline-flex items-center border border-[var(--border)] rounded-[var(--radius-md)] overflow-hidden mr-1">
              <button
                type="button"
                className={`px-2.5 min-h-[40px] text-xs font-medium cursor-pointer ${
                  dayRange === "7"
                    ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                    : "text-[var(--muted)] hover:text-[var(--text-main)]"
                }`}
                onClick={() => setDayRange("7")}
              >
                7-Day
              </button>
              <button
                type="button"
                className={`px-2.5 min-h-[40px] text-xs font-medium cursor-pointer border-l border-[var(--border)] ${
                  dayRange === "5"
                    ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                    : "text-[var(--muted)] hover:text-[var(--text-main)]"
                }`}
                onClick={() => setDayRange("5")}
              >
                5-Day
              </button>
            </div>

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
        )}
      </header>

      <div role="tablist" aria-label="Timetable views" className="sn-mode-bar mb-4">
        <button
          type="button"
          role="tab"
          aria-selected={ttTab === "schedule"}
          className="sn-mode-tab"
          onClick={() => setTtTab("schedule")}
        >
          Schedule
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={ttTab === "add"}
          className="sn-mode-tab"
          onClick={() => setTtTab("add")}
        >
          Add
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={ttTab === "feeds"}
          className="sn-mode-tab"
          onClick={() => setTtTab("feeds")}
        >
          Feeds (.ics)
        </button>
      </div>

      {ttTab === "schedule" && (
        <>
          {loading && !weekView ? (
            <div className="sn-empty-block text-[0.875rem] text-[var(--muted)]">
              Loading timetable…
            </div>
          ) : weekView ? (
            <div
              className="sn-tt-grid mb-4"
              style={gridTemplateColumns ? { gridTemplateColumns } : undefined}
            >
              {visibleDays.map((col) => (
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
                      <span className="text-[0.6875rem] uppercase tracking-[0.06em] font-semibold text-[var(--accent)]">
                        Today
                      </span>
                    )}
                  </div>

                  <div className="sn-tt-body">
                    {col.entries.length === 0 ? (
                      <p className="text-[0.75rem] text-[var(--muted)] py-2">
                        Open day
                      </p>
                    ) : (
                      col.entries.map((entry) => {
                        const isSelected =
                          selectedItem?.date === col.date &&
                          selectedItem.entry.itemType === entry.itemType &&
                          selectedItem.entry.id === entry.id;
                        const entryColor =
                          entry.itemType === "ics"
                            ? entry.color
                            : entry.itemType === "schedule" && entry.color
                              ? entry.color
                              : undefined;
                        const isDone = entry.itemType !== "ics" && entry.done;
                        const timeLabel =
                          entry.itemType === "ics"
                            ? entry.isAllDay
                              ? "All day"
                              : `${formatClockTime(entry.startTime, timeFormat)}–${formatClockTime(entry.endTime, timeFormat)}`
                            : entry.itemType === "schedule"
                              ? `${formatClockTime(entry.startTime, timeFormat)}–${formatClockTime(entry.endTime, timeFormat)}`
                              : entry.time
                                ? formatClockTime(entry.time, timeFormat)
                                : "Task";
                        const metaTag =
                          entry.itemType === "ics"
                            ? null
                            : entry.itemType === "schedule"
                              ? entry.roadmapName ??
                                KIND_LABELS[(entry.kind as ScheduleKind) ?? "class"] ??
                                entry.kind
                              : "One-off";

                        return (
                          <button
                            key={`${entry.itemType}:${entry.id}:${col.date}`}
                            type="button"
                            className="sn-tt-entry"
                            data-done={isDone}
                            data-selected={isSelected}
                            style={
                              entryColor
                                ? ({ "--entry-color": entryColor } as CSSProperties)
                                : undefined
                            }
                            onClick={() => {
                              setConfirmDeleteSelected(false);
                              setSelectedItem(
                                isSelected ? null : { entry, date: col.date },
                              );
                            }}
                          >
                            <span className="sn-tt-entry-bar" aria-hidden="true" />
                            <span className="sn-tt-entry-title">{entry.title}</span>
                            <span className="flex flex-wrap items-center justify-between gap-1 text-[0.6875rem] text-[var(--muted)] tabular-nums">
                              <span>{timeLabel}</span>
                              {metaTag && <span>{metaTag}</span>}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {/* Bottom Event Inspector */}
      {selectedItem && (
        <div
          className="sn-card p-5 mb-6 flex flex-wrap items-center justify-between gap-4"
          role="region"
          aria-label="Selected schedule item"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
              <span
                className="sn-swatch-dot"
                style={{
                  backgroundColor:
                    selectedItem.entry.itemType === "ics"
                      ? selectedItem.entry.color
                      : selectedItem.entry.itemType === "schedule" && selectedItem.entry.color
                        ? selectedItem.entry.color
                        : "var(--accent)",
                }}
                aria-hidden="true"
              />
              <span>{selectedItem.date}</span>
              <span>&middot;</span>
              <span className="tabular-nums">
                {selectedItem.entry.itemType === "ics"
                  ? selectedItem.entry.isAllDay
                    ? "All day"
                    : `${formatClockTime(selectedItem.entry.startTime, timeFormat)}–${formatClockTime(selectedItem.entry.endTime, timeFormat)}`
                  : selectedItem.entry.itemType === "schedule"
                    ? `${formatClockTime(selectedItem.entry.startTime, timeFormat)}–${formatClockTime(selectedItem.entry.endTime, timeFormat)}`
                    : selectedItem.entry.time
                      ? formatClockTime(selectedItem.entry.time, timeFormat)
                      : "One-off task"}
              </span>
            </div>
            <div className="text-sm font-semibold text-[var(--ink)] break-words">
              {selectedItem.entry.title}
            </div>
            {selectedItem.entry.itemType === "ics" && selectedItem.entry.location && (
              <div className="text-xs text-[var(--muted)] break-words">
                Location: {selectedItem.entry.location}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedItem.entry.itemType !== "ics" && (
              <>
                <button
                  type="button"
                  className="sn-btn sn-btn-primary"
                  onClick={() => {
                    if (selectedItem.entry.itemType === "schedule") {
                      void handleToggleSchedule(
                        selectedItem.entry,
                        selectedItem.date,
                        !selectedItem.entry.done,
                      );
                    } else if (selectedItem.entry.itemType === "oneOff") {
                      void handleToggleOneOff(
                        selectedItem.entry,
                        !selectedItem.entry.done,
                      );
                    }
                  }}
                >
                  {selectedItem.entry.done ? "Mark incomplete" : "Mark complete"}
                </button>

                {confirmDeleteSelected ? (
                  <>
                    <button
                      type="button"
                      className="sn-btn sn-btn-danger"
                      onClick={() => {
                        if (selectedItem.entry.itemType === "schedule") {
                          void handleDeleteSchedule(selectedItem.entry);
                        } else if (selectedItem.entry.itemType === "oneOff") {
                          void handleDeleteOneOff(selectedItem.entry);
                        }
                      }}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      className="sn-btn"
                      onClick={() => setConfirmDeleteSelected(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="sn-btn sn-btn-danger"
                    onClick={() => setConfirmDeleteSelected(true)}
                  >
                    Delete
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              className="sn-btn"
              onClick={() => {
                setSelectedItem(null);
                setConfirmDeleteSelected(false);
              }}
            >
              Close
            </button>
          </div>
        </div>
      )}
        </>
      )}

      {ttTab === "add" && (
        <div className="sn-screen-scroll-pane">
          <div className="inline-flex items-center border border-[var(--border)] rounded-[var(--radius-md)] overflow-hidden mb-5">
            <button
              type="button"
              className={`px-3.5 min-h-[44px] text-xs font-medium cursor-pointer ${
                addKind === "routine"
                  ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                  : "text-[var(--muted)] hover:text-[var(--text-main)]"
              }`}
              onClick={() => setAddKind("routine")}
            >
              Routine
            </button>
            <button
              type="button"
              className={`px-3.5 min-h-[44px] text-xs font-medium cursor-pointer border-l border-[var(--border)] ${
                addKind === "task"
                  ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                  : "text-[var(--muted)] hover:text-[var(--text-main)]"
              }`}
              onClick={() => setAddKind("task")}
            >
              One-off Task
            </button>
          </div>

          {addKind === "routine" ? (
            <AddRoutinePanel
              roadmaps={roadmaps}
              defaultDate={weekView?.todayDate ?? ""}
              onCreated={async () => {
                await reloadAll();
                setTtTab("schedule");
              }}
              onNotify={onNotify}
            />
          ) : (
            <AddQuickTaskPanel
              defaultDate={weekView?.todayDate ?? ""}
              onCreated={async () => {
                await reloadAll();
                setTtTab("schedule");
              }}
              onNotify={onNotify}
            />
          )}
        </div>
      )}

      {ttTab === "feeds" && (
        <div className="sn-screen-scroll-pane">
          <CalendarSourcesPanel
            sources={weekView?.sources ?? []}
            onUpdated={reloadAll}
            onNotify={onNotify}
            onError={onError}
          />
        </div>
      )}
    </section>
  );
}

interface AddRoutinePanelProps {
  roadmaps: RoadmapSummary[];
  defaultDate: string;
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
}

function AddRoutinePanel({
  roadmaps,
  defaultDate,
  onCreated,
  onNotify,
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
  const [formError, setFormError] = useState<string | null>(null);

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
    setFormError(null);
    setDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setFormError("Enter a routine title.");
      return;
    }
    if (scheduleMode === "weekly" && daysOfWeek.length === 0) {
      setFormError("Select at least one weekday.");
      return;
    }
    if (scheduleMode === "date" && !specificDate) {
      setFormError("Choose a date for the one-time schedule.");
      return;
    }

    try {
      setFormError(null);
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
      setFormError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="sn-card p-5 flex flex-col gap-5"
    >
      <div>
        <h2 className="sn-section-label">Add routine or class</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Recurring weekly blocks or dated sessions shown across your timetable and Today view.
        </p>
      </div>

      {formError && (
        <div role="alert" className="sn-banner-error text-[0.8125rem]">
          {formError}
        </div>
      )}

      <div className="sn-split-2col">
        <div className="flex flex-col gap-4 min-w-0">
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
                <option value="work">Work</option>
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
                onChange={(e) => {
                  setTitle(e.target.value);
                  setFormError(null);
                }}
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
        </div>

        <div className="sn-split-pane-right flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-4 border-b border-[var(--border)]">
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
              <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Weekdays">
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
              <div className="max-w-[14rem] pt-1">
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
                      className="sn-swatch-dot"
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
        </div>
      </div>
    </form>
  );
}

interface AddQuickTaskPanelProps {
  defaultDate: string;
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
}

function AddQuickTaskPanel({
  defaultDate,
  onCreated,
  onNotify,
}: AddQuickTaskPanelProps) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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
      setFormError("Enter a task title.");
      return;
    }

    try {
      setFormError(null);
      setSubmitting(true);
      await api.createOneOffTask(trimmed, time || null, date || null);
      setTitle("");
      setTime("");
      await onCreated();
      onNotify(`Added task "${trimmed}"`);
    } catch (err) {
      setFormError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="sn-card p-5 flex flex-col gap-5"
    >
      <div>
        <h2 className="sn-section-label">One-off task</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Pin a single dated reminder or deadline onto any day column and your Today plan.
        </p>
      </div>

      {formError && (
        <div role="alert" className="sn-banner-error text-[0.8125rem]">
          {formError}
        </div>
      )}

      <div className="sn-split-2col">
        <div className="flex flex-col gap-4 min-w-0">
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
              onChange={(e) => {
                setTitle(e.target.value);
                setFormError(null);
              }}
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
        </div>

        <div className="sn-split-pane-right flex flex-col justify-between gap-4">
          <div className="text-[0.8125rem] text-[var(--muted)] space-y-2">
            <p>
              Tasks created for today automatically appear in the <strong>Tasks</strong> section
              of your Today&apos;s Plan rail.
            </p>
            <p className="font-mono text-xs">
              Scheduled date: {date || "Select a date"}
              {time ? ` at ${time}` : " (anytime)"}
            </p>
          </div>

          <div>
            <button type="submit" className="sn-btn sn-btn-primary" disabled={submitting}>
              {submitting ? "Adding…" : "Add task"}
            </button>
          </div>
        </div>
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
  const [feedTab, setFeedTab] = useState<"url" | "file">("url");
  const [urlName, setUrlName] = useState("");
  const [icalUrl, setIcalUrl] = useState("");
  const [urlColor, setUrlColor] = useState<string>(CURATED_SWATCHES[2].hex);
  const [subscribing, setSubscribing] = useState(false);

  const [fileName, setFileName] = useState("");
  const [fileColor, setFileColor] = useState<string>(CURATED_SWATCHES[1].hex);
  const [importingFile, setImportingFile] = useState(false);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [confirmDeleteSourceId, setConfirmDeleteSourceId] = useState<string | null>(null);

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
    <section className="pt-1">
      <div className="mb-5">
        <h2 className="sn-section-label">Calendar sources (.ics)</h2>
        <p className="text-[0.8125rem] text-[var(--muted)] mt-1">
          Feeds are cached locally in SQLite so recurring events stay visible offline.
        </p>
      </div>

      <div className="sn-split-2col-wide">
        {/* LEFT: ACTIVE FEEDS LIST */}
        <div className="min-w-0">
          {sources.length === 0 ? (
            <div className="sn-empty-block text-[0.8125rem] text-[var(--muted)]">
              No external calendars imported yet. Add a URL subscription or upload a `.ics` file on the right.
            </div>
          ) : (
            <ul className="sn-card divide-y divide-[var(--border)]">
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
                        className="sn-swatch-dot mt-1 shrink-0"
                        style={{ backgroundColor: src.color }}
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-[0.875rem] break-words">
                          {src.name}
                        </div>
                        <div className="text-[0.75rem] text-[var(--muted)] tabular-nums break-all">
                          {src.sourceKind.toUpperCase()} &middot; {src.eventCount} base events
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

                      {confirmDeleteSourceId === src.id ? (
                        <>
                          <button
                            type="button"
                            className="sn-btn sn-btn-danger"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteSourceId(null);
                              void handleDelete(src);
                            }}
                          >
                            Confirm remove
                          </button>
                          <button
                            type="button"
                            className="sn-btn"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteSourceId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sn-btn sn-btn-danger"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteSourceId(src.id)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* RIGHT: SUBSCRIBE / IMPORT FORM */}
        <div className="sn-split-pane-right">
          <div className="sn-card p-5 space-y-4">
            <div className="sn-mode-bar" role="tablist" aria-label="Feed import method">
              <button
                type="button"
                role="tab"
                className="sn-mode-tab"
                aria-selected={feedTab === "url"}
                onClick={() => setFeedTab("url")}
              >
                Subscribe via URL
              </button>
              <button
                type="button"
                role="tab"
                className="sn-mode-tab"
                aria-selected={feedTab === "file"}
                onClick={() => setFeedTab("file")}
              >
                Import .ics file
              </button>
            </div>

            {feedTab === "url" ? (
              <form
                onSubmit={(e) => void handleUrlSubscribe(e)}
                className="flex flex-col gap-3"
              >
                <div className="grid grid-cols-1 gap-3">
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CURATED_SWATCHES.slice(0, 4).map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        className="sn-btn px-2.5 gap-2"
                        aria-pressed={urlColor === sw.hex}
                        onClick={() => setUrlColor(sw.hex)}
                      >
                        <span
                          aria-hidden="true"
                          className="sn-swatch-dot"
                          style={{ backgroundColor: sw.hex }}
                        />
                        <span className="text-[0.75rem]">{sw.name}</span>
                      </button>
                    ))}
                  </div>

                  <button type="submit" className="sn-btn sn-btn-primary" disabled={subscribing}>
                    {subscribing ? "Fetching…" : "Subscribe"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3">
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

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {CURATED_SWATCHES.slice(0, 4).map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      className="sn-btn px-2.5 gap-2"
                      aria-pressed={fileColor === sw.hex}
                      onClick={() => setFileColor(sw.hex)}
                    >
                      <span
                        aria-hidden="true"
                        className="sn-swatch-dot"
                        style={{ backgroundColor: sw.hex }}
                      />
                      <span className="text-[0.75rem]">{sw.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
