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
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case "roadmaps":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="18" cy="6" r="2.5" />
          <path d="M8.5 18H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.5" />
        </svg>
      );
    case "timetable":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4.5" width="18" height="16" rx="2" />
          <path d="M8 2.5v4" />
          <path d="M16 2.5v4" />
          <path d="M3 9.5h18" />
          <path d="M7 13h4" />
          <path d="M13 13h4" />
          <path d="M7 16.5h7" />
        </svg>
      );
    case "analytics":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M16 7h5v5" />
        </svg>
      );
    case "logs":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="3" width="16" height="18" rx="2" />
          <path d="M8.5 3v18" />
          <path d="M11.5 8h5.5" />
          <path d="M11.5 12h5.5" />
          <path d="M11.5 16h3.5" />
        </svg>
      );
    case "settings":
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h9" />
          <path d="M17 7h3" />
          <circle cx="15" cy="7" r="2" />
          <path d="M4 12h3" />
          <path d="M11 12h9" />
          <circle cx="9" cy="12" r="2" />
          <path d="M4 17h11" />
          <path d="M19 17h1" />
          <circle cx="17" cy="17" r="2" />
        </svg>
      );
  }
}

interface SidebarProps {
  activeScreen: AppScreen;
  onSelectScreen: (screen: AppScreen) => void;
  onOpenCommandPalette: () => void;
  onCollapse?: () => void;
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
  onCollapse,
  pinnedRoadmaps,
  dashboardMetric,
  navCounts,
  onOpenRoadmap,
}: SidebarProps) {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.userAgent);

  return (
    <nav className="sn-sidebar" aria-label="Primary">
      <div className="sn-sidebar-top-row">
        <button
          type="button"
          className="sn-search-trigger flex-1 min-w-0"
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
        {onCollapse && (
          <button
            type="button"
            className="sn-sidebar-toggle-btn shrink-0"
            data-tip="Collapse sidebar ([)"
            aria-label="Collapse sidebar"
            onClick={onCollapse}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
              <path d="M15 10l-2 2 2 2" />
            </svg>
          </button>
        )}
      </div>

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
              aria-label={`${item.label}${badge !== null ? ` (${badge})` : ""}`}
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
        <div className="flex items-center justify-between px-2.5 py-1 text-[0.75rem] text-[var(--sidebar-muted)]">
          <span>Saved on this device</span>
          <button
            type="button"
            className="hover:text-[var(--sidebar-ink)] hover:underline cursor-pointer transition-colors"
            data-tip="View releases on GitHub"
            onClick={() => void api.openExternalUrl("https://github.com/jubayerprantor/StudyNexus/releases")}
          >
            {APP_DISPLAY_VERSION}
          </button>
        </div>
      </div>
    </nav>
  );
}
