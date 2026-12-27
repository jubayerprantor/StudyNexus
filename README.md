![StudyNexus](.github/assets/social-preview.png)

# StudyNexus

An offline-first, local-first desktop study workspace built with **Tauri v2**, **Rust**, **SQLite**, and **React**. Designed around a matte architectural hairline aesthetic (**Warm Carbon** dark mode and **Warm Alabaster** light mode), StudyNexus brings together focus execution, roadmap tracking, `.ics` scheduling, study analytics, and per-topic Markdown/KaTeX notes in a lightweight native desktop app.

<p align="center">
  <img src=".github/assets/today-dark.png" width="49%" alt="Today: the focus timer beside today's classes, tasks and roadmap goals, in the dark theme">
  <img src=".github/assets/roadmap-dark.png" width="49%" alt="A roadmap with its milestones, finished topics and logged time">
</p>
<p align="center">
  <img src=".github/assets/timetable-light.png" width="49%" alt="Timetable: a week of classes, study blocks and tasks, in the light theme">
  <img src=".github/assets/analytics-light.png" width="49%" alt="Analytics: a map of study days, goals and this month's hours">
</p>
<p align="center"><sub>The real app with sample data. Dark and light themes are built in, and you can add your own.</sub></p>

---

## Key Features

- **Focus timer:** Focus, Pomodoro and Continuous modes, a fullscreen mode, and recovery of your session if the app or computer closes unexpectedly. Scroll over the timer or use the arrow keys to change the length of the next session.
- **Today's plan:** today's classes, tasks and roadmap goals in one list. Unfinished tasks carry over as overdue, and finished ones move to **Completed**. Clearing a repeating task only hides it until its next day.
- **Floating widget:** a small always-on-top timer and checklist that takes the place of the main window. Search all your topics, start one with **Focus**, or go straight to the fullscreen timer.
- **Roadmaps:** milestones and topics with logged time, created by hand or from a Markdown table, and exported again to share or reuse. Each topic has its own notes (Markdown, code and offline KaTeX math) and links, and a **Study Sheet** puts them all in one document. Finished roadmaps can be archived.
- **Timetable:** weekly classes and routines, repeats such as every 2 weeks or every month with an optional end date, single dates you can skip, and `.ics` calendars from a link or a file.
- **Analytics and logs:** streaks with earned freezes and rest days, a study heatmap, weekly patterns, roadmap pace, and a searchable session log you can edit and export.
- **Reminders:** system notifications for classes, tasks, study blocks and your daily streak.
- **Themes:** Warm Carbon (dark), Warm Alabaster (light), and your own `.sntheme` files. The first launch matches your computer's light or dark setting.
- **Backups and Undo:** export to a file, automatic backups to a folder, and optional Google Drive backup. Replacing or clearing your data saves a safety copy first, and most deletes can be undone for 8 seconds.
- **Updates:** new versions are checked and installed from **Settings → General**. On Linux this needs the `.AppImage`, and on macOS you may have to install the new `.dmg` yourself.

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
- **`.rpm` (Fedora):** `sudo dnf install ./StudyNexus-*.rpm`
- **Desktop environment notes:** GNOME requires an AppIndicator extension for system tray icons. Wayland restricts programmatic always-on-top / window positioning for the floating widget, and Linux display keep-awake is currently a no-op.

### Android (`StudyNexus-Mobile-*.apk`, Android 8.0+ / `arm64-v8a`)
1. Download `StudyNexus-Mobile-*.apk` from **[StudyNexus Mobile Releases](https://github.com/jubayerprantor/StudyNexus-mobile/releases)**.
2. Tap the `.apk` and allow **"Install unknown apps"** for your browser or Files app if prompted (tap *Install anyway* if Play Protect asks about a direct GitHub APK).
   - *Why:* Android prompts whenever an app is installed directly from GitHub instead of the Google Play Store.
3. Optional permissions (only requested if you enable **Deep Focus**): **Notifications**, **Do Not Disturb**, **Usage Access**, and **Display over other apps**.

---

## Google Drive Sync Setup (Optional)

StudyNexus works **100% offline** with zero accounts. To move your data between Desktop and Android, you can connect Google Drive. Backup files are not encrypted.

1. Open **Settings → Data & Backup → Google Drive** and click **Connect Google Drive**.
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

# Frontend tests
npm --prefix ui test

# Frontend TypeScript check & production build
npm --prefix ui run build
```

### Smoke Test
`--smoke-test` (or `STUDYNEXUS_SMOKE_TEST=1`) starts the built app with its own empty data, waits until Home shows its data, prints `SMOKE_TEST_OK` and closes with exit code `0`. It never opens your study data.
```bash
bash .github/scripts/smoke-test.sh target/release/studynexus-desktop.exe
```
Before a release is published, the **Desktop Smoke Tests** workflow installs and starts the Windows, macOS, `.deb`, `.AppImage` and `.rpm` packages this way.

---

## Project Structure

```text
StudyNexus/
├── crates/core/          # Shared Rust domain logic (timer, streaks, .ics/RRULE calendar)
├── src-tauri/            # Tauri v2 backend, SQLite migrations (0001–0009), IPC, backup & desktop shell
│   ├── migrations/       # Versioned SQLite schema migrations
│   ├── src/commands/     # Tauri IPC command handlers
│   ├── src/db/           # SQLite repositories and JSON backup serializer
│   └── tests/            # Database, repository, IPC, and timer recovery tests
├── ui/                   # React 19 + TypeScript + Vite + offline KaTeX frontend
│   └── src/
│       ├── components/   # Shared controls, title bar, sidebar, widget, roadmap page and notes
│       ├── screens/      # Today, Roadmaps, Timetable, Analytics, Logs, Settings
│       ├── styles/       # Matte architectural hairline theme tokens & layout CSS
│       └── utils/        # Formatting, themes, sounds, undo and other shared logic
├── docs/                 # Sync/privacy architecture & mobile parity handover
├── .github/
│   ├── assets/           # README pictures and social preview banner
│   ├── scripts/          # Smoke test script
│   └── workflows/        # CI, dependency checks, releases, installer smoke tests and Discord notifications
├── FEATURES.md           # Complete user & feature guide
└── README.md
```

---

## License

StudyNexus is free, open-source software licensed under the **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)**.
Contributions are welcome—see [CONTRIBUTING.md](CONTRIBUTING.md).
