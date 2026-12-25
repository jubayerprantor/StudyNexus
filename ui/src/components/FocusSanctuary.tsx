import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { RoadmapSummary, SettingsRecord, TimerSyncPayload } from "../types";
import { formatClock } from "../utils/format";
import { PERSONAL_SESSION_TITLE } from "../utils/sessions";
import { ContrastThemeIcon } from "./Icons";

interface FocusSanctuaryProps {
  open: boolean;
  keepAwakeFullscreen?: boolean;
  timer: TimerSyncPayload | null;
  settings: SettingsRecord | null;
  activeRoadmap?: RoadmapSummary;
  displaySecs: number;
  onStartTimer: () => void;
  onPauseTimer: () => void;
  onStopTimer: () => void;
  onAddTime: (minutes: number) => void;
  onSkipBreak: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onExitFullscreen: () => void;
}

export function FocusSanctuary({
  open,
  keepAwakeFullscreen = true,
  timer,
  settings,
  activeRoadmap,
  displaySecs,
  onStartTimer,
  onPauseTimer,
  onStopTimer,
  onAddTime,
  onSkipBreak,
  theme,
  onToggleTheme,
  onExitFullscreen,
}: FocusSanctuaryProps) {
  const [phaseBanner, setPhaseBanner] = useState<{ title: string; body: string } | null>(null);
  const [strictPrompt, setStrictPrompt] = useState<"stop" | "exit" | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const isStrictActive = Boolean(settings?.strictFocus && timer && timer.phase !== "idle");

  const handleRequestExit = useCallback(() => {
    if (isStrictActive) {
      setStrictPrompt("exit");
    } else {
      onExitFullscreen();
    }
  }, [isStrictActive, onExitFullscreen]);

  const handleRequestStop = useCallback(() => {
    if (isStrictActive) {
      setStrictPrompt("stop");
    } else {
      onStopTimer();
    }
  }, [isStrictActive, onStopTimer]);

  useEffect(() => {
    if (!open) {
      setStrictPrompt(null);
      setPhaseBanner(null);
      prevFocusRef.current?.focus();
      prevFocusRef.current = null;
      return;
    }
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      const first = containerRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      first?.focus();
    }, 0);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  // Separate from the effect above: this one reruns on every tick and must not move focus.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (strictPrompt) {
          setStrictPrompt(null);
        } else {
          handleRequestExit();
        }
        return;
      }
      if (e.key === "Tab" && containerRef.current) {
        const focusables = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, strictPrompt, handleRequestExit]);

  // Keep display awake only while fullscreen focus is open, enabled, and timer is running.
  useEffect(() => {
    const shouldAwake = Boolean(open && keepAwakeFullscreen && timer?.isRunning);
    void api.setDisplayAwake(shouldAwake).catch(() => {});
    return () => {
      if (shouldAwake) {
        void api.setDisplayAwake(false).catch(() => {});
      }
    };
  }, [open, keepAwakeFullscreen, timer?.isRunning]);

  // Subtle in-app transition banner on Focus <-> Break boundaries.
  useEffect(() => {
    if (!open) return;
    let active = true;
    let dismissId: number | undefined;
    let unlisten: (() => void) | undefined;
    void api
      .onPhaseTransition((payload) => {
        if (!active) return;
        setPhaseBanner({ title: payload.title, body: payload.body });
        if (dismissId !== undefined) window.clearTimeout(dismissId);
        dismissId = window.setTimeout(() => {
          if (active) setPhaseBanner(null);
        }, 6000);
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (dismissId !== undefined) window.clearTimeout(dismissId);
      unlisten?.();
    };
  }, [open]);

  if (!open) return null;

  const incrementMins = settings?.timerIncrementMins ?? 10;
  const focusMins = settings?.focusDurationMins ?? 25;
  const breakMins = settings?.breakDurationMins ?? 5;

  const modeLabel =
    timer?.mode === "pomodoro"
      ? timer.phase === "break"
        ? "Pomodoro · Break"
        : "Pomodoro · Focus"
      : timer?.mode === "continuous"
        ? "Continuous"
        : "Focus Session";

  return (
    <div
      ref={containerRef}
      className="sn-sanctuary"
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen focus timer"
    >
      <header className="sn-sanctuary-bar">
        <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--muted)]">
          {timer?.isRunning && <span className="sn-live-dot" aria-hidden="true" />}
          <span>{modeLabel}</span>
          {timer?.mode === "pomodoro" && (
            <>
              <span className="opacity-40" aria-hidden="true">
                ·
              </span>
              <span>
                {focusMins}m / {breakMins}m
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="sn-btn"
            onClick={onToggleTheme}
            title={theme === "dark" ? "Switch to Light mode" : "Switch to Dark mode"}
            aria-label={theme === "dark" ? "Switch to Light mode" : "Switch to Dark mode"}
          >
            <ContrastThemeIcon size={14} />
          </button>
          <button
            type="button"
            className="sn-btn"
            onClick={handleRequestExit}
            title="Exit fullscreen (Esc)"
          >
            Exit fullscreen
          </button>
        </div>
      </header>

      {phaseBanner && (
        <div
          role="status"
          className="mx-auto mt-2 inline-flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--ink)]"
        >
          <span className="sn-live-dot" aria-hidden="true" />
          <span>
            <strong>{phaseBanner.title}:</strong> {phaseBanner.body}
          </span>
          <button
            type="button"
            className="sn-btn-quiet"
            onClick={() => setPhaseBanner(null)}
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>
      )}

      <div className="sn-sanctuary-center">
        {activeRoadmap && (
          <div className="mb-3 inline-flex items-center gap-2 text-xs text-[var(--muted)]">
            <span
              className="sn-swatch-dot"
              style={{ backgroundColor: activeRoadmap.color }}
              aria-hidden="true"
            />
            <span>{activeRoadmap.name}</span>
          </div>
        )}

        <h2 className="text-xl font-semibold tracking-tight text-[var(--ink)]">
          {timer?.title || PERSONAL_SESSION_TITLE}
        </h2>

        <div
          className="sn-sanctuary-digits tabular"
          data-running={timer?.isRunning ? "true" : "false"}
        >
          {formatClock(displaySecs)}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          {timer?.isRunning ? (
            <button
              type="button"
              className="sn-btn sn-btn-running"
              onClick={onPauseTimer}
            >
              Pause
            </button>
          ) : (
            <button
              type="button"
              className="sn-btn sn-btn-primary"
              onClick={onStartTimer}
            >
              {timer?.phase === "idle" ? "Start session" : "Resume"}
            </button>
          )}

          {timer && timer.phase !== "idle" && (
            <button type="button" className="sn-btn" onClick={handleRequestStop}>
              Stop &amp; Log
            </button>
          )}

          {timer?.mode === "pomodoro" && timer.phase === "break" && (
            <button type="button" className="sn-btn" onClick={onSkipBreak}>
              Skip break
            </button>
          )}

          {timer?.mode !== "continuous" && (
            <button
              type="button"
              className="sn-btn tabular"
              disabled={!timer}
              onClick={() => onAddTime(incrementMins)}
            >
              +{incrementMins} min
            </button>
          )}
        </div>

        {strictPrompt && (
          <div
            role="alertdialog"
            aria-label="Confirm strict focus action"
            className="mt-5 inline-flex flex-wrap items-center justify-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 text-xs"
          >
            <span className="text-[var(--ink)]">
              {strictPrompt === "stop"
                ? "Strict Focus active: end and log this session early?"
                : "Strict Focus active: exit fullscreen focus mode?"}
            </span>
            <button
              type="button"
              className="sn-btn sn-btn-danger"
              onClick={() => {
                const action = strictPrompt;
                setStrictPrompt(null);
                if (action === "stop") {
                  onStopTimer();
                } else {
                  onExitFullscreen();
                }
              }}
            >
              {strictPrompt === "stop" ? "Confirm Stop & Log" : "Confirm Exit"}
            </button>
            <button
              type="button"
              className="sn-btn"
              onClick={() => setStrictPrompt(null)}
            >
              Stay in Focus
            </button>
          </div>
        )}

        <p className="mt-6 font-mono text-[11px] text-[var(--muted)] tabular">
          {settings?.strictFocus
            ? `Strict focus active · Leaving this window logs an interruption (${timer?.interruptions ?? 0} recorded)`
            : "Press Esc to exit fullscreen without stopping the timer."}
        </p>
      </div>
    </div>
  );
}
