//! Stats formatting and display streak helpers ported from `legacy/src/lib/stats-engine.ts`.

use chrono::NaiveDate;

/// Formats total minutes as `"Xm"` under one hour, otherwise `"Xh Ym"`.
pub fn format_duration(minutes: u64) -> String {
    let hrs = minutes / 60;
    let mins = minutes % 60;
    if hrs == 0 {
        format!("{mins}m")
    } else {
        format!("{hrs}h {mins}m")
    }
}

/// Computes the real-time display streak for `today` given the latest logged
/// session date, the streak length as of that date, remaining freezes in the
/// current month, and whether auto-freeze consumption is enabled.
pub fn display_streak_for_gap(
    last_session_date: Option<NaiveDate>,
    stored_streak: u32,
    today: NaiveDate,
    remaining_freezes: u32,
    auto_consume_freeze: bool,
) -> u32 {
    let Some(last_date) = last_session_date else {
        return 0;
    };

    let diff_days = (today - last_date).num_days();
    if diff_days <= 1 {
        return stored_streak;
    }
    if diff_days <= 4 && auto_consume_freeze {
        let freezes_needed = (diff_days - 1) as u32;
        if remaining_freezes >= freezes_needed {
            return stored_streak;
        }
    }
    0
}
