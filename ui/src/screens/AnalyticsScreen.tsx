import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { api } from "../api";
import type {
  AnalyticsOverview,
  RoadmapSummary,
  ScheduleRecord,
  SessionRecord,
  TodayOverview,
} from "../types";
import { formatDuration, formatError } from "../utils/format";

interface AnalyticsScreenProps {
  overview: TodayOverview | null;
  roadmaps: RoadmapSummary[];
  timezone?: string;
  refreshSignal: number;
  onOpenRoadmap: (roadmapId: string) => void;
  onError: (message: string) => void;
}

type AnalyticsTab = "overview" | "patterns" | "roadmaps";
type HeatmapRange = "3M" | "6M" | "1Y";
type CompletionKind = "roadmaps" | "milestones" | "topics";

function parseMinutesBetween(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 0;
  return Math.max(0, eh * 60 + em - (sh * 60 + sm));
}

function getHourInTimezone(date: Date, timezone?: string): number {
  if (timezone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: "numeric",
        hour12: false,
      }).formatToParts(date);
      const hrStr = parts.find((p) => p.type === "hour")?.value;
      const hr = hrStr ? Number(hrStr) : NaN;
      if (!Number.isNaN(hr)) return hr === 24 ? 0 : hr % 24;
    } catch {
      // Fallback to local hour if timezone is invalid.
    }
  }
  return date.getHours();
}

function getLocalIsoFallback(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function AnalyticsScreen({
  overview,
  roadmaps,
  timezone,
  refreshSignal,
  onOpenRoadmap,
  onError,
}: AnalyticsScreenProps) {
  const [tab, setTab] = useState<AnalyticsTab>("overview");
  const [heatRange, setHeatRange] = useState<HeatmapRange>("3M");
  const [completionKind, setCompletionKind] = useState<CompletionKind>("topics");

  const [data, setData] = useState<AnalyticsOverview | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      const fetchAllSessions = async (): Promise<SessionRecord[]> => {
        const all: SessionRecord[] = [];
        for (let page = 0; page < 20; page++) {
          const batch = await api.listSessions({
            limit: 2000,
            offset: page * 2000,
          });
          all.push(...batch);
          if (batch.length < 2000) break;
        }
        return all;
      };
      const [nextOverview, nextSessions, nextSchedules] = await Promise.all([
        api.getAnalyticsOverview(),
        fetchAllSessions(),
        api.listSchedules(),
      ]);
      setData(nextOverview);
      setSessions(nextSessions);
      setSchedules(nextSchedules);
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
  const stats = data?.stats;

  const derived = useMemo(() => {
    const minutesByDate = new Map<string, { minutes: number; count: number }>();
    const minutesByMonth = new Map<string, number>();
    const minutesByHour = new Array<number>(24).fill(0);
    const minutesByWeekday = new Array<number>(7).fill(0); // Mon=0..Sun=6
    const buckets = { b0_15: 0, b15_30: 0, b30_60: 0, b60plus: 0 };
    let longestSessionMins = 0;

    for (const s of sessions) {
      const prev = minutesByDate.get(s.localDate) ?? { minutes: 0, count: 0 };
      minutesByDate.set(s.localDate, {
        minutes: prev.minutes + s.durationMinutes,
        count: prev.count + 1,
      });

      const monthKey = s.localDate.slice(0, 7);
      minutesByMonth.set(monthKey, (minutesByMonth.get(monthKey) ?? 0) + s.durationMinutes);

      const created = new Date(s.createdAt);
      if (!Number.isNaN(created.getTime())) {
        minutesByHour[getHourInTimezone(created, timezone)] += s.durationMinutes;
      }

      const [y, m, d] = s.localDate.split("-").map(Number);
      if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
        const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // Sun=0
        const monIdx = (jsDay + 6) % 7;
        minutesByWeekday[monIdx] += s.durationMinutes;
      }

      if (s.durationMinutes > longestSessionMins) longestSessionMins = s.durationMinutes;
      if (s.durationMinutes < 15) buckets.b0_15 += 1;
      else if (s.durationMinutes < 30) buckets.b15_30 += 1;
      else if (s.durationMinutes < 60) buckets.b30_60 += 1;
      else buckets.b60plus += 1;
    }

    // Best month
    let bestMonthLabel = "—";
    let bestMonthMins = 0;
    for (const [mKey, mins] of minutesByMonth.entries()) {
      if (mins > bestMonthMins) {
        bestMonthMins = mins;
        bestMonthLabel = mKey;
      }
    }

    // Comparative analysis: current month vs previous month
    const nowRef = overview?.todayDate ?? getLocalIsoFallback();
    const curYear = Number(nowRef.slice(0, 4));
    const curMonth = Number(nowRef.slice(5, 7));
    const curMonthKey = `${curYear}-${String(curMonth).padStart(2, "0")}`;
    const prevDate = new Date(Date.UTC(curYear, curMonth - 2, 1));
    const prevMonthKey = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const thisMonthMins = minutesByMonth.get(curMonthKey) ?? 0;
    const lastMonthMins = minutesByMonth.get(prevMonthKey) ?? 0;
    const monthDeltaPct =
      lastMonthMins > 0
        ? Math.round(((thisMonthMins - lastMonthMins) / lastMonthMins) * 100)
        : thisMonthMins > 0
          ? 100
          : 0;

    // Heatmap days for 3M / 6M / 1Y
    const weeks = heatRange === "1Y" ? 52 : heatRange === "6M" ? 26 : 12;
    const dailyGoal = Math.max(1, stats?.dailyGoalMinutes ?? 60);
    const totalCells = weeks * 7;
    const refParts = nowRef.split("-").map(Number);
    const todayUtc = new Date(Date.UTC(refParts[0], refParts[1] - 1, refParts[2]));
    const endDow = todayUtc.getUTCDay(); // Sun=0..Sat=6
    const endSaturday = new Date(todayUtc);
    endSaturday.setUTCDate(todayUtc.getUTCDate() + (6 - endDow));
    const startSunday = new Date(endSaturday);
    startSunday.setUTCDate(endSaturday.getUTCDate() - (totalCells - 1));

    const rangeDays: {
      date: string;
      minutes: number;
      sessionCount: number;
      level: number;
      isFuture: boolean;
    }[] = [];

    for (let i = 0; i < totalCells; i++) {
      const d = new Date(startSunday);
      d.setUTCDate(startSunday.getUTCDate() + i);
      const iso = d.toISOString().slice(0, 10);
      const isFuture = d.getTime() > todayUtc.getTime();
      const rec = minutesByDate.get(iso);
      const mins = rec?.minutes ?? 0;
      const ratio = mins / dailyGoal;
      const level =
        mins <= 0 ? 0 : ratio >= 1 ? 4 : ratio >= 0.65 ? 3 : ratio >= 0.35 ? 2 : 1;
      rangeDays.push({
        date: iso,
        minutes: mins,
        sessionCount: rec?.count ?? 0,
        level,
        isFuture,
      });
    }

    // Planned weekly minutes from recurring schedules + current-week dated schedules
    const weekMonOffset = (endDow + 6) % 7;
    const weekStart = new Date(todayUtc);
    weekStart.setUTCDate(todayUtc.getUTCDate() - weekMonOffset);
    const weekEnd = new Date(weekStart);
    weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
    const weekStartIso = weekStart.toISOString().slice(0, 10);
    const weekEndIso = weekEnd.toISOString().slice(0, 10);

    let plannedWeekMins = 0;
    for (const sched of schedules) {
      const dur = parseMinutesBetween(sched.startTime, sched.endTime);
      if (sched.dayOfWeek !== null) {
        plannedWeekMins += dur;
      } else if (sched.date && sched.date >= weekStartIso && sched.date <= weekEndIso) {
        plannedWeekMins += dur;
      }
    }

    const totalSessions = sessions.length;
    const totalSessMins = sessions.reduce((acc, s) => acc + s.durationMinutes, 0);
    const avgSessionMins = totalSessions > 0 ? Math.round(totalSessMins / totalSessions) : 0;

    return {
      minutesByDate,
      minutesByHour,
      minutesByWeekday,
      buckets,
      longestSessionMins,
      avgSessionMins,
      totalSessions,
      bestMonthLabel,
      bestMonthMins,
      thisMonthMins,
      lastMonthMins,
      monthDeltaPct,
      rangeDays,
      weeks,
      plannedWeekMins,
    };
  }, [heatRange, overview?.todayDate, schedules, sessions, stats?.dailyGoalMinutes]);

  if (loading && !data) {
    return (
      <section className="sn-screen-fit" aria-labelledby={headingId}>
        <header className="pb-3">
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

  const activeRoadmaps = roadmaps.filter((r) => !r.archivedAt);
  const completedRoadmapsCount = activeRoadmaps.filter(
    (r) => r.totalTopics > 0 && r.completedTopics >= r.totalTopics,
  ).length;
  const totalMilestonesCount = roadmaps.reduce((s, r) => s + r.totalMilestones, 0);
  const totalTopicsCount = roadmaps.reduce((s, r) => s + r.totalTopics, 0);

  const maxHourMins = Math.max(...derived.minutesByHour, 1);
  const maxWeekMins = Math.max(...derived.minutesByWeekday, 1);
  const actualWeekMins = overview?.weekTotalMinutes ?? 0;
  const adherencePct =
    derived.plannedWeekMins > 0
      ? Math.min(100, Math.round((actualWeekMins / derived.plannedWeekMins) * 100))
      : actualWeekMins > 0
        ? 100
        : 0;

  return (
    <section className="sn-screen-fit" aria-labelledby={headingId}>
      <header className="flex flex-wrap items-end justify-between gap-4 pb-3">
        <div>
          <p className="sn-kicker">Analytics</p>
          <h1 id={headingId} className="sn-page-title mt-1">
            Study pace &amp; consistency
          </h1>
        </div>
        {stats && (
          <div className="font-mono text-[11.5px] text-[var(--muted)] tabular-nums">
            {(stats.totalMinutes / 60).toFixed(1)}h lifetime · {stats.displayStreak}d streak (best{" "}
            {stats.longestStreak}d) · {stats.consistency30dPct}% 30d consistency
          </div>
        )}
      </header>

      <div role="tablist" aria-label="Analytics views" className="sn-mode-bar mb-4">
        {(
          [
            { id: "overview", label: "Overview" },
            { id: "patterns", label: "Patterns" },
            { id: "roadmaps", label: "Roadmaps" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className="sn-mode-tab"
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {isEmpty || !stats ? (
        <div className="sn-empty-block">
          <h2 className="text-[1rem] font-semibold">No study history yet.</h2>
          <p className="mt-1 text-[0.875rem] text-[var(--muted)]">
            Complete your first focus session (60 seconds or longer) to populate rhythm,
            patterns, and roadmap velocity.
          </p>
        </div>
      ) : (
        <div className="sn-screen-scroll-pane pr-1">
          {tab === "overview" && (
            <div className="flex flex-col gap-4">
              {/* Top: Focus Rhythm Heatmap + Active/Best/Momentum Strip */}
              <div className="sn-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <div>
                    <h2 className="sn-section-label">Focus rhythm</h2>
                    <p className="text-[11.5px] text-[var(--muted)] mt-0.5">
                      {derived.weeks}-week activity scaled to{" "}
                      {formatDuration(stats.dailyGoalMinutes)} daily goal
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="inline-flex items-center border border-[var(--border)] rounded-[var(--radius-md)] overflow-hidden">
                      {(["3M", "6M", "1Y"] as const).map((r, idx) => (
                        <button
                          key={r}
                          type="button"
                          className={`px-2.5 min-h-[34px] font-mono text-[11px] cursor-pointer ${
                            idx > 0 ? "border-l border-[var(--border)]" : ""
                          } ${
                            heatRange === r
                              ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                              : "text-[var(--muted)] hover:text-[var(--text-main)]"
                          }`}
                          onClick={() => setHeatRange(r)}
                        >
                          {r}
                        </button>
                      ))}
                    </div>

                    <div className="hidden sm:flex items-center gap-1 text-[11px] text-[var(--muted)]">
                      <span>Less</span>
                      {[0, 1, 2, 3, 4].map((lvl) => (
                        <span
                          key={lvl}
                          className="sn-heat-cell inline-block !w-3 !h-3"
                          data-level={lvl}
                          aria-hidden="true"
                        />
                      ))}
                      <span>More</span>
                    </div>
                  </div>
                </div>

                <div className="sn-heatmap-wrap">
                  <div className="sn-heatmap-labels" aria-hidden="true">
                    <span>Sun</span>
                    <span>Tue</span>
                    <span>Thu</span>
                    <span>Sat</span>
                  </div>
                  <div
                    className="sn-heatmap-grid"
                    style={{ gridTemplateColumns: `repeat(${derived.weeks}, minmax(0, 1fr))` }}
                    role="region"
                    aria-label="Study activity heatmap"
                  >
                    {derived.rangeDays.map((day) => {
                      const label = day.isFuture
                        ? `${day.date}: upcoming`
                        : `${day.date}: ${day.minutes}m (${day.sessionCount} sessions)`;
                      return (
                        <div
                          key={day.date}
                          tabIndex={0}
                          className="sn-heat-cell"
                          data-level={day.level}
                          data-future={day.isFuture}
                          title={label}
                          aria-label={label}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[var(--border)] grid grid-cols-3 gap-4">
                  <div>
                    <div className="sn-section-label">Active days (30d)</div>
                    <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                      {data.activeDaysLast30} / 30
                    </div>
                  </div>
                  <div>
                    <div className="sn-section-label">Best month</div>
                    <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                      {derived.bestMonthLabel} ({(derived.bestMonthMins / 60).toFixed(1)}h)
                    </div>
                  </div>
                  <div>
                    <div className="sn-section-label">Momentum</div>
                    <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                      {data.consistencyPercent}% consistency
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom 3-Col Strip */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="sn-card p-4 flex flex-col justify-between gap-3">
                  <div className="sn-section-label">Overarching goal</div>
                  <div className="space-y-3">
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[var(--muted)]">Daily</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(stats.todayMinutes)} /{" "}
                          {formatDuration(stats.dailyGoalMinutes)} ({dailyGoalPct}%)
                        </span>
                      </div>
                      <div className="sn-meter">
                        <div className="sn-meter-fill" style={{ width: `${dailyGoalPct}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[var(--muted)]">Yearly</span>
                        <span className="font-mono tabular-nums">
                          {(stats.yearMinutes / 60).toFixed(1)}h / {stats.yearlyGoalHours}h (
                          {yearlyGoalPct}%)
                        </span>
                      </div>
                      <div className="sn-meter">
                        <div className="sn-meter-fill" style={{ width: `${yearlyGoalPct}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="sn-card p-4 flex flex-col justify-between gap-3">
                  <div className="sn-section-label">Comparative analysis</div>
                  <div>
                    <div className="font-mono text-2xl font-semibold tabular-nums">
                      {(derived.thisMonthMins / 60).toFixed(1)}h
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-1 font-mono tabular-nums">
                      vs. {(derived.lastMonthMins / 60).toFixed(1)}h last month (
                      {derived.monthDeltaPct >= 0 ? "+" : ""}
                      {derived.monthDeltaPct}%)
                    </div>
                  </div>
                  <div className="text-[11.5px] text-[var(--muted)]">
                    Weekly total: {((overview?.weekTotalMinutes ?? 0) / 60).toFixed(1)}h
                  </div>
                </div>

                <div className="sn-card p-4 flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="sn-section-label">All-time completion</span>
                    <div className="inline-flex border border-[var(--border)] rounded-[var(--radius-sm)] overflow-hidden">
                      {(["roadmaps", "milestones", "topics"] as const).map((k, idx) => (
                        <button
                          key={k}
                          type="button"
                          className={`px-2 py-1 text-[10.5px] capitalize cursor-pointer ${
                            idx > 0 ? "border-l border-[var(--border)]" : ""
                          } ${
                            completionKind === k
                              ? "bg-[var(--surface-active)] text-[var(--text-main)]"
                              : "text-[var(--muted)]"
                          }`}
                          onClick={() => setCompletionKind(k)}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-2xl font-semibold tabular-nums">
                      {completionKind === "roadmaps"
                        ? `${completedRoadmapsCount} / ${activeRoadmaps.length}`
                        : completionKind === "milestones"
                          ? `${stats.allTimeCompletedMilestones} / ${Math.max(stats.allTimeCompletedMilestones, totalMilestonesCount)}`
                          : `${stats.allTimeCompletedTopics} / ${Math.max(stats.allTimeCompletedTopics, totalTopicsCount)}`}
                    </div>
                    <div className="text-xs text-[var(--muted)] mt-1">
                      {completionKind === "roadmaps"
                        ? "Completed roadmaps"
                        : completionKind === "milestones"
                          ? "Milestones reached"
                          : "Topics completed all-time"}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "patterns" && (
            <div className="sn-analytics-grid">
              {/* Peak Hours Stem Chart */}
              <div className="sn-card p-4 flex flex-col justify-between gap-3">
                <div className="flex items-baseline justify-between">
                  <span className="sn-section-label">Peak hours</span>
                  <span className="font-mono text-[11px] text-[var(--muted)]">00:00 – 23:00</span>
                </div>
                <div className="sn-stem-chart" role="img" aria-label="Study minutes by hour of day">
                  {derived.minutesByHour.map((mins, hr) => {
                    const pct = Math.round((mins / maxHourMins) * 92);
                    return (
                      <div
                        key={hr}
                        className="sn-stem-col"
                        title={`${String(hr).padStart(2, "0")}:00 — ${formatDuration(mins)}`}
                      >
                        {mins > 0 && (
                          <>
                            <span className="sn-stem-dot" />
                            <span className="sn-stem-line" style={{ height: `${Math.max(4, pct)}px` }} />
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between font-mono text-[10.5px] text-[var(--muted)]">
                  <span>00h</span>
                  <span>06h</span>
                  <span>12h</span>
                  <span>18h</span>
                  <span>23h</span>
                </div>
              </div>

              {/* Weekly Pattern Dot Matrix */}
              <div className="sn-card p-4 flex flex-col justify-between gap-3">
                <div className="flex items-baseline justify-between">
                  <span className="sn-section-label">Weekly pattern</span>
                  <span className="font-mono text-[11px] text-[var(--muted)]">Mon – Sun</span>
                </div>
                <div className="sn-dot-matrix py-4">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, idx) => {
                    const mins = derived.minutesByWeekday[idx];
                    const ratio = mins / maxWeekMins;
                    const size = mins === 0 ? 8 : Math.round(12 + ratio * 20);
                    return (
                      <div key={label} className="flex flex-col items-center gap-2">
                        <div className="h-9 flex items-center justify-center">
                          <span
                            className="inline-block rounded-full"
                            style={{
                              width: `${size}px`,
                              height: `${size}px`,
                              backgroundColor:
                                mins > 0 ? "var(--accent)" : "var(--border)",
                              opacity: mins > 0 ? 0.35 + ratio * 0.65 : 1,
                            }}
                            title={`${label}: ${formatDuration(mins)}`}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-[var(--muted)]">{label}</span>
                        <span className="font-mono text-[10.5px] tabular-nums">
                          {(mins / 60).toFixed(1)}h
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Session Quality */}
              <div className="sn-card p-4 flex flex-col gap-3">
                <div className="sn-section-label">Session quality</div>
                <div className="grid grid-cols-3 gap-3 pb-3 border-b border-[var(--border)]">
                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Avg</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {formatDuration(derived.avgSessionMins)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Longest</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {formatDuration(derived.longestSessionMins)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Total</div>
                    <div className="font-mono text-base font-semibold tabular-nums">
                      {derived.totalSessions}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  {(
                    [
                      { label: "0–15m", count: derived.buckets.b0_15 },
                      { label: "15–30m", count: derived.buckets.b15_30 },
                      { label: "30–60m", count: derived.buckets.b30_60 },
                      { label: "60m+", count: derived.buckets.b60plus },
                    ] as const
                  ).map((b) => {
                    const pct =
                      derived.totalSessions > 0
                        ? Math.round((b.count / derived.totalSessions) * 100)
                        : 0;
                    return (
                      <div key={b.label} className="grid grid-cols-[56px_1fr_40px] items-center gap-2 text-xs">
                        <span className="font-mono text-[var(--muted)]">{b.label}</span>
                        <div className="sn-meter">
                          <div className="sn-meter-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="font-mono text-right tabular-nums">{b.count}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Routine Adherence & Workload */}
              <div className="sn-card p-4 flex flex-col justify-between gap-3">
                <div className="sn-section-label">Routine adherence &amp; workload</div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Planned weekly</div>
                    <div className="font-mono text-xl font-semibold tabular-nums mt-0.5">
                      {(derived.plannedWeekMins / 60).toFixed(1)}h
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--muted)]">Actual this week</div>
                    <div className="font-mono text-xl font-semibold tabular-nums mt-0.5">
                      {(actualWeekMins / 60).toFixed(1)}h
                    </div>
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[var(--muted)]">Workload adherence</span>
                    <span className="font-mono tabular-nums">{adherencePct}%</span>
                  </div>
                  <div className="sn-meter">
                    <div className="sn-meter-fill" style={{ width: `${adherencePct}%` }} />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "roadmaps" && (() => {
            const roadmapRows = data.roadmapBreakdown.filter((r) => r.roadmapId !== null);
            const personalRow = data.roadmapBreakdown.find((r) => r.roadmapId === null);
            return (
              <div className="space-y-3">
                <div className="sn-card overflow-hidden">
                  {roadmapRows.length === 0 ? (
                    <p className="p-4 text-[0.875rem] text-[var(--muted)]">
                      No active roadmaps yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="sn-data-table">
                        <thead>
                          <tr>
                            <th scope="col">Roadmap</th>
                            <th scope="col">Progress</th>
                            <th scope="col">Duration</th>
                            <th scope="col">Topics</th>
                            <th scope="col">Velocity / Est.</th>
                          </tr>
                        </thead>
                        <tbody>
                          {roadmapRows.map((row) => {
                            const pct =
                              row.totalTopics > 0
                                ? Math.round((row.completedTopics / row.totalTopics) * 100)
                                : 0;
                            const remaining = Math.max(0, row.totalTopics - row.completedTopics);
                            const estText =
                              remaining === 0 && row.totalTopics > 0
                                ? "Completed"
                                : `${row.paceLabel} · ${remaining} left`;
                            return (
                              <tr key={row.roadmapId ?? row.name}>
                                <td>
                                  <button
                                    type="button"
                                    className="sn-btn-quiet px-0 text-[var(--ink)] font-medium gap-2"
                                    onClick={() => onOpenRoadmap(row.roadmapId!)}
                                  >
                                    <span
                                      className="sn-swatch-dot"
                                      style={{ backgroundColor: row.color ?? "var(--ink)" }}
                                      aria-hidden="true"
                                    />
                                    <span>{row.name}</span>
                                  </button>
                                </td>
                                <td className="w-44">
                                  <div className="flex items-center gap-2">
                                    <div className="sn-meter flex-1">
                                      <div
                                        className="sn-meter-fill"
                                        style={{
                                          width: `${pct}%`,
                                          backgroundColor: row.color ?? "var(--accent)",
                                        }}
                                      />
                                    </div>
                                    <span className="font-mono text-[11px] tabular-nums w-8 text-right">
                                      {pct}%
                                    </span>
                                  </div>
                                </td>
                                <td className="font-mono text-xs tabular-nums">
                                  {(row.totalMinutes / 60).toFixed(1)}h
                                </td>
                                <td className="font-mono text-xs tabular-nums">
                                  {row.totalTopics > 0
                                    ? `${row.completedTopics}/${row.totalTopics}`
                                    : "—"}
                                </td>
                                <td
                                  className={`text-xs ${
                                    row.paceLabel === "Behind pace"
                                      ? "text-[var(--amber)] font-medium"
                                      : "text-[var(--muted)]"
                                  }`}
                                >
                                  {estText}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                {personalRow && personalRow.sessionCount > 0 && (
                  <p className="font-mono text-[11.5px] text-[var(--muted)] tabular-nums px-1">
                    Personal / Unlinked: {(personalRow.totalMinutes / 60).toFixed(1)}h across{" "}
                    {personalRow.sessionCount} session{personalRow.sessionCount === 1 ? "" : "s"}
                  </p>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}
