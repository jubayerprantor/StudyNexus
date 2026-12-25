import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { AnalyticsOverview, SessionRecord, TodayOverview } from "../types";
import { AnalyticsScreen } from "./AnalyticsScreen";

function session(localDate: string, durationMinutes: number): SessionRecord {
  return {
    id: localDate,
    roadmapId: null,
    subjectId: null,
    topicId: null,
    title: "Graph practice",
    mode: "focus",
    durationMinutes,
    interruptions: 0,
    notes: null,
    localDate,
    createdAt: `${localDate}T10:00:00Z`,
    updatedAt: `${localDate}T10:00:00Z`,
  };
}

function renderAnalytics(sessions: SessionRecord[]) {
  mockApi({
    getAnalyticsOverview: async () =>
      ({
        stats: { dailyGoalMinutes: 60, yearlyGoalHours: 100, todayMinutes: 0, yearMinutes: 0 },
        todayDate: "2026-12-20",
        consistencyPercent: 0,
        activeDaysLast30: 0,
        heatmapDays: [],
        roadmapBreakdown: [],
      }) as unknown as AnalyticsOverview,
    listSessions: async () => sessions,
  });
  render(
    <AnalyticsScreen
      overview={{ todayDate: "2026-12-20", weekTotalMinutes: 0 } as TodayOverview}
      roadmaps={[]}
      timezone="UTC"
      refreshSignal={0}
      onOpenRoadmap={vi.fn()}
      onError={vi.fn()}
    />,
  );
}

it("shows no percentage when last month has no sessions", async () => {
  renderAnalytics([session("2026-12-10", 60)]);
  expect(await screen.findByText("No data last month")).toBeInTheDocument();
  expect(screen.queryByText(/\+100%/)).not.toBeInTheDocument();
});

it("compares this month with last month", async () => {
  renderAnalytics([session("2026-12-10", 90), session("2026-11-10", 60)]);
  expect(await screen.findByText("vs. 1.0h last month (+50%)")).toBeInTheDocument();
});
