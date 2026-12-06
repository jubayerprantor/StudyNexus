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
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [allRoadmaps, setAllRoadmaps] = useState<RoadmapSummary[]>(roadmaps);
  const [loading, setLoading] = useState(true);
  const [roadmapFilter, setRoadmapFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      const [rows, rms] = await Promise.all([
        api.listSessions({
          roadmapId: roadmapFilter || null,
          fromDate: fromDate || null,
          toDate: toDate || null,
          limit: 200,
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
  }, [fromDate, onError, roadmapFilter, toDate]);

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

  const totalMinutes = useMemo(
    () => sessions.reduce((sum, s) => sum + s.durationMinutes, 0),
    [sessions],
  );

  const hasFilters = Boolean(roadmapFilter || fromDate || toDate);

  async function handleDelete(session: SessionRecord) {
    try {
      setDeletingId(session.id);
      await api.deleteSession(session.id);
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
    <section aria-labelledby={headingId}>
      <header className="flex flex-wrap items-end justify-between gap-4 mb-6 pb-4 border-b border-[var(--border)]">
        <div>
          <p className="sn-kicker">Logs</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Session history
          </h1>
          <p className="mt-1 text-[0.8125rem] text-[var(--muted)] tabular-nums">
            {sessions.length} session{sessions.length === 1 ? "" : "s"} &middot;{" "}
            {(totalMinutes / 60).toFixed(1)}h ({formatDuration(totalMinutes)})
          </p>
        </div>
      </header>

      <div className="border border-[var(--border)] bg-[var(--bg)] p-4 mb-6 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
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
      ) : sessions.length === 0 ? (
        <div className="sn-empty-block">
          <h2 className="text-[1rem] font-semibold">
            {hasFilters ? "No sessions match these filters." : "No sessions logged."}
          </h2>
          <p className="mt-1 text-[0.875rem] text-[var(--muted)]">
            {hasFilters
              ? "Try widening the date range or clearing the roadmap filter."
              : "Completed focus sessions (60 seconds or longer) will appear here."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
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
              {sessions.map((session) => {
                const rm = session.roadmapId ? roadmapById.get(session.roadmapId) : undefined;
                return (
                  <tr key={session.id}>
                    <td className="tabular-nums text-[var(--muted)] whitespace-nowrap">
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
                      <div className="font-medium">{session.title}</div>
                      {session.notes && (
                        <div className="text-[0.75rem] text-[var(--muted)] mt-0.5">
                          {session.notes}
                        </div>
                      )}
                    </td>
                    <td className="text-[var(--muted)] capitalize">{session.mode}</td>
                    <td className="tabular-nums whitespace-nowrap">
                      {formatDuration(session.durationMinutes)}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="sn-btn sn-btn-danger"
                        disabled={deletingId === session.id}
                        onClick={() => void handleDelete(session)}
                      >
                        {deletingId === session.id ? "Deleting…" : "Delete"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
