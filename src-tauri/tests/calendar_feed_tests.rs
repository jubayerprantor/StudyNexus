//! Imported calendars and Markdown export, checked through the database.

use chrono::{DateTime, Utc};
use rusqlite::params;
use studynexus_core::parser::parse_markdown_table;
use studynexus_desktop_lib::db::backup_repo::export_roadmap_markdown;
use studynexus_desktop_lib::db::models::{NextUpEntry, TimetableDayEntry};
use studynexus_desktop_lib::db::{timetable_repo, today_repo, Database};
use studynexus_desktop_lib::desktop::{evaluate_due_reminders, StoredDesktopPrefs};

const MULTI_DAY: &str = "BEGIN:VCALENDAR
BEGIN:VEVENT
UID:trip
SUMMARY:Trip
DTSTART:20261207T100000Z
DTEND:20261209T100000Z
END:VEVENT
BEGIN:VEVENT
UID:bad
SUMMARY:Bad
DTSTART:soon
END:VEVENT
END:VCALENDAR";

fn at(time: &str) -> DateTime<Utc> {
    time.parse().unwrap()
}

fn database_with_feed() -> (Database, String) {
    let db = Database::open_in_memory().unwrap();
    db.conn()
        .execute("UPDATE settings SET timezone = 'UTC'", [])
        .unwrap();
    let source = timetable_repo::save_ics_source(
        db.conn(),
        "Uni",
        "file",
        None,
        MULTI_DAY,
        None,
        at("2026-12-07T08:00:00Z"),
    )
    .unwrap();
    assert_eq!((source.event_count, source.skipped_events), (1, 1));
    (db, source.id)
}

fn week_titles(db: &Database) -> Vec<(String, String)> {
    let week =
        timetable_repo::get_timetable_week(db.conn(), at("2026-12-07T08:00:00Z"), 0).unwrap();
    week.days
        .into_iter()
        .flat_map(|day| day.entries)
        .filter_map(|entry| match entry {
            TimetableDayEntry::Ics(item) => Some((item.date, item.title)),
            _ => None,
        })
        .collect()
}

#[test]
fn an_unreadable_feed_does_not_hide_the_others() {
    let (db, id) = database_with_feed();
    db.conn()
        .execute(
            "INSERT INTO calendar_source (id, name, source_kind, raw_ics, created_at, updated_at)
             VALUES ('broken', 'Broken', 'file', 'not a calendar', ?1, ?1)",
            params!["2026-12-07T00:00:00Z"],
        )
        .unwrap();
    let trip = |day: &str| (format!("2026-12-{day}"), "Trip".to_string());
    assert_eq!(week_titles(&db), [trip("07"), trip("08"), trip("09")]);

    // A changed feed shows at once, although parsed feeds are cached.
    let renamed = MULTI_DAY.replace("SUMMARY:Trip", "SUMMARY:Tour");
    timetable_repo::update_ics_source_raw(db.conn(), &id, &renamed, at("2026-12-07T09:00:00Z"))
        .unwrap();
    assert!(week_titles(&db).iter().all(|(_, title)| title == "Tour"));
}

#[test]
fn reminders_fire_only_on_the_day_an_event_starts() {
    let (db, _) = database_with_feed();
    let prefs = StoredDesktopPrefs {
        class_reminder_minutes: 10,
        ..Default::default()
    };
    let reminders_at = |time: &str| {
        let overview = today_repo::get_today_overview(db.conn(), at(time)).unwrap();
        assert!(overview
            .next_up
            .iter()
            .any(|entry| matches!(entry, NextUpEntry::Ics(_))));
        let mut fired = Default::default();
        evaluate_due_reminders(
            at(time),
            chrono_tz::UTC,
            &overview,
            true,
            0,
            &prefs,
            &mut fired,
        )
        .len()
    };
    assert_eq!(reminders_at("2026-12-07T09:50:30Z"), 1);
    // The second day starts at 00:00, and its reminder would be due the evening before.
    assert_eq!(reminders_at("2026-12-08T09:50:30Z"), 0);
}

#[test]
fn a_class_just_after_midnight_is_reminded_the_evening_before() {
    let feed = MULTI_DAY.replace("SUMMARY:Trip", "SUMMARY:Night lab");
    let (db, id) = database_with_feed();
    timetable_repo::update_ics_source_raw(db.conn(), &id, &feed, at("2026-12-01T09:00:00Z"))
        .unwrap();
    db.conn()
        .execute_batch(
            "INSERT INTO schedule (id, title, kind, day_of_week, start_time, end_time, created_at, updated_at)
             VALUES ('late', 'Night class', 'class', 5, '00:05', '01:00', '2026', '2026');",
        )
        .unwrap();
    let prefs = StoredDesktopPrefs {
        class_reminder_minutes: 10,
        ..Default::default()
    };
    // Friday 11 December 2026 starts five minutes later.
    let now = at("2026-12-10T23:55:30Z");
    let tomorrow =
        today_repo::get_today_overview(db.conn(), now + chrono::Duration::minutes(10)).unwrap();
    let today = today_repo::get_today_overview(db.conn(), now).unwrap();
    let mut fired = Default::default();
    let mut titles = Vec::new();
    for _ in 0..2 {
        for day in [&today, &tomorrow] {
            titles.extend(
                evaluate_due_reminders(now, chrono_tz::UTC, day, true, 0, &prefs, &mut fired)
                    .into_iter()
                    .map(|r| r.title),
            );
        }
    }
    assert_eq!(titles, ["Night class in 10 min"]);
}

#[test]
fn an_exported_roadmap_imports_unchanged() {
    let db = Database::open_in_memory().unwrap();
    db.conn()
        .execute_batch(
            "INSERT INTO roadmap (id, name, description, created_at, updated_at)
             VALUES ('r', 'R', 'Mon | day off', '2026', '2026');
             INSERT INTO milestone (id, roadmap_id, day_number, title, objective, duration_days, created_at, updated_at)
             VALUES ('m1', 'r', 1, 'A | B', NULL, 4, '2026', '2026'),
                    ('m2', 'r', 5, 'Vec<T>', 'x < y', 2, '2026', '2026');
             INSERT INTO topic (id, milestone_id, title, done, position, created_at, updated_at)
             VALUES ('t1', 'm1', 'Arrays [1D]; basics', 1, 0, '2026', '2026'),
                    ('t2', 'm1', 'C', 0, 1, '2026', '2026');",
        )
        .unwrap();
    let rows =
        parse_markdown_table(&export_roadmap_markdown(db.conn(), "r", true).unwrap()).unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(
        (rows[0].title.as_str(), rows[0].objective.as_str()),
        ("A | B", "")
    );
    assert_eq!(rows[0].duration_days, 4);
    let topics: Vec<_> = rows[0]
        .topics
        .iter()
        .map(|t| (t.title.as_str(), t.done))
        .collect();
    assert_eq!(topics, [("Arrays [1D]; basics", true), ("C", false)]);
    assert_eq!(
        (rows[1].title.as_str(), rows[1].objective.as_str()),
        ("Vec<T>", "x < y")
    );
    assert!(rows[1].topics.is_empty());
}

#[test]
fn repeating_tasks_and_study_blocks_are_reminded_at_their_start() {
    let (db, _) = database_with_feed();
    // Thursday 10 December 2026.
    db.conn()
        .execute_batch(
            "INSERT INTO schedule (id, title, kind, day_of_week, date, start_time, end_time, created_at, updated_at) VALUES
             ('rev', 'Revision', 'study', 4, NULL, '18:00', '19:00', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
             ('lec', 'Lecture', 'class', 4, NULL, '18:00', '19:00', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
             ('rent', 'Pay rent', 'task', NULL, '2026-12-09', '18:00', '18:15', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
             ('bins', 'Bins out', 'task', NULL, '2026-12-10', '18:00', '18:15', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');",
        )
        .unwrap();
    let titles = |now: &str, enabled: bool, done: bool| {
        let now = at(now);
        if done {
            today_repo::toggle_schedule_completion(db.conn(), "bins", "2026-12-10", true).unwrap();
        }
        let day = today_repo::get_today_overview(db.conn(), now).unwrap();
        let prefs = StoredDesktopPrefs {
            task_reminders_enabled: enabled,
            ..Default::default()
        };
        let mut found: Vec<String> = Vec::new();
        let mut fired = Default::default();
        for _ in 0..2 {
            found.extend(
                evaluate_due_reminders(now, chrono_tz::UTC, &day, true, 0, &prefs, &mut fired)
                    .into_iter()
                    .map(|r| r.title),
            );
        }
        found.sort();
        found
    };
    // The overdue rent is still on Today, but it was reminded yesterday.
    assert_eq!(
        titles("2026-12-10T18:00:30Z", true, false),
        ["Task reminder: Bins out", "Time to study: Revision"]
    );
    assert!(titles("2026-12-10T18:00:30Z", false, false).is_empty());
    assert!(titles("2026-12-10T17:50:30Z", true, false)
        .iter()
        .all(|t| t == "Lecture in 10 min"));
    assert_eq!(
        titles("2026-12-10T18:00:30Z", true, true),
        ["Time to study: Revision"]
    );
}
