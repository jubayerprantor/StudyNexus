import { useCallback, useEffect, useId, useState } from "react";
import { api } from "../api";
import type { AnalyticsOverview } from "../types";
import { formatDuration, formatError } from "../utils/format";

interface AnalyticsScreenProps {
  refreshSignal: number;
  onOpenRoadmap: (roadmapId: string) => void;
  onError: (message: string) => void;
}

export function AnalyticsScreen({
  refreshSignal,
  onOpenRoadmap,
  onError,
}: AnalyticsScreenProps) {
  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      const next = await api.getAnalyticsOverview();
      setData(next);
    } catch (err) {
      onError(formatError(err));
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshSignal]);

  const headingId = useId();

  if (loading && !data) {
    return (
      <section aria-labelledby={headingId}>
        <header className="mb-6 pb-4 border-b border-[var(--border)]">
          <p className="sn-kicker">Analytics</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Study pace &amp; consistency
          </h1>
        </header>
        <div className="sn-empty-block text-[0.875rem] text-[var(--muted)]">
          Loading analytics…
        </div>
      </section>
    );
  }

  const stats = data?.stats;
  const isEmpty =
    !data ||
    !stats ||
    (stats.totalMinutes === 0 && data.roadmapBreakdown.length === 0);

  const dailyGoalPct = stats
    ? Math.min(100, Math.round((stats.todayMinutes / Math.max(1, stats.dailyGoalMinutes)) * 100))
    : 0;
  const yearlyGoalMinutes = stats ? Math.max(1, stats.yearlyGoalHours * 60) : 1;
  const yearlyGoalPct = stats
    ? Math.min(100, Math.round((stats.yearMinutes / yearlyGoalMinutes) * 100))
    : 0;

  return (
    <section aria-labelledby={headingId}>
      <header className="mb-6 pb-4 border-b border-[var(--border)]">
        <p className="sn-kicker">Analytics</p>
        <h1 id={headingId} className="sn-page-title mt-1">
          Study pace &amp; consistency
        </h1>
        <p className="mt-1 text-[0.8125rem] text-[var(--muted)]">
          Derived directly from logged sessions, freeze events, and roadmap milestones.
        </p>
      </header>

      {isEmpty ? (
        <div className="sn-empty-block">
          <h2 className="text-[1rem] font-semibold">No study history yet.</h2>
          <p className="mt-1 text-[0.875rem] text-[var(--muted)]">
            Complete your first focus session (60 seconds or longer) to see derived hours,
            streak, heatmap, and roadmap pace.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          <div className="sn-kpi-grid">
            <div className="sn-kpi-cell">
              <div className="sn-section-label">Total study</div>
              <div className="mt-2 text-[1.75rem] font-medium tabular-nums leading-none">
                {(stats.totalMinutes / 60).toFixed(1)}h
              </div>
              <div className="mt-1.5 text-[0.75rem] text-[var(--muted)] tabular-nums">
                {formatDuration(stats.totalMinutes)} all-time
              </div>
            </div>

            <div className="sn-kpi-cell">
              <div className="sn-section-label">Streak</div>
              <div className="mt-2 text-[1.75rem] font-medium tabular-nums leading-none">
                {stats.displayStreak}d
              </div>
              <div className="mt-1.5 text-[0.75rem] text-[var(--muted)] tabular-nums">
                Best: {stats.longestStreak}d
              </div>
            </div>

            <div className="sn-kpi-cell">
              <div className="sn-section-label">Monthly freezes</div>
              <div className="mt-2 text-[1.75rem] font-medium tabular-nums leading-none">
                {stats.freezesRemainingInMonth}
              </div>
              <div className="mt-1.5 text-[0.75rem] text-[var(--muted)]">
                of 3 left · auto-bridges 2–4 day gaps
              </div>
            </div>

            <div className="sn-kpi-cell">
              <div className="sn-section-label">30-day consistency</div>
              <div className="mt-2 text-[1.75rem] font-medium tabular-nums leading-none">
                {data.consistencyPercent}%
              </div>
              <div className="mt-1.5 text-[0.75rem] text-[var(--muted)] tabular-nums">
                {data.activeDaysLast30} of 30 active days
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="sn-card p-5">
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <span className="sn-section-label">Daily goal</span>
                <span className="text-[0.8125rem] text-[var(--muted)] tabular-nums">
                  {formatDuration(stats.todayMinutes)} / {formatDuration(stats.dailyGoalMinutes)} (
                  {dailyGoalPct}%)
                </span>
              </div>
              <div
                className="sn-meter"
                role="progressbar"
                aria-valuenow={dailyGoalPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Daily study goal progress"
              >
                <div className="sn-meter-fill" style={{ width: `${dailyGoalPct}%` }} />
              </div>
            </div>

            <div className="sn-card p-5">
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <span className="sn-section-label">Yearly goal</span>
                <span className="text-[0.8125rem] text-[var(--muted)] tabular-nums">
                  {(stats.yearMinutes / 60).toFixed(1)}h / {stats.yearlyGoalHours}h (
                  {yearlyGoalPct}%)
                </span>
              </div>
              <div
                className="sn-meter"
                role="progressbar"
                aria-valuenow={yearlyGoalPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Yearly study goal progress"
              >
                <div className="sn-meter-fill" style={{ width: `${yearlyGoalPct}%` }} />
              </div>
            </div>
          </div>

          <div className="sn-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="sn-section-label">Activity heatmap (12 weeks)</h2>
                <p className="text-[0.75rem] text-[var(--muted)] mt-1">
                  Sun–Sat columns scaled to your {formatDuration(stats.dailyGoalMinutes)} daily goal.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-[0.75rem] text-[var(--muted)]">
                <span>Less</span>
                {[0, 1, 2, 3, 4].map((lvl) => (
                  <span
                    key={lvl}
                    className="sn-heat-cell inline-block"
                    data-level={lvl}
                    aria-hidden="true"
                  />
                ))}
                <span>More</span>
              </div>
            </div>

            <div className="sn-heatmap-wrap mt-4">
              <div className="sn-heatmap-labels" aria-hidden="true">
                <span>Sun</span>
                <span>Tue</span>
                <span>Thu</span>
                <span>Sat</span>
              </div>
              <div
                className="sn-heatmap-grid"
                role="region"
                aria-label="12-week study activity heatmap"
              >
                {data.heatmapDays.map((day) => {
                  const label = day.isFuture
                    ? `${day.date}: upcoming`
                    : `${day.date}: ${day.minutes}m across ${day.sessionCount} session${day.sessionCount === 1 ? "" : "s"}`;
                  return (
                    <div
                      key={day.date}
                      className="sn-heat-cell"
                      data-level={day.level}
                      data-future={day.isFuture}
                      tabIndex={day.isFuture ? -1 : 0}
                      aria-label={label}
                      title={label}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <h2 className="sn-section-label mb-3">Per-roadmap breakdown</h2>
            {data.roadmapBreakdown.length === 0 ? (
              <p className="text-[0.875rem] text-[var(--muted)]">
                No active roadmaps yet.
              </p>
            ) : (
              <div className="sn-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="sn-data-table">
                  <thead>
                    <tr>
                      <th>Roadmap</th>
                      <th>Hours</th>
                      <th>Sessions</th>
                      <th>Topics</th>
                      <th>Pace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.roadmapBreakdown.map((row) => (
                      <tr key={row.roadmapId ?? "personal"}>
                        <td>
                          {row.roadmapId ? (
                            <button
                              type="button"
                              className="sn-btn-quiet px-0 text-[var(--ink)] font-medium gap-2"
                              onClick={() => onOpenRoadmap(row.roadmapId!)}
                            >
                              <span
                                className="inline-block w-2.5 h-2.5 shrink-0"
                                style={{ backgroundColor: row.color ?? "var(--ink)" }}
                                aria-hidden="true"
                              />
                              <span>{row.name}</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-2 font-medium">
                              <span
                                className="inline-block w-2.5 h-2.5 shrink-0 bg-[var(--muted)]"
                                aria-hidden="true"
                              />
                              <span>{row.name}</span>
                            </span>
                          )}
                        </td>
                        <td className="tabular-nums">
                          {(row.totalMinutes / 60).toFixed(1)}h
                        </td>
                        <td className="tabular-nums">{row.sessionCount}</td>
                        <td className="tabular-nums">
                          {row.totalTopics > 0
                            ? `${row.completedTopics}/${row.totalTopics}`
                            : "—"}
                        </td>
                        <td
                          className={
                            row.paceLabel === "Behind pace"
                              ? "text-[var(--amber)] font-medium"
                              : "text-[var(--muted)]"
                          }
                        >
                          {row.paceLabel}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
