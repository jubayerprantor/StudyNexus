import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { api } from "../api";
import type { RoadmapSummary, SessionRecord, TimerMode } from "../types";
import { useDelayedDelete } from "../utils/delayedDelete";
import { formatDuration, formatError } from "../utils/format";

interface LogsScreenProps {
  roadmaps: RoadmapSummary[];
  todayDate?: string;
  refreshSignal: number;
  onDataChanged: () => Promise<void>;
  onNotify: (message: string, undo?: () => void | Promise<void>) => void;
  onError: (message: string) => void;
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function LogsScreen({
  roadmaps,
  todayDate,
  refreshSignal,
  onDataChanged,
  onNotify,
  onError,
}: LogsScreenProps) {
  const [logTab, setLogTab] = useState<"all" | "personal" | "roadmaps">("all");
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [allRoadmaps, setAllRoadmaps] = useState<RoadmapSummary[]>(roadmaps);
  const [loading, setLoading] = useState(true);
  const [roadmapFilter, setRoadmapFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const resolvedTodayIso = useMemo(() => {
    if (todayDate) return todayDate;
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }, [todayDate]);

  // Manual log session form
  const [showAddForm, setShowAddForm] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addMinutes, setAddMinutes] = useState(25);
  const [addDate, setAddDate] = useState(() => resolvedTodayIso);
  const [addMode, setAddMode] = useState<TimerMode>("focus");
  const [addRoadmapId, setAddRoadmapId] = useState("");
  const [addNotes, setAddNotes] = useState("");

  // Inline edit session
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editMinutes, setEditMinutes] = useState(25);
  const [editDate, setEditDate] = useState("");
  const [editMode, setEditMode] = useState<TimerMode>("focus");
  const [editRoadmapId, setEditRoadmapId] = useState("");
  const [editNotes, setEditNotes] = useState("");

  // Bulk select
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const { hiddenIds: hiddenSessionIds, scheduleDelete: scheduleSessionDelete } = useDelayedDelete(
    onNotify,
    onError,
  );

  const [summarySessions, setSummarySessions] = useState<SessionRecord[]>([]);

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      const [rows, fullRows, rms] = await Promise.all([
        api.listSessions({
          roadmapId: roadmapFilter || null,
          fromDate: fromDate || null,
          toDate: toDate || null,
          limit: 200,
          offset: 0,
        }),
        api.listSessions({
          roadmapId: roadmapFilter || null,
          fromDate: fromDate || null,
          toDate: toDate || null,
          limit: 2000,
          offset: 0,
        }),
        api.listRoadmaps("all"),
      ]);
      setSessions(rows);
      setSummarySessions(fullRows);
      setHasMore(rows.length >= 200);
      setAllRoadmaps(rms);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setLoading(false);
    }
  }, [fromDate, onError, roadmapFilter, toDate]);

  const loadMoreLogs = useCallback(async () => {
    try {
      setLoadingMore(true);
      const more = await api.listSessions({
        roadmapId: roadmapFilter || null,
        fromDate: fromDate || null,
        toDate: toDate || null,
        limit: 200,
        offset: sessions.length,
      });
      setSessions((prev) => [...prev, ...more]);
      setHasMore(more.length >= 200);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setLoadingMore(false);
    }
  }, [fromDate, onError, roadmapFilter, sessions.length, toDate]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs, refreshSignal]);

  const roadmapById = useMemo(() => {
    const map = new Map<string, RoadmapSummary>();
    for (const rm of allRoadmaps) {
      map.set(rm.id, rm);
    }
    return map;
  }, [allRoadmaps]);

  const matchesLogFilters = useCallback(
    (s: SessionRecord) => {
      if (hiddenSessionIds.has(s.id)) return false;
      if (logTab === "personal" && s.roadmapId) return false;
      if (logTab === "roadmaps" && !s.roadmapId) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const rmName = s.roadmapId ? (roadmapById.get(s.roadmapId)?.name ?? "") : "";
        const haystack = `${s.title} ${s.notes ?? ""} ${rmName}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    },
    [hiddenSessionIds, logTab, roadmapById, searchQuery],
  );

  const filteredSessions = useMemo(
    () => sessions.filter(matchesLogFilters),
    [matchesLogFilters, sessions],
  );

  const totalMinutes = useMemo(
    () => filteredSessions.reduce((sum, s) => sum + s.durationMinutes, 0),
    [filteredSessions],
  );

  const summaryStats = useMemo(() => {
    const todayIso = resolvedTodayIso;
    const [y, m, d] = todayIso.split("-").map(Number);
    const sevenDaysAgo = new Date(Date.UTC(y, m - 1, d));
    sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
    const sevenIso = sevenDaysAgo.toISOString().slice(0, 10);

    let todayMins = 0;
    let weekMins = 0;
    for (const s of summarySessions) {
      if (!matchesLogFilters(s)) continue;
      if (s.localDate === todayIso) todayMins += s.durationMinutes;
      if (s.localDate >= sevenIso && s.localDate <= todayIso) weekMins += s.durationMinutes;
    }
    return { todayMins, weekMins };
  }, [matchesLogFilters, resolvedTodayIso, summarySessions]);

  const hasFilters = Boolean(roadmapFilter || fromDate || toDate || searchQuery.trim());

  async function handleCommitDelete(session: SessionRecord) {
    try {
      setDeletingId(session.id);
      await api.deleteSession(session.id);
      await Promise.all([loadLogs(), onDataChanged()]);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleAddSession(e: FormEvent) {
    e.preventDefault();
    const title = addTitle.trim();
    if (!title || addMinutes < 1) return;
    try {
      const occurredAt = addDate ? new Date(`${addDate}T12:00:00`).toISOString() : undefined;
      await api.logSession({
        title,
        durationMinutes: Math.max(1, Math.round(addMinutes)),
        mode: addMode,
        roadmapId: addRoadmapId || null,
        notes: addNotes.trim() || null,
        occurredAt,
      });
      setAddTitle("");
      setAddMinutes(25);
      setAddNotes("");
      setShowAddForm(false);
      await Promise.all([loadLogs(), onDataChanged()]);
      onNotify(`Logged ${Math.round(addMinutes)}m — ${title}`);
    } catch (err) {
      onError(formatError(err));
    }
  }

  function startEditSession(session: SessionRecord) {
    setEditingId(session.id);
    setEditTitle(session.title);
    setEditMinutes(session.durationMinutes);
    setEditDate(session.localDate);
    setEditMode(session.mode);
    setEditRoadmapId(session.roadmapId ?? "");
    setEditNotes(session.notes ?? "");
  }

  async function handleSaveSessionEdit(e: FormEvent, sessionId: string) {
    e.preventDefault();
    const title = editTitle.trim();
    if (!title || editMinutes < 1) return;
    try {
      await api.updateSession(sessionId, {
        title,
        durationMinutes: Math.max(1, Math.round(editMinutes)),
        localDate: editDate || undefined,
        mode: editMode,
        roadmapId: editRoadmapId || null,
        notes: editNotes.trim() ? editNotes.trim() : null,
      });
      setEditingId(null);
      await Promise.all([loadLogs(), onDataChanged()]);
      onNotify(`Updated session "${title}"`);
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      const count = await api.bulkDeleteSessions(ids);
      setSelectedIds(new Set());
      setSelectMode(false);
      setConfirmBulkDelete(false);
      await Promise.all([loadLogs(), onDataChanged()]);
      onNotify(`Deleted ${count} session${count === 1 ? "" : "s"}.`);
    } catch (err) {
      onError(formatError(err));
    }
  }

  async function handleExportLogs(format: "csv" | "md") {
    try {
      const dateStr = resolvedTodayIso;
      let content = "";
      if (format === "csv") {
        const header = "Date,Roadmap,Session,Mode,Duration (min),Interruptions,Notes";
        const rows = filteredSessions.map((s) => {
          const rmName = s.roadmapId ? (roadmapById.get(s.roadmapId)?.name ?? "Roadmap") : "Personal study (unlinked)";
          return [
            csvCell(s.localDate),
            csvCell(rmName),
            csvCell(s.title),
            csvCell(s.mode),
            String(s.durationMinutes),
            String(s.interruptions),
            csvCell(s.notes ?? ""),
          ].join(",");
        });
        content = [header, ...rows].join("\n");
      } else {
        const lines = [
          "# StudyNexus Session Logs",
          "",
          `Exported ${filteredSessions.length} session${filteredSessions.length === 1 ? "" : "s"} (${formatDuration(totalMinutes)} total).`,
          "",
          "| Date | Roadmap | Session | Mode | Duration | Notes |",
          "| :--- | :--- | :--- | :--- | ---: | :--- |",
        ];
        for (const s of filteredSessions) {
          const rmName = s.roadmapId ? (roadmapById.get(s.roadmapId)?.name ?? "Roadmap") : "Personal study (unlinked)";
          const safeTitle = s.title.replace(/\|/g, "\\|");
          const safeNotes = (s.notes ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
          lines.push(
            `| ${s.localDate} | ${rmName.replace(/\|/g, "\\|")} | ${safeTitle} | ${s.mode} | ${formatDuration(s.durationMinutes)} | ${safeNotes} |`,
          );
        }
        content = lines.join("\n");
      }
      const savedPath = await api.saveLogsFile(`studynexus-logs-${dateStr}.${format}`, content, format);
      if (savedPath) {
        onNotify(`Exported logs to ${savedPath}`);
      }
    } catch (err) {
      onError(formatError(err));
    }
  }

  const headingId = useId();
  const rmSelectId = useId();
  const fromId = useId();
  const toId = useId();

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="flex flex-wrap items-end justify-between gap-4 pb-3">
        <div>
          <p className="sn-kicker">Logs</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Session history
          </h1>
          <p className="mt-1 text-[0.8125rem] text-[var(--muted)] tabular-nums">
            {filteredSessions.length} session{filteredSessions.length === 1 ? "" : "s"} &middot;{" "}
            {(totalMinutes / 60).toFixed(1)}h ({formatDuration(totalMinutes)})
            {hasMore ? ` (showing ${sessions.length})` : ""}
          </p>
        </div>

        <div className="flex items-center gap-5 border border-[var(--border)] rounded-[var(--radius-md)] px-4 py-2 bg-[var(--card-bg)]">
          <div>
            <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--muted)]">
              Today&apos;s Total
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums">
              {formatDuration(summaryStats.todayMins)}
            </div>
          </div>
          <div className="w-px h-7 bg-[var(--border)]" aria-hidden="true" />
          <div>
            <div className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-[var(--muted)]">
              Past 7 Days
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums">
              {formatDuration(summaryStats.weekMins)}
            </div>
          </div>
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Session scope" className="sn-mode-bar border-b-0">
          {(
            [
              { id: "all", label: "All" },
              { id: "personal", label: "Personal" },
              { id: "roadmaps", label: "Roadmaps" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={logTab === t.id}
              className="sn-mode-tab"
              onClick={() => setLogTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="sn-btn sn-btn-primary"
            onClick={() => setShowAddForm((v) => !v)}
          >
            {showAddForm ? "Close" : "+ Log session"}
          </button>
          <button
            type="button"
            className="sn-btn"
            disabled={filteredSessions.length === 0}
            onClick={() => void handleExportLogs("csv")}
          >
            Export CSV
          </button>
          <button
            type="button"
            className="sn-btn"
            disabled={filteredSessions.length === 0}
            onClick={() => void handleExportLogs("md")}
          >
            Export MD
          </button>
          <button
            type="button"
            className="sn-btn"
            aria-pressed={selectMode}
            disabled={filteredSessions.length === 0}
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds(new Set());
              setConfirmBulkDelete(false);
            }}
          >
            {selectMode ? "Done selecting" : "Select"}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e) => void handleAddSession(e)}
          className="mb-4 space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <div className="section-lbl">Log manual study session</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-5">
            <div className="md:col-span-2">
              <label className="section-lbl mb-1 block">Title</label>
              <input
                type="text"
                className="sn-input"
                placeholder="e.g., Linear algebra review"
                value={addTitle}
                onChange={(e) => setAddTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="section-lbl mb-1 block">Minutes</label>
              <input
                type="number"
                min={1}
                max={1440}
                className="sn-input tabular-nums"
                value={addMinutes}
                onChange={(e) => setAddMinutes(Number(e.target.value))}
                required
              />
            </div>
            <div>
              <label className="section-lbl mb-1 block">Date</label>
              <input
                type="date"
                className="sn-input tabular-nums"
                value={addDate}
                onChange={(e) => setAddDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="section-lbl mb-1 block">Mode</label>
              <select
                className="sn-input"
                value={addMode}
                onChange={(e) => setAddMode(e.target.value as TimerMode)}
              >
                <option value="focus">Focus</option>
                <option value="pomodoro">Pomodoro</option>
                <option value="continuous">Continuous</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="section-lbl mb-1 block">Roadmap (optional)</label>
              <select
                className="sn-input"
                value={addRoadmapId}
                onChange={(e) => setAddRoadmapId(e.target.value)}
              >
                <option value="">Personal study (unlinked)</option>
                {allRoadmaps
                  .filter((r) => !r.archivedAt)
                  .map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      {rm.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="section-lbl mb-1 block">Notes (optional)</label>
              <input
                type="text"
                className="sn-input"
                placeholder="Topics covered or key takeaway"
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="sn-btn sn-btn-primary">
              Save session
            </button>
            <button
              type="button"
              className="sn-btn"
              onClick={() => setShowAddForm(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {selectMode && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono tabular-nums">{selectedIds.size} selected</span>
            <button
              type="button"
              className="sn-btn-quiet"
              onClick={() =>
                setSelectedIds(
                  selectedIds.size === filteredSessions.length
                    ? new Set()
                    : new Set(filteredSessions.map((s) => s.id)),
                )
              }
            >
              {selectedIds.size === filteredSessions.length
                ? "Clear selection"
                : `Select all (${filteredSessions.length})`}
            </button>
          </div>
          <div className="flex items-center gap-2">
            {confirmBulkDelete ? (
              <>
                <span className="text-xs text-[var(--danger)]">
                  Delete {selectedIds.size} session{selectedIds.size === 1 ? "" : "s"}?
                </span>
                <button
                  type="button"
                  className="sn-btn sn-btn-danger"
                  onClick={() => void handleBulkDelete()}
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
                disabled={selectedIds.size === 0}
                onClick={() => setConfirmBulkDelete(true)}
              >
                Delete selected ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="pb-4 mb-2 border-b border-[var(--border)] grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
        <div>
          <label className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Search
          </label>
          <input
            type="search"
            className="sn-input"
            placeholder="Title, notes, roadmap…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={rmSelectId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            Roadmap
          </label>
          <select
            id={rmSelectId}
            className="sn-input"
            value={roadmapFilter}
            onChange={(e) => setRoadmapFilter(e.target.value)}
          >
            <option value="">All roadmaps</option>
            {allRoadmaps.map((rm) => (
              <option key={rm.id} value={rm.id}>
                {rm.name}
                {rm.archivedAt ? " (Archived)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={fromId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            From date
          </label>
          <input
            id={fromId}
            type="date"
            className="sn-input tabular-nums"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={toId} className="block text-[0.75rem] text-[var(--muted)] mb-1">
            To date
          </label>
          <input
            id={toId}
            type="date"
            className="sn-input tabular-nums"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        <div>
          <button
            type="button"
            className="sn-btn w-full"
            disabled={!hasFilters}
            onClick={() => {
              setRoadmapFilter("");
              setSearchQuery("");
              setFromDate("");
              setToDate("");
            }}
          >
            Clear filters
          </button>
        </div>
      </div>

      {loading && sessions.length === 0 ? (
        <div className="sn-empty-block text-[0.875rem] text-[var(--muted)]">
          Loading sessions…
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="sn-empty-block">
          <h2 className="text-[1rem] font-semibold">
            {hasFilters || logTab !== "all" ? "No sessions match these filters." : "No sessions logged."}
          </h2>
          <p className="mt-1 text-[0.875rem] text-[var(--muted)]">
            {hasFilters || logTab !== "all"
              ? "Try switching tabs, widening the date range, or clearing the roadmap filter."
              : "Completed focus sessions (60 seconds or longer) will appear here."}
          </p>
        </div>
      ) : (
        <div className="sn-table-scroll">
          <table className="sn-data-table">
            <thead>
              <tr>
                {selectMode && <th scope="col" className="w-8" aria-label="Select" />}
                <th scope="col">Date</th>
                <th scope="col">Roadmap</th>
                <th scope="col">Session</th>
                <th scope="col">Mode</th>
                <th scope="col">Duration</th>
                <th scope="col" className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.map((session) => {
                const rm = session.roadmapId ? roadmapById.get(session.roadmapId) : undefined;
                if (editingId === session.id) {
                  return (
                    <tr key={session.id}>
                      <td colSpan={selectMode ? 7 : 6}>
                        <form
                          onSubmit={(e) => void handleSaveSessionEdit(e, session.id)}
                          className="grid grid-cols-1 gap-2 py-2 sm:grid-cols-7 items-end"
                        >
                          <div>
                            <label className="section-lbl mb-1 block">Date</label>
                            <input
                              type="date"
                              className="sn-input tabular-nums"
                              value={editDate}
                              onChange={(e) => setEditDate(e.target.value)}
                              required
                            />
                          </div>
                          <div>
                            <label className="section-lbl mb-1 block">Mode</label>
                            <select
                              className="sn-input"
                              value={editMode}
                              onChange={(e) => setEditMode(e.target.value as TimerMode)}
                            >
                              <option value="focus">Focus</option>
                              <option value="pomodoro">Pomodoro</option>
                              <option value="continuous">Continuous</option>
                            </select>
                          </div>
                          <div>
                            <label className="section-lbl mb-1 block">Roadmap</label>
                            <select
                              className="sn-input"
                              value={editRoadmapId}
                              onChange={(e) => setEditRoadmapId(e.target.value)}
                            >
                              <option value="">Personal study (unlinked)</option>
                              {allRoadmaps.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                  {r.archivedAt ? " (Archived)" : ""}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="section-lbl mb-1 block">Title</label>
                            <input
                              type="text"
                              className="sn-input"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              required
                            />
                          </div>
                          <div>
                            <label className="section-lbl mb-1 block">Minutes</label>
                            <input
                              type="number"
                              min={1}
                              max={1440}
                              className="sn-input tabular-nums"
                              value={editMinutes}
                              onChange={(e) => setEditMinutes(Number(e.target.value))}
                              required
                            />
                          </div>
                          <div>
                            <label className="section-lbl mb-1 block">Notes</label>
                            <input
                              type="text"
                              className="sn-input"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              placeholder="Optional notes"
                            />
                          </div>
                          <div className="flex items-center gap-1.5 justify-end">
                            <button type="submit" className="sn-btn sn-btn-primary">
                              Save
                            </button>
                            <button
                              type="button"
                              className="sn-btn"
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  );
                }
                const checked = selectedIds.has(session.id);
                return (
                  <tr key={session.id}>
                    {selectMode && (
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Select ${session.title}`}
                          onChange={() => {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(session.id)) next.delete(session.id);
                              else next.add(session.id);
                              return next;
                            });
                          }}
                        />
                      </td>
                    )}
                    <td className="font-mono text-[0.75rem] tabular-nums text-[var(--muted)] whitespace-nowrap">
                      {session.localDate}
                    </td>
                    <td>
                      {rm ? (
                        <span className="inline-flex items-center gap-2 font-medium">
                          <span
                            className="inline-block w-2.5 h-2.5 shrink-0"
                            style={{ backgroundColor: rm.color }}
                            aria-hidden="true"
                          />
                          <span>{rm.name}</span>
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">Personal study (unlinked)</span>
                      )}
                    </td>
                    <td>
                      <div className="font-medium text-[var(--text-main)]">{session.title}</div>
                      {session.notes && (
                        <div className="text-[0.75rem] text-[var(--muted)] mt-0.5">
                          {session.notes}
                        </div>
                      )}
                    </td>
                    <td className="text-[var(--muted)] capitalize">{session.mode}</td>
                    <td className="font-mono text-[0.75rem] tabular-nums whitespace-nowrap">
                      {formatDuration(session.durationMinutes)}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          className="sn-btn-quiet"
                          onClick={() => startEditSession(session)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="sn-btn-quiet text-[var(--danger)]"
                          disabled={deletingId === session.id}
                          onClick={() =>
                            scheduleSessionDelete(session.id, session.title, () =>
                              handleCommitDelete(session),
                            )
                          }
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {hasMore && (
            <div className="py-3 flex items-center justify-between gap-4 border-t border-[var(--border)]">
              <span className="text-[0.8125rem] text-[var(--muted)] tabular-nums">
                Showing {sessions.length} sessions.
              </span>
              <button
                type="button"
                className="sn-btn"
                disabled={loadingMore}
                onClick={() => void loadMoreLogs()}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
