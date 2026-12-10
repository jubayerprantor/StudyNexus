import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { api } from "../api";
import type { RoadmapSummary, SessionRecord } from "../types";
import { formatDuration, formatError } from "../utils/format";

interface LogsScreenProps {
  roadmaps: RoadmapSummary[];
  refreshSignal: number;
  onDataChanged: () => Promise<void>;
  onNotify: (message: string) => void;
  onError: (message: string) => void;
}

export function LogsScreen({
  roadmaps,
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
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [limit, setLimit] = useState(200);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      const [rows, rms] = await Promise.all([
        api.listSessions({
          roadmapId: roadmapFilter || null,
          fromDate: fromDate || null,
          toDate: toDate || null,
          limit,
        }),
        api.listRoadmaps("all"),
      ]);
      setSessions(rows);
      setAllRoadmaps(rms);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setLoading(false);
    }
  }, [fromDate, limit, onError, roadmapFilter, toDate]);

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

  const filteredSessions = useMemo(() => {
    if (logTab === "personal") return sessions.filter((s) => !s.roadmapId);
    if (logTab === "roadmaps") return sessions.filter((s) => Boolean(s.roadmapId));
    return sessions;
  }, [logTab, sessions]);

  const totalMinutes = useMemo(
    () => filteredSessions.reduce((sum, s) => sum + s.durationMinutes, 0),
    [filteredSessions],
  );

  const summaryStats = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    const sevenIso = sevenDaysAgo.toISOString().slice(0, 10);

    let todayMins = 0;
    let weekMins = 0;
    for (const s of sessions) {
      if (s.localDate === todayIso) todayMins += s.durationMinutes;
      if (s.localDate >= sevenIso && s.localDate <= todayIso) weekMins += s.durationMinutes;
    }
    return { todayMins, weekMins };
  }, [sessions]);

  const hasFilters = Boolean(roadmapFilter || fromDate || toDate);

  async function handleDelete(session: SessionRecord) {
    try {
      setDeletingId(session.id);
      await api.deleteSession(session.id);
      setConfirmDeleteId(null);
      await Promise.all([loadLogs(), onDataChanged()]);
      onNotify("Session deleted. Derived hours and streak updated.");
    } catch (err) {
      onError(formatError(err));
    } finally {
      setDeletingId(null);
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
            {sessions.length >= limit ? ` (showing first ${limit})` : ""}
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

      <div role="tablist" aria-label="Session scope" className="sn-mode-bar mb-4">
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

      <div className="pb-4 mb-2 border-b border-[var(--border)] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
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
                <th>Date</th>
                <th>Roadmap</th>
                <th>Session</th>
                <th>Mode</th>
                <th>Duration</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.map((session) => {
                const rm = session.roadmapId ? roadmapById.get(session.roadmapId) : undefined;
                return (
                  <tr key={session.id}>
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
                        <span className="text-[var(--muted)]">Personal study</span>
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
                      {confirmDeleteId === session.id ? (
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            className="sn-btn sn-btn-danger"
                            disabled={deletingId === session.id}
                            onClick={() => void handleDelete(session)}
                          >
                            {deletingId === session.id ? "Deleting…" : "Confirm"}
                          </button>
                          <button
                            type="button"
                            className="sn-btn"
                            disabled={deletingId === session.id}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="sn-btn-quiet text-[var(--danger)]"
                          disabled={deletingId === session.id}
                          onClick={() => setConfirmDeleteId(session.id)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sessions.length >= limit && (
            <div className="py-3 flex items-center justify-between gap-4 border-t border-[var(--border)]">
              <span className="text-[0.8125rem] text-[var(--muted)] tabular-nums">
                Showing first {limit} sessions.
              </span>
              <button
                type="button"
                className="sn-btn"
                onClick={() => setLimit((prev) => prev + 200)}
              >
                Load more
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
