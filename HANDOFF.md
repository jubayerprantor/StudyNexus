# StudyNexus Desktop: Build Handoff

For the coding agent (Antigravity). Read this whole file before writing any code.

## 0. Working rules

1. **Work one step at a time.** Before each step in section 9, post a short plan with tradeoffs and wait for approval. At the end of the step, stop and summarize what changed.
2. **`legacy/` is read-only and is never committed.** It holds the old Next.js app (including old auth code and a stray `prisma/dev.db`) and is listed in `.gitignore`, because this repo will be public. Read it for behavior. Never edit it and never copy files out of it wholesale. Port logic by rewriting it in Rust.
3. **Do not decide open questions (section 2) silently.** Raise them when a step needs them.
4. **Propose DDL for review** before writing any migration.
5. **No runtime network access** except the optional features listed in section 10.

## 1. Goal

Convert StudyNexus from a multi-user Next.js + Prisma + Postgres web app into a **single-user, open-source, offline-first desktop app** built on Rust and Tauri v2. The app is not public yet, so there is no legacy user base to migrate. The owner has personal data in the old app, so a one-time importer for the old JSON backup (v3.0) is in scope.

Priorities: fast, small, no setup. First launch must need no terminal, no account, and no config.

## 2. Decisions

**Settled**
- Tauri v2 shell. Rust owns all logic and data access. The frontend is presentational.
- Local SQLite is the only storage in v1. No Postgres, no cloud accounts.
- New repo. The old repo sits beside it as `legacy/`.
- Frontend: Vite + React + compiled Tailwind. No Next.js.
- UI is redesigned. It does not need to match the old look (section 8).
- **Desktop-only for v1.** No mobile app and no cross-device sync.
- **Light theme only for v1.** All colors are design tokens so a dark theme can be added later by swapping values (section 8). No theme toggle now.
- **Custom per-roadmap fields are cut.** The old builder never saved them.
- **Deleting a roadmap archives it.** See section 4.

**Open. Ask the owner, do not guess**
- None right now. If a step needs a decision that is not in this file, stop and ask.

## 3. Repo layout

```
studynexus/
  Cargo.toml              workspace root: lists crates/core and src-tauri
  .gitignore              must include legacy/
  HANDOFF.md              this file
  crates/core/
    src/                  streak, stats, parser, timer state machine, calendar expansion
    tests/fixtures/       golden JSON generated from the old code (committed)
  src-tauri/
    src/                  commands, db module, timer service, tray, notifications
    migrations/           numbered .sql files, embedded in the binary
    tauri.conf.json       points at ui/ for the frontend dev server and build output
  ui/
    src/                  screens, components, styles
    public/fonts/         bundled Inter and DM Serif Display
  docs/reference/         design mockups and the Gemini HTML (reference only)
  scripts/                one-off tools, e.g. generating fixtures from legacy
  legacy/                 old repo, READ ONLY, NOT committed
```

`legacy/` may live outside the repo as a sibling folder instead. Use that if the tooling allows. If it must be inside the folder the agent can see, keep it gitignored.

`core` must have no dependency on Tauri or on the database. It is where the unit tests live.

The database code is a module inside `src-tauri`, not a separate crate. It must never import Tauri types, so it can be tested against an in-memory SQLite database with no Tauri runtime. If that rule gets broken, split it into its own crate.

## 4. Data layer

- `rusqlite`, WAL mode, one database file in the OS app-data folder.
- Migrations are numbered `.sql` files in `src-tauri/migrations/`, embedded in the binary and tracked with `PRAGMA user_version`. They run automatically at startup.
- **Copy the database file to a backup before every migration.**
- Automatic local backups on a schedule, plus manual JSON export and import.
- IDs are text (ULID or UUIDv7). Every table has `created_at` and `updated_at`. This keeps a later sync layer possible without a schema rewrite. Do not build sync now.
- Do not use any SQL plugin that exposes queries to the frontend.

### Schema direction (starting point, propose final DDL for review)

| Table | Notes |
| :--- | :--- |
| `settings` | Single row or key/value. Replaces the `User` preferences: name, nickname, avatar path, timezone, 12h/24h, default timer style, strict focus, timer increment, auto-consume freeze, auto-start pomodoro, quote settings, dashboard metric, daily goal, yearly goal. |
| `subject` | As before. |
| `roadmap` | Was `Tracker`. Keep name, description, color, icon, status, target days, default timer style, scratchpad. Add `archived_at` (nullable). |
| `milestone` | Was `RoadmapItem`. Day number, title, objective, status, completed_at, duration days. |
| `topic` | **New.** Replaces the `"[x] "` / `"[ ] "` string prefixes in the old JSON array. Fields: id, milestone_id, title, done, position. |
| `resource` | As before. |
| `session` | Was `Entry`. Roadmap (nullable, `ON DELETE SET NULL`), subject (nullable), title, duration minutes, interruptions, notes, created_at. |
| `schedule` | Was `ClassSchedule`. Replace `isTask` + `type` with one `kind` (`class`, `study`, `task`, `event`). Day of week or a specific date, start and end time, roadmap (nullable), color. |
| `schedule_completion` | Unique on (schedule_id, date). |
| `one_off_task` | Title, date, optional time. |
| `calendar_source` / `calendar_event` | `.ics` URL or uploaded file text, cached events, active flag. |
| `freeze_event` | Records each streak-freeze consumption. |

**Derive, do not store counters.** Total minutes, streak, and longest streak are computed in `core` from `session` rows and `freeze_event` rows. This removes the old drift bugs (for example, deleting an entry without decrementing the total). If a replay cannot reproduce legacy streak behavior in the golden tests, store a streak snapshot per session instead and tell the owner.

**Archive, do not delete.** The old app kept a `legacyTopicsCompleted` counter so all-time topic and milestone counts survived deleting a roadmap. Do not recreate that counter. Instead, the normal "remove roadmap" action sets `archived_at`: the roadmap disappears from the sidebar, lists and the Today screen, but its completed topics and milestones still count in all-time stats and its sessions keep their link. Provide an Archived view where a roadmap can be restored. A separate "Delete permanently" action removes the roadmap and its milestones and topics, and must show a warning that all-time topic and milestone counts will drop. Sessions are never deleted by this action; they only lose their roadmap link, so total hours are unaffected.

**Dates and time zones.** Store local calendar dates as `YYYY-MM-DD` resolved in the user's configured IANA timezone. Never use server-local or machine-local time for week boundaries.

## 5. Port from legacy (behavior to preserve)

Find these under `legacy/src`. For each, **first write golden tests** from the TypeScript: input cases and expected outputs, including edge cases. Generate them with a script in `scripts/` and commit the output to `crates/core/tests/fixtures/`. Then implement in `crates/core` until the tests pass.

- `streak.ts` and `stats-engine.ts`
  - Day gaps on a new session: gap 0 keeps the streak (minimum 1). Gap 1 adds 1. Gap 2 to 4 with auto-consume on needs `gap - 1` freezes; if enough, consume them and add 1, otherwise reset to 1. Gap over 4 resets to 1.
  - Freezes reset to 3 at the start of each month, in the user's timezone.
  - Display rule: show 0 when the gap exceeds 1 day (or 4 days with enough freezes), even before any write.
- `parser.ts`: the markdown roadmap table parser. It finds a header row containing `|` and "day" or "milestone", skips the delimiter row, strips HTML, maps columns, splits topics by checkboxes, bullets, newlines, commas, semicolons or numbered steps, and defaults duration to 7 days.
- Timer logic (`TimerContext.tsx`, `useTimerEngine.ts`)
  - Sessions under 60 seconds are discarded. Otherwise minutes = `max(1, round(seconds / 60))`.
  - Pomodoro: focus ends, break starts automatically; break ends, back to focus, and auto-starts only if the setting is on.
  - Focus mode: finishing logs and returns to idle.
- `calendar-sync.ts`: expand `.ics` events and `RRULE` recurrences for the current week. **Fix the old bug**: use the user's timezone, not server-local time.
- `quotes.ts`: keep only the 12 hardcoded fallback quotes as a bundled list.

## 6. Drop list

Authentication, NextAuth tables, roles, bans, invite codes, `InstanceConfig`, the admin panel, release notes, the marketing pages, maintenance mode, `/share/[slug]` live sharing (replace with JSON or Markdown roadmap export and import), Vercel Blob and analytics, the cron cleanup route, and all components the brief lists as unused. Do not port the broken reorder flow; build reordering fresh. Also drop the custom `Field` model, the `DynamicForm` component and the builder's field editor.

## 7. Timer service (Rust)

- The timer lives in Rust and keeps running when the window closes. Closing the window hides to the tray when a timer is active.
- State: mode, phase, started_at, accumulated time. Use a monotonic clock for elapsed time. The frontend renders from state. Emit events on state change, not every second. The UI computes the displayed `MM:SS` locally from `started_at` and accumulated time on a short interval (about 250 ms, or an animation frame), so the display never drifts from the Rust clock and the tick costs no IPC.
- Checkpoint to SQLite every 10 to 15 seconds so a crash or power loss recovers the session.
- Native notifications for phase ends. Global hotkeys for start/pause.
- **Float window**: a small always-on-top second window showing time, linked topic, and play/stop.
- Platform limits (do not promise otherwise): Windows tray icons cannot show countdown text, only a tooltip. macOS can show text in the menu bar. "Strict focus" cannot block other apps. It can only go fullscreen, count focus losses as interruptions, and warn.

## 8. UI design rules

Reference mockups live in `docs/reference/` (behavior reference only, not code to build on): the design canvas "Today, merged" artboard, and `studynexus_desktop_workspace.html` (single-file prototype with in-memory state, Tailwind from a CDN, and Google Fonts; use it to see how interactions should behave; ignore its dark theme, its sync URL field, and its rounded cards).

- **Flat and square.** Hairline 1px borders, zero or near-zero corner radius, no cards, no drop shadows, no window-chrome imitation. Use whitespace and hairlines to separate regions.
- **Light theme only in v1, but token-driven.** Define every color as a CSS custom property (backgrounds, text, borders, roadmap colors, state colors). Components never hardcode hex values. Do not build a theme toggle or dark styles. A dark theme later should be a token swap.
- **Neutral surfaces, color only for meaning.** Ink on warm off-white. Text uses `#1A1A18` on `#FAFAF8`, muted text `#5F5F5A` or darker.
- **Roadmap colors.** Each roadmap has one color, shown as a small dot or thin line, never a fill. Offer about eight curated swatches with matched lightness and saturation (starting set: `#3D6FB3`, `#2E8B84`, `#7A5BB0`, `#B8613B`; add four more in the same range). No free hex picker. The roadmap name is always shown as text beside its dot.
- **Other color.** One color for a running timer, amber for "behind pace", muted red for destructive actions.
- **Type.** Inter for UI. DM Serif Display only for the wordmark and the greeting. No monospace. Bundle all fonts locally. Apply `font-variant-numeric: tabular-nums` to the timer, the week total, progress counts and every other changing number, so digits do not shift width as they update.
- **Navigation.** Text labels only, no icons. Pinned roadmaps in the sidebar with progress counts. Command palette on Ctrl/Cmd+K, and bind it for real.
- **Layout.** One page scroll, no nested scroll regions, no clipped text at small window sizes (test at roughly 1100 px wide).
- **Accessibility.** Real buttons, links and labelled inputs. Touch and click targets at least 44 px. Do not rely on color alone.
- **Today screen**: timer first (mode tabs, linked topic, Start, +increment, Float), a week strip stacked by roadmap with a daily-goal line, and a single "Next up" list merging today's schedule, tasks, and the next unchecked topic per roadmap, each topic with a Focus action.
- Other screens: Roadmaps (milestones and topics, scratchpad, resources), Timetable, Analytics, Logs. Design the empty state of every screen for a brand-new user.

## 9. Build order (stop for review after each step)

1. **Core and database.** Repo scaffold per section 3 (workspace `Cargo.toml`, `.gitignore` with `legacy/`), `core` crate, schema and migrations, golden tests for streak, stats, parser and timer rules. *Done when:* all golden tests pass and a fresh install creates the database with no manual step.
2. **App shell and commands.** Tauri app, repositories, commands for sessions, topics, roadmaps and settings. *Done when:* commands work from a test harness.
3. **Vertical slice.** Start timer, stop, log a session, see streak and total update, restart the app mid-session and recover. *Done when:* that flow works end to end with real data.
4. **Screens.** Today first, then Roadmaps, Timetable, Analytics, Logs, in that order, to the design rules above.
5. **Desktop features.** Tray, notifications, hotkeys, Float window, close-to-tray.
6. **Import and export.** One-time importer for the old v3.0 JSON backup, plus portable JSON and Markdown roadmap export and import.
7. **Packaging.** Installers per platform and signed updates.

## 10. Out of scope for v1

Cloud sync and accounts, keychain credential storage, mobile, dark theme, custom per-roadmap fields, multi-user anything, live URL sharing. Optional network features, all failing gracefully offline: refreshing subscribed `.ics` URLs (cache the last result) and checking for app updates.
