//! Streak, freeze allowance, and derived study stats ported from `legacy/src/lib/streak.ts`.
//!
//! Totals, current streak, and longest streak are derived purely from session
//! rows and freeze-consumption events rather than mutable counter columns.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::stats::display_streak_for_gap;

/// Number of streak freezes granted at the start of every calendar month (legacy).
pub const MONTHLY_FREEZE_ALLOWANCE: u32 = 3;

/// Minimum allowed daily qualifying threshold in minutes.
pub const MIN_DAILY_MINUTES_FLOOR: u32 = 10;

/// Streak difficulty mode controlling freeze earning, gap bridging, and rest days.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StreakMode {
    Standard,
    Strict,
    Flexible,
}

impl StreakMode {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "standard" => Some(Self::Standard),
            "strict" => Some(Self::Strict),
            "flexible" => Some(Self::Flexible),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::Strict => "strict",
            Self::Flexible => "flexible",
        }
    }

    pub fn max_freezes(self) -> u32 {
        match self {
            Self::Standard => 3,
            Self::Strict => 0,
            Self::Flexible => 1,
        }
    }

    pub fn max_bridge_days(self) -> u32 {
        match self {
            Self::Standard => 2,
            Self::Strict => 0,
            Self::Flexible => 1,
        }
    }

    pub fn max_rest_days(self) -> usize {
        match self {
            Self::Standard => 1,
            Self::Strict => 0,
            Self::Flexible => 2,
        }
    }

    /// Lower rank = looser rules; higher rank = stricter rules.
    pub fn strictness_rank(self) -> u8 {
        match self {
            Self::Flexible => 0,
            Self::Standard => 1,
            Self::Strict => 2,
        }
    }
}

/// Historical streak policy snapshot active from `effective_from` onward.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreakPolicyEntry {
    pub effective_from: NaiveDate,
    pub streak_mode: StreakMode,
    pub min_daily_minutes: u32,
    /// Weekday indices `0 = Sun .. 6 = Sat`.
    pub rest_weekdays: Vec<u32>,
}

impl Default for StreakPolicyEntry {
    fn default() -> Self {
        Self {
            effective_from: NaiveDate::from_ymd_opt(1970, 1, 1).unwrap(),
            streak_mode: StreakMode::Standard,
            min_daily_minutes: 15,
            rest_weekdays: Vec::new(),
        }
    }
}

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

/// All derived user study statistics computed from sessions and policy history.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DerivedStats {
    /// Total logged study minutes across all sessions.
    pub total_minutes: u64,
    /// Streak value as of the most recent qualified session date (0 if none).
    pub active_streak: u32,
    /// Real-time streak adjusted for inactivity up to `today` (0 if broken).
    pub display_streak: u32,
    /// Highest streak achieved across the replayed history.
    pub longest_streak: u32,
    /// Mirror of `freezes_banked` (or legacy monthly freezes remaining).
    pub freezes_remaining_in_month: u32,
    /// Date of the latest logged session, if any.
    pub last_session_date: Option<NaiveDate>,
    /// Currently banked earned freezes.
    pub freezes_banked: u32,
    /// Maximum freezes bankable under today's active policy mode.
    pub max_freezes: u32,
    /// Qualified days remaining until the next freeze is earned (0 if at cap or strict).
    pub days_until_next_freeze: u32,
    /// Whether today's logged minutes meet `min_daily_minutes`.
    pub today_qualified: bool,
    /// Minutes logged on `today`.
    pub today_minutes: u32,
    /// Active minimum daily minutes threshold on `today`.
    pub min_daily_minutes: u32,
    /// 30-day consistency percentage (0..=100) across planned non-rest days.
    pub consistency_30d_pct: u32,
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
        .filter(|e| {
            e.used_for_date.year() == target_date.year()
                && e.used_for_date.month() == target_date.month()
        })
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
            freezes_banked: freezes_remaining_in_month,
            max_freezes: MONTHLY_FREEZE_ALLOWANCE,
            days_until_next_freeze: 0,
            today_qualified: false,
            today_minutes: 0,
            min_daily_minutes: 1,
            consistency_30d_pct: 0,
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
        freezes_banked: freezes_remaining_in_month,
        max_freezes: MONTHLY_FREEZE_ALLOWANCE,
        days_until_next_freeze: 0,
        today_qualified: sessions
            .iter()
            .any(|s| s.local_date == today && s.duration_minutes > 0),
        today_minutes: sessions
            .iter()
            .filter(|s| s.local_date == today)
            .map(|s| s.duration_minutes)
            .sum(),
        min_daily_minutes: 1,
        consistency_30d_pct: 0,
    }
}

fn active_policy_for_date<'a>(
    policies: &'a [StreakPolicyEntry],
    default_policy: &'a StreakPolicyEntry,
    date: NaiveDate,
) -> &'a StreakPolicyEntry {
    policies
        .iter()
        .filter(|p| p.effective_from <= date)
        .max_by_key(|p| p.effective_from)
        .unwrap_or(default_policy)
}

/// Deterministic day-by-day replay using `streak_policy_history` and earned freeze banking.
pub fn derive_stats_with_policy(
    sessions: &[SessionDayRecord],
    policies: &[StreakPolicyEntry],
    today: NaiveDate,
) -> DerivedStats {
    let default_policy = StreakPolicyEntry::default();
    let total_minutes: u64 = sessions.iter().map(|s| u64::from(s.duration_minutes)).sum();

    let mut minutes_by_date: BTreeMap<NaiveDate, u32> = BTreeMap::new();
    for s in sessions {
        *minutes_by_date.entry(s.local_date).or_insert(0) += s.duration_minutes;
    }

    let today_policy = active_policy_for_date(policies, &default_policy, today);
    let today_minutes = minutes_by_date.get(&today).copied().unwrap_or(0);
    let today_min_req = today_policy.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR);
    let today_qualified = today_minutes >= today_min_req;
    let last_session_date = minutes_by_date.keys().next_back().copied();

    let first_qualified_date = minutes_by_date
        .iter()
        .find(|(&d, &mins)| {
            let p = active_policy_for_date(policies, &default_policy, d);
            d <= today && mins >= p.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR)
        })
        .map(|(&d, _)| d);

    let Some(start_date) = first_qualified_date else {
        return DerivedStats {
            total_minutes,
            active_streak: 0,
            display_streak: 0,
            longest_streak: 0,
            freezes_remaining_in_month: 0,
            last_session_date,
            freezes_banked: 0,
            max_freezes: today_policy.streak_mode.max_freezes(),
            days_until_next_freeze: if today_policy.streak_mode.max_freezes() > 0 {
                7
            } else {
                0
            },
            today_qualified,
            today_minutes,
            min_daily_minutes: today_min_req,
            consistency_30d_pct: 0,
        };
    };

    let mut current_streak: u32 = 0;
    let mut longest_streak: u32 = 0;
    let mut freezes_banked: u32 = 0;
    let mut freeze_progress: u32 = 0;
    let mut consecutive_missed_non_rest: u32 = 0;

    let mut sorted_policies: Vec<StreakPolicyEntry> = policies.to_vec();
    sorted_policies.sort_by_key(|p| p.effective_from);
    let mut policy_idx: usize = 0;

    let mut day = start_date;
    while day <= today {
        while policy_idx + 1 < sorted_policies.len()
            && sorted_policies[policy_idx + 1].effective_from <= day
        {
            policy_idx += 1;
        }
        let p = if let Some(entry) = sorted_policies.get(policy_idx) {
            if entry.effective_from <= day {
                entry
            } else {
                &default_policy
            }
        } else {
            &default_policy
        };
        let min_req = p.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR);
        let mins = minutes_by_date.get(&day).copied().unwrap_or(0);
        let qualified = mins >= min_req;

        let max_cap = p.streak_mode.max_freezes();
        if max_cap == 0 {
            freezes_banked = 0;
            freeze_progress = 0;
        } else if freezes_banked > max_cap {
            freezes_banked = max_cap;
        }

        if qualified {
            current_streak += 1;
            longest_streak = longest_streak.max(current_streak);
            consecutive_missed_non_rest = 0;
            if max_cap > 0 {
                freeze_progress += 1;
                if freeze_progress >= 7 {
                    freeze_progress = 0;
                    freezes_banked = (freezes_banked + 1).min(max_cap);
                }
            }
        } else if day < today {
            let dow = day.weekday().num_days_from_sunday();
            let is_rest = p.rest_weekdays.contains(&dow);
            if !is_rest {
                consecutive_missed_non_rest += 1;
                if current_streak > 0
                    && consecutive_missed_non_rest <= p.streak_mode.max_bridge_days()
                    && freezes_banked > 0
                {
                    freezes_banked -= 1;
                } else {
                    current_streak = 0;
                    freeze_progress = 0;
                }
            }
        }

        day += Duration::days(1);
    }

    // 30-day consistency across planned non-rest days (from max(start_date, today-29) ..= today).
    let window_start = (today - Duration::days(29)).max(start_date);
    let mut planned_days: u32 = 0;
    let mut qualified_days: u32 = 0;
    let mut d = window_start;
    while d <= today {
        let p = active_policy_for_date(policies, &default_policy, d);
        let dow = d.weekday().num_days_from_sunday();
        let is_rest = p.rest_weekdays.contains(&dow);
        let mins = minutes_by_date.get(&d).copied().unwrap_or(0);
        let qualified = mins >= p.min_daily_minutes.max(MIN_DAILY_MINUTES_FLOOR);
        if !is_rest || qualified {
            planned_days += 1;
            if qualified {
                qualified_days += 1;
            }
        }
        d += Duration::days(1);
    }
    let consistency_30d_pct = if planned_days == 0 {
        0
    } else {
        ((u64::from(qualified_days) * 100) / u64::from(planned_days)).min(100) as u32
    };

    let max_freezes = today_policy.streak_mode.max_freezes();
    let days_until_next_freeze = if max_freezes == 0 || freezes_banked >= max_freezes {
        0
    } else {
        7 - freeze_progress
    };

    DerivedStats {
        total_minutes,
        active_streak: current_streak,
        display_streak: current_streak,
        longest_streak,
        freezes_remaining_in_month: freezes_banked,
        last_session_date,
        freezes_banked,
        max_freezes,
        days_until_next_freeze,
        today_qualified,
        today_minutes,
        min_daily_minutes: today_min_req,
        consistency_30d_pct,
    }
}
