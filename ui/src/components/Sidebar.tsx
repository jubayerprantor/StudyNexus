import { api } from "../api";
import type { AppScreen, RoadmapSummary } from "../types";
import { APP_DISPLAY_VERSION } from "../version";

const PRIMARY_NAV: { id: AppScreen; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "roadmaps", label: "Roadmaps" },
  { id: "timetable", label: "Timetable" },
  { id: "analytics", label: "Analytics" },
  { id: "logs", label: "Logs" },
];

function NavIcon({ id }: { id: AppScreen }) {
  switch (id) {
    case "today":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "roadmaps":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6h16M4 12h10M4 18h14" />
        </svg>
      );
    case "timetable":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="17" rx="2" />
          <path d="M8 2v4M16 2v4M3 10h18" />
        </svg>
      );
    case "analytics":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19h16M7 16v-5M12 16V7M17 16v-8" />
        </svg>
      );
    case "logs":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
        </svg>
      );
    case "settings":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
  }
}

interface SidebarProps {
  activeScreen: AppScreen;
  onSelectScreen: (screen: AppScreen) => void;
  onOpenCommandPalette: () => void;
  pinnedRoadmaps: RoadmapSummary[];
  dashboardMetric: "topics" | "milestones";
  navCounts: {
    today: number;
    roadmaps: number;
    logs: number;
  };
  onOpenRoadmap: (roadmapId: string) => void;
}

export function Sidebar({
  activeScreen,
  onSelectScreen,
  onOpenCommandPalette,
  pinnedRoadmaps,
  dashboardMetric,
  navCounts,
  onOpenRoadmap,
}: SidebarProps) {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

  return (
    <nav className="sn-sidebar" aria-label="Primary">

      <button
        type="button"
        className="sn-search-trigger"
        onClick={onOpenCommandPalette}
      >
        <span className="inline-flex items-center gap-2">
          <svg
            className="w-3.5 h-3.5 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span>Search</span>
        </span>
        <span className="sn-kbd-group" aria-hidden="true">
          <kbd className="sn-kbd">{isMac ? "Cmd" : "Ctrl"}</kbd>
          <kbd className="sn-kbd">K</kbd>
        </span>
      </button>

      <div className="sn-sidebar-nav-group space-y-0.5">
        {PRIMARY_NAV.map((item) => {
          const badge =
            item.id === "today"
              ? navCounts.today
              : item.id === "roadmaps"
                ? navCounts.roadmaps
                : item.id === "logs"
                  ? navCounts.logs
                  : null;
          return (
            <button
              key={item.id}
              type="button"
              className="sn-nav-link"
              aria-current={activeScreen === item.id ? "page" : undefined}
              onClick={() => onSelectScreen(item.id)}
            >
              <span className="sn-nav-left">
                <NavIcon id={item.id} />
                <span>{item.label}</span>
              </span>
              {badge !== null && <span className="sn-nav-badge">{badge}</span>}
            </button>
          );
        })}
      </div>

      <div className="sn-pin-scroll">
        <div className="section-lbl px-2.5 mb-1.5">Pinned</div>
        {pinnedRoadmaps.length === 0 ? (
          <p className="px-2.5 py-2 text-[0.8125rem] text-[var(--sidebar-muted)]">None yet</p>
        ) : (
          <ul>
            {pinnedRoadmaps.map((rm) => {
              const done =
                dashboardMetric === "milestones"
                  ? rm.completedMilestones
                  : rm.completedTopics;
              const total =
                dashboardMetric === "milestones"
                  ? rm.totalMilestones
                  : rm.totalTopics;
              return (
                <li key={rm.id}>
                  <button
                    type="button"
                    className="sn-pin-link"
                    onClick={() => onOpenRoadmap(rm.id)}
                  >
                    <span
                      className="sn-swatch-dot"
                      style={{ backgroundColor: rm.color }}
                      aria-hidden="true"
                    />
                    <span className="sn-pin-name">{rm.name}</span>
                    <span className="sn-pin-count tabular">
                      {done}/{total}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sn-sidebar-footer">
        <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-mono text-[var(--sidebar-muted)]">
          <span>Local SQLite</span>
          <button
            type="button"
            className="hover:text-[var(--sidebar-text)] hover:underline cursor-pointer transition-colors"
            title="View releases on GitHub"
            onClick={() => void api.openExternalUrl("https://github.com/jubayerprantor/StudyNexus/releases")}
          >
            {APP_DISPLAY_VERSION}
          </button>
        </div>
      </div>
    </nav>
  );
}
