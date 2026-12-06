---
name: StudyNexus
description: Calm, offline-first Neutral Desktop study workspace in Light and Charcoal Dark.
colors:
  sidebar-bg: "#F4F5F7"
  canvas-bg: "#FFFFFF"
  card-bg: "#FFFFFF"
  surface-subtle: "#F8F9FA"
  hover-bg: "#EBECEF"
  active-nav-bg: "#E5E7EB"
  border: "#E5E7EB"
  border-strong: "#D1D5DB"
  ink: "#111827"
  ink-secondary: "#4B5563"
  ink-muted: "#6B7280"
  accent: "#3F6A52"
  btn-primary-bg: "#18181B"
  btn-primary-ink: "#FFFFFF"
  danger: "#B91C1C"
  amber: "#92400E"
  swatch-cobalt: "#3D6FB3"
  swatch-teal: "#2E8B84"
  swatch-violet: "#7A5BB0"
  swatch-terracotta: "#B8613B"
  swatch-moss: "#4A7C59"
  swatch-berry: "#A85475"
  swatch-ochre: "#8C6D2E"
  swatch-slate: "#526A82"
  heat-0: "#F1F3F5"
  heat-1: "#D8E5DD"
  heat-2: "#A5C4B2"
  heat-3: "#6B987E"
  heat-4: "#3F6A52"
typography:
  display:
    fontFamily: "\"DM Serif Display\", Georgia, serif"
    fontSize: "2.25rem"
    fontWeight: 400
    lineHeight: 1.15
  timer:
    fontFamily: "\"Inter\", system-ui, -apple-system, sans-serif"
    fontSize: "clamp(3.75rem, 3rem + 2.2vw, 4.75rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.03em"
    fontFeature: "\"tnum\""
  headline:
    fontFamily: "\"Inter\", system-ui, -apple-system, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  body:
    fontFamily: "\"Inter\", system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "\"Inter\", system-ui, -apple-system, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0.06em"
rounded:
  none: "0px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  full: "9999px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.btn-primary-bg}"
    textColor: "{colors.btn-primary-ink}"
    rounded: "{rounded.md}"
    padding: "0 0.875rem"
    height: "44px"
  button-secondary:
    backgroundColor: "{colors.card-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 0.875rem"
    height: "44px"
  input:
    backgroundColor: "{colors.card-bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 0.75rem"
    height: "44px"
---

## Overview

StudyNexus uses a **Neutral Desktop** visual language inspired by calm native instruments: a contrasting `#F4F5F7` sidebar, crisp `#FFFFFF` canvas and card surfaces, `1px` `#E5E7EB` hairlines, subtle `6px` radii, and a restrained sage (`#3F6A52`) accent. Both **Light** and **True Neutral Charcoal Dark** (`[data-theme="dark"]`) are supported via CSS custom properties in [ui/src/styles/app.css](ui/src/styles/app.css).

## Colors

- **Light Surfaces:** `--sidebar-bg: #F4F5F7`, `--canvas-bg: #FFFFFF`, `--card-bg: #FFFFFF`, `--surface-subtle: #F8F9FA`, `--hover-bg: #EBECEF`, `--active-nav-bg: #E5E7EB`.
- **Dark Surfaces (`[data-theme="dark"]`):** `--sidebar-bg: #181818`, `--canvas-bg: #1F1F1F`, `--card-bg: #252525`, `--surface-subtle: #222222`, `--hover-bg: #2A2A2A`, `--active-nav-bg: #2D2D2D`.
- **Ink & Borders:** Light `#111827` / `#4B5563` / `#6B7280` with `#E5E7EB` hairlines; Dark `#ECECEC` / `#B4B4B4` / `#8A8A8A` with `#2E2E2E` hairlines.
- **Accents:** Sage `--accent` (`#3F6A52` light / `#689F7F` dark) for active timers, progress meters, toggles, and focus rings; `--danger` (`#B91C1C` / `#F87171`); `--amber` (`#92400E` / `#F59E0B`).
- **Curated 8-Swatch Roadmap Palette:** Cobalt `#3D6FB3`, Teal `#2E8B84`, Violet `#7A5BB0`, Terracotta `#B8613B`, Moss `#4A7C59`, Berry `#A85475`, Ochre `#8C6D2E`, Slate `#526A82` — always paired with text labels.
- **Activity Heatmap Ramp:** 5-step sage ramp (`--heat-0` through `--heat-4`).

## Typography

Bundled `@fontsource/inter` and `@fontsource/dm-serif-display` (`ui/src/main.tsx`).
- **Today Greeting Only (`DM Serif Display`):** `2.25rem`, regular weight.
- **Page Titles, UI & Timers (`Inter`):** `1.375rem` semibold titles, `0.875rem` body, `0.75rem` uppercase kickers, `clamp(3.75rem, 3rem + 2.2vw, 4.75rem)` timer digits with `tabular-nums`.

## Layout

- **App Shell:** `224px` (`14rem`) sticky contrasting sidebar with scrollable pinned roadmaps and theme/streak footer, paired with a fluid main workspace (`max-width: 1320px`). Collapses to a compact top bar below `768px`.
- **Today:** Asymmetric 2-column layout (`minmax(0, 1fr) 320px` on desktop) with Timer card + This Week bar card on the left, and Next Up rail on the right.
- **Timetable:** 7-column hairline card grid + bottom inspector panel (`#tt-inspector`) + collapsible routine/task/`.ics` drawers.
- **Analytics:** 4-column KPI strip, 2-column goal progress cards, full-width 12-column heatmap card, and bordered roadmap table.

## Elevation & Depth

- **Zero drop shadows (`box-shadow: none`).** Contrast between `--sidebar-bg` and `--canvas-bg`, `1px` hairline borders, and `--surface-subtle` create all depth.

## Shapes

- **Cards, Buttons, Inputs, Grid Frames:** `6px` (`--radius-md`).
- **Checkboxes, Badges, Swatch Dots:** `4px` (`--radius-sm`).
- **Progress Bars & Pill Toggles:** `9999px` (`--radius-full`).
- **Command Palette Dialog:** `8px` (`--radius-lg`).

## Components

- **All interactive controls enforce a `44px` minimum hit target** (`.sn-btn`, `.sn-input`, `.sn-chk`, `.sn-chk-btn`, `.sn-nav-link`, `.sn-mode-tab`).
- **Single custom checkboxes (`.sn-chk` / `.sn-chk-btn`)** with visually hidden focusable `<input>` inside a `44×44` wrapper and `17×17` `4px`-rounded visual box.
- **Pill switches (`.sn-pill-toggle`)** inside `44px` labelled rows in Settings.

## Do's and Don'ts

- **Do:** Keep `44px` hit targets on every clickable control, pair every color swatch with text, and use `tabular-nums` on all numeric data.
- **Do:** Guard destructive actions (`Reset`, `Discard`, `Delete`, `Backup Import`) with two-step confirmation or `Undo`.
- **Don't:** Add drop shadows, external CDN scripts, or hardcoded hex colors in TSX components.
