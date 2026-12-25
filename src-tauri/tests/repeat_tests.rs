//! Routines that repeat every few days or months: where they show, when they are due, and backups.

use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use studynexus_desktop_lib::db::backup_repo::{export_backup_json, import_backup_json, ImportMode};
use studynexus_desktop_lib::db::models::{
    CreateScheduleInput, NextUpEntry, ScheduleRecord, ScheduleRepeat, TimetableDayEntry,
    UpdateScheduleInput,
};
use studynexus_desktop_lib::db::{migrations, session_repo, timetable_repo, today_repo, Database};

const T0: &str = "2027-01-01T00:00:00+00:00";
const T1: &str = "2027-06-01T00:00:00+00:00";

fn utc(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

/// Noon in Dhaka on `date`.
fn noon(date: &str) -> DateTime<Utc> {
    utc(&format!("{date}T06:00:00Z"))
}

fn db() -> Database {
    let db = Database::open_in_memory().unwrap();
    db.conn()
        .execute("UPDATE settings SET timezone = 'Asia/Dhaka'", [])
        .unwrap();
    db
}

fn every(unit: &str, every: i64, until: Option<&str>) -> Option<ScheduleRepeat> {
    Some(ScheduleRepeat {
        unit: unit.into(),
        every,
        until: until.map(str::to_string),
    })
}

fn input(kind: &str, date: &str, repeat: Option<ScheduleRepeat>) -> CreateScheduleInput {
    CreateScheduleInput {
        title: "Rent".into(),
        kind: kind.into(),
        days_of_week: vec![],
        date: Some(date.into()),
        repeat,
        start_time: "09:00".into(),
        end_time: "10:00".into(),
        roadmap_id: None,
        color: None,
    }
}

/// Adds a routine that has existed since `T0`.
fn add(db: &Database, kind: &str, date: &str, repeat: Option<ScheduleRepeat>) -> ScheduleRecord {
    let record = timetable_repo::create_schedule(db.conn(), input(kind, date, repeat))
        .unwrap()
        .remove(0);
    db.conn()
        .execute(
            "UPDATE schedule SET created_at = ?2, updated_at = ?2 WHERE id = ?1",
            [&record.id, T0],
        )
        .unwrap();
    record
}

/// `(date, done)` of the routines on today's plan.
fn plan(db: &Database, now: DateTime<Utc>) -> Vec<(String, bool)> {
    today_repo::get_today_overview(db.conn(), now)
        .unwrap()
        .next_up
        .into_iter()
        .filter_map(|entry| match entry {
            NextUpEntry::Schedule(s) => Some((s.date, s.done)),
            _ => None,
        })
        .collect()
}

fn on(date: &str, done: bool) -> Vec<(String, bool)> {
    vec![(date.to_string(), done)]
}

#[test]
fn timetable_shows_each_repeat_with_its_own_tick() {
    let db = db();
    let lab = add(&db, "class", "2027-01-06", every("day", 14, None));
    today_repo::toggle_schedule_completion(db.conn(), &lab.id, "2027-01-20", true).unwrap();
    let shown = |weeks: i64| -> Vec<(String, bool)> {
        timetable_repo::get_timetable_week(db.conn(), noon("2027-01-06"), weeks)
            .unwrap()
            .days
            .into_iter()
            .flat_map(|day| day.entries)
            .filter_map(|entry| match entry {
                TimetableDayEntry::Schedule(s) => Some((s.date, s.done)),
                _ => None,
            })
            .collect()
    };
    assert_eq!(shown(0), on("2027-01-06", false));
    assert_eq!(shown(1), []);
    assert_eq!(shown(2), on("2027-01-20", true));
}

#[test]
fn a_missed_task_stays_due_until_ticked_or_replaced() {
    let db = db();
    let rent = add(&db, "task", "2027-01-05", every("month", 1, None));
    assert_eq!(plan(&db, noon("2027-01-04")), []);
    assert_eq!(plan(&db, noon("2027-01-05")), on("2027-01-05", false));
    assert_eq!(plan(&db, noon("2027-01-08")), on("2027-01-05", false));
    assert_eq!(plan(&db, noon("2027-02-05")), on("2027-02-05", false));

    // Ticked late: it shows as done for the rest of that day, then goes.
    today_repo::toggle_schedule_completion(db.conn(), &rent.id, "2027-02-05", true).unwrap();
    db.conn()
        .execute(
            "UPDATE schedule_completion SET updated_at = '2027-02-07T20:00:00+00:00'",
            [],
        )
        .unwrap();
    assert_eq!(plan(&db, noon("2027-02-08")), on("2027-02-05", true));
    assert_eq!(plan(&db, noon("2027-02-09")), []);
    assert_eq!(plan(&db, noon("2027-03-05")), on("2027-03-05", false));
}

#[test]
fn only_dated_tasks_stay_due() {
    let db = db();
    for kind in ["class", "event", "study", "work"] {
        add(&db, kind, "2027-01-05", every("month", 1, None));
    }
    let mut weekly = input("task", "", None);
    weekly.date = None;
    weekly.days_of_week = vec![2]; // 5 January 2027 is a Tuesday.
    timetable_repo::create_schedule(db.conn(), weekly).unwrap();
    assert_eq!(plan(&db, noon("2027-01-05")).len(), 5);
    assert_eq!(plan(&db, noon("2027-01-06")), []);

    add(&db, "task", "2027-01-05", None);
    assert_eq!(plan(&db, noon("2027-01-06")), on("2027-01-05", false));
}

#[test]
fn a_date_before_the_routine_was_added_is_not_overdue() {
    let db = db();
    add(&db, "task", "2026-12-05", every("month", 1, None));
    assert_eq!(plan(&db, noon("2027-01-03")), []);
    assert_eq!(plan(&db, noon("2027-01-05")), on("2027-01-05", false));
}

#[test]
fn a_repeat_can_be_changed_kept_and_removed() {
    let db = db();
    let id = add(&db, "class", "2027-01-05", every("month", 1, None)).id;
    let update = |input| timetable_repo::update_schedule(db.conn(), &id, input);

    let renamed = update(UpdateScheduleInput {
        title: Some("Fees".into()),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(renamed.repeat, every("month", 1, None));

    let changed = update(UpdateScheduleInput {
        repeat: Some(every("month", 2, Some("2027-06-30"))),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(changed.repeat, every("month", 2, Some("2027-06-30")));

    // The start date cannot pass the end date.
    assert!(update(UpdateScheduleInput {
        date: Some(Some("2027-07-01".into())),
        ..Default::default()
    })
    .is_err());

    let weekly = update(UpdateScheduleInput {
        date: Some(None),
        day_of_week: Some(Some(1)),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(weekly.repeat, None);
}

#[test]
fn bad_repeats_are_rejected() {
    let db = db();
    for bad in [
        every("year", 1, None),
        every("day", 0, None),
        every("month", 1, Some("2027-01-04")),
        every("month", 1, Some("soon")),
    ] {
        let result = timetable_repo::create_schedule(db.conn(), input("task", "2027-01-05", bad));
        assert!(result.is_err());
    }
    assert!(timetable_repo::list_schedules(db.conn())
        .unwrap()
        .is_empty());
}

#[test]
fn preview_lists_the_next_dates_from_today() {
    let db = db();
    let preview = |date: &str, repeat, now: &str| {
        timetable_repo::preview_repeat_dates(db.conn(), date, repeat, utc(now)).unwrap()
    };
    // 19:00 UTC on the 30th is already the 31st in Dhaka.
    assert_eq!(
        preview(
            "2026-12-31",
            every("month", 1, None),
            "2027-01-30T19:00:00Z"
        ),
        ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]
    );
    assert_eq!(
        preview("2027-01-05", every("day", 7, Some("2027-01-12")), T0),
        ["2027-01-05", "2027-01-12"]
    );
    assert_eq!(preview("2026-01-05", None, T0), Vec::<String>::new());
}

#[test]
fn analytics_counts_the_repeats_of_this_week() {
    let db = db();
    add(&db, "study", "2027-01-01", every("day", 2, None));
    let planned = session_repo::get_analytics_overview(db.conn(), noon("2027-01-06"))
        .unwrap()
        .planned_week_minutes;
    // Sunday 3 to Saturday 9 January holds the 3rd, 5th, 7th and 9th.
    assert_eq!(planned, 240);
}

fn exported(db: &Database) -> Value {
    serde_json::from_str(&export_backup_json(db.conn(), Utc::now()).unwrap()).unwrap()
}

fn import(db: &mut Database, backup: &Value, mode: ImportMode) {
    import_backup_json(db.conn_mut(), &backup.to_string(), mode, Utc::now()).unwrap();
}

fn only(db: &Database) -> ScheduleRecord {
    let mut all = timetable_repo::list_schedules(db.conn()).unwrap();
    assert_eq!(all.len(), 1);
    all.remove(0)
}

#[test]
fn backups_keep_the_repeat() {
    let source = db();
    add(
        &source,
        "task",
        "2027-01-31",
        every("month", 2, Some("2027-12-31")),
    );
    let backup = exported(&source);
    for mode in [ImportMode::Merge, ImportMode::Replace] {
        let mut target = db();
        import(&mut target, &backup, mode);
        assert_eq!(only(&target).repeat, every("month", 2, Some("2027-12-31")));
        assert_eq!(exported(&target)["schedules"], backup["schedules"]);
    }
}

#[test]
fn backups_from_before_repeats_still_import() {
    let source = db();
    add(&source, "class", "2027-01-05", None);
    let mut backup = exported(&source);
    backup["schedules"][0]
        .as_object_mut()
        .unwrap()
        .remove("repeat")
        .unwrap();
    let mut target = db();
    import(&mut target, &backup, ImportMode::Replace);
    assert_eq!(only(&target).repeat, None);
}

#[test]
fn an_edit_from_an_older_app_does_not_remove_the_repeat() {
    let mut db = db();
    add(&db, "class", "2027-01-05", every("day", 14, None));
    let mut backup = exported(&db);
    let row = &mut backup["schedules"][0];
    row["title"] = json!("Renamed");
    row["updatedAt"] = json!(T1);

    // An older app leaves the key out. An explicit null, tested below, does remove the repeat.
    let mut older = backup.clone();
    older["schedules"][0]
        .as_object_mut()
        .unwrap()
        .remove("repeat");
    import(&mut db, &older, ImportMode::Merge);
    assert_eq!(only(&db).title, "Renamed");
    assert_eq!(only(&db).repeat, every("day", 14, None));

    backup["schedules"][0]["repeat"] = Value::Null;
    backup["schedules"][0]["updatedAt"] = json!("2027-06-02T00:00:00+00:00");
    import(&mut db, &backup, ImportMode::Merge);
    assert_eq!(only(&db).repeat, None);
}

#[test]
fn an_unknown_repeat_keeps_the_routine_on_its_first_date() {
    let source = db();
    add(&source, "class", "2027-01-05", every("day", 14, None));
    let mut backup = exported(&source);
    backup["schedules"][0]["repeat"]["unit"] = json!("lunar");
    let mut target = db();
    import(&mut target, &backup, ImportMode::Replace);
    assert_eq!(only(&target).date.as_deref(), Some("2027-01-05"));
    assert_eq!(only(&target).repeat, None);
}

#[test]
fn upgrading_keeps_existing_routines_and_ticks() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("studynexus.db");
    let backups = tmp.path().join("backups");
    {
        let old = &migrations::MIGRATIONS[..7];
        let (db, _) = Database::open_at_with_migrations(&path, &backups, old).unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO schedule (id, title, day_of_week, start_time, end_time, created_at, updated_at)
                    VALUES ('w', 'Lecture', 2, '09:00', '10:00', '{T0}', '{T0}');
                 INSERT INTO schedule_completion (id, schedule_id, date, created_at, updated_at)
                    VALUES ('c', 'w', '2027-01-05', '{T0}', '{T0}');"
            ))
            .unwrap();
    }
    let db = Database::open_at(&path, &backups).unwrap();
    assert_eq!(only(&db).day_of_week, Some(2));
    assert_eq!(only(&db).repeat, None);
    db.conn()
        .execute("UPDATE settings SET timezone = 'UTC'", [])
        .unwrap();
    assert_eq!(plan(&db, noon("2027-01-05")), on("2027-01-05", true));
}
