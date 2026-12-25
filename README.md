![StudyNexus](.github/assets/social-preview.png)

# StudyNexus

An offline-first, local-first desktop study workspace built with **Tauri v2**, **Rust**, **SQLite**, and **React**. Designed around a matte architectural hairline aesthetic (**Warm Carbon** dark mode and **Warm Alabaster** light mode), StudyNexus brings together focus execution, roadmap tracking, `.ics` scheduling, study analytics, and per-topic Markdown/KaTeX notes in a lightweight native desktop app.

---

## Key Features

- **Today & Focus Timer:** Focus, Pomodoro, and Continuous modes with Strict Focus fullscreen mode (with quick Light/Dark toggle), clickable idle clock for quick duration presets, `>= 60s` Reset safeguard (`Discard` vs `Stop & Log`), `Skip break` in the main control row, monotonic crash-recovery checkpoints, `Xm left for streak` progress indicator, merged `.ics` classes (with bounded scroll) + inline-editable one-off tasks (`Past` indicator, `Move to tomorrow`, 5s **Undo** delete) in `TODAY'S PLAN`, Smart Time Input (`930`, `230p`), completion chime, and keyboard shortcuts (`Ctrl+K`, `Ctrl/Cmd + / - / 0 / Scroll`, Click-to-Record widget shortcut).
- **Floating Companion Widget:** Mutually exclusive `Main <-> Widget` mode with a compact live timer bar, `2px` progress bar, themed grouped topic popover, expandable `TODAY'S PLAN` checklist synced live with the main window, theme toggle, and System Tray integration.
- **Roadmaps, Notes & Study Sheet:** Milestone and topic tracking (`Move to Milestone…`, anchored `More`/`Less` actions, logged-time badges, 1-click quick-log when checking off topics without a timer), Markdown table import with copyable prompt, slide-out per-topic **Markdown + syntax-highlighted code blocks + offline KaTeX** notes drawer, dedicated **Notes & Resources** sub-tab (custom resource types & icons), and a compiled **Study Sheet** view with native Save As `.md` export.
- **Timetable, Reminders, Analytics & Logs:** Weekly schedule with inline editing, **Select** bulk delete, local/remote `.ics` feed sync (`RRULE` expansion + 60-minute background auto-refresh), native OS Class/Task/Daily Streak reminder notifications, earned-freeze streak & scheduled rest-day tracking (`Standard` / `Strict` / `Flexible`), heatmaps/patterns/velocity analytics, and session logs with **`+ Log session`**, search, inline edit, bulk delete, and native Save As CSV/MD export.
- **Custom Themes (`.sntheme`):** Portable JSON token packs with **Dark mode theme** / **Light mode theme** preferences, custom pack deletion, flash-free startup, live sync across both windows, native Save As starter template export, and optional backup/cloud theme sync.
- **Dual Automatic Backup, Updates & Auto-Save Settings:** 6-tab auto-saved preferences (`General`, `Appearance`, `Focus`, `Streaks`, `System`, `Data & Backup`), native Save As JSON export/restore with pre-restore diff preview and one-click safety undo, automated compressed snapshots (`sn-backup-YYYYMMDD-HHmmss-desktop.json.gz`) to a **Local Sync Folder** (7-snapshot rotation) and/or **Google Drive (`drive.appdata`)** via OAuth 2.0 PKCE, and signed **in-app updates** from GitHub Releases (`Settings → General`; `.AppImage` on Linux; unsigned macOS builds may require manual `.dmg` fallback).

For detailed instructions on how every feature works and how to use it, see **[FEATURES.md](FEATURES.md)** and **[docs/SYNC_AND_PRIVACY.md](docs/SYNC_AND_PRIVACY.md)**.

---

## Download & Installation

Download the latest installers from **[GitHub Releases](https://github.com/jubayerprantor/StudyNexus/releases)** or **[studynexus.app](https://www.studynexus.app/)** (for Android, see **[StudyNexus Mobile](https://github.com/jubayerprantor/StudyNexus-mobile/releases)**).

> **Why does my OS sometimes show a warning?**
> StudyNexus is a **100% free, GPL-3.0 open-source** project built transparently in public by GitHub Actions. Commercial code-signing certificates cost hundreds of dollars per year (plus Apple's $99/year Developer fee), so installers are currently unsigned—warnings mean *"unregistered publisher"*, **not** malware.

### Windows (`StudyNexus_*_x64-setup.exe`)
1. Download and run `StudyNexus_<version>_x64-setup.exe`.
2. **If Windows Defender SmartScreen appears** (*"Windows protected your PC"*): click **`More info` → `Run anyway`**.
   - *Why:* Windows shows this on newly released unsigned `.exe` downloads until enough users download them.
3. Requires Microsoft Edge WebView2 (pre-installed on Windows 10/11).

### macOS (`StudyNexus_*_universal.dmg`, macOS 11.0+)
- **Homebrew:**
  ```bash
  brew install --cask jubayerprantor/tap/studynexus
  ```
  StudyNexus is not notarized by Apple, so macOS blocks the first launch. Follow step 2 below to open it.
- **Manual `.dmg`:**
  1. Open the `.dmg` and drag **StudyNexus.app** into your **`Applications`** folder (required so signed in-app updates have permission to replace the app).
  2. **If macOS blocks the first launch** (*"cannot be verified"* or *"is damaged and can't be opened"*):
     - **Option A:** Close the message, open **System Settings → Privacy & Security**, scroll down, and click **`Open Anyway`**.
     - **Option B (Terminal):** Remove the download flag from StudyNexus:
       ```bash
       xattr -dr com.apple.quarantine /Applications/StudyNexus.app
       ```
     - *Why:* Apple requires paid notarization ($99/year Apple Developer Program) for apps downloaded outside the Mac App Store. Without it, macOS blocks the app the first time you open it.
     
### Linux (`.AppImage` / `.deb` / `.rpm`)
- **`.AppImage` (Recommended for in-app updates):**
  ```bash
  chmod +x StudyNexus*.AppImage
  ./StudyNexus*.AppImage
  ```
  - *Note (Ubuntu 22.04+):* AppImages require FUSE (`sudo apt install libfuse2t64` or `libfuse2`). Only `.AppImage` supports in-app self-updates; `.deb` and `.rpm` update by downloading the new package.
- **`.deb` (Debian/Ubuntu):** `sudo apt install ./StudyNexus_*.deb`
- **Desktop environment notes:** GNOME requires an AppIndicator extension for system tray icons. Wayland restricts programmatic always-on-top / window positioning for the floating widget, and Linux display keep-awake is currently a no-op.

### Android (`StudyNexus-Mobile-*.apk`, Android 8.0+ / `arm64-v8a`)
1. Download `StudyNexus-Mobile-*.apk` from **[StudyNexus Mobile Releases](https://github.com/jubayerprantor/StudyNexus-mobile/releases)**.
2. Tap the `.apk` and allow **"Install unknown apps"** for your browser or Files app if prompted (tap *Install anyway* if Play Protect asks about a direct GitHub APK).
   - *Why:* Android prompts whenever an app is installed directly from GitHub instead of the Google Play Store.
3. Optional permissions (only requested if you enable **Deep Focus**): **Notifications**, **Do Not Disturb**, **Usage Access**, and **Display over other apps**.

---

## Google Drive Sync Setup (Optional)

StudyNexus works **100% offline** with zero accounts. If you want encrypted-in-transit cross-device backups between Desktop and Android:

1. Open **Settings → Data & Backup → Google Drive (appData)** and click **Connect Google Drive**.
2. Sign in with your Google account in the browser and approve the **`drive.appdata`** permission.
3. **If Google shows *"Google hasn't verified this app"*:** click **`Advanced` → `Go to StudyNexus`**.
   - *Why:* Google displays this notice until OAuth app verification is finalized; StudyNexus only requests the restricted `drive.appdata` scope.
4. **"Why don't I see StudyNexus files in my Google Drive?"**
   - `drive.appdata` is a **hidden, app-only folder** (`appDataFolder`). StudyNexus **cannot** see, read, or modify any of your personal Drive files, and your snapshots won't clutter your Drive. Manage and restore them inside **Settings → Data & Backup → History** (keeps up to **7 Desktop + 7 Android** snapshots).
5. **Switching between Desktop & Android:** Restores are **always manual** on startup so one device never silently overwrites another. Quit Desktop fully (or click **Sync now**), then open **Preview latest** / **History** on the other device and choose **`Replace all`** (for a clean handoff) or **`Merge`** (if both devices were used offline). See **[docs/SYNC_AND_PRIVACY.md](docs/SYNC_AND_PRIVACY.md)**.

---

## Tech Stack

- **Desktop Shell & Backend:** Tauri v2, Rust, `rusqlite` (bundled SQLite with WAL mode & schema migrations), `tokio`, `reqwest`, `keyring`, `flate2`
- **Core Domain Crate:** `studynexus-core` (timer state machine, streak/freeze calculation, `.ics` & `RRULE` recurrence engine)
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, offline KaTeX (`.woff2` bundled)
- **Native Plugins:** `single-instance`, `autostart`, `global-shortcut`, `notification` (timer & class/task/streak reminders), `log` (`logs/studynexus.log` + local sanitized crash reports), `updater`, `process`

---

## Local Development Setup

### Prerequisites
- **Node.js** 20+ (22 LTS recommended)
- **Rust** stable toolchain (`rustup`)
- Platform WebView dependencies:
  - **Windows:** Microsoft Edge WebView2 Runtime + Visual Studio C++ Build Tools
  - **macOS:** Xcode Command Line Tools
  - **Linux (Ubuntu/Debian):** `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libssl-dev libdbus-1-dev pkg-config` *(note: GNOME requires an AppIndicator extension for tray icons, Wayland restricts programmatic window positioning/always-on-top, and Linux display keep-awake is currently a no-op)*

### Install & Run
```bash
# 1. Install frontend dependencies
npm --prefix ui install

# 2. Launch the Tauri desktop app in dev mode
npx --yes @tauri-apps/cli@2 dev
# (Or `cargo tauri dev` if cargo-tauri is installed globally)
```

### Optional: Google Drive Backup (`.env`)
To enable **Connect Google Drive** in local dev builds, create a `.env` file at the repository root with your Google Cloud Desktop OAuth credentials:
```env
STUDYNEXUS_GDRIVE_CLIENT_ID=your-desktop-client-id.apps.googleusercontent.com
STUDYNEXUS_GDRIVE_CLIENT_SECRET=your-desktop-client-secret
```
If unset, the app runs normally with Local Sync Folder and manual JSON backup enabled, and **Connect Google Drive** stays safely disabled.

---

## Building Release Installers

```bash
# Build frontend + optimized Rust release binary (LTO, opt-level = "s", stripped) + Windows NSIS installer
npx --yes @tauri-apps/cli@2 build --config src-tauri/tauri.windows.conf.json
# (Or `cargo tauri build --config src-tauri/tauri.windows.conf.json`; use tauri.macos.conf.json / tauri.linux.conf.json on macOS/Linux)
```

On Windows, release artifacts are generated under:
- `target/release/studynexus-desktop.exe`
- `target/release/bundle/nsis/StudyNexus_<version>_x64-setup.exe`

### Running Tests
```bash
# Rust core + Tauri database/IPC/timer recovery integration tests
cargo test --workspace --offline

# Frontend TypeScript check & production build
npm --prefix ui run build
```

---

## Project Structure

```text
StudyNexus/
├── crates/core/          # Shared Rust domain logic (timer, streaks, .ics/RRULE calendar)
├── src-tauri/            # Tauri v2 backend, SQLite migrations (0001–0007), IPC, backup & desktop shell
│   ├── migrations/       # Versioned SQLite schema migrations
│   ├── src/commands/     # Tauri IPC command handlers
│   ├── src/db/           # SQLite repositories and JSON backup serializer
│   └── tests/            # Database, repository, IPC, and timer recovery tests
├── ui/                   # React 19 + TypeScript + Vite + offline KaTeX frontend
│   └── src/
│       ├── components/   # BrandMark, SplashScreen, Titlebar, Sidebar, CommandPalette, CompanionWidget, FocusSanctuary, TopicDrawer, RoadmapDetailView, Icons, SmartTimeInput, ErrorBoundary, MarkdownMath
│       ├── screens/      # Today, Roadmaps, Timetable, Analytics, Logs, Settings
│       ├── styles/       # Matte architectural hairline theme tokens & layout CSS
│       └── utils/        # Formatting, .sntheme applier, completion chime & 5s delayed-delete undo
├── docs/                 # Sync/privacy architecture & mobile parity handover
├── .github/
│   ├── assets/           # GitHub social preview banner
│   └── workflows/        # Cross-platform Tauri release & Discord notification workflows
├── FEATURES.md           # Complete user & feature guide
└── README.md
```

---

## License

StudyNexus is free, open-source software licensed under the **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)**.
Contributions are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md).
