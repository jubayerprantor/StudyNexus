use chrono::{DateTime, NaiveDate, Utc};
use studynexus_core::calendar::{
    expand_ics_for_range, expand_ics_for_sun_sat_week, parse_ics, CalendarError,
};
use studynexus_core::streak::parse_timezone;

#[test]
fn parses_and_expands_utc_tzid_floating_and_all_day_in_user_timezone() {
    let ics = "\
BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:utc-late\r
SUMMARY:Late Night Study\r
DTSTART:20261206T030000Z\r
DTEND:20261206T043000Z\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:tzid-ny\r
SUMMARY:NY Lecture\r
DTSTART;TZID=America/New_York:20261205T100000\r
DTEND;TZID=America/New_York:20261205T110000\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:all-day\r
SUMMARY:Hackathon\r
DTSTART;VALUE=DATE:20261205\r
DTEND;VALUE=DATE:20261206\r
END:VEVENT\r
END:VCALENDAR\r
";

    let chicago = parse_timezone("America/Chicago").unwrap();
    // 2026-12-06T03:00Z is 2026-12-05 21:00 CST in America/Chicago (Saturday).
    let anchor: DateTime<Utc> = "2026-12-06T03:00:00Z".parse().unwrap();
    let events = expand_ics_for_sun_sat_week(ics, anchor, chicago).unwrap();

    assert_eq!(events.len(), 3);

    let all_day = events.iter().find(|e| e.uid == "all-day").unwrap();
    assert!(all_day.is_all_day);
    assert_eq!(all_day.local_date, "2026-12-05");

    let ny = events.iter().find(|e| e.uid == "tzid-ny").unwrap();
    assert_eq!(ny.local_date, "2026-12-05");
    assert_eq!(ny.start_time, "09:00");
    assert_eq!(ny.end_time, "10:00");

    let late = events.iter().find(|e| e.uid == "utc-late").unwrap();
    assert_eq!(late.local_date, "2026-12-05");
    assert_eq!(late.start_time, "21:00");
    assert_eq!(late.end_time, "22:30");

    // In UTC, 2026-12-06T03:00Z falls in the NEXT week (Sun Dec 6), while Dec 5 is the prior week!
    let utc_events = expand_ics_for_sun_sat_week(ics, anchor, chrono_tz::UTC).unwrap();
    let utc_late = utc_events.iter().find(|e| e.uid == "utc-late").unwrap();
    assert_eq!(utc_late.local_date, "2026-12-06");
    assert!(utc_events.iter().all(|e| e.uid != "all-day"));
}

#[test]
fn expands_weekly_rrule_across_dst_and_respects_exdate_and_folded_lines() {
    let ics = "\
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly-class
SUMMARY:Algorithms Lecture\\, Section 
 A
LOCATION:Hall 201
DTSTART;TZID=America/Chicago:20260302T090000
DURATION:PT1H15M
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6
EXDATE;TZID=America/Chicago:20260309T090000
END:VEVENT
END:VCALENDAR
";

    let chicago = parse_timezone("America/Chicago").unwrap();
    // Week spanning 2026-03-08 (US DST spring-forward!) through 2026-03-14.
    let start = NaiveDate::from_ymd_opt(2026, 3, 8).unwrap();
    let end = NaiveDate::from_ymd_opt(2026, 3, 14).unwrap();
    let events = expand_ics_for_range(ics, start, end, chicago).unwrap();

    // Mon Mar 9 is excluded by EXDATE; Wed Mar 11 must still be 09:00–10:15 local time after DST!
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].title, "Algorithms Lecture, Section A");
    assert_eq!(events[0].location.as_deref(), Some("Hall 201"));
    assert_eq!(events[0].local_date, "2026-03-11");
    assert_eq!(events[0].start_time, "09:00");
    assert_eq!(events[0].end_time, "10:15");
}

#[test]
fn rejects_invalid_ics_and_skips_cancelled_events() {
    assert_eq!(parse_ics("not a calendar"), Err(CalendarError::InvalidIcs));

    let ics = "\
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:cancelled-ev
SUMMARY:Cancelled
STATUS:CANCELLED
DTSTART:20261205T120000Z
DTEND:20261205T130000Z
END:VEVENT
END:VCALENDAR
";
    let d = NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
    let events = expand_ics_for_range(ics, d, d, chrono_tz::UTC).unwrap();
    assert!(events.is_empty());
}

#[test]
fn extreme_rrule_interval_and_huge_duration_do_not_panic() {
    // 1. Huge INTERVAL + BYMONTH/BYMONTHDAY bounded cleanly to query range.
    let ics_huge_interval = "\
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:huge-interval
SUMMARY:Bounded RRULE
DTSTART:20200101T090000Z
DTEND:20200101T100000Z
RRULE:FREQ=YEARLY;INTERVAL=999999999;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12
END:VEVENT
END:VCALENDAR
";
    let d = NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
    let res = expand_ics_for_range(ics_huge_interval, d, d, chrono_tz::UTC).unwrap();
    assert!(res.is_empty());

    // 2. Huge DURATION returns InvalidDateTime instead of overflowing/panicking.
    let ics_huge_duration = "\
BEGIN:VCALENDAR
BEGIN:VEVENT
UID:huge-dur
SUMMARY:Huge Duration
DTSTART:20261205T090000Z
DURATION:P99999999999999W
END:VEVENT
END:VCALENDAR
";
    assert!(matches!(
        expand_ics_for_range(ics_huge_duration, d, d, chrono_tz::UTC),
        Err(CalendarError::InvalidDateTime(_))
    ));
}
