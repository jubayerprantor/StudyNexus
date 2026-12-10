import { useEffect } from "react";
import type { RoadmapSummary, SettingsRecord, TimerSyncPayload } from "../types";

interface FocusSanctuaryProps {
  open: boolean;
  timer: TimerSyncPayload | null;
  settings: SettingsRecord | null;
  activeRoadmap?: RoadmapSummary;
  displaySecs: number;
  onStartTimer: () => void;
  onPauseTimer: () => void;
  onStopTimer: () => void;
  onAddTime: (minutes: number) => void;
  onSkipBreak: () => void;
  onExitFullscreen: () => void;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function FocusSanctuary({
  open,
  timer,
  settings,
  activeRoadmap,
  displaySecs,
  onStartTimer,
  onPauseTimer,
  onStopTimer,
  onAddTime,
  onSkipBreak,
  onExitFullscreen,
}: FocusSanctuaryProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onExitFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onExitFullscreen]);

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

        <button
          type="button"
          className="sn-btn"
          onClick={onExitFullscreen}
          title="Exit fullscreen (Esc)"
        >
          Exit fullscreen
        </button>
      </header>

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
          {timer?.title || "Personal study session"}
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
            <button type="button" className="sn-btn" onClick={onStopTimer}>
              Stop &amp; Log
            </button>
          )}

          {timer?.mode === "pomodoro" && timer.phase === "break" && (
            <button type="button" className="sn-btn" onClick={onSkipBreak}>
              Skip break
            </button>
          )}

          {timer?.mode !== "continuous" && timer?.phase !== "break" && (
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

        <p className="mt-6 font-mono text-[11px] text-[var(--muted)] tabular">
          {settings?.strictFocus
            ? `Strict focus active · Leaving this window logs an interruption (${timer?.interruptions ?? 0} recorded)`
            : "Press Esc to exit fullscreen without stopping the timer."}
        </p>
      </div>
    </div>
  );
}
