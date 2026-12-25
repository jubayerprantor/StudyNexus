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
  type ScheduleRecord,
  type ScheduleRepeat,
  type SettingsRecord,
  type TimetableDayEntry,
  type TimetableWeekView,
} from "../types";
import type { PendingDeletes } from "../utils/delayedDelete";
import { formatClockTime, formatError } from "../utils/format";
import { describeRepeat } from "../utils/repeat";
import { RepeatFields } from "../components/RepeatFields";
import { SmartTimeInput } from "../components/SmartTimeInput";

interface TimetableScreenProps {
  pendingDeletes: PendingDeletes;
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
  pendingDeletes,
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
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<SelectedTimetableItem | null>(null);

  // Inline edit for selected Schedule / One-off Task
  const [editingSelected, setEditingSelected] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editKind, setEditKind] = useState<ScheduleKind>("class");
  const [editStart, setEditStart] = useState("09:00");
  const [editEnd, setEditEnd] = useState("10:00");
  const [editRoadmapId, setEditRoadmapId] = useState("");
  const [editSchedMode, setEditSchedMode] = useState<"weekday" | "date">("weekday");
  const [editSchedWeekday, setEditSchedWeekday] = useState(1);
  const [editSchedDate, setEditSchedDate] = useState("");
  const [editRepeat, setEditRepeat] = useState<ScheduleRepeat | null>(null);
  const [editTaskDate, setEditTaskDate] = useState("");
  const [editTaskTime, setEditTaskTime] = useState("");

  // Bulk select mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedBulkKeys, setSelectedBulkKeys] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const { hiddenKeys, scheduleDelete } = pendingDeletes;

  const weekOffsetRef = useRef(weekOffset);
  weekOffsetRef.current = weekOffset;
  const loadSeqRef = useRef(0);

  /** Loads the week being shown. Only the latest request counts, whatever order answers come in. */
  const loadWeek = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      setLoading(true);
      const [data, allSchedules] = await Promise.all([
        api.getTimetableWeek(weekOffsetRef.current),
        api.listSchedules(),
      ]);
      if (seq !== loadSeqRef.current) return;
      setWeekView(data);
      setSchedules(allSchedules);
      setSelectedItem((prev) => {
        if (!prev) return null;
        const day = data.days.find((d) => d.date === prev.date);
        const refreshed = day?.entries.find(
          (e) => e.itemType === prev.entry.itemType && e.id === prev.entry.id,
        );
        return refreshed ? { entry: refreshed, date: prev.date } : null;
      });
    } catch (err) {
      if (seq === loadSeqRef.current) onError(formatError(err));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadWeek();
  }, [loadWeek, refreshSignal, weekOffset]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadWeek(), onDataChanged()]);
  }, [loadWeek, onDataChanged]);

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

  const startEditSelected = useCallback(() => {
    if (!selectedItem) return;
    if (selectedItem.entry.itemType === "schedule") {
      const rec = schedules.find((s) => s.id === selectedItem.entry.id);
      setEditTitle(selectedItem.entry.title);
      setEditKind((selectedItem.entry.kind as ScheduleKind) || "class");
      setEditStart(selectedItem.entry.startTime);
      setEditEnd(selectedItem.entry.endTime);
      setEditRoadmapId(selectedItem.entry.roadmapId ?? "");
      setEditRepeat(rec?.repeat ?? null);
      if (rec?.date) {
        setEditSchedMode("date");
        setEditSchedDate(rec.date);
        setEditSchedWeekday(1);
      } else {
        setEditSchedMode("weekday");
        setEditSchedWeekday(rec?.dayOfWeek ?? 1);
        setEditSchedDate(selectedItem.date);
      }
      setEditingSelected(true);
    } else if (selectedItem.entry.itemType === "oneOff") {
      setEditTitle(selectedItem.entry.title);
      setEditTaskDate(selectedItem.entry.date);
      setEditTaskTime(selectedItem.entry.time ?? "");
      setEditingSelected(true);
    }
  }, [schedules, selectedItem]);

  const handleSaveSelectedEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    try {
      if (selectedItem.entry.itemType === "schedule") {
        if (editEnd <= editStart) {
          onError("End time must be after start time.");
          return;
        }
        await api.updateSchedule(selectedItem.entry.id, {
          title: trimmed,
          kind: editKind,
          startTime: editStart,
          endTime: editEnd,
          roadmapId: editRoadmapId || null,
          ...(editSchedMode === "date"
            ? { date: editSchedDate, dayOfWeek: null, repeat: editRepeat }
            : { dayOfWeek: editSchedWeekday, date: null }),
        });
      } else if (selectedItem.entry.itemType === "oneOff") {
        await api.updateOneOffTask(selectedItem.entry.id, {
          title: trimmed,
          date: editTaskDate || undefined,
          time: editTaskTime.trim() ? editTaskTime.trim() : null,
        });
      }
      setEditingSelected(false);
      await reloadAll();
      onNotify(`Updated "${trimmed}"`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleMoveOneOffTomorrow = async (item: NextUpOneOffItem) => {
    try {
      await api.moveOneOffTaskToTomorrow(item.id);
      setSelectedItem(null);
      setEditingSelected(false);
      await reloadAll();
      onNotify(`Moved "${item.title}" to tomorrow`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  const handleBulkDeleteSelected = async () => {
    const scheduleIds: string[] = [];
    const oneOffIds: string[] = [];
    for (const key of selectedBulkKeys) {
      const [kind, id] = key.split(":");
      if (kind === "schedule" && id) scheduleIds.push(id);
      if (kind === "oneOff" && id) oneOffIds.push(id);
    }
    if (scheduleIds.length === 0 && oneOffIds.length === 0) return;
    try {
      const count = await api.bulkDeleteTimetableItems(scheduleIds, oneOffIds);
      setSelectedBulkKeys(new Set());
      setSelectMode(false);
      setConfirmBulkDelete(false);
      setSelectedItem(null);
      await reloadAll();
      onNotify(`Deleted ${count} timetable item${count === 1 ? "" : "s"}.`);
    } catch (err) {
      onError(formatError(err));
    }
  };

  /** How a timetable entry repeats, or null if it has a single date. */
  const repeatOf = (key: string): string | null => {
    const routine = schedules.find((s) => `schedule:${s.id}` === key);
    if (!routine) return null;
    if (routine.date === null) return "every week";
    return routine.repeat ? describeRepeat(routine.repeat) : null;
  };
  const selectedRepeat =
    selectedItem && repeatOf(`${selectedItem.entry.itemType}:${selectedItem.entry.id}`);

  const headingId = useId();
  const editWhenId = useId();
  const editWeekdayId = useId();
  const visibleDays =
    weekView?.days.filter((col) => {
      if (dayRange === "7") return true;
      const dow = new Date(`${col.date}T12:00:00Z`).getUTCDay();
      return dow !== 0 && dow !== 6;
    }) ?? [];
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
            <button
              type="button"
              className="sn-btn"
              aria-pressed={selectMode}
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedBulkKeys(new Set());
                setConfirmBulkDelete(false);
              }}
            >
              {selectMode ? "Done selecting" : "Select"}
            </button>
          </div>
        )}
      </header>

      <div
        role="tablist"
        aria-label="Timetable views"
        className="sn-mode-bar mb-4"
        onKeyDown={(e) => {
          const tabs = ["schedule", "add", "feeds"] as const;
          const idx = tabs.indexOf(ttTab);
          if (e.key === "ArrowRight") {
            e.preventDefault();
            setTtTab(tabs[(idx + 1) % tabs.length]);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            setTtTab(tabs[(idx - 1 + tabs.length) % tabs.length]);
          } else if (e.key === "Home") {
            e.preventDefault();
            setTtTab(tabs[0]);
          } else if (e.key === "End") {
            e.preventDefault();
            setTtTab(tabs[tabs.length - 1]);
          }
        }}
      >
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
              style={
                gridTemplateColumns
                  ? ({ "--sn-tt-cols": gridTemplateColumns } as CSSProperties)
                  : undefined
              }
            >
              {visibleDays.map((col) => (
                <div
                  key={col.date}
                  className="sn-tt-col"
                  data-today={col.isToday}
                >
                  <div
                    className="sn-tt-head"
                    aria-current={col.isToday ? "date" : undefined}
                  >
                    <span className="sn-tt-head-weekday">{col.weekdayLabel}</span>
                    <span className="sn-tt-head-date">
                      {col.monthLabel} {col.dayNumberLabel}
                    </span>
                  </div>

                  <div className="sn-tt-body">
                    {col.entries.filter((e) => !hiddenKeys.has(`${e.itemType}:${e.id}`)).length === 0 ? (
                      <p className="text-[0.75rem] text-[var(--muted)] py-2">
                        Open day
                      </p>
                    ) : (
                      col.entries
                        .filter((e) => !hiddenKeys.has(`${e.itemType}:${e.id}`))
                        .map((entry) => {
                        const bulkKey = `${entry.itemType}:${entry.id}`;
                        const isBulkSelected = selectedBulkKeys.has(bulkKey);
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
                            data-selected={selectMode ? isBulkSelected : isSelected}
                            style={
                              entryColor
                                ? ({ "--entry-color": entryColor } as CSSProperties)
                                : undefined
                            }
                            onClick={() => {
                              if (selectMode) {
                                if (entry.itemType === "ics") return;
                                setSelectedBulkKeys((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(bulkKey)) next.delete(bulkKey);
                                  else next.add(bulkKey);
                                  return next;
                                });
                                return;
                              }
                              setEditingSelected(false);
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
      {selectMode && (
        <div className="sn-card p-3 mb-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-mono tabular-nums text-[var(--muted)]">
            {selectedBulkKeys.size} item{selectedBulkKeys.size === 1 ? "" : "s"} selected (click blocks to toggle; .ics events are read-only)
          </span>
          <div className="flex items-center gap-2">
            {confirmBulkDelete ? (
              <>
                <span className="text-xs text-[var(--danger)]">
                  Delete {selectedBulkKeys.size} selected?
                  {[...selectedBulkKeys].some((key) => repeatOf(key)) &&
                    " Repeating blocks are removed from every date."}
                </span>
                <button
                  type="button"
                  className="sn-btn sn-btn-danger"
                  onClick={() => void handleBulkDeleteSelected()}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => setConfirmBulkDelete(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="sn-btn sn-btn-danger"
                disabled={selectedBulkKeys.size === 0}
                onClick={() => setConfirmBulkDelete(true)}
              >
                Delete selected ({selectedBulkKeys.size})
              </button>
            )}
          </div>
        </div>
      )}

      {selectedItem && !hiddenKeys.has(`${selectedItem.entry.itemType}:${selectedItem.entry.id}`) && (
        <div
          className="sn-card p-5 mb-6 space-y-4"
          role="region"
          aria-label="Selected schedule item"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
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
            {selectedItem.entry.itemType === "ics" && (
              <div className="text-xs text-[var(--muted)] break-words">
                {selectedItem.entry.location ? `Location: ${selectedItem.entry.location} · ` : ""}
                Synced from .ics feed (read-only)
              </div>
            )}
            {selectedRepeat && (
              <div className="text-xs text-[var(--muted)]">
                Repeats {selectedRepeat}. Editing or deleting it changes all dates.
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

                <button
                  type="button"
                  className="sn-btn"
                  onClick={startEditSelected}
                >
                  Edit
                </button>

                {selectedItem.entry.itemType === "oneOff" && (
                  <button
                    type="button"
                    className="sn-btn"
                    onClick={() =>
                      void handleMoveOneOffTomorrow(selectedItem.entry as NextUpOneOffItem)
                    }
                  >
                    Move to tomorrow
                  </button>
                )}

                <button
                  type="button"
                  className="sn-btn sn-btn-danger"
                  onClick={() => {
                    const entry = selectedItem.entry;
                    setSelectedItem(null);
                    setEditingSelected(false);
                    if (entry.itemType === "schedule") {
                      scheduleDelete(`schedule:${entry.id}`, entry.title, () =>
                        api.deleteSchedule(entry.id),
                      );
                    } else if (entry.itemType === "oneOff") {
                      scheduleDelete(`oneOff:${entry.id}`, entry.title, () =>
                        api.deleteOneOffTask(entry.id),
                      );
                    }
                  }}
                >
                  {selectedRepeat ? "Delete all dates" : "Delete"}
                </button>
              </>
            )}

            <button
              type="button"
              className="sn-btn"
              onClick={() => {
                setSelectedItem(null);
                setEditingSelected(false);
              }}
            >
              Close
            </button>
          </div>
          </div>

          {editingSelected && selectedItem.entry.itemType === "schedule" && (
            <form
              onSubmit={(e) => void handleSaveSelectedEdit(e)}
              className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-6 items-end"
            >
              <div>
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Kind</label>
                <select
                  className="sn-input"
                  value={editKind}
                  onChange={(e) => setEditKind(e.target.value as ScheduleKind)}
                >
                  <option value="class">Class</option>
                  <option value="study">Study</option>
                  <option value="task">Task</option>
                  <option value="event">Event</option>
                  <option value="work">Work</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Title</label>
                <input
                  autoComplete="off"
                  type="text"
                  className="sn-input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Start</label>
                <SmartTimeInput
                  className="sn-input tabular-nums"
                  value={editStart}
                  onChange={setEditStart}
                  timeFormat={timeFormat}
                  required
                  aria-label="Edit start time"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">End</label>
                <SmartTimeInput
                  className="sn-input tabular-nums"
                  value={editEnd}
                  onChange={setEditEnd}
                  timeFormat={timeFormat}
                  required
                  aria-label="Edit end time"
                />
              </div>
              <div className="sm:col-span-6 flex flex-wrap items-start gap-3">
                <div className="w-40">
                  <label htmlFor={editWhenId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                    When
                  </label>
                  <select
                    id={editWhenId}
                    className="sn-input"
                    value={editSchedMode}
                    onChange={(e) => setEditSchedMode(e.target.value as "weekday" | "date")}
                  >
                    <option value="weekday">Weekly repeat</option>
                    <option value="date">By date</option>
                  </select>
                </div>
                {editSchedMode === "weekday" ? (
                  <div className="w-40">
                    <label
                      htmlFor={editWeekdayId}
                      className="block text-[0.75rem] text-[var(--muted)] mb-1"
                    >
                      Weekday
                    </label>
                    <select
                      id={editWeekdayId}
                      className="sn-input"
                      value={editSchedWeekday}
                      onChange={(e) => setEditSchedWeekday(Number(e.target.value))}
                    >
                      {WEEKDAY_OPTIONS.map((wd) => (
                        <option key={wd.value} value={wd.value}>
                          {wd.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <RepeatFields
                    date={editSchedDate}
                    repeat={editRepeat}
                    onDateChange={setEditSchedDate}
                    onRepeatChange={setEditRepeat}
                  />
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Roadmap (optional)</label>
                <select
                  className="sn-input"
                  value={editRoadmapId}
                  onChange={(e) => setEditRoadmapId(e.target.value)}
                >
                  <option value="">Personal study (unlinked)</option>
                  {roadmaps
                    .filter((r) => !r.archivedAt)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="sm:col-span-4 flex items-center justify-end gap-2">
                <button type="submit" className="sn-btn sn-btn-primary">
                  Save
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => setEditingSelected(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {editingSelected && selectedItem.entry.itemType === "oneOff" && (
            <form
              onSubmit={(e) => void handleSaveSelectedEdit(e)}
              className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-4 items-end"
            >
              <div className="sm:col-span-2">
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Title</label>
                <input
                  autoComplete="off"
                  type="text"
                  className="sn-input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Date</label>
                <input
                  type="date"
                  className="sn-input tabular-nums"
                  value={editTaskDate}
                  onChange={(e) => setEditTaskDate(e.target.value)}
                  required
                />
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Time</label>
                  <SmartTimeInput
                    className="sn-input tabular-nums"
                    value={editTaskTime}
                    onChange={setEditTaskTime}
                    timeFormat={timeFormat}
                    allowEmpty
                    aria-label="Edit task time"
                  />
                </div>
                <button type="submit" className="sn-btn sn-btn-primary">
                  Save
                </button>
                <button
                  type="button"
                  className="sn-btn"
                  onClick={() => setEditingSelected(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
        </>
      )}

      {ttTab === "add" && (
        <div className="sn-screen-scroll-pane">
          <div className="mb-5">
            <div className="inline-flex items-center border border-[var(--border)] rounded-[var(--radius-md)] overflow-hidden">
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
            <p className="mt-1.5 text-xs text-[var(--muted)]">
              {addKind === "routine"
                ? "Repeating or timed schedule block. For multi-topic study syllabi, use Roadmaps."
                : "Single dated checklist item shown in Today's Tasks."}
            </p>
          </div>

          {addKind === "routine" ? (
            <AddRoutinePanel
              roadmaps={roadmaps.filter((rm) => !rm.archivedAt)}
              defaultDate={weekView?.todayDate ?? ""}
              timeFormat={timeFormat}
              onCreated={async () => {
                await reloadAll();
                setTtTab("schedule");
              }}
              onNotify={onNotify}
            />
          ) : (
            <AddQuickTaskPanel
              defaultDate={weekView?.todayDate ?? ""}
              timeFormat={timeFormat}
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
  timeFormat: "12h" | "24h";
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
}

function AddRoutinePanel({
  roadmaps,
  defaultDate,
  timeFormat,
  onCreated,
  onNotify,
}: AddRoutinePanelProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<ScheduleKind>("study");
  const [scheduleMode, setScheduleMode] = useState<"weekly" | "date">("weekly");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 3, 5]);
  const [specificDate, setSpecificDate] = useState(defaultDate);
  const [repeat, setRepeat] = useState<ScheduleRepeat | null>(null);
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
      setFormError("Choose a date.");
      return;
    }
    if (endTime <= startTime) {
      setFormError("End time must be after start time.");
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
        repeat: scheduleMode === "date" ? repeat : null,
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
          Weekly blocks, single dates, or dates that repeat every few weeks or months.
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
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                {kind === "class" || kind === "event"
                  ? "Timed block shown in Today's Schedule."
                  : "Checkable item shown in Today's Tasks."}
              </p>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor={titleId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                Title
              </label>
              <input
                autoComplete="off"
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
              <SmartTimeInput
                id={startId}
                required
                timeFormat={timeFormat}
                className="sn-input tabular-nums"
                value={startTime}
                onChange={setStartTime}
              />
            </div>

            <div>
              <label htmlFor={endId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
                End
              </label>
              <SmartTimeInput
                id={endId}
                required
                timeFormat={timeFormat}
                className="sn-input tabular-nums"
                value={endTime}
                onChange={setEndTime}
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
                By date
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
              <div className="pt-1">
                <RepeatFields
                  date={specificDate}
                  repeat={repeat}
                  onDateChange={setSpecificDate}
                  onRepeatChange={setRepeat}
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
  timeFormat: "12h" | "24h";
  onCreated: () => Promise<void>;
  onNotify: (message: string) => void;
}

function AddQuickTaskPanel({
  defaultDate,
  timeFormat,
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
              autoComplete="off"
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
              <SmartTimeInput
                id={timeId}
                timeFormat={timeFormat}
                allowEmpty
                className="sn-input tabular-nums"
                value={time}
                onChange={setTime}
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
              {time ? ` at ${formatClockTime(time, timeFormat)}` : " (anytime)"}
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
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editSourceName, setEditSourceName] = useState("");
  const [editSourceUrl, setEditSourceUrl] = useState("");
  const [editSourceColor, setEditSourceColor] = useState<string>(CURATED_SWATCHES[2].hex);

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
      onNotify(`Subscribed to "${created.name}" (${describeEvents(created)})`);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setSubscribing(false);
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      onError("Calendar file exceeds the 5 MB limit.");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    try {
      setImportingFile(true);
      const rawIcs = await file.text();
      const unfoldedIcs = rawIcs.replace(/\r?\n[ \t]/g, "");
      const calNameMatch = /^X-WR-CALNAME(?:;[^:]*)?:(.+)$/im.exec(unfoldedIcs);
      const baseCalName =
        calNameMatch?.[1]?.trim() ||
        file.name.replace(/\.ics$/i, "").trim() ||
        "Calendar";
      const derivedName = fileName.trim() || baseCalName;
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
      onNotify(`Imported "${created.name}" (${describeEvents(created)})`);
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
      onNotify(`Refreshed "${refreshed.name}" (${describeEvents(refreshed)})`);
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

                      <button
                        type="button"
                        className="sn-btn"
                        disabled={isBusy}
                        onClick={() => {
                          if (editingSourceId === src.id) {
                            setEditingSourceId(null);
                          } else {
                            setEditingSourceId(src.id);
                            setEditSourceName(src.name);
                            setEditSourceUrl(src.icalUrl ?? "");
                            setEditSourceColor(src.color);
                          }
                        }}
                      >
                        {editingSourceId === src.id ? "Close" : "Edit"}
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
                    {editingSourceId === src.id && (
                      <form
                        className="mt-3 w-full grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-3 items-end"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmedName = editSourceName.trim();
                          if (!trimmedName) return;
                          void (async () => {
                            try {
                              setBusySourceId(src.id);
                              await api.updateCalendarSource(src.id, {
                                name: trimmedName,
                                color: editSourceColor,
                                ...(src.sourceKind === "url" && editSourceUrl.trim()
                                  ? { icalUrl: editSourceUrl.trim() }
                                  : {}),
                              });
                              setEditingSourceId(null);
                              await onUpdated();
                              onNotify(`Updated feed "${trimmedName}"`);
                            } catch (err) {
                              onError(formatError(err));
                            } finally {
                              setBusySourceId(null);
                            }
                          })();
                        }}
                      >
                        <div>
                          <label className="block text-[0.75rem] text-[var(--muted)] mb-1">Name</label>
                          <input
                            autoComplete="off"
                            type="text"
                            className="sn-input"
                            value={editSourceName}
                            onChange={(e) => setEditSourceName(e.target.value)}
                            required
                          />
                        </div>
                        {src.sourceKind === "url" && (
                          <div>
                            <label className="block text-[0.75rem] text-[var(--muted)] mb-1">URL</label>
                            <input
                              autoComplete="off"
                              type="url"
                              className="sn-input"
                              value={editSourceUrl}
                              onChange={(e) => setEditSourceUrl(e.target.value)}
                              required
                            />
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="Feed color"
                            className="sn-input"
                            value={editSourceColor}
                            onChange={(e) => setEditSourceColor(e.target.value)}
                          >
                            {CURATED_SWATCHES.map((sw) => (
                              <option key={sw.hex} value={sw.hex}>
                                {sw.name}
                              </option>
                            ))}
                          </select>
                          <button type="submit" className="sn-btn sn-btn-primary" disabled={isBusy}>
                            Save
                          </button>
                        </div>
                      </form>
                    )}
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
                      autoComplete="off"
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
                      autoComplete="off"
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
                    {CURATED_SWATCHES.map((sw) => (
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
                      autoComplete="off"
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
                  {CURATED_SWATCHES.map((sw) => (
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

function describeEvents({ eventCount, skippedEvents }: CalendarSourceRecord): string {
  const count = `${eventCount} event${eventCount === 1 ? "" : "s"}`;
  return skippedEvents > 0 ? `${count}; ${skippedEvents} couldn't be read and were skipped` : count;
}
