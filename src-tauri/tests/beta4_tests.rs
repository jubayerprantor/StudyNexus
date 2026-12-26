use std::collections::HashSet;

use chrono::{DateTime, Utc};
use serde_json::json;
use studynexus_desktop_lib::db::models::{
    AddResourceInput, CreateMilestoneInput, CreateOneOffTaskInput, CreateRoadmapInput,
    CreateScheduleInput, CreateTopicInput, LogSessionInput, NextUpEntry, NextUpOneOffItem,
    NextUpScheduleItem, TodayOverview, UpdateCalendarSourceInput, UpdateOneOffTaskInput,
    UpdateResourceInput, UpdateScheduleInput, UpdateSessionInput,
};
use studynexus_desktop_lib::db::{
    roadmap_repo, session_repo, settings_repo, timetable_repo, today_repo, topic_repo, Database,
};
use studynexus_desktop_lib::desktop::{
    delete_all_custom_themes, delete_custom_theme, evaluate_due_reminders, install_custom_theme,
    list_installed_themes, load_stored_prefs, match_system_theme_on_first_launch,
    save_stored_prefs, starter_theme_template_json, StoredDesktopPrefs,
};

#[test]
fn schedule_and_calendar_source_updates_and_bulk_delete() {
    let db = Database::open_in_memory().unwrap();
    let created = timetable_repo::create_schedule(
        db.conn(),
        CreateScheduleInput {
            title: "Gym (Abs)".into(),
            kind: "event".into(),
            days_of_week: vec![1],
            date: None,
            repeat: None,
            start_time: "06:15".into(),
            end_time: "07:15".into(),
            roadmap_id: None,
            color: None,
        },
    )
    .unwrap();
    let sched_id = created[0].id.clone();

    let updated = timetable_repo::update_schedule(
        db.conn(),
        &sched_id,
        UpdateScheduleInput {
            title: Some("Gym Workout".into()),
            kind: Some("task".into()),
            start_time: Some("07:00".into()),
            end_time: Some("08:00".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(updated.title, "Gym Workout");
    assert_eq!(updated.kind, "task");
    assert_eq!(updated.start_time, "07:00");

    let ics = timetable_repo::save_ics_source(
        db.conn(),
        "Uni Feed",
        "url",
        Some("https://example.com/cal.ics"),
        "BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR\n",
        None,
        Utc::now(),
    )
    .unwrap();
    let ics_updated = timetable_repo::update_calendar_source(
        db.conn(),
        &ics.id,
        UpdateCalendarSourceInput {
            name: Some("University Schedule".into()),
            color: Some("#2E8B84".into()),
            active: Some(false),
            ical_url: None,
        },
    )
    .unwrap();
    assert_eq!(ics_updated.name, "University Schedule");
    assert_eq!(ics_updated.color, "#2E8B84");
    assert!(!ics_updated.active);

    let mut db_mut = db;
    let deleted =
        timetable_repo::bulk_delete_timetable_items(db_mut.conn_mut(), &[sched_id], &[]).unwrap();
    assert_eq!(deleted, 1);
    assert!(timetable_repo::list_schedules(db_mut.conn())
        .unwrap()
        .is_empty());
}

#[test]
fn one_off_task_edit_and_move_to_tomorrow() {
    let db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        serde_json::from_value(json!({ "timezone": "UTC" })).unwrap(),
    )
    .unwrap();

    let now: DateTime<Utc> = "2026-06-10T12:00:00Z".parse().unwrap();
    let t1 = today_repo::create_one_off_task(
        db.conn(),
        CreateOneOffTaskInput {
            title: "Read chapter 3".into(),
            time: Some("18:00".into()),
            date: Some("2026-06-10".into()),
        },
        now,
    )
    .unwrap();
    let t2 = today_repo::create_one_off_task(
        db.conn(),
        CreateOneOffTaskInput {
            title: "Submit lab".into(),
            time: None,
            date: Some("2026-06-10".into()),
        },
        now,
    )
    .unwrap();

    let edited = today_repo::update_one_off_task(
        db.conn(),
        &t1.id,
        UpdateOneOffTaskInput {
            title: Some("Read chapter 4".into()),
            date: None,
            time: Some(Some("19:30".into())),
        },
    )
    .unwrap();
    assert_eq!(edited.title, "Read chapter 4");
    assert_eq!(edited.time.as_deref(), Some("19:30"));

    let moved_one = today_repo::move_one_off_task_to_tomorrow(db.conn(), &t1.id, now).unwrap();
    assert_eq!(moved_one.date, "2026-06-11");

    let moved_rest = today_repo::move_unfinished_tasks_to_tomorrow(db.conn(), now).unwrap();
    assert_eq!(moved_rest, 1);

    let overview = today_repo::get_today_overview(db.conn(), now).unwrap();
    let has_t2_today = overview.next_up.iter().any(|e| match e {
        NextUpEntry::OneOff(o) => o.id == t2.id,
        _ => false,
    });
    assert!(!has_t2_today);
}

#[test]
fn session_update_recomputes_local_date_and_bulk_deletes() {
    let mut db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        serde_json::from_value(json!({ "timezone": "America/Chicago" })).unwrap(),
    )
    .unwrap();

    let s1 = session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: None,
            subject_id: None,
            topic_id: None,
            title: "Algorithms".into(),
            mode: Some("focus".into()),
            duration_minutes: 30,
            interruptions: 0,
            notes: None,
            occurred_at: Some("2026-06-10T18:00:00Z".parse().unwrap()),
        },
    )
    .unwrap();
    assert_eq!(s1.local_date, "2026-06-10");

    // 03:00Z on June 11 is 22:00 on June 10 in America/Chicago (CDT = UTC-5)
    let updated = session_repo::update_session(
        db.conn_mut(),
        &s1.id,
        UpdateSessionInput {
            title: Some("Algorithms Review".into()),
            duration_minutes: Some(45),
            occurred_at: Some("2026-06-11T03:00:00Z".parse().unwrap()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(updated.title, "Algorithms Review");
    assert_eq!(updated.duration_minutes, 45);
    assert_eq!(updated.local_date, "2026-06-10");

    let deleted = session_repo::bulk_delete_sessions(db.conn_mut(), &[s1.id]).unwrap();
    assert_eq!(deleted, 1);
}

#[test]
fn roadmap_resource_update_topic_move_and_logged_minutes_rollup() {
    let mut db = Database::open_in_memory().unwrap();
    let created = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Python AI".into(),
            description: None,
            color: None,
            icon: None,
            status: None,
            target_days: Some(2),
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![
                CreateMilestoneInput {
                    day_number: Some(1),
                    title: "Day 1".into(),
                    objective: None,
                    duration_days: Some(1),
                    topics: vec![CreateTopicInput {
                        title: "NumPy".into(),
                        done: false,
                    }],
                },
                CreateMilestoneInput {
                    day_number: Some(2),
                    title: "Day 2".into(),
                    objective: None,
                    duration_days: Some(1),
                    topics: vec![CreateTopicInput {
                        title: "Pandas".into(),
                        done: true,
                    }],
                },
            ],
            markdown: None,
        },
    )
    .unwrap();

    let res = roadmap_repo::add_resource(
        db.conn(),
        AddResourceInput {
            roadmap_id: created.roadmap.id.clone(),
            title: "Docs".into(),
            url: "https://numpy.org".into(),
            resource_type: "youtube".into(),
        },
    )
    .unwrap();
    let res_updated = roadmap_repo::update_resource(
        db.conn(),
        &res.id,
        UpdateResourceInput {
            title: Some("NumPy Docs".into()),
            resource_type: Some("doc".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(res_updated.title, "NumPy Docs");
    assert_eq!(res_updated.resource_type, "doc");

    let numpy_topic_id = created.milestones[0].topics[0].id.clone();
    let day2_id = created.milestones[1].id.clone();

    // Log 40m on NumPy topic, then move it to Day 2
    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: Some(created.roadmap.id.clone()),
            subject_id: None,
            topic_id: Some(numpy_topic_id.clone()),
            title: "NumPy Practice".into(),
            mode: Some("focus".into()),
            duration_minutes: 40,
            interruptions: 0,
            notes: None,
            occurred_at: None,
        },
    )
    .unwrap();

    let moved =
        topic_repo::move_topic_to_milestone(db.conn_mut(), &numpy_topic_id, &day2_id).unwrap();
    assert_eq!(moved.milestone_id, day2_id);
    assert_eq!(moved.logged_minutes, 40);

    let detail = roadmap_repo::get_roadmap(db.conn(), &created.roadmap.id).unwrap();
    assert_eq!(detail.milestones[0].topics.len(), 0);
    assert_eq!(detail.milestones[1].topics.len(), 2);
    assert_eq!(detail.milestones[1].logged_minutes, 40);
    assert_eq!(detail.milestones[1].status, "partial");
}

#[test]
fn delete_custom_theme_resets_default_and_active_slots() {
    let temp = tempfile::tempdir().unwrap();
    let config_dir = temp.path().join("config");
    let data_dir = temp.path().join("data");

    let installed = install_custom_theme(
        &config_dir,
        "midnight.sntheme",
        &starter_theme_template_json(),
    )
    .unwrap();
    let prefs = StoredDesktopPrefs {
        active_theme: installed.id.clone(),
        default_dark_theme: installed.id.clone(),
        ..Default::default()
    };
    save_stored_prefs(&data_dir, &prefs).unwrap();

    assert!(delete_custom_theme(&config_dir, &data_dir, "../evil.sntheme").is_err());

    let updated = delete_custom_theme(&config_dir, &data_dir, &installed.file_name).unwrap();
    assert_eq!(updated.default_dark_theme, "dark");
    assert_eq!(updated.active_theme, "dark");
    assert_eq!(load_stored_prefs(&data_dir).default_dark_theme, "dark");
}

#[test]
fn deleting_every_custom_theme_goes_back_to_a_built_in_one() {
    let temp = tempfile::tempdir().unwrap();
    let (config_dir, data_dir) = (temp.path().join("config"), temp.path().join("data"));
    let install =
        |name: &str| install_custom_theme(&config_dir, name, &starter_theme_template_json());
    let active = install("midnight.sntheme").unwrap();
    install("dawn.sntheme").unwrap();
    let prefs = StoredDesktopPrefs {
        active_theme: active.id.clone(),
        default_dark_theme: active.id,
        ..Default::default()
    };
    save_stored_prefs(&data_dir, &prefs).unwrap();

    delete_all_custom_themes(&config_dir, &data_dir).unwrap();
    assert!(list_installed_themes(&config_dir).is_empty());
    assert_eq!(load_stored_prefs(&data_dir).active_theme, "dark");
}

#[test]
fn only_a_new_installation_follows_the_system_theme() {
    let temp = tempfile::tempdir().unwrap();
    let theme_after = |name: &str, light: bool, setup: &dyn Fn(&std::path::Path)| {
        let dir = temp.path().join(name);
        std::fs::create_dir_all(&dir).unwrap();
        setup(&dir);
        match_system_theme_on_first_launch(&dir, light);
        load_stored_prefs(&dir).active_theme
    };

    assert_eq!(theme_after("new-light", true, &|_| {}), "light");
    assert_eq!(theme_after("new-dark", false, &|_| {}), "dark");
    // Used before, without ever changing a setting.
    let with_database = |dir: &std::path::Path| {
        std::fs::write(dir.join("studynexus.db"), b"").unwrap();
    };
    assert_eq!(theme_after("used", true, &with_database), "dark");
    let with_prefs = |dir: &std::path::Path| {
        let prefs = StoredDesktopPrefs {
            active_theme: "midnight".into(),
            ..Default::default()
        };
        save_stored_prefs(dir, &prefs).unwrap();
    };
    assert_eq!(theme_after("custom", true, &with_prefs), "midnight");
}

#[test]
fn reminder_evaluator_dedups_by_trigger_time_and_respects_wake_window() {
    let tz: chrono_tz::Tz = "UTC".parse().unwrap();
    let prefs = StoredDesktopPrefs {
        class_reminder_minutes: 10,
        task_reminders_enabled: true,
        streak_nudge_enabled: true,
        streak_nudge_time: "20:00".into(),
        ..Default::default()
    };

    let mut overview = TodayOverview {
        today_date: "2026-06-10".into(),
        date_label: "Wed, Jun 10".into(),
        greeting_period: "morning".into(),
        is_empty: false,
        week_days: vec![],
        week_total_minutes: 0,
        daily_goal_minutes: 60,
        next_up: vec![
            NextUpEntry::Schedule(NextUpScheduleItem {
                id: "s1".into(),
                date: "2026-06-10".into(),
                stays_due: false,
                skipped: false,
                title: "Calculus".into(),
                kind: "class".into(),
                start_time: "09:00".into(),
                end_time: "10:00".into(),
                roadmap_id: None,
                roadmap_name: None,
                color: None,
                done: false,
            }),
            NextUpEntry::OneOff(NextUpOneOffItem {
                id: "t1".into(),
                title: "Turn in homework".into(),
                date: "2026-06-10".into(),
                time: Some("14:00".into()),
                done: false,
            }),
            NextUpEntry::OneOff(NextUpOneOffItem {
                id: "t0".into(),
                title: "Overdue task".into(),
                date: "2026-06-09".into(),
                time: Some("08:50".into()),
                done: false,
            }),
        ],
        available_topics: vec![],
        all_available_topics: vec![],
    };

    let mut fired = HashSet::new();

    // At 08:50:30, Calculus pre-reminder (trigger 08:50) is within [0..=2 min]
    let t_0850: DateTime<Utc> = "2026-06-10T08:50:30Z".parse().unwrap();
    let due1 = evaluate_due_reminders(t_0850, tz, &overview, false, 3, &prefs, &mut fired);
    assert_eq!(due1.len(), 1);
    assert!(due1[0].title.contains("Calculus"));

    // 30s later, same trigger_time does not re-fire
    let due2 = evaluate_due_reminders(
        "2026-06-10T08:51:00Z".parse().unwrap(),
        tz,
        &overview,
        false,
        3,
        &prefs,
        &mut fired,
    );
    assert!(due2.is_empty());

    // Editing Calculus to 10:00 changes trigger_time to 09:50, so it fires again at 09:50
    if let NextUpEntry::Schedule(ref mut s) = overview.next_up[0] {
        s.start_time = "10:00".into();
    }
    let due3 = evaluate_due_reminders(
        "2026-06-10T09:50:10Z".parse().unwrap(),
        tz,
        &overview,
        false,
        3,
        &prefs,
        &mut fired,
    );
    assert_eq!(due3.len(), 1);

    // Waking from sleep at 14:10 does NOT blast the 14:00 task reminder (> 2 min window)
    let due_stale = evaluate_due_reminders(
        "2026-06-10T14:10:00Z".parse().unwrap(),
        tz,
        &overview,
        false,
        3,
        &prefs,
        &mut fired,
    );
    assert!(due_stale.is_empty());

    // At 20:01:00, streak nudge fires when today_qualified = false
    let due_nudge = evaluate_due_reminders(
        "2026-06-10T20:01:00Z".parse().unwrap(),
        tz,
        &overview,
        false,
        3,
        &prefs,
        &mut fired,
    );
    assert_eq!(due_nudge.len(), 1);
    assert_eq!(due_nudge[0].title, "Study streak reminder");
}
