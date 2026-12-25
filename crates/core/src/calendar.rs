//! Timezone-aware iCalendar (`.ics`) and `RRULE` parser/expander.
//!
//! Replaces `legacy/src/lib/calendar-sync.ts`, fixing the old bug where week
//! boundaries and floating/recurring events used server-local time instead of
//! the user's configured IANA timezone.

use std::collections::{HashMap, HashSet};

use chrono::{
    DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc,
    Weekday,
};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::streak::parse_timezone;
use crate::windows_zones::iana_name;

const MAX_RRULE_ITERATIONS: usize = 20_000;

/// Errors returned when parsing or expanding `.ics` calendar feeds.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum CalendarError {
    #[error("empty or invalid iCalendar content (expected BEGIN:VCALENDAR or VEVENT)")]
    InvalidIcs,
    #[error("invalid iCalendar date/time '{0}'")]
    InvalidDateTime(String),
    #[error("invalid RRULE '{0}'")]
    InvalidRRule(String),
}

/// Representation of a parsed iCalendar timestamp or all-day date.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IcsDateTime {
    AllDay(NaiveDate),
    Utc(DateTime<Utc>),
    Zoned { dt: NaiveDateTime, tz: Tz },
    Floating(NaiveDateTime),
}

/// Parsed base `VEVENT` extracted from an `.ics` payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedIcsEvent {
    pub uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start: IcsDateTime,
    pub end: Option<IcsDateTime>,
    pub duration: Option<Duration>,
    pub is_all_day: bool,
    pub rrule: Option<String>,
    pub exdates: Vec<IcsDateTime>,
    pub cancelled: bool,
    /// Set on an entry that replaces one date of the repeating event with the same `uid`:
    /// the start that date had originally.
    pub recurrence_id: Option<IcsDateTime>,
    /// Revision number, used when a file holds several versions of a replacement.
    pub sequence: i64,
}

/// Events read from an `.ics` payload, with the number that could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCalendar {
    pub events: Vec<ParsedIcsEvent>,
    pub skipped: usize,
}

/// Expanded event occurrence resolved into the user's configured IANA timezone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpandedCalendarEvent {
    pub id: String,
    pub uid: String,
    pub title: String,
    pub description: Option<String>,
    pub location: Option<String>,
    pub is_all_day: bool,
    pub local_date: String,
    pub start_time: String,
    pub end_time: String,
    pub start_at: String,
    pub end_at: String,
    pub recurrence: Option<String>,
    /// True on the second and later days of an event that spans several days.
    #[serde(default)]
    pub is_continuation: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone)]
struct RRule {
    freq: Freq,
    interval: u32,
    count: Option<u32>,
    until: Option<IcsDateTime>,
    by_day: Vec<(Option<i32>, Weekday)>,
    by_month_day: Vec<i32>,
    by_month: Vec<u32>,
    week_start: Weekday,
}

/// Parses raw `.ics` text into base `VEVENT` definitions, like [`parse_calendar`].
pub fn parse_ics(raw: &str) -> Result<Vec<ParsedIcsEvent>, CalendarError> {
    parse_calendar(raw).map(|calendar| calendar.events)
}

/// Parses raw `.ics` text, skipping and counting events that cannot be read.
///
/// Fails when the text is not a calendar, or when none of its events can be read.
pub fn parse_calendar(raw: &str) -> Result<ParsedCalendar, CalendarError> {
    let lines = unfold_ics_lines(raw);
    if !lines.iter().any(|l| {
        l.eq_ignore_ascii_case("BEGIN:VCALENDAR") || l.eq_ignore_ascii_case("BEGIN:VEVENT")
    }) {
        return Err(CalendarError::InvalidIcs);
    }

    let mut events = Vec::new();
    let mut skipped = 0;
    let mut first_error = None;
    let mut current: Option<RawEventBuilder> = None;
    let mut nested_depth: usize = 0;

    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.eq_ignore_ascii_case("BEGIN:VEVENT") {
            current = Some(RawEventBuilder::default());
            nested_depth = 0;
            continue;
        }
        if trimmed.eq_ignore_ascii_case("END:VEVENT") {
            if let Some(builder) = current.take() {
                match builder.build(events.len()) {
                    Ok(Some(ev)) => events.push(ev),
                    Ok(None) => skipped += 1,
                    Err(err) => {
                        skipped += 1;
                        first_error.get_or_insert(err);
                    }
                }
            }
            continue;
        }

        if let Some(ref mut builder) = current {
            if trimmed.to_ascii_uppercase().starts_with("BEGIN:") {
                nested_depth += 1;
                continue;
            }
            if trimmed.to_ascii_uppercase().starts_with("END:") {
                nested_depth = nested_depth.saturating_sub(1);
                continue;
            }
            if nested_depth == 0 {
                if let Err(err) = builder.push_line(trimmed) {
                    builder.error.get_or_insert(err);
                }
            }
        }
    }

    match first_error {
        Some(err) if events.is_empty() => Err(err),
        _ => Ok(ParsedCalendar { events, skipped }),
    }
}

/// Parses `raw` and expands it with [`expand_events_for_range`].
pub fn expand_ics_for_range(
    raw: &str,
    range_start: NaiveDate,
    range_end: NaiveDate,
    user_tz: Tz,
) -> Result<Vec<ExpandedCalendarEvent>, CalendarError> {
    let events = parse_ics(raw)?;
    Ok(expand_events_for_range(
        &events,
        range_start,
        range_end,
        user_tz,
    ))
}

/// Expands events into one entry per day they cover in `[range_start, range_end]`
/// (inclusive calendar dates in `user_tz`), leaving out cancelled ones.
pub fn expand_events_for_range(
    events: &[ParsedIcsEvent],
    range_start: NaiveDate,
    range_end: NaiveDate,
    user_tz: Tz,
) -> Vec<ExpandedCalendarEvent> {
    if range_end < range_start {
        return Vec::new();
    }
    let mut window = Window {
        first: range_start,
        last: range_end,
        tz: user_tz,
        out: Vec::new(),
    };

    let is_series = |ev: &ParsedIcsEvent| ev.recurrence_id.is_none();
    let live_series: HashSet<&str> = events
        .iter()
        .filter(|ev| is_series(ev) && !ev.cancelled)
        .map(|ev| ev.uid.as_str())
        .collect();
    let cancelled_series: HashSet<&str> = events
        .iter()
        .filter(|ev| is_series(ev) && ev.cancelled && !live_series.contains(ev.uid.as_str()))
        .map(|ev| ev.uid.as_str())
        .collect();

    // Changed dates by series. The latest revision of each one wins.
    let mut changes: HashMap<&str, HashMap<DateTime<Utc>, &ParsedIcsEvent>> = HashMap::new();
    for ev in events {
        let Some(original) = &ev.recurrence_id else {
            continue;
        };
        let latest = changes
            .entry(ev.uid.as_str())
            .or_default()
            .entry(resolve_timed_to_utc(original, user_tz))
            .or_insert(ev);
        if ev.sequence >= latest.sequence {
            *latest = ev;
        }
    }

    for ev in events.iter().filter(|ev| is_series(ev) && !ev.cancelled) {
        let changed = changes
            .get(ev.uid.as_str())
            .into_iter()
            .flat_map(|by_date| by_date.values())
            .filter_map(|change| change.recurrence_id.as_ref());
        // An unreadable repeat rule is refused by `parse_calendar`, so nothing is dropped here.
        let _ = expand_series(ev, changed, &mut window);
    }
    for (uid, by_date) in &changes {
        if cancelled_series.contains(uid) {
            continue;
        }
        for (original, ev) in by_date.iter().filter(|(_, ev)| !ev.cancelled) {
            let id = format!("{uid}-moved-{}", original.format("%Y%m%dT%H%M%S"));
            let (start, length) = event_span(ev, user_tz);
            window.push(ev, &id, start, length);
        }
    }

    let mut out = window.out;
    out.sort_by(|a, b| {
        a.local_date
            .cmp(&b.local_date)
            .then_with(|| a.start_at.cmp(&b.start_at))
            .then_with(|| a.title.cmp(&b.title))
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

/// Convenience helper expanding the `Sun`–`Sat` (or `Today`-first 7-day) week containing `anchor_utc`
/// in `user_tz`.
pub fn expand_ics_for_sun_sat_week(
    raw: &str,
    anchor_utc: DateTime<Utc>,
    user_tz: Tz,
) -> Result<Vec<ExpandedCalendarEvent>, CalendarError> {
    let local_today = anchor_utc.with_timezone(&user_tz).date_naive();
    let days_from_sun = i64::from(local_today.weekday().num_days_from_sunday());
    let start = local_today - Duration::days(days_from_sun);
    let end = start + Duration::days(6);
    expand_ics_for_range(raw, start, end, user_tz)
}

/// Computes RFC-3339 UTC `(start_at, end_at)` bounds for a parsed base `VEVENT`.
pub fn base_event_utc_bounds(ev: &ParsedIcsEvent, user_tz: Tz) -> (String, String) {
    match &ev.start {
        IcsDateTime::AllDay(start_date) => {
            let end_date = match &ev.end {
                Some(IcsDateTime::AllDay(d)) if *d > *start_date => *d,
                _ => *start_date + Duration::days(1),
            };
            (
                resolve_local_midnight_utc(*start_date, user_tz).to_rfc3339(),
                resolve_local_midnight_utc(end_date, user_tz).to_rfc3339(),
            )
        }
        other => {
            let start_utc = resolve_timed_to_utc(other, user_tz);
            let end_utc = match &ev.end {
                Some(end_dt) => resolve_timed_to_utc(end_dt, user_tz),
                None => start_utc + ev.duration.unwrap_or_else(|| Duration::hours(1)),
            };
            (start_utc.to_rfc3339(), end_utc.max(start_utc).to_rfc3339())
        }
    }
}

#[derive(Default)]
struct RawEventBuilder {
    uid: Option<String>,
    summary: Option<String>,
    description: Option<String>,
    location: Option<String>,
    dtstart: Option<IcsDateTime>,
    dtend: Option<IcsDateTime>,
    duration: Option<Duration>,
    rrule: Option<String>,
    exdates: Vec<IcsDateTime>,
    cancelled: bool,
    recurrence_id: Option<IcsDateTime>,
    sequence: i64,
    error: Option<CalendarError>,
}

impl RawEventBuilder {
    fn push_line(&mut self, line: &str) -> Result<(), CalendarError> {
        let Some((name_and_params, value)) = split_content_line(line) else {
            return Ok(());
        };
        let mut parts = name_and_params.split(';');
        let prop = parts.next().unwrap_or("").trim().to_ascii_uppercase();
        let params: Vec<(&str, &str)> = parts
            .filter_map(|p| {
                let (k, v) = p.split_once('=')?;
                Some((k.trim(), v.trim().trim_matches('"')))
            })
            .collect();

        match prop.as_str() {
            "UID" => self.uid = Some(unescape_ics_text(value)),
            "SUMMARY" => self.summary = Some(unescape_ics_text(value)),
            "DESCRIPTION" => {
                let d = unescape_ics_text(value);
                if !d.is_empty() {
                    self.description = Some(d);
                }
            }
            "LOCATION" => {
                let loc = unescape_ics_text(value);
                if !loc.is_empty() {
                    self.location = Some(loc);
                }
            }
            "STATUS" => {
                if value.trim().eq_ignore_ascii_case("CANCELLED") {
                    self.cancelled = true;
                }
            }
            "DTSTART" => {
                self.dtstart = Some(parse_ics_datetime(value, &params)?);
            }
            "DTEND" => {
                self.dtend = Some(parse_ics_datetime(value, &params)?);
            }
            "DURATION" => {
                self.duration = Some(parse_ics_duration(value)?);
            }
            "RRULE" => {
                self.rrule = Some(value.trim().to_string());
            }
            "RECURRENCE-ID" => {
                self.recurrence_id = Some(parse_ics_datetime(value, &params)?);
            }
            "SEQUENCE" => self.sequence = value.trim().parse().unwrap_or(0),
            "EXDATE" => {
                for item in value.split(',') {
                    if !item.trim().is_empty() {
                        self.exdates.push(parse_ics_datetime(item, &params)?);
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn build(self, index: usize) -> Result<Option<ParsedIcsEvent>, CalendarError> {
        if let Some(err) = self.error {
            return Err(err);
        }
        let Some(start) = self.dtstart else {
            return Ok(None);
        };
        if let Some(rule) = &self.rrule {
            parse_rrule(rule)?;
        }
        let is_all_day = matches!(start, IcsDateTime::AllDay(_));
        let title = self
            .summary
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Busy".to_string());
        let uid = self.uid.unwrap_or_else(|| format!("ics-event-{index}"));
        Ok(Some(ParsedIcsEvent {
            uid,
            title,
            description: self.description,
            location: self.location,
            start,
            end: self.dtend,
            duration: self.duration,
            is_all_day,
            rrule: self.rrule,
            exdates: self.exdates,
            cancelled: self.cancelled,
            recurrence_id: self.recurrence_id,
            sequence: self.sequence,
        }))
    }
}

/// When an event starts, before it is resolved to a day in the user's time zone.
enum EventStart {
    Day(NaiveDate),
    At(DateTime<Utc>),
}

/// The visible days, and the entries found for them.
struct Window {
    first: NaiveDate,
    last: NaiveDate,
    tz: Tz,
    out: Vec<ExpandedCalendarEvent>,
}

impl Window {
    /// Adds one entry for each visible day that the event covers. Its end is exclusive, so an
    /// event that ends at midnight does not reach the next day.
    fn push(&mut self, ev: &ParsedIcsEvent, id: &str, start: EventStart, length: Duration) {
        let tz = self.tz;
        let (start_utc, end_utc, first_day, last_day) = match start {
            EventStart::Day(day) => {
                let end = day + length;
                (
                    resolve_local_midnight_utc(day, tz),
                    resolve_local_midnight_utc(end, tz),
                    day,
                    end - Duration::days(1),
                )
            }
            EventStart::At(at) => {
                let end = at + length;
                let last_moment = if end > at {
                    end - Duration::seconds(1)
                } else {
                    at
                };
                (
                    at,
                    end,
                    at.with_timezone(&tz).date_naive(),
                    last_moment.with_timezone(&tz).date_naive(),
                )
            }
        };
        let local_start = start_utc.with_timezone(&tz);
        let local_end = end_utc.with_timezone(&tz);

        let mut day = first_day.max(self.first);
        while day <= last_day.min(self.last) {
            let day_index = (day - first_day).num_days();
            let start_time = if ev.is_all_day || day_index > 0 {
                "00:00".to_string()
            } else {
                local_start.format("%H:%M").to_string()
            };
            let end_time = if ev.is_all_day {
                "23:59".to_string()
            } else if local_end.date_naive() > day {
                "24:00".to_string()
            } else {
                local_end.format("%H:%M").to_string()
            };
            self.out.push(ExpandedCalendarEvent {
                id: if day_index > 0 {
                    format!("{id}-day{}", day_index + 1)
                } else {
                    id.to_string()
                },
                uid: ev.uid.clone(),
                title: ev.title.clone(),
                description: ev.description.clone(),
                location: ev.location.clone(),
                is_all_day: ev.is_all_day,
                local_date: day.format("%Y-%m-%d").to_string(),
                start_time,
                end_time,
                start_at: start_utc.to_rfc3339(),
                end_at: end_utc.to_rfc3339(),
                recurrence: ev.rrule.clone(),
                is_continuation: day_index > 0,
            });
            day += Duration::days(1);
        }
    }
}

/// The start and length of an event. All-day events last at least one day.
fn event_span(ev: &ParsedIcsEvent, user_tz: Tz) -> (EventStart, Duration) {
    if let IcsDateTime::AllDay(start) = ev.start {
        let days = match &ev.end {
            Some(IcsDateTime::AllDay(end)) => (*end - start).num_days(),
            Some(other) => {
                let end = resolve_timed_to_utc(other, user_tz).with_timezone(&user_tz);
                (end.date_naive() - start).num_days()
            }
            None => ev.duration.map_or(1, |d| d.num_days()),
        };
        return (EventStart::Day(start), Duration::days(days.max(1)));
    }
    let start = resolve_timed_to_utc(&ev.start, user_tz);
    let length = match &ev.end {
        Some(end) => resolve_timed_to_utc(end, user_tz) - start,
        None => ev.duration.unwrap_or_else(Duration::zero),
    };
    (EventStart::At(start), length.max(Duration::zero()))
}

/// Expands an event and its repeats, leaving out excluded dates and those in `changed`.
fn expand_series<'a>(
    ev: &'a ParsedIcsEvent,
    changed: impl Iterator<Item = &'a IcsDateTime>,
    window: &mut Window,
) -> Result<(), CalendarError> {
    let user_tz = window.tz;
    let (first_start, length) = event_span(ev, user_tz);
    let Some(rrule_raw) = &ev.rrule else {
        window.push(ev, &ev.uid, first_start, length);
        return Ok(());
    };
    let rrule = parse_rrule(rrule_raw)?;

    // Repeats keep the wall-clock time of the event's own zone.
    let (event_tz, anchor) = match &ev.start {
        IcsDateTime::Zoned { dt, tz } => (*tz, *dt),
        IcsDateTime::Floating(dt) => (user_tz, *dt),
        IcsDateTime::Utc(dt) => (chrono_tz::UTC, dt.naive_utc()),
        IcsDateTime::AllDay(d) => (user_tz, d.and_time(NaiveTime::MIN)),
    };

    let mut hidden_days = HashSet::new();
    let mut hidden_times = HashSet::new();
    for date in ev.exdates.iter().chain(changed) {
        match date {
            IcsDateTime::AllDay(d) => {
                hidden_days.insert(*d);
            }
            IcsDateTime::Zoned { dt, .. } | IcsDateTime::Floating(dt) if ev.is_all_day => {
                hidden_days.insert(dt.date());
            }
            IcsDateTime::Utc(dt) if ev.is_all_day => {
                hidden_days.insert(dt.with_timezone(&user_tz).date_naive());
            }
            other => {
                hidden_times.insert(resolve_timed_to_utc(other, event_tz));
            }
        }
    }

    let until = rrule
        .until
        .as_ref()
        .map(|until| resolve_until_to_utc(until, user_tz));
    // One day of slack on each side covers any difference between the two zones.
    let mut max_date = window.last + Duration::days(1);
    if let Some(until) = until {
        max_date = max_date.min(until.with_timezone(&event_tz).date_naive());
    }

    for date in generate_rrule_dates(anchor.date(), &rrule, max_date) {
        let start_utc = resolve_naive_in_tz(date.and_time(anchor.time()), event_tz);
        if until.is_some_and(|until| start_utc > until) {
            break;
        }
        if hidden_days.contains(&date) || hidden_times.contains(&start_utc) {
            continue;
        }
        let start = if ev.is_all_day {
            EventStart::Day(date)
        } else {
            EventStart::At(start_utc)
        };
        let id = format!("{}-{}", ev.uid, date.format("%Y%m%d"));
        window.push(ev, &id, start, length);
    }
    Ok(())
}

fn resolve_timed_to_utc(dt: &IcsDateTime, user_tz: Tz) -> DateTime<Utc> {
    match dt {
        IcsDateTime::Utc(u) => *u,
        IcsDateTime::Zoned { dt, tz } => resolve_naive_in_tz(*dt, *tz),
        IcsDateTime::Floating(dt) => resolve_naive_in_tz(*dt, user_tz),
        IcsDateTime::AllDay(d) => resolve_local_midnight_utc(*d, user_tz),
    }
}

fn resolve_until_to_utc(dt: &IcsDateTime, user_tz: Tz) -> DateTime<Utc> {
    match dt {
        IcsDateTime::AllDay(d) => {
            let eod = d.and_hms_opt(23, 59, 59).expect("valid end of day");
            resolve_naive_in_tz(eod, user_tz)
        }
        other => resolve_timed_to_utc(other, user_tz),
    }
}

fn resolve_local_midnight_utc(date: NaiveDate, tz: Tz) -> DateTime<Utc> {
    let midnight = date.and_hms_opt(0, 0, 0).expect("valid midnight");
    resolve_naive_in_tz(midnight, tz)
}

fn resolve_naive_in_tz(ndt: NaiveDateTime, tz: Tz) -> DateTime<Utc> {
    match tz.from_local_datetime(&ndt) {
        LocalResult::Single(dt) => dt.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            // During spring-forward gap, advance 1 hour to the next valid local wall time.
            let shifted = ndt + Duration::hours(1);
            match tz.from_local_datetime(&shifted) {
                LocalResult::Single(dt) => dt.with_timezone(&Utc),
                LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
                LocalResult::None => DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc),
            }
        }
    }
}

fn generate_rrule_dates(start: NaiveDate, rule: &RRule, max_date: NaiveDate) -> Vec<NaiveDate> {
    if start > max_date {
        return Vec::new();
    }
    let mut dates = Vec::new();
    let step = i64::from(rule.interval.clamp(1, 10_000));

    match rule.freq {
        Freq::Daily => {
            let mut cur = start;
            for _ in 0..MAX_RRULE_ITERATIONS {
                if cur > max_date || dates.len() >= MAX_RRULE_ITERATIONS {
                    break;
                }
                if matches_by_filters(cur, rule) {
                    dates.push(cur);
                }
                cur = match cur.checked_add_signed(Duration::days(step)) {
                    Some(next) => next,
                    None => break,
                };
                if let Some(count) = rule.count {
                    if dates.len() >= count as usize {
                        break;
                    }
                }
            }
        }
        Freq::Weekly => {
            let target_days: Vec<Weekday> = if rule.by_day.is_empty() {
                vec![start.weekday()]
            } else {
                rule.by_day.iter().take(14).map(|(_, wd)| *wd).collect()
            };
            let days_into_week = (7 + start.weekday().num_days_from_monday()
                - rule.week_start.num_days_from_monday())
                % 7;
            let mut week_start =
                match start.checked_sub_signed(Duration::days(i64::from(days_into_week))) {
                    Some(d) => d,
                    None => return dates,
                };

            for _ in 0..MAX_RRULE_ITERATIONS {
                if week_start > max_date || dates.len() >= MAX_RRULE_ITERATIONS {
                    break;
                }
                for offset in 0..7_i64 {
                    let Some(d) = week_start.checked_add_signed(Duration::days(offset)) else {
                        return dates;
                    };
                    if d < start {
                        continue;
                    }
                    if d > max_date {
                        return dates;
                    }
                    if target_days.contains(&d.weekday()) && matches_by_month(d, rule) {
                        dates.push(d);
                        if dates.len() >= MAX_RRULE_ITERATIONS {
                            return dates;
                        }
                        if let Some(count) = rule.count {
                            if dates.len() >= count as usize {
                                return dates;
                            }
                        }
                    }
                }
                week_start = match week_start.checked_add_signed(Duration::weeks(step)) {
                    Some(next) => next,
                    None => break,
                };
            }
        }
        Freq::Monthly => {
            let mut year = start.year();
            let mut month = start.month();

            for _ in 0..MAX_RRULE_ITERATIONS {
                let Some(first_of_month) = NaiveDate::from_ymd_opt(year, month, 1) else {
                    break;
                };
                if first_of_month > max_date || dates.len() >= MAX_RRULE_ITERATIONS {
                    break;
                }
                let candidates = monthly_candidates(year, month, start.day(), rule);
                for d in candidates {
                    if d > max_date {
                        return dates;
                    }
                    if d >= start && matches_by_month(d, rule) {
                        dates.push(d);
                        if dates.len() >= MAX_RRULE_ITERATIONS {
                            return dates;
                        }
                        if let Some(count) = rule.count {
                            if dates.len() >= count as usize {
                                return dates;
                            }
                        }
                    }
                }
                let Some(ym) = year
                    .checked_mul(12)
                    .and_then(|y| y.checked_add(month as i32 - 1))
                else {
                    break;
                };
                let Some(total_months) = ym.checked_add(step as i32) else {
                    break;
                };
                year = total_months.div_euclid(12);
                month = (total_months.rem_euclid(12) + 1) as u32;
            }
        }
        Freq::Yearly => {
            let mut year = start.year();
            let months: Vec<u32> = if rule.by_month.is_empty() {
                vec![start.month()]
            } else {
                rule.by_month.iter().copied().take(12).collect()
            };
            for _ in 0..MAX_RRULE_ITERATIONS {
                let Some(first_of_year) = NaiveDate::from_ymd_opt(year, 1, 1) else {
                    break;
                };
                if first_of_year > max_date || dates.len() >= MAX_RRULE_ITERATIONS {
                    break;
                }
                for &m in &months {
                    for d in monthly_candidates(year, m, start.day(), rule) {
                        if d > max_date {
                            return dates;
                        }
                        if d >= start {
                            dates.push(d);
                            if dates.len() >= MAX_RRULE_ITERATIONS {
                                return dates;
                            }
                            if let Some(count) = rule.count {
                                if dates.len() >= count as usize {
                                    return dates;
                                }
                            }
                        }
                    }
                }
                year = match year.checked_add(step as i32) {
                    Some(next) => next,
                    None => break,
                };
            }
        }
    }

    dates
}

fn matches_by_filters(date: NaiveDate, rule: &RRule) -> bool {
    let day_ok = rule.by_day.is_empty() || rule.by_day.iter().any(|(_, wd)| *wd == date.weekday());
    let month_day_ok =
        rule.by_month_day.is_empty() || rule.by_month_day.iter().any(|&d| d == date.day() as i32);
    day_ok && month_day_ok && matches_by_month(date, rule)
}

fn matches_by_month(date: NaiveDate, rule: &RRule) -> bool {
    rule.by_month.is_empty() || rule.by_month.contains(&date.month())
}

fn monthly_candidates(year: i32, month: u32, default_day: u32, rule: &RRule) -> Vec<NaiveDate> {
    let days_in_month = days_in_ym(year, month);
    let mut out = Vec::new();

    if !rule.by_month_day.is_empty() {
        for &md in &rule.by_month_day {
            let resolved = if md > 0 {
                md as u32
            } else {
                let from_end = (days_in_month as i32) + md + 1;
                if from_end <= 0 {
                    continue;
                }
                from_end as u32
            };
            if let Some(d) = NaiveDate::from_ymd_opt(year, month, resolved) {
                out.push(d);
            }
        }
    } else if !rule.by_day.is_empty() {
        for &(ordinal, wd) in &rule.by_day {
            let matching: Vec<NaiveDate> = (1..=days_in_month)
                .filter_map(|day| NaiveDate::from_ymd_opt(year, month, day))
                .filter(|d| d.weekday() == wd)
                .collect();
            match ordinal {
                Some(n) if n > 0 => {
                    if let Some(&d) = matching.get((n - 1) as usize) {
                        out.push(d);
                    }
                }
                Some(n) if n < 0 => {
                    let idx_from_end = (-n - 1) as usize;
                    if let Some(&d) = matching.iter().rev().nth(idx_from_end) {
                        out.push(d);
                    }
                }
                _ => out.extend(matching),
            }
        }
    } else if let Some(d) = NaiveDate::from_ymd_opt(year, month, default_day) {
        out.push(d);
    }

    out.sort();
    out.dedup();
    out
}

fn days_in_ym(year: i32, month: u32) -> u32 {
    let (next_y, next_m) = if month == 12 {
        match year.checked_add(1) {
            Some(y) => (y, 1),
            None => return 31,
        }
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_y, next_m, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(0)
}

fn parse_rrule(raw: &str) -> Result<RRule, CalendarError> {
    let mut freq: Option<Freq> = None;
    let mut interval: u32 = 1;
    let mut count: Option<u32> = None;
    let mut until: Option<IcsDateTime> = None;
    let mut by_day = Vec::new();
    let mut by_month_day = Vec::new();
    let mut by_month = Vec::new();
    // Weeks start on Monday unless the rule says otherwise (RFC 5545).
    let mut week_start = Weekday::Mon;

    for part in raw.trim().split(';') {
        if part.is_empty() {
            continue;
        }
        let Some((k, v)) = part.split_once('=') else {
            return Err(CalendarError::InvalidRRule(raw.to_string()));
        };
        match k.trim().to_ascii_uppercase().as_str() {
            "FREQ" => {
                freq = Some(match v.trim().to_ascii_uppercase().as_str() {
                    "DAILY" => Freq::Daily,
                    "WEEKLY" => Freq::Weekly,
                    "MONTHLY" => Freq::Monthly,
                    "YEARLY" => Freq::Yearly,
                    _ => return Err(CalendarError::InvalidRRule(raw.to_string())),
                });
            }
            "INTERVAL" => {
                interval = v
                    .trim()
                    .parse::<u32>()
                    .map_err(|_| CalendarError::InvalidRRule(raw.to_string()))?
                    .max(1);
            }
            "COUNT" => {
                count = Some(
                    v.trim()
                        .parse::<u32>()
                        .map_err(|_| CalendarError::InvalidRRule(raw.to_string()))?,
                );
            }
            "UNTIL" => {
                until = Some(parse_ics_datetime(v, &[])?);
            }
            "WKST" => week_start = parse_byday_token(v.trim())?.1,
            "BYDAY" => {
                for tok in v.split(',') {
                    by_day.push(parse_byday_token(tok.trim())?);
                }
            }
            "BYMONTHDAY" => {
                for tok in v.split(',') {
                    let n = tok
                        .trim()
                        .parse::<i32>()
                        .map_err(|_| CalendarError::InvalidRRule(raw.to_string()))?;
                    by_month_day.push(n);
                }
            }
            "BYMONTH" => {
                for tok in v.split(',') {
                    let m = tok
                        .trim()
                        .parse::<u32>()
                        .map_err(|_| CalendarError::InvalidRRule(raw.to_string()))?;
                    by_month.push(m);
                }
            }
            _ => {}
        }
    }

    let freq = freq.ok_or_else(|| CalendarError::InvalidRRule(raw.to_string()))?;
    Ok(RRule {
        freq,
        interval,
        count,
        until,
        by_day,
        by_month_day,
        by_month,
        week_start,
    })
}

fn parse_byday_token(tok: &str) -> Result<(Option<i32>, Weekday), CalendarError> {
    let (prefix, wd_str) = tok
        .len()
        .checked_sub(2)
        .and_then(|split_idx| tok.split_at_checked(split_idx))
        .ok_or_else(|| CalendarError::InvalidRRule(tok.to_string()))?;

    let ordinal = if prefix.is_empty() {
        None
    } else {
        Some(
            prefix
                .parse::<i32>()
                .map_err(|_| CalendarError::InvalidRRule(tok.to_string()))?,
        )
    };
    let weekday = match wd_str.to_ascii_uppercase().as_str() {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return Err(CalendarError::InvalidRRule(tok.to_string())),
    };
    Ok((ordinal, weekday))
}

fn parse_ics_datetime(raw: &str, params: &[(&str, &str)]) -> Result<IcsDateTime, CalendarError> {
    let val = raw.trim();
    let invalid = || CalendarError::InvalidDateTime(val.to_string());
    let is_date_param = params
        .iter()
        .any(|(k, v)| k.eq_ignore_ascii_case("VALUE") && v.eq_ignore_ascii_case("DATE"));
    // Four-digit years only, so later date arithmetic cannot overflow.
    if !val.bytes().take(8).all(|b| b.is_ascii_digit()) || val.len() < 8 {
        return Err(invalid());
    }

    if is_date_param || val.len() == 8 {
        let d = NaiveDate::parse_from_str(val, "%Y%m%d").map_err(|_| invalid())?;
        return Ok(IcsDateTime::AllDay(d));
    }

    if let Some(stripped) = val.strip_suffix('Z') {
        let ndt =
            NaiveDateTime::parse_from_str(stripped, "%Y%m%dT%H%M%S").map_err(|_| invalid())?;
        return Ok(IcsDateTime::Utc(
            DateTime::<Utc>::from_naive_utc_and_offset(ndt, Utc),
        ));
    }

    let ndt = NaiveDateTime::parse_from_str(val, "%Y%m%dT%H%M%S").map_err(|_| invalid())?;

    if let Some((_, tz_raw)) = params.iter().find(|(k, _)| k.eq_ignore_ascii_case("TZID")) {
        if let Some(tz) = resolve_tzid(tz_raw) {
            return Ok(IcsDateTime::Zoned { dt: ndt, tz });
        }
    }

    Ok(IcsDateTime::Floating(ndt))
}

/// Resolves an IANA name, a Windows name, or an IANA name behind a vendor prefix, such as
/// `/mozilla.org/20050126_1/Asia/Dhaka`.
fn resolve_tzid(raw: &str) -> Option<Tz> {
    let name = raw.trim();
    if let Ok(tz) = parse_timezone(name) {
        return Some(tz);
    }
    if let Some(iana) = iana_name(name) {
        return iana.parse().ok();
    }
    name.match_indices('/')
        .map(|(i, _)| &name[i + 1..])
        .find_map(|rest| {
            if rest.eq_ignore_ascii_case("UTC") {
                return Some(chrono_tz::UTC);
            }
            rest.parse().ok()
        })
}

fn parse_ics_duration(raw: &str) -> Result<Duration, CalendarError> {
    let s = raw.trim();
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1_i64, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (1_i64, r)
    } else {
        (1_i64, s)
    };
    let rest = rest
        .strip_prefix('P')
        .ok_or_else(|| CalendarError::InvalidDateTime(raw.to_string()))?;

    let mut total_secs: i64 = 0;
    let mut in_time = false;
    let mut num_buf = String::new();

    for ch in rest.chars() {
        if ch == 'T' {
            in_time = true;
            continue;
        }
        if ch.is_ascii_digit() {
            num_buf.push(ch);
            continue;
        }
        let n = num_buf
            .parse::<i64>()
            .map_err(|_| CalendarError::InvalidDateTime(raw.to_string()))?;
        num_buf.clear();
        let unit_secs = match (in_time, ch) {
            (false, 'W') => n.checked_mul(7 * 86_400),
            (false, 'D') => n.checked_mul(86_400),
            (true, 'H') => n.checked_mul(3_600),
            (true, 'M') => n.checked_mul(60),
            (true, 'S') => Some(n),
            _ => return Err(CalendarError::InvalidDateTime(raw.to_string())),
        }
        .ok_or_else(|| CalendarError::InvalidDateTime(raw.to_string()))?;
        total_secs = total_secs
            .checked_add(unit_secs)
            .ok_or_else(|| CalendarError::InvalidDateTime(raw.to_string()))?;
    }

    if !num_buf.is_empty() {
        return Err(CalendarError::InvalidDateTime(raw.to_string()));
    }
    let signed_secs = total_secs
        .checked_mul(sign)
        .ok_or_else(|| CalendarError::InvalidDateTime(raw.to_string()))?;
    // Cap duration to +-100 years to prevent chrono::DateTime arithmetic overflow.
    const MAX_DURATION_SECS: i64 = 100 * 366 * 86_400;
    if signed_secs.abs() > MAX_DURATION_SECS {
        return Err(CalendarError::InvalidDateTime(raw.to_string()));
    }
    Ok(Duration::seconds(signed_secs))
}

fn unfold_ics_lines(raw: &str) -> Vec<String> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut unfolded: Vec<String> = Vec::new();
    for line in normalized.split('\n') {
        if let Some(cont) = line.strip_prefix(' ').or_else(|| line.strip_prefix('\t')) {
            if let Some(last) = unfolded.last_mut() {
                last.push_str(cont);
                continue;
            }
        }
        unfolded.push(line.to_string());
    }
    unfolded
}

fn split_content_line(line: &str) -> Option<(&str, &str)> {
    let mut in_quotes = false;
    for (idx, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ':' if !in_quotes => return Some((&line[..idx], &line[idx + 1..])),
            _ => {}
        }
    }
    None
}

fn unescape_ics_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n' | 'N') => out.push('\n'),
                Some('\\') => out.push('\\'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(ch);
        }
    }
    out
}
