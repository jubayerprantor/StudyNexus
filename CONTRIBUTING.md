# Contributing to StudyNexus

Thank you for using **StudyNexus**! Bug reports, small focused fixes, documentation improvements, and `.sntheme` packs are always welcome.

## Before Opening a Pull Request

**Please open an Issue first** before writing code for anything larger than a small bug fix or typo.

StudyNexus is an opinionated, solo-maintained workspace with strict design and architecture boundaries. **Unsolicited major refactors, UI redesigns, or new features that were not discussed in an Issue first may be closed without merging** so neither your time nor ours is wasted.

## Non-Negotiable Project Rules

All contributions to `main` must respect these core principles:

1. **Offline-first & local-first:** Everything core must work without internet access, user accounts, telemetry, or external database servers.
2. **No gamification:** No leaderboards, social feeds, global rankings, or competitive XP systems.
3. **Preserve the UI & theme contract:** Keep the calm, matte architectural hairline aesthetic and the `.sntheme` token system intact—no unsolicited visual overhauls or heavy animations.
4. **No unapproved dependencies or schema changes:** Do not add new Cargo crates, npm packages, or SQLite migrations (`src-tauri/migrations/`) without prior maintainer approval in an Issue.
5. **Zero secrets:** Never commit `.env` files, OAuth credentials, `.key` signing files, or local `*.db` files.

## Local Setup & Checks

1. **Prerequisites:** Node.js 20+ (`22 LTS` recommended), stable Rust (`rustup`), and Tauri v2 OS prerequisites.
2. **Install & run:**
   ```bash
   npm --prefix ui ci
   npx --yes @tauri-apps/cli@2 dev
   ```
3. **Required checks before submitting a PR:**
   ```bash
   npm --prefix ui run build
   npm --prefix ui test
   cargo fmt --all --check
   cargo clippy --workspace --all-targets --offline -- -D warnings
   cargo test --workspace --offline
   ```
   If you changed how the app starts, also run the [smoke test](README.md#smoke-test).

## License

By contributing, you agree that your contributions will be licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE).
