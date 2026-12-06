//! Streak, freeze allowance, and derived study stats ported from `legacy/src/lib/streak.ts`.
//!
//! Totals, current streak, and longest streak are derived purely from session
//! rows and freeze-consumption events rather than mutable counter columns.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Datelike, NaiveDate, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::stats::display_streak_for_gap;

/// Number of streak freezes granted at the start of every calendar month.
pub const MONTHLY_FREEZE_ALLOWANCE: u32 = 3;

/// Errors returned by timezone parsing or streak derivation.
#[derive(Debug, Error)]
pub enum StreakError {
    #[error("invalid IANA timezone '{0}'")]
    InvalidTimezone(String),
}

/// Minimal session projection needed to derive totals and streaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionDayRecord {
    pub local_date: NaiveDate,
    pub duration_minutes: u32,
}

/// Recorded freeze consumption bridging a multi-day gap on `used_for_date`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FreezeEventRecord {
    pub used_for_date: NaiveDate,
    pub freezes_used: u32,
}

/// All derived user study statistics computed from sessions and freeze events.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DerivedStats {
    /// Total logged study minutes across all sessions.
    pub total_minutes: u64,
    /// Streak value as of the most recent logged session date (0 if no sessions).
    pub active_streak: u32,
    /// Real-time streak adjusted for inactivity up to `today` (0 if broken).
    pub display_streak: u32,
    /// Highest streak achieved across the replayed history.
    pub longest_streak: u32,
    /// Freezes remaining in `today`'s calendar month.
    pub freezes_remaining_in_month: u32,
    /// Date of the latest logged session, if any.
    pub last_session_date: Option<NaiveDate>,
}

/// Parses an IANA timezone name (such as `"America/Chicago"` or `"UTC"`).
pub fn parse_timezone(tz: &str) -> Result<Tz, StreakError> {
    tz.trim()
        .parse::<Tz>()
        .map_err(|_| StreakError::InvalidTimezone(tz.to_string()))
}

/// Resolves a UTC timestamp into a calendar `YYYY-MM-DD` date in `tz`.
pub fn local_date_in_tz(utc_dt: DateTime<Utc>, tz: Tz) -> NaiveDate {
    utc_dt.with_timezone(&tz).date_naive()
}

/// Computes freezes still available during `target_date`'s calendar month.
pub fn remaining_freezes_in_month(
    freeze_events: &[FreezeEventRecord],
    target_date: NaiveDate,
) -> u32 {
    let used: u32 = freeze_events
        .iter()
        .filter(|e| e.used_for_date.year() == target_date.year() && e.used_for_date.month() == target_date.month())
        .map(|e| e.freezes_used)
        .sum();
    MONTHLY_FREEZE_ALLOWANCE.saturating_sub(used)
}

/// Determines whether logging a session on `new_session_date` should record a
/// `FreezeEventRecord` to bridge a 2–4 day gap from `last_session_date`.
///
/// Mirrors `legacy/src/lib/streak.ts`:
/// - Gap 0 or 1: no freeze needed.
/// - Gap 2..=4 with `auto_consume_freeze` ON: consumes `gap - 1` freezes if
///   enough remain in `new_session_date`'s calendar month.
/// - Otherwise: returns `None` (streak resets to 1 on `new_session_date`).
pub fn plan_freeze_for_new_session(
    last_session_date: Option<NaiveDate>,
    existing_freezes: &[FreezeEventRecord],
    new_session_date: NaiveDate,
    auto_consume_freeze: bool,
) -> Option<FreezeEventRecord> {
    let last_date = last_session_date?;
    if !auto_consume_freeze {
        return None;
    }

    let diff_days = (new_session_date - last_date).num_days();
    if !(2..=4).contains(&diff_days) {
        return None;
    }

    let needed = (diff_days - 1) as u32;
    let remaining = remaining_freezes_in_month(existing_freezes, new_session_date);
    if remaining >= needed {
        Some(FreezeEventRecord {
            used_for_date: new_session_date,
            freezes_used: needed,
        })
    } else {
        None
    }
}

/// Derives total minutes, active streak, display streak, longest streak, and
/// remaining monthly freezes purely from session records and freeze events.
pub fn derive_stats(
    sessions: &[SessionDayRecord],
    freeze_events: &[FreezeEventRecord],
    today: NaiveDate,
    auto_consume_freeze: bool,
) -> DerivedStats {
    let total_minutes: u64 = sessions.iter().map(|s| u64::from(s.duration_minutes)).sum();
    let freezes_remaining_in_month = remaining_freezes_in_month(freeze_events, today);

    let unique_dates: BTreeSet<NaiveDate> = sessions.iter().map(|s| s.local_date).collect();
    if unique_dates.is_empty() {
        return DerivedStats {
            total_minutes,
            active_streak: 0,
            display_streak: 0,
            longest_streak: 0,
            freezes_remaining_in_month,
            last_session_date: None,
        };
    }

    let mut freeze_by_date: BTreeMap<NaiveDate, u32> = BTreeMap::new();
    for ev in freeze_events {
        *freeze_by_date.entry(ev.used_for_date).or_insert(0) += ev.freezes_used;
    }

    let mut current_streak: u32 = 0;
    let mut longest_streak: u32 = 0;
    let mut prev_date: Option<NaiveDate> = None;

    for date in unique_dates {
        current_streak = match prev_date {
            None => 1,
            Some(prev) => {
                let diff = (date - prev).num_days();
                if diff == 1 {
                    current_streak + 1
                } else if (2..=4).contains(&diff) {
                    let needed = (diff - 1) as u32;
                    let available = freeze_by_date.get(&date).copied().unwrap_or(0);
                    if available >= needed {
                        current_streak + 1
                    } else {
                        1
                    }
                } else {
                    1
                }
            }
        };
        longest_streak = longest_streak.max(current_streak);
        prev_date = Some(date);
    }

    let display_streak = display_streak_for_gap(
        prev_date,
        current_streak,
        today,
        freezes_remaining_in_month,
        auto_consume_freeze,
    );

    DerivedStats {
        total_minutes,
        active_streak: current_streak,
        display_streak,
        longest_streak,
        freezes_remaining_in_month,
        last_session_date: prev_date,
    }
}
