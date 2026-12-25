//! Dates of routines that repeat every few days or months.

use chrono::{Datelike, Days, Months, NaiveDate};

/// Largest accepted number of days or months between two dates.
const MAX_EVERY: u32 = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Never,
    Days(u32),
    Months(u32),
}

/// A start date that may repeat.
///
/// Every date is counted from `start`, never from the date before it. So a monthly routine on the
/// 31st falls on 28 February and is back on the 31st in March.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RepeatRule {
    start: NaiveDate,
    step: Step,
    until: Option<NaiveDate>,
}

impl RepeatRule {
    /// A single date.
    pub fn once(start: NaiveDate) -> Self {
        Self {
            start,
            step: Step::Never,
            until: None,
        }
    }

    /// `unit` is `"day"` or `"month"`. Returns `None` for any other unit, a number out of range,
    /// or an end date before the start.
    pub fn every(
        start: NaiveDate,
        unit: &str,
        every: i64,
        until: Option<NaiveDate>,
    ) -> Option<Self> {
        let every = u32::try_from(every)
            .ok()
            .filter(|n| (1..=MAX_EVERY).contains(n))?;
        let step = match unit {
            "day" => Step::Days(every),
            "month" => Step::Months(every),
            _ => return None,
        };
        if until.is_some_and(|end| end < start) {
            return None;
        }
        Some(Self { start, step, until })
    }

    pub fn occurs_on(&self, day: NaiveDate) -> bool {
        self.last_on_or_before(day) == Some(day)
    }

    /// The latest date that is not after `day`.
    pub fn last_on_or_before(&self, day: NaiveDate) -> Option<NaiveDate> {
        let day = self.until.map_or(day, |end| end.min(day));
        self.nth(self.index_at(day)?)
    }

    /// The earliest date that is not before `day`.
    pub fn first_on_or_after(&self, day: NaiveDate) -> Option<NaiveDate> {
        let n = match self.index_at(day) {
            None => 0,
            Some(n) if self.nth(n) == Some(day) => n,
            Some(n) => n + 1,
        };
        self.nth(n)
            .filter(|date| self.until.is_none_or(|end| *date <= end))
    }

    /// The `n`th date after the start, ignoring the end date. Months without the day use their
    /// last day.
    fn nth(&self, n: u32) -> Option<NaiveDate> {
        match self.step {
            Step::Never => (n == 0).then_some(self.start),
            Step::Days(every) => self
                .start
                .checked_add_days(Days::new(u64::from(n) * u64::from(every))),
            Step::Months(every) => self
                .start
                .checked_add_months(Months::new(n.checked_mul(every)?)),
        }
    }

    /// The number of the latest date that is not after `day`, ignoring the end date.
    fn index_at(&self, day: NaiveDate) -> Option<u32> {
        if day < self.start {
            return None;
        }
        match self.step {
            Step::Never => Some(0),
            Step::Days(every) => {
                u32::try_from((day - self.start).num_days() / i64::from(every)).ok()
            }
            Step::Months(every) => {
                let month_no = |d: NaiveDate| i64::from(d.year()) * 12 + i64::from(d.month0());
                let n = u32::try_from((month_no(day) - month_no(self.start)) / i64::from(every))
                    .ok()?;
                // `day` can be earlier in its month than the routine.
                if self.nth(n)? > day {
                    n.checked_sub(1)
                } else {
                    Some(n)
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn rule(start: &str, unit: &str, every: i64, until: Option<&str>) -> RepeatRule {
        RepeatRule::every(d(start), unit, every, until.map(d)).unwrap()
    }

    fn first(rule: RepeatRule, n: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut from = d("2000-01-01");
        while out.len() < n {
            let Some(next) = rule.first_on_or_after(from) else {
                break;
            };
            out.push(next.to_string());
            from = next.succ_opt().unwrap();
        }
        out
    }

    #[test]
    fn every_two_weeks_crosses_the_year() {
        assert_eq!(
            first(rule("2026-12-25", "day", 14, None), 3),
            ["2026-12-25", "2027-01-08", "2027-01-22"]
        );
    }

    #[test]
    fn monthly_on_the_31st_uses_the_last_day_and_returns_to_the_31st() {
        assert_eq!(
            first(rule("2027-12-31", "month", 1, None), 5),
            [
                "2027-12-31",
                "2028-01-31",
                "2028-02-29",
                "2028-03-31",
                "2028-04-30"
            ]
        );
    }

    #[test]
    fn every_two_months() {
        assert_eq!(
            first(rule("2026-12-30", "month", 2, None), 3),
            ["2026-12-30", "2027-02-28", "2027-04-30"]
        );
    }

    #[test]
    fn the_end_date_is_included() {
        let r = rule("2027-01-05", "month", 1, Some("2027-03-05"));
        assert_eq!(first(r, 9), ["2027-01-05", "2027-02-05", "2027-03-05"]);
        assert!(!r.occurs_on(d("2027-04-05")));
        assert_eq!(r.last_on_or_before(d("2027-09-01")), Some(d("2027-03-05")));
    }

    #[test]
    fn a_single_date_never_repeats() {
        let r = RepeatRule::once(d("2027-01-05"));
        assert_eq!(first(r, 9), ["2027-01-05"]);
        assert!(!r.occurs_on(d("2027-02-05")));
        assert_eq!(r.last_on_or_before(d("2027-01-04")), None);
    }

    /// Checks the arithmetic against simply walking the calendar.
    #[test]
    fn lookups_agree_on_every_day() {
        for (start, unit, every, until) in [
            ("2027-01-31", "month", 1, None),
            ("2027-01-31", "month", 3, Some("2028-06-15")),
            ("2027-01-29", "month", 13, None),
            ("2027-01-15", "day", 14, Some("2028-01-01")),
            ("2027-01-15", "day", 1, None),
        ] {
            let r = rule(start, unit, every, until);
            let dates: Vec<NaiveDate> = first(r, 1200).iter().map(|s| d(s)).collect();
            for day in d("2026-12-01").iter_days().take(1000) {
                assert_eq!(r.occurs_on(day), dates.contains(&day), "{start} {day}");
                assert_eq!(
                    r.last_on_or_before(day),
                    dates.iter().rev().find(|x| **x <= day).copied(),
                    "{start} {day}"
                );
                assert_eq!(
                    r.first_on_or_after(day),
                    dates.iter().find(|x| **x >= day).copied(),
                    "{start} {day}"
                );
            }
        }
    }

    #[test]
    fn rejects_rules_that_make_no_sense() {
        let start = d("2027-01-05");
        assert!(RepeatRule::every(start, "year", 1, None).is_none());
        assert!(RepeatRule::every(start, "day", 0, None).is_none());
        assert!(RepeatRule::every(start, "day", -3, None).is_none());
        assert!(RepeatRule::every(start, "month", 5000, None).is_none());
        assert!(RepeatRule::every(start, "day", 7, Some(d("2027-01-04"))).is_none());
    }
}
