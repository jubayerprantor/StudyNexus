# StudyNexus Sync & Privacy Architecture

StudyNexus is **local-first and offline-first**. Your primary database (`studynexus.db`) always lives on your device inside the OS app-data folder, with zero telemetry, zero analytics servers, and zero required accounts.

The app only goes online for:

- **Updates:** it asks GitHub for the latest version when it starts and about once a day after that, and downloads an update only when you choose to. You can turn this check off in **Settings → General**.
- **Calendar links:** it reads the `.ics` links you add, shortly after startup and every 60 minutes.
- **Google Drive:** only if you connect it (section 2).

## 1. Snapshot Naming & Cross-Device Compatibility

Automatic snapshots (Local Sync Folder and Google Drive) use a unified, platform-tagged gzipped JSON format:

```text
sn-backup-YYYYMMDD-HHmmss-<platform>.json.gz
```

- **Desktop:** `sn-backup-YYYYMMDD-HHmmss-desktop.json.gz`
- **Android:** `sn-backup-YYYYMMDD-HHmmss-android.json.gz`
- **Local folder rotation:** Desktop keeps its latest 7 snapshots, ordered by the time in the file name, and never deletes Android or unrecognized files.
- **Legacy Compatibility:** Existing `studynexus-snapshot-*` backups remain fully recognized, listed, and restorable alongside unified `sn-backup-*` snapshots.

Both platforms share the same `studynexus-desktop-1.0` JSON schema so snapshots created on Desktop can be restored on Android and vice versa.

## 2. Google Drive (`drive.appdata`) Isolation

When you connect Google Drive:

- StudyNexus requests **only** the `https://www.googleapis.com/auth/drive.appdata` OAuth 2.0 scope (PKCE flow).
- Snapshots are stored inside Google Drive's hidden application-specific `appDataFolder`—StudyNexus **cannot** see, read, or modify any of your personal Google Drive files, folders, or Docs.
- OAuth refresh tokens are stored in your OS native keychain (`keyring`: Windows Credential Manager, macOS Keychain, or Linux Secret Service).
- If Google Drive revokes or expires authorization (`401` or `400 invalid_grant`), StudyNexus clears the local token and prompts you to reconnect cleanly. If the keychain is only locked or unavailable, the connection is kept and the next backup tries again.
- **Backups are not encrypted.** This applies to Google Drive snapshots, Local Sync Folder snapshots, safety backups, and exported JSON files.
- **Calendar feed links are included.** Backups store the full web address and cached events of each `.ics` feed. A private calendar link (such as Google Calendar's secret address) lets anyone who has it read that calendar, so do not share a backup that contains one. If one leaks, reset the link in your calendar provider.

## 3. Multi-Device Handoff, Diff Preview & Safety Backups

- **What's automatic (and never silent on startup):** Desktop uploads a compressed snapshot on a **full quit** if anything changed since the last one (not when minimized to the system tray) and once daily after a completed session. Android uploads automatically in the background after sessions/backgrounding once online (or manually via **Sync now**). Restores **never** run automatically on startup, so your local database is never silently overwritten.
- **Best multi-device habit (Primary Device):** Treat one device as your primary hub (usually Desktop). Before switching devices, fully quit Desktop (or click **Sync now** if leaving it in the tray, or upload from Android), then use **Preview latest** (or **History → Preview → Replace all**) on the device you're opening so edits and deletions stay 1:1.
- **Studied offline on both devices?** Choose **Merge** instead of **Replace all** to combine roadmaps, sessions, and tasks from both devices. If both devices changed the same item, the whole item with the newer change is kept (a tie keeps the local one). An item deleted on only one device comes back, because backups do not record deletions. Settings and streak policy stay as they are on the device you merge into.
- **Pre-Restore Diff Preview:** Before restoring a Google Drive snapshot or local JSON backup, StudyNexus inspects it in memory and shows side-by-side counts (`roadmaps`, `topics`, `sessions`, `schedules`, `oneOffTasks`, `customThemes`), highlighting an amber warning if the backup contains fewer roadmaps or sessions than your local database.
- **Local Safety Backup & Undo:** Before any `Replace all` restore (from Google Drive or a local file) and before **Clear all data**, StudyNexus automatically writes a rotated local safety snapshot (`pre-restore-safety-YYYYMMDD-HHmmss.json.gz`, keeping the latest 5) inside your app-data `backups/` directory so you can revert with **Undo last replace** at any time. The undo saves your current data first, so it can be undone too. A backup that fails to import changes nothing and does not use up a safety snapshot. Google Drive keeps up to **7 snapshots per device** (`7` Desktop + `7` Android, fetched with `pageSize=15`), so syncing one device never prunes the other's backups, and **History** marks the newest snapshot overall with a single **`LATEST`** badge alongside `Desktop` / `Android`.
- **Cleared repeating tasks:** Clearing a finished repeating task from **Today** hides it on that device until the next day. The tick itself is in the backup.
- **Theme Preservation:** `Merge` restores import `.sntheme` packs without overwriting your active theme, while `Replace all` applies the snapshot's active theme. Separate `activeDarkThemeId` and `activeLightThemeId` slots stay local in `desktop_prefs.json` (not serialized in backup JSON) so your custom dark and light themes stay intact across contrast switches.
