# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Self-directed learners, university students, and researchers who want a calm, distraction-free, offline-first desktop workspace to plan learning roadmaps, track focused study sessions, and manage weekly study routines.

## Product Purpose

StudyNexus Desktop is a single-user, zero-setup desktop study workspace. Users open it directly into their local workspace with no account creation, server configuration, or terminal setup, run focused study sessions, manage structured milestone/topic roadmaps, track a timezone-aware weekly timetable, and review derived study hours, streaks, and consistency.

## Positioning

100% offline-first desktop workspace built on Rust, Tauri v2, and local SQLite—with zero accounts, zero cloud lock-in, monotonic timer crash recovery, and derived metrics computed directly from session and freeze history rather than mutable counters.

## Operating Context

- Desktop-only in v1 (Windows, macOS, Linux).
- Primary workflows:
  - **Today:** Launch or resume Focus, Pomodoro, or Continuous sessions (including an always-on-top Float timer window, system tray, global shortcut, and close-to-tray when active), check weekly progress against a daily goal, and work through a merged Next Up list.
  - **Roadmaps:** Create and manage active or archived roadmaps with milestones, topic checklists, scratchpads, resource vaults, and Markdown table import/export.
  - **Timetable:** Rolling Today-first 7-day schedule combining recurring routines, one-off tasks, and offline-cached `.ics` / `RRULE` feeds.
  - **Analytics & Logs:** 12-week activity heatmap, 30-day consistency, per-roadmap pace, and filterable/deletable session logs.
  - **Settings & Backups:** IANA timezone, `12h`/`24h` clock, timer defaults, daily quote, portable JSON backup export/import, and legacy Web v3.0 JSON import.

## Capabilities and Constraints

- Local SQLite (`rusqlite`, WAL mode) is the sole v1 storage; pre-migration backups run automatically.
- No runtime network access except explicit user-triggered `.ics` URL subscriptions/refreshes (which cache `raw_ics` locally so offline usage remains uninterrupted).
- Archive-not-delete semantics for roadmaps: archiving hides a roadmap from active lists while preserving all-time completed topic/milestone counts and session links; permanent deletion preserves sessions (`ON DELETE SET NULL`).
- Sessions under 60 seconds are discarded; completed sessions log `max(1, round(seconds / 60))` minutes.
- Platform constraints: Windows tray shows tooltip text rather than inline countdown; strict focus tracks focus losses as interruptions rather than blocking external OS applications.

## Brand Commitments

- Wordmark: `StudyNexus` (rendered with `DM Serif Display` strictly on the Today greeting).
- Neutral Desktop theme in Light (default) and True Neutral Charcoal Dark (`[data-theme="dark"]`), driven by CSS custom properties.
- Crisp `6px` radii (`4px` checkboxes, `9999px` meters/toggles), `1px` hairlines, zero drop shadows, and contrasting `#F4F5F7` / `#181818` sidebar.
- Keyboard-first Command Palette (`Ctrl/Cmd+K`).

## Evidence on Hand

- Existing desktop implementation across `crates/core/`, `src-tauri/`, and `ui/src/`.
- Reference prototype in `docs/reference/studynexus_desktop_workspace.html` and build specification in `HANDOFF.md`.
- Automated test suite covering core domain golden tests, `.ics`/`RRULE` expansion, SQLite migrations, repository logic, timer checkpoint recovery, and Tauri IPC.

## Product Principles

1. **Zero setup, local-first:** Open and work immediately without accounts or internet access.
2. **Derive, never drift:** Compute hours, streaks, freezes, and roadmap pace directly from immutable session and freeze records.
3. **Calm precision:** Present only actionable structure—whitespace, hairlines, and tabular numbers without gamified clutter.
4. **Preserve user effort:** Crash-safe 10s timer checkpoints, archive-by-default roadmaps, and offline-cached calendar feeds.

## Accessibility & Inclusion

- Minimum `44px` interactive hit targets across buttons, checkboxes, inputs, and navigation controls.
- Real semantic controls (`<button>`, `<dialog>`, labelled `<input>`/`<select>`) and `forced-colors` support.
- Color is never the sole indicator of meaning; roadmap swatches always pair with text labels.
