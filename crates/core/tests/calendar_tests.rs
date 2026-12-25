use chrono::{DateTime, NaiveDate, Utc};
use studynexus_core::calendar::{
    expand_ics_for_range, expand_ics_for_sun_sat_week, parse_calendar, parse_ics, CalendarError,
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

fn day(text: &str) -> NaiveDate {
    text.parse().unwrap()
}

/// Expands `events` in Dhaka as `date start-end title`, checking that every ID is unique.
fn dhaka(events: &str, from: &str, to: &str) -> Vec<String> {
    let ics = format!("BEGIN:VCALENDAR\n{events}\nEND:VCALENDAR");
    let tz = parse_timezone("Asia/Dhaka").unwrap();
    let out = expand_ics_for_range(&ics, day(from), day(to), tz).unwrap();
    let ids: std::collections::HashSet<_> = out.iter().map(|e| &e.id).collect();
    assert_eq!(ids.len(), out.len(), "{out:?}");
    out.iter()
        .map(|e| {
            format!(
                "{} {}-{} {}",
                &e.local_date[5..],
                e.start_time,
                e.end_time,
                e.title
            )
        })
        .collect()
}

fn event(lines: &str) -> String {
    format!("BEGIN:VEVENT\n{lines}\nEND:VEVENT\n")
}

#[test]
fn outlook_and_vendor_time_zones_convert() {
    for (zone, expected) in [
        ("India Standard Time", "12-07 10:30-11:30 A"),
        ("\"Bangladesh Standard Time\"", "12-07 10:00-11:00 A"),
        ("GMT Standard Time", "12-07 16:00-17:00 A"),
        (
            "/mozilla.org/20050126_1/Asia/Kolkata",
            "12-07 10:30-11:30 A",
        ),
        ("\"tzone://Microsoft/Utc\"", "12-07 16:00-17:00 A"),
    ] {
        let ev = event(&format!(
            "UID:a\nSUMMARY:A\nDTSTART;TZID={zone}:20261207T100000\nDTEND;TZID={zone}:20261207T110000"
        ));
        assert_eq!(dhaka(&ev, "2026-12-07", "2026-12-07"), [expected], "{zone}");
    }
}

#[test]
fn moved_and_cancelled_dates_replace_the_original() {
    let series = event("UID:c\nSUMMARY:Class\nDTSTART;TZID=Asia/Dhaka:20261207T090000\nDTEND;TZID=Asia/Dhaka:20261207T100000\nRRULE:FREQ=DAILY;COUNT=5");
    // The 8th moves to the 9th (written in UTC), the 10th is cancelled, and an older revision
    // of the first change is ignored whatever its position.
    let moved = event("UID:c\nSUMMARY:Moved\nSEQUENCE:2\nRECURRENCE-ID:20261208T030000Z\nDTSTART:20261209T080000Z\nDTEND:20261209T090000Z");
    let stale = event("UID:c\nSUMMARY:Stale\nSEQUENCE:1\nRECURRENCE-ID:20261208T030000Z\nDTSTART:20261208T080000Z\nDTEND:20261208T090000Z");
    let cancelled = event("UID:c\nSUMMARY:Class\nSTATUS:CANCELLED\nRECURRENCE-ID;TZID=Asia/Dhaka:20261210T090000\nDTSTART;TZID=Asia/Dhaka:20261210T090000");
    let expected = [
        "12-07 09:00-10:00 Class",
        "12-09 09:00-10:00 Class",
        "12-09 14:00-15:00 Moved",
        "12-11 09:00-10:00 Class",
    ];
    let forward = format!("{series}{stale}{moved}{cancelled}");
    let backward = format!("{cancelled}{moved}{stale}{series}");
    assert_eq!(dhaka(&forward, "2026-12-06", "2026-12-12"), expected);
    assert_eq!(dhaka(&backward, "2026-12-06", "2026-12-12"), expected);
    // Looking only at the day it moved to still finds it.
    assert_eq!(dhaka(&forward, "2026-12-08", "2026-12-08").len(), 0);
    assert_eq!(dhaka(&forward, "2026-12-09", "2026-12-09").len(), 2);

    // Cancelling the whole series also drops its changed dates.
    let gone = series.replace("SUMMARY:Class", "SUMMARY:Class\nSTATUS:CANCELLED");
    assert!(dhaka(&format!("{gone}{moved}"), "2026-12-06", "2026-12-12").is_empty());
}

#[test]
fn whole_day_exclusions_and_all_day_changes_apply() {
    let timed = event("UID:t\nSUMMARY:T\nDTSTART;TZID=Asia/Dhaka:20261207T090000\nDTEND;TZID=Asia/Dhaka:20261207T100000\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20261208");
    assert_eq!(
        dhaka(&timed, "2026-12-07", "2026-12-12"),
        ["12-07 09:00-10:00 T", "12-09 09:00-10:00 T"]
    );
    let all_day = event("UID:d\nSUMMARY:D\nDTSTART;VALUE=DATE:20261207\nRRULE:FREQ=DAILY;COUNT=2")
        + &event(
            "UID:d\nSUMMARY:D2\nRECURRENCE-ID;VALUE=DATE:20261208\nDTSTART;VALUE=DATE:20261210",
        );
    assert_eq!(
        dhaka(&all_day, "2026-12-07", "2026-12-12"),
        ["12-07 00:00-23:59 D", "12-10 00:00-23:59 D2"]
    );
}

#[test]
fn events_over_several_days_appear_on_each_day() {
    let trip = event("UID:trip\nSUMMARY:Trip\nDTSTART;TZID=Asia/Dhaka:20261207T220000\nDTEND;TZID=Asia/Dhaka:20261209T020000");
    let all = [
        "12-07 22:00-24:00 Trip",
        "12-08 00:00-24:00 Trip",
        "12-09 00:00-02:00 Trip",
    ];
    assert_eq!(dhaka(&trip, "2026-12-06", "2026-12-12"), all);
    assert_eq!(dhaka(&trip, "2026-12-08", "2026-12-08"), all[1..2]);

    let until_midnight = event("UID:m\nSUMMARY:M\nDTSTART;TZID=Asia/Dhaka:20261207T220000\nDTEND;TZID=Asia/Dhaka:20261208T000000");
    assert_eq!(
        dhaka(&until_midnight, "2026-12-06", "2026-12-12"),
        ["12-07 22:00-24:00 M"]
    );

    // All-day ends are exclusive too.
    let exams = event("UID:x\nSUMMARY:X\nDTSTART;VALUE=DATE:20261205\nDTEND;VALUE=DATE:20261208");
    assert_eq!(
        dhaka(&exams, "2026-12-06", "2026-12-12"),
        ["12-06 00:00-23:59 X", "12-07 00:00-23:59 X"]
    );

    let ics = format!("BEGIN:VCALENDAR\n{trip}END:VCALENDAR");
    let tz = parse_timezone("Asia/Dhaka").unwrap();
    let days = expand_ics_for_range(&ics, day("2026-12-07"), day("2026-12-09"), tz).unwrap();
    let continued: Vec<bool> = days.iter().map(|e| e.is_continuation).collect();
    assert_eq!(continued, [false, true, true]);
}

#[test]
fn one_bad_event_does_not_block_the_rest() {
    let good = event("UID:g\nSUMMARY:Good\nDTSTART:20261207T030000Z\nDTEND:20261207T040000Z");
    let bad_date = event("UID:b1\nSUMMARY:Bad\nDTSTART:soon");
    let bad_rule =
        event("UID:b2\nSUMMARY:Bad\nDTSTART:20261207T030000Z\nRRULE:FREQ=WEEKLY;BYDAY=é");
    let ics = format!("BEGIN:VCALENDAR\n{bad_date}{good}{bad_rule}END:VCALENDAR");
    let parsed = parse_calendar(&ics).unwrap();
    assert_eq!((parsed.events.len(), parsed.skipped), (1, 2));

    let only_bad = format!("BEGIN:VCALENDAR\n{bad_date}{bad_rule}END:VCALENDAR");
    assert!(matches!(
        parse_calendar(&only_bad),
        Err(CalendarError::InvalidDateTime(_))
    ));
}

#[test]
fn fortnightly_weeks_follow_the_first_day_of_the_week() {
    // Tuesday 1 Dec 2026, every 2 weeks on Tuesday and Sunday (RFC 5545 WKST).
    let class = |wkst: &str| {
        event(&format!("UID:w\nSUMMARY:W\nDTSTART;TZID=Asia/Dhaka:20261201T090000\nDTEND;TZID=Asia/Dhaka:20261201T100000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SU{wkst}"))
    };
    let days = |wkst: &str| -> Vec<String> {
        dhaka(&class(wkst), "2026-12-01", "2026-12-20")
            .iter()
            .map(|line| line[..5].to_string())
            .collect()
    };
    assert_eq!(days(""), ["12-01", "12-06", "12-15", "12-20"]);
    assert_eq!(days(";WKST=SU"), ["12-01", "12-13", "12-15"]);
}
