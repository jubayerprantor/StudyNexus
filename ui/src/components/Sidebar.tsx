import type { AppScreen, RoadmapSummary } from "../types";

const PRIMARY_NAV: { id: AppScreen; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "roadmaps", label: "Roadmaps" },
  { id: "timetable", label: "Timetable" },
  { id: "analytics", label: "Analytics" },
  { id: "logs", label: "Logs" },
];

interface SidebarProps {
  activeScreen: AppScreen;
  onSelectScreen: (screen: AppScreen) => void;
  onOpenCommandPalette: () => void;
  pinnedRoadmaps: RoadmapSummary[];
  dashboardMetric: "topics" | "milestones";
  displayStreak: number;
  onOpenRoadmap: (roadmapId: string) => void;
}

export function Sidebar({
  activeScreen,
  onSelectScreen,
  onOpenCommandPalette,
  pinnedRoadmaps,
  dashboardMetric,
  displayStreak,
  onOpenRoadmap,
}: SidebarProps) {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

  return (
    <nav className="sn-sidebar" aria-label="Primary">
      <div className="sn-wordmark wordmark">Study Nexus</div>

      <button
        type="button"
        className="sn-search-trigger"
        onClick={onOpenCommandPalette}
      >
        <span>Search</span>
        <span className="tabular">{isMac ? "Cmd K" : "Ctrl K"}</span>
      </button>

      <div>
        {PRIMARY_NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className="sn-nav-link"
            aria-current={activeScreen === item.id ? "page" : undefined}
            onClick={() => onSelectScreen(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="section-lbl mt-7 mb-1.5">Pinned</div>
      <div className="min-w-0">
        {pinnedRoadmaps.length === 0 ? (
          <p className="py-2 text-[0.8125rem] text-[var(--muted)]">None yet</p>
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
        <button
          type="button"
          aria-current={activeScreen === "settings" ? "page" : undefined}
          onClick={() => onSelectScreen("settings")}
        >
          Settings
        </button>
        <span className="tabular">{displayStreak} day streak</span>
      </div>
    </nav>
  );
}
