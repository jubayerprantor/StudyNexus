# StudyNexus Mobile APK Parity Handover (`v0.1.0`)

This document summarizes every backend contract, security/reliability hardening fix, and UX refinement implemented on **StudyNexus Desktop** through `v0.1.0` so the **Android / Mobile (`StudyNexus-mobile`)** codebase stays 100% compatible and reaches feature/UX parity.

---

## 1. Cross-Device Backup & Sync Contract (Critical)

- **SQLite & JSON Compatibility:** Desktop did **not** add any table/column schema changes after `0006` (`0007_indexes.sql` is `CREATE INDEX IF NOT EXISTS` only). Desktop and Android continue to share the `studynexus-desktop-1.0` backup JSON format.
- **Unified Snapshot Naming:**
  - Android must upload snapshots as `sn-backup-YYYYMMDD-HHmmss-android.json.gz`.
  - Android must list, badge (`Desktop` / `Android`), preview, and restore `sn-backup-*-desktop.json.gz`, `sn-backup-*-android.json.gz`, and legacy `studynexus-snapshot-*` files.
- **Google Drive (`drive.appdata`):**
  - Query `spaces=appDataFolder&orderBy=modifiedTime desc&pageSize=15&fields=files(id,name,modifiedTime,size)`.
  - Scope Android's Drive rotation strictly to `*-android.json.gz` (keep up to **7** Android snapshots; **never** prune `*-desktop.json.gz` so Desktop & Android maintain independent `7 + 7` pools).
  - Show a single global **`LATEST`** badge on row `0` in Snapshot History alongside `Desktop` / `Android`, and refresh Snapshot History after `Sync now` / upload so rotated-out `fileId`s never trigger `404`.
  - Enforce HTTP connect/read timeouts; on `401` or `400 invalid_grant`, clear stored auth/tokens and prompt the user to reconnect.
- **Recommended Android Auto-Upload (`WorkManager` + `ON_STOP`):**
  - Mirror Desktop's **upload-only** automatic snapshots (never auto-restore on startup).
  - Enqueue a unique `WorkManager` job (`ExistingWorkPolicy.REPLACE`) with `NetworkType.CONNECTED` on **session completion** (daily/debounced) and **`ProcessLifecycleOwner` `ON_STOP` backgrounding** (only when local DB has changed since last upload) so offline sessions upload automatically once connectivity returns.
- **Pre-Restore Diff Preview & Safety Net:**
  - Download/parse selected Drive snapshots (or local JSON files) in memory **before** mutating SQLite and show side-by-side counts (`roadmaps`, `topics`, `sessions`, `schedules`, `oneOffTasks`, `customThemes`) with a warning if the snapshot has fewer roadmaps or sessions than local data.
  - Before any `Replace all` restore (or `Clear all local data`), write a rotated local safety snapshot (`pre-restore-safety-YYYYMMDD-HHmmss.json.gz`, keeping latest 5) and expose **`Undo last replace`**.
- **Theme Preservation:**
  - Ignore `backup.activeTheme` on `Merge`; apply only on `Replace all`.
  - Keep `activeDarkThemeId` and `activeLightThemeId` local to the device so toggling Light/Dark contrast never resets custom packs.

---

## 2. Security, Parsing & Data Validation

- **Snapshot Size Caps:** Enforce hard caps (`25 MB` compressed input, `50 MB` decompressed output) when reading or decompressing `.json.gz` backups to prevent gzip-bomb OOMs.
- **`.ics` Calendar Hardening:**
  - Require `https://` for remote `.ics` URLs and block `localhost` / loopback / private / link-local IPs on both the initial request and every redirect hop.
  - Enforce a `5 MB` cap for both remote `.ics` streams and local `.ics` file imports.
  - Bound `RRULE` expansion lazily against `range_end`/`until` with checked integer math (never pre-allocate unbounded date lists).
  - Normalize all `Z` UTC, `TZID`, and floating `.ics` times into `settings.timezone` as canonical `HH:mm`.
- **Resource & Theme Validation:**
  - Reject non-`http`/`https` schemes on roadmap/topic resource URLs.
  - Enforce a `100 KB` max size on `.sntheme` packs and validate token names/CSS color values before applying.
- **CSV & Diagnostic Safety:**
  - Prefix exported CSV cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` so spreadsheets cannot execute formulas.
  - Redact study titles, notification bodies, URL query strings (`?<REDACTED>`), and user home paths (`<USER_HOME>`) from exported diagnostic logs.

---

## 3. Timer, Streaks & Database Integrity

- **Timer Reset vs. Discard:**
  - `reset()` auto-logs eligible focus sessions (`>= 60s`, including Pomodoro `Break` phase `sessionFocusMs >= 60s` and elapsed target completions) before resetting to idle.
  - Explicit **`Discard`** must clear the active/paused session **without** logging even if `>= 60s`.
  - Pausing during a Pomodoro `Break` must **not** increment focus interruptions.
- **Pomodoro Auto-Start Clarity:**
  - **Focus → Break** transitions automatically; `autoStartPomodoro` strictly controls **Break → next Focus** (`"Auto-start next Focus after Break"`).
- **Streak & Roadmap Rules:**
  - `minDailyMinutes` floor is `10m`. Loosening streak rules takes effect **tomorrow** (`streak_policy_history`); tightening back on the same day clears any pending future policy.
  - Recalculate `roadmap.target_days = MAX(1, SUM(duration_days))` atomically whenever creating from Markdown or adding/updating/deleting milestones.
  - Assign `MAX(position) + 1` on `add_topic` / `move_topic_to_milestone` with transactional reordering.

---

## 4. UI & UX Parity Checklist (`v0.1.0`)

- **Monochrome `1.5px` SVG Icon Set:** Target (`Today`), Route (`Roadmaps`), Week Grid (`Timetable`), Trend Line (`Analytics`), Ledger (`Logs`), Sliders (`Settings`), Contrast circle (`Theme Toggle`), and monochrome Snowflake (`Streak Freeze`, no emoji).
- **Today Screen:**
  - Universal `12h`/`24h` formatting across all schedules and `.ics` items; subtle strikethrough + muted opacity on finished `.ics`/class items (`now > endTime`); quiet `Past` badge on overdue unchecked task routines/one-off tasks.
  - Clickable idle timer clock to quickly adjust Focus/Break presets without leaving Today.
  - `Skip break` button in the main timer control row (not buried in metadata).
  - Grouped topic picker showing **all** unchecked topics from active roadmaps, **collapsed by default**.
  - `Xm left for streak` / `Streak safe` indicator beside the Today date (visible when streak display is enabled).
  - `>= 5m` topic-linked session logs trigger a single non-blocking `Mark Done` / `Keep Active` prompt; `0m` day topic check-off triggers `+15m` / `+30m` / `Custom` quick-log.
  - RTL quote body isolation (`dir="auto"`, `«...»` for RTL scripts) separate from author attribution.
- **Smart Time Input:** Shorthand parser (`9`, `930`, `1430`, `230p`, `9:30 am`) normalizing to canonical `HH:mm` on commit with inline invalid-time feedback.
- **Roadmaps & Notes:**
  - Milestone headers labeled `MILESTONE N` (not `DAY N`), `Move to Milestone…`, and `More`/`Less` anchored at the right edge so `Remove` never shifts under a tap/cursor.
  - Markdown prompt template clarifies `Day` = cumulative starting day number (`Start Day`), and `Markdown Table` import hides manual `Target days` input since it auto-calculates from `Duration`.
  - Theme-aware, XSS-safe syntax highlighting for fenced code blocks in Markdown notes (no raw HTML injection).
- **Settings Organization:**
  - `Dark mode theme` / `Light mode theme` labels instead of `Default Dark` / `Default Light`.
  - Clear explanation under Streak Policy on why loosening waits until tomorrow, plus `Save & leave` option if leaving with unapplied policy edits.
