//! Regression tests: edited session times and overdue one-off tasks.

use chrono::{DateTime, Utc};
use serde_json::json;
use studynexus_desktop_lib::db::models::{
    CreateOneOffTaskInput, LogSessionInput, NextUpEntry, SessionRecord, UpdateSessionInput,
};
use studynexus_desktop_lib::db::{session_repo, settings_repo, today_repo, Database};

fn utc(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

fn db_in(timezone: &str) -> Database {
    let db = Database::open_in_memory().unwrap();
    let patch = serde_json::from_value(json!({ "timezone": timezone })).unwrap();
    settings_repo::update_settings(db.conn(), patch).unwrap();
    db
}

fn log_at(db: &mut Database, at: &str) -> SessionRecord {
    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: None,
            subject_id: None,
            topic_id: None,
            title: "Graphs".into(),
            mode: None,
            duration_minutes: 30,
            interruptions: 0,
            notes: None,
            occurred_at: Some(utc(at)),
        },
    )
    .unwrap()
}

fn edit(db: &mut Database, id: &str, title: &str, date: &str) -> SessionRecord {
    session_repo::update_session(
        db.conn_mut(),
        id,
        UpdateSessionInput {
            title: Some(title.into()),
            local_date: Some(date.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

#[test]
fn editing_a_session_keeps_its_time_of_day() {
    let mut db = db_in("America/New_York");
    // 21:15 on 5 March in New York (UTC-5).
    let session = log_at(&mut db, "2026-03-06T02:15:00Z");
    assert_eq!(session.local_date, "2026-03-05");

    let renamed = edit(&mut db, &session.id, "Trees", "2026-03-05");
    assert_eq!(renamed.title, "Trees");
    assert_eq!(renamed.created_at, session.created_at);

    // Daylight saving time starts on 8 March, so 21:15 on the 10th is UTC-4.
    let moved = edit(&mut db, &session.id, "Trees", "2026-03-10");
    assert_eq!(moved.local_date, "2026-03-10");
    assert_eq!(utc(&moved.created_at), utc("2026-03-11T01:15:00Z"));
}

#[test]
fn moving_a_session_into_the_skipped_hour_stays_on_that_day() {
    let mut db = db_in("America/New_York");
    // 02:30 on 5 March. That time does not exist on 8 March.
    let session = log_at(&mut db, "2026-03-05T07:30:00Z");
    let moved = edit(&mut db, &session.id, "Graphs", "2026-03-08");
    assert_eq!(moved.local_date, "2026-03-08");
    assert_eq!(utc(&moved.created_at), utc("2026-03-08T07:30:00Z"));
}

fn tasks_today(db: &Database, now: DateTime<Utc>) -> Vec<(String, String, bool)> {
    today_repo::get_today_overview(db.conn(), now)
        .unwrap()
        .next_up
        .into_iter()
        .filter_map(|entry| match entry {
            NextUpEntry::OneOff(o) => Some((o.title, o.date, o.done)),
            _ => None,
        })
        .collect()
}

#[test]
fn unfinished_tasks_stay_on_today_until_they_are_done() {
    let db = db_in("Asia/Dhaka");
    // 02:00 on 10 December in Dhaka (UTC+6), still the 9th in UTC.
    let now = utc("2026-12-09T20:00:00Z");
    for (title, date) in [
        ("Overdue", "2026-12-07"),
        ("Done today", "2026-12-08"),
        ("Done yesterday", "2026-12-08"),
        ("Today", "2026-12-10"),
        ("Tomorrow", "2026-12-11"),
    ] {
        let input = CreateOneOffTaskInput {
            title: title.into(),
            time: None,
            date: Some(date.into()),
        };
        today_repo::create_one_off_task(db.conn(), input, now).unwrap();
    }
    for (title, done_at) in [
        ("Done today", "2026-12-09T19:00:00+00:00"),
        ("Done yesterday", "2026-12-09T17:00:00+00:00"),
    ] {
        db.conn()
            .execute(
                "UPDATE one_off_task SET completed_at = ?2 WHERE title = ?1",
                [title, done_at],
            )
            .unwrap();
    }

    let row = |title: &str, date: &str, done| (title.to_string(), date.to_string(), done);
    assert_eq!(
        tasks_today(&db, now),
        [
            row("Overdue", "2026-12-07", false),
            row("Done today", "2026-12-08", true),
            row("Today", "2026-12-10", false),
        ]
    );
}
