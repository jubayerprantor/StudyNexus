# StudyNexus Mobile APK Parity Handover (`v0.2.0-rc.1`)

This document summarizes every backend contract, security/reliability hardening fix, and UX refinement implemented on **StudyNexus Desktop** through `v0.2.0-rc.1` so the **Android / Mobile (`StudyNexus-mobile`)** codebase stays 100% compatible and reaches feature/UX parity.

---

## 1. Cross-Device Backup & Sync Contract (Critical)

- **SQLite & JSON Compatibility:** `0007` only adds indexes. `0008` adds repeats and `0009` adds skipped dates to timetable routines (both described below). Desktop and Android continue to share the `studynexus-desktop-1.0` backup JSON format.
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
- **Merge Rule (Desktop changed after `v0.1.0`; Android should match):**
  - For each `subject`, `roadmap`, `milestone`, `topic`, `resource`, `session`, `schedule`, `oneOffTask`, and `calendarSource`: insert it if the ID is new; otherwise overwrite the whole local row only if the backup's `updatedAt` is later. A tie keeps the local row. An `INSERT OR IGNORE` merge drops edits made on the other device.
  - Compare parsed instants, not strings (`Z` and `+00:00` both occur). Update rows in place; `INSERT OR REPLACE` deletes the parent row and cascades to its children.
  - Afterwards, recalculate the status of affected milestones from their topics **without** changing `updatedAt`, or the merge itself would beat real edits later.
  - Keep the local feed when the backup's `rawIcs` is missing or unreadable. Leave settings and streak policy unchanged. Deletions are not recorded, so an item deleted on one side comes back.
- **Repeating Routines (Desktop `v0.2.0-rc.1`; Android should match):**
  - A `schedule` with a `date` may have `repeat: { unit: "day" | "month", every: number, until: "YYYY-MM-DD" | null }`, or `null`. `date` is the first date, and every 2 weeks is `{ unit: "day", every: 14 }`. Weekly routines (`dayOfWeek`) never have a repeat.
  - Count each date from `date`, never from the previous one: monthly from 31 January gives 28 February, then 31 March. `until` is included.
  - A missing `repeat` key means the writing app does not know repeats. When such a row wins a merge and has the same `date`, keep the local repeat. An explicit `null` removes it. **Always write the key once Android supports repeats.** Until then, show the routine on `date` only.
  - Today shows a dated `task` until its `scheduleCompletions` row for that date exists or the next date arrives, but not for dates before the routine's `createdAt`. Complete it with its own date, not today's.
- **Skipped Dates (Desktop `v0.2.0-rc.1`; Android should match):**
  - A `schedule` has `skippedDates: ["YYYY-MM-DD", ...]`: dates on which a weekly or repeating routine does not take place. Leave these out of Today, reminders and planned minutes. The timetable shows them as `Skipped`, with a way to restore them.
  - A skipped date still replaces the one before it, so a dated `task` is not overdue after its latest date was skipped.
  - Skipping or restoring changes the routine's `updatedAt`. A missing key means the writing app does not know skips, so keep the local dates when such a row wins a merge. **Always write the key once Android supports skips.**
- **Reminders (Desktop `v0.2.0-rc.1`; Android should match):**
  - Dated and weekly schedule items that are not a `class` or `event` (tasks and study blocks) are reminded at their start time, under the same setting as timed one-off tasks. Classes and events keep their own reminder some minutes before.
  - Skip items that are done, and overdue tasks from an earlier date. A class just after midnight is reminded the evening before.
- **Milestone Editing (Desktop `v0.2.0-rc.1`):** Title, objective and duration can be edited. Only write the duration, and so recalculate `target_days`, when it changed.
- **Pre-Restore Diff Preview & Safety Net:**
  - Download/parse selected Drive snapshots (or local JSON files) in memory **before** mutating SQLite and show side-by-side counts (`roadmaps`, `topics`, `sessions`, `schedules`, `oneOffTasks`, `customThemes`) with a warning if the snapshot has fewer roadmaps or sessions than local data.
  - Before any `Replace all` restore (or `Clear all data`), write a rotated local safety snapshot (`pre-restore-safety-YYYYMMDD-HHmmss.json.gz`, keeping latest 5) and expose **`Undo last replace`**. Write the safety snapshot only once the import has succeeded, just before committing, so failed imports do not rotate out good ones.
- **First Theme (Desktop `v0.2.0-rc.1`; Android should match):** A new installation follows the system's light or dark setting once. After that the saved theme is kept, also when an existing user updates.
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
  - **Focus → Break** transitions automatically; `autoStartPomodoro` strictly controls **Break → next Focus** (`"Start the next focus round when a break ends"`).
- **Streak & Roadmap Rules:**
  - `minDailyMinutes` floor is `10m`. Loosening streak rules takes effect **tomorrow** (`streak_policy_history`); tightening back on the same day clears any pending future policy.
  - Recalculate `roadmap.target_days = MAX(1, SUM(duration_days))` atomically whenever creating from Markdown or adding/updating/deleting milestones.
  - Assign `MAX(position) + 1` on `add_topic` / `move_topic_to_milestone` with transactional reordering.

---

## 4. UI & UX Parity Checklist (`v0.2.0-rc.1`)

- **Monochrome `1.5px` SVG Icon Set:** Target (`Today`), Route (`Roadmaps`), Week Grid (`Timetable`), Trend Line (`Analytics`), Ledger (`Logs`), Sliders (`Settings`), Contrast circle (`Theme Toggle`), and monochrome Snowflake (`Streak Freeze`, no emoji).
- **Today Screen:**
  - Universal `12h`/`24h` formatting across all schedules and `.ics` items; subtle strikethrough + muted opacity on finished `.ics`/class items (`now > endTime`); `Overdue` on unchecked one-off tasks once their date or time passes (they carry over to the next day), and quiet `Missed` on unchecked task routines after `endTime`.
  - Clickable idle timer clock to adjust the Focus/Break length without leaving Today. The change is for the next session only; the usual length stays in Settings.
  - `Skip break` button in the main timer control row (not buried in metadata).
  - One **Studying** line that opens a search over **all** unchecked topics of active roadmaps, by topic, milestone or roadmap name. Text that matches nothing can name a session without a roadmap.
  - **Focus** on a roadmap goal puts it on the timer and starts the session.
  - Finished one-off tasks and finished task, study and work routines share one **Completed (N)** list. **Clear** deletes the one-off tasks but only hides the routines until their next date: keep their `scheduleCompletions` row, and remember what is hidden on the device, not in the backup. One **Undo** covers both.
  - The add form closes on a tap elsewhere while it is empty, and stays open after adding a task.
  - `Xm left for streak` / `Streak safe` indicator beside the Today date (visible when streak display is enabled).
  - `>= 5m` topic-linked session logs trigger a single non-blocking `Mark Done` / `Keep Active` prompt; ticking a topic with no time logged today offers **Add time** in its row (`15m` / `30m` / `1h` / `Custom`), with **Undo time**. Topics ticked together share one total. Ticking a topic again while its untick is still saving must count it once, not forget it.
  - Schedule, Tasks and Roadmap goals always show, with a short line when one is empty.
  - One message at a time. The same action done several times shares one message and one **Undo**.
  - RTL quote body isolation (`dir="auto"`, `«...»` for RTL scripts) separate from author attribution.
- **New Versions:** Looks about once a day, tells about each version once, and has a switch (**Tell me about new versions**). The switch and the last version told stay on the device, not in the backup.
- **Smart Time Input:** Shorthand parser (`9`, `930`, `1430`, `230p`, `9:30 am`) normalizing to canonical `HH:mm` on commit with inline invalid-time feedback.
- **Roadmaps & Notes:**
  - Milestone headers labeled `MILESTONE N` (not `DAY N`), `Move to Milestone…`, and a topic menu that opens over the row, so nothing moves under a tap or cursor. `Remove` needs a second tap.
  - Export asks for a `Fresh copy` (nothing ticked) or `With my progress`.
  - Markdown prompt template clarifies `Day` = cumulative starting day number (`Start Day`), and `Markdown Table` import hides manual `Target days` input since it auto-calculates from `Duration`.
  - Theme-aware, XSS-safe syntax highlighting for fenced code blocks in Markdown notes (no raw HTML injection).
- **Settings Organization:**
  - `Dark mode theme` / `Light mode theme` labels instead of `Default Dark` / `Default Light`.
  - Clear explanation under Streak Policy on why loosening waits until tomorrow, plus `Save & leave` option if leaving with unapplied policy edits.
