//! Deterministic timer state machine ported from `legacy/src/lib/TimerContext.tsx`
//! and `legacy/src/hooks/useTimerEngine.ts`.
//!
//! All state transitions accept a monotonic millisecond timestamp (`now_ms`) so
//! tests and the Rust timer service never drift or depend on wall-clock jumps.

use serde::{Deserialize, Serialize};

/// Minimum elapsed focus seconds required to log a study session.
pub const MIN_LOGGABLE_SECS: u64 = 60;

/// Supported timer modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TimerMode {
    Focus,
    Pomodoro,
    Continuous,
}

/// Active phase of the timer state machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TimerPhase {
    Idle,
    Focus,
    Break,
}

/// Timer configuration parameters derived from user or roadmap settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimerConfig {
    pub mode: TimerMode,
    pub focus_duration_secs: u64,
    pub break_duration_secs: u64,
    pub auto_start_pomodoro: bool,
}

impl Default for TimerConfig {
    fn default() -> Self {
        Self {
            mode: TimerMode::Focus,
            focus_duration_secs: 25 * 60,
            break_duration_secs: 5 * 60,
            auto_start_pomodoro: false,
        }
    }
}

/// Session payload emitted when a focus or continuous study session finishes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CompletedSession {
    pub mode: TimerMode,
    pub duration_minutes: u32,
    pub elapsed_secs: u64,
    pub interruptions: u32,
    pub title: String,
    pub roadmap_id: Option<String>,
    pub topic_id: Option<String>,
}

/// Domain events produced by advancing or stopping the timer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TimerEvent {
    PhaseChanged {
        from: TimerPhase,
        to: TimerPhase,
        auto_started: bool,
    },
    SessionCompleted(CompletedSession),
    SessionDiscarded {
        elapsed_secs: u64,
    },
}

/// Read-only snapshot rendered by the UI or persisted to a crash checkpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimerSnapshot {
    pub mode: TimerMode,
    pub phase: TimerPhase,
    pub is_running: bool,
    pub display_secs: u64,
    pub phase_elapsed_secs: u64,
    pub accumulated_focus_secs: u64,
    pub interruptions: u32,
    pub title: String,
    pub roadmap_id: Option<String>,
    pub topic_id: Option<String>,
}

/// Converts elapsed focus seconds into logged minutes, discarding sessions under 60 seconds.
///
/// Matches `legacy/src/lib/TimerContext.tsx`: `seconds < 60 => None`, otherwise
/// `max(1, round(seconds / 60))`.
pub fn session_duration_minutes(elapsed_secs: u64) -> Option<u32> {
    if elapsed_secs < MIN_LOGGABLE_SECS {
        return None;
    }
    let rounded = (elapsed_secs + 30) / 60;
    Some(rounded.max(1) as u32)
}

/// Pure monotonic timer state machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimerState {
    pub config: TimerConfig,
    pub phase: TimerPhase,
    pub is_running: bool,
    pub phase_target_secs: u64,
    pub phase_elapsed_ms: u64,
    pub session_focus_ms: u64,
    pub last_started_ms: Option<u64>,
    pub interruptions: u32,
    pub title: String,
    pub roadmap_id: Option<String>,
    pub topic_id: Option<String>,
    /// The usual focus and break lengths while `config` holds different ones for this session
    /// only. [`TimerState::reset`] puts them back.
    #[serde(default)]
    pub usual_durations: Option<(u64, u64)>,
}

impl TimerState {
    /// Creates a new idle timer state from `config`.
    pub fn new(config: TimerConfig) -> Self {
        Self {
            phase_target_secs: config.focus_duration_secs,
            config,
            phase: TimerPhase::Idle,
            is_running: false,
            phase_elapsed_ms: 0,
            session_focus_ms: 0,
            last_started_ms: None,
            interruptions: 0,
            title: "Personal study session".to_string(),
            roadmap_id: None,
            topic_id: None,
            usual_durations: None,
        }
    }

    /// Changes the lengths for the next session only (no-op once a session has started).
    pub fn set_session_durations(&mut self, focus_secs: u64, break_secs: u64) -> bool {
        if self.phase != TimerPhase::Idle || self.config.mode == TimerMode::Continuous {
            return false;
        }
        let usual = self.usual_durations.unwrap_or((
            self.config.focus_duration_secs,
            self.config.break_duration_secs,
        ));
        self.usual_durations = (usual != (focus_secs, break_secs)).then_some(usual);
        self.config.focus_duration_secs = focus_secs;
        self.config.break_duration_secs = break_secs;
        self.phase_target_secs = focus_secs;
        true
    }

    /// Applies new usual lengths. Lengths set for one session stay while it runs, or while it
    /// waits to start if the usual ones are the same as before.
    pub fn set_usual_durations(&mut self, focus_secs: u64, break_secs: u64) {
        let idle = self.phase == TimerPhase::Idle;
        if let Some(usual) = &mut self.usual_durations {
            if !idle || *usual == (focus_secs, break_secs) {
                *usual = (focus_secs, break_secs);
                return;
            }
            self.usual_durations = None;
        }
        let focus_changed = self.config.focus_duration_secs != focus_secs;
        self.config.focus_duration_secs = focus_secs;
        self.config.break_duration_secs = break_secs;
        if idle && focus_changed {
            self.phase_target_secs = focus_secs;
        }
    }

    /// Starts or resumes the timer at monotonic instant `now_ms`.
    pub fn start(&mut self, now_ms: u64) {
        if self.is_running {
            return;
        }
        if self.phase == TimerPhase::Idle {
            self.phase = TimerPhase::Focus;
            if self.phase_target_secs == 0 {
                self.phase_target_secs = self.config.focus_duration_secs;
            }
            self.phase_elapsed_ms = 0;
            self.session_focus_ms = 0;
            self.interruptions = 0;
        }
        self.is_running = true;
        self.last_started_ms = Some(now_ms);
    }

    /// Pauses a running timer at `now_ms`, advancing elapsed time and recording an interruption
    /// during Focus phases (never penalizing Pomodoro breaks).
    pub fn pause(&mut self, now_ms: u64) -> Vec<TimerEvent> {
        let events = self.advance_to(now_ms);
        if self.is_running {
            if self.phase == TimerPhase::Focus {
                self.interruptions += 1;
            }
            self.is_running = false;
            self.last_started_ms = None;
        }
        events
    }

    /// Increments the interruption counter directly during a running Focus phase.
    pub fn record_interruption(&mut self) {
        if self.is_running && self.phase == TimerPhase::Focus {
            self.interruptions += 1;
        }
    }

    /// Adds `minutes` to the current countdown target (ignored in continuous mode; capped at 8 hours).
    pub fn add_time(&mut self, minutes: u64, now_ms: u64) -> Vec<TimerEvent> {
        let events = self.advance_to(now_ms);
        if self.config.mode != TimerMode::Continuous {
            self.phase_target_secs = self
                .phase_target_secs
                .saturating_add(minutes.saturating_mul(60))
                .min(8 * 3600);
        }
        events
    }

    /// Skips an active or paused Pomodoro break and immediately starts the next Focus phase.
    pub fn skip_break(&mut self, now_ms: u64) -> Vec<TimerEvent> {
        let was_break = self.phase == TimerPhase::Break;
        let mut events = self.advance_to(now_ms);
        if self.config.mode == TimerMode::Pomodoro && self.phase == TimerPhase::Break {
            self.phase = TimerPhase::Focus;
            self.phase_target_secs = self.config.focus_duration_secs;
            self.phase_elapsed_ms = 0;
            self.is_running = true;
            self.last_started_ms = Some(now_ms);
            events.push(TimerEvent::PhaseChanged {
                from: TimerPhase::Break,
                to: TimerPhase::Focus,
                auto_started: true,
            });
        } else if was_break
            && self.config.mode == TimerMode::Pomodoro
            && self.phase == TimerPhase::Focus
            && !self.is_running
        {
            // Break expired just as skip_break was called with auto_start_pomodoro = false.
            self.is_running = true;
            self.last_started_ms = Some(now_ms);
        }
        events
    }

    /// Switches timer mode while preserving idle state (no-op if currently running).
    pub fn set_mode(&mut self, mode: TimerMode) -> bool {
        if self.is_running {
            return false;
        }
        self.config.mode = mode;
        self.reset();
        true
    }

    /// Resets the timer back to idle without logging a session.
    pub fn reset(&mut self) {
        if let Some((focus_secs, break_secs)) = self.usual_durations.take() {
            self.config.focus_duration_secs = focus_secs;
            self.config.break_duration_secs = break_secs;
        }
        self.phase = TimerPhase::Idle;
        self.is_running = false;
        self.phase_target_secs = self.config.focus_duration_secs;
        self.phase_elapsed_ms = 0;
        self.session_focus_ms = 0;
        self.last_started_ms = None;
        self.interruptions = 0;
    }

    /// Advances the timer to `now_ms`, emitting any phase transitions or completions.
    pub fn advance_to(&mut self, now_ms: u64) -> Vec<TimerEvent> {
        let mut events = Vec::new();
        let Some(mut cursor_ms) = self.last_started_ms else {
            return events;
        };
        if !self.is_running || now_ms <= cursor_ms {
            return events;
        }

        if self.config.mode == TimerMode::Continuous {
            self.phase_elapsed_ms = self.phase_elapsed_ms.saturating_add(now_ms - cursor_ms);
            self.last_started_ms = Some(now_ms);
            return events;
        }

        while self.is_running {
            let target_ms = self.phase_target_secs.saturating_mul(1000);
            if target_ms == 0 {
                self.is_running = false;
                self.last_started_ms = None;
                break;
            }
            let remaining_ms = target_ms.saturating_sub(self.phase_elapsed_ms);
            let delta_ms = now_ms.saturating_sub(cursor_ms);

            if delta_ms < remaining_ms {
                self.phase_elapsed_ms = self.phase_elapsed_ms.saturating_add(delta_ms);
                self.last_started_ms = Some(now_ms);
                break;
            }

            cursor_ms = cursor_ms.saturating_add(remaining_ms);
            match (self.config.mode, self.phase) {
                (TimerMode::Focus, TimerPhase::Focus) => {
                    let total_focus_ms = self.session_focus_ms.saturating_add(target_ms);
                    events.push(self.build_completion_event(total_focus_ms));
                    self.reset();
                    break;
                }
                (TimerMode::Pomodoro, TimerPhase::Focus) => {
                    self.session_focus_ms = self.session_focus_ms.saturating_add(target_ms);
                    self.phase = TimerPhase::Break;
                    self.phase_target_secs = self.config.break_duration_secs;
                    self.phase_elapsed_ms = 0;
                    self.is_running = true;
                    self.last_started_ms = Some(cursor_ms);
                    events.push(TimerEvent::PhaseChanged {
                        from: TimerPhase::Focus,
                        to: TimerPhase::Break,
                        auto_started: true,
                    });
                }
                (TimerMode::Pomodoro, TimerPhase::Break) => {
                    self.phase = TimerPhase::Focus;
                    self.phase_target_secs = self.config.focus_duration_secs;
                    self.phase_elapsed_ms = 0;
                    self.is_running = self.config.auto_start_pomodoro;
                    self.last_started_ms = if self.is_running {
                        Some(cursor_ms)
                    } else {
                        None
                    };
                    events.push(TimerEvent::PhaseChanged {
                        from: TimerPhase::Break,
                        to: TimerPhase::Focus,
                        auto_started: self.config.auto_start_pomodoro,
                    });
                }
                _ => {
                    self.is_running = false;
                    self.last_started_ms = None;
                    break;
                }
            }
        }

        events
    }

    /// Stops the active session at `now_ms`, logging accumulated focus time (>= 60s) and returning to idle.
    pub fn stop(&mut self, now_ms: u64) -> Vec<TimerEvent> {
        let mut events = self.advance_to(now_ms);
        if self.phase == TimerPhase::Idle {
            return events;
        }

        let total_focus_ms =
            if self.phase == TimerPhase::Focus || self.config.mode == TimerMode::Continuous {
                self.session_focus_ms.saturating_add(self.phase_elapsed_ms)
            } else {
                self.session_focus_ms
            };

        events.push(self.build_completion_event(total_focus_ms));
        self.reset();
        events
    }

    /// Completes the focus time so far as its own session and keeps the timer going, so that a
    /// change of topic does not hand the earlier time to the new one. The countdown is unchanged.
    /// Under [`MIN_LOGGABLE_SECS`] nothing happens and the time stays with the current session.
    pub fn split_session(&mut self, now_ms: u64) -> Vec<TimerEvent> {
        let mut events = self.advance_to(now_ms);
        if self.phase == TimerPhase::Idle {
            return events;
        }
        let phase_focus_ms = if self.phase == TimerPhase::Focus {
            self.phase_elapsed_ms
        } else {
            0
        };
        let total_focus_ms = self.session_focus_ms.saturating_add(phase_focus_ms);
        if total_focus_ms / 1000 < MIN_LOGGABLE_SECS {
            return events;
        }
        events.push(self.build_completion_event(total_focus_ms));
        self.session_focus_ms = 0;
        self.interruptions = 0;
        if self.phase == TimerPhase::Focus {
            // Take off whole seconds, because the target has no smaller unit.
            let elapsed_secs = self.phase_elapsed_ms / 1000;
            self.phase_target_secs = self.phase_target_secs.saturating_sub(elapsed_secs).max(1);
            self.phase_elapsed_ms %= 1000;
        }
        events
    }

    /// Returns a display snapshot evaluated at `now_ms` without mutating `self`.
    pub fn snapshot_at(&self, now_ms: u64) -> TimerSnapshot {
        let mut preview = self.clone();
        let _ = preview.advance_to(now_ms);

        let phase_elapsed_secs = preview.phase_elapsed_ms / 1000;
        let display_secs = match preview.config.mode {
            TimerMode::Continuous => {
                if preview.phase == TimerPhase::Idle {
                    0
                } else {
                    phase_elapsed_secs
                }
            }
            TimerMode::Focus | TimerMode::Pomodoro => {
                preview.phase_target_secs.saturating_sub(phase_elapsed_secs)
            }
        };

        let accumulated_focus_secs =
            if preview.phase == TimerPhase::Focus || preview.config.mode == TimerMode::Continuous {
                (preview.session_focus_ms + preview.phase_elapsed_ms) / 1000
            } else {
                preview.session_focus_ms / 1000
            };

        TimerSnapshot {
            mode: preview.config.mode,
            phase: preview.phase,
            is_running: preview.is_running,
            display_secs,
            phase_elapsed_secs,
            accumulated_focus_secs,
            interruptions: preview.interruptions,
            title: preview.title,
            roadmap_id: preview.roadmap_id,
            topic_id: preview.topic_id,
        }
    }

    fn build_completion_event(&self, total_focus_ms: u64) -> TimerEvent {
        let elapsed_secs = total_focus_ms / 1000;
        match session_duration_minutes(elapsed_secs) {
            Some(duration_minutes) => TimerEvent::SessionCompleted(CompletedSession {
                mode: self.config.mode,
                duration_minutes,
                elapsed_secs,
                interruptions: self.interruptions,
                title: self.title.clone(),
                roadmap_id: self.roadmap_id.clone(),
                topic_id: self.topic_id.clone(),
            }),
            None => TimerEvent::SessionDiscarded { elapsed_secs },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_session_logs_the_time_so_far_and_keeps_the_countdown() {
        let mut timer = TimerState::new(TimerConfig::default());
        timer.title = "BFS".into();
        timer.start(0);
        assert!(timer.split_session(59_000).is_empty());

        let events = timer.split_session(10 * 60_000 + 400);
        assert!(matches!(
            events.as_slice(),
            [TimerEvent::SessionCompleted(done)] if done.duration_minutes == 10 && done.title == "BFS"
        ));
        assert!(timer.is_running);
        assert_eq!(timer.snapshot_at(10 * 60_000 + 400).display_secs, 15 * 60);

        let events = timer.stop(25 * 60_000);
        assert!(matches!(
            events.as_slice(),
            [TimerEvent::SessionCompleted(done)] if done.duration_minutes == 15
        ));
    }

    #[test]
    fn split_session_during_a_break_keeps_the_break() {
        let mut timer = TimerState::new(TimerConfig {
            mode: TimerMode::Pomodoro,
            ..Default::default()
        });
        timer.start(0);
        let events = timer.split_session(27 * 60_000);
        assert!(matches!(
            events.last(),
            Some(TimerEvent::SessionCompleted(done)) if done.duration_minutes == 25
        ));
        assert_eq!(timer.phase, TimerPhase::Break);
        assert_eq!(timer.snapshot_at(27 * 60_000).display_secs, 3 * 60);
        assert_eq!(
            timer.stop(28 * 60_000),
            [TimerEvent::SessionDiscarded { elapsed_secs: 0 }]
        );
    }
}
