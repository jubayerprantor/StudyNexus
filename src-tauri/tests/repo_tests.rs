use chrono::{DateTime, Utc};
use serde_json::json;
use studynexus_desktop_lib::db::backup_repo::ImportMode;
use studynexus_desktop_lib::db::models::{
    AddResourceInput, CreateMilestoneInput, CreateOneOffTaskInput, CreateRoadmapInput,
    CreateScheduleInput, CreateSubjectInput, CreateTopicInput, LogSessionInput, NextUpEntry,
    RoadmapListFilter, SessionFilter, TimetableDayEntry, UpdateMilestoneInput, UpdateRoadmapInput,
    UpdateSettingsInput, UpdateStreakPolicyInput,
};
use studynexus_desktop_lib::db::{
    backup_repo, roadmap_repo, session_repo, settings_repo, timetable_repo, today_repo, topic_repo,
    Database, DbError,
};

#[test]
fn settings_update_and_quote_resolution() {
    let db = Database::open_in_memory().unwrap();
    let initial = settings_repo::get_settings(db.conn()).unwrap();
    assert!(studynexus_core::streak::parse_timezone(&initial.timezone).is_ok());
    assert!(initial.show_quote);

    let patch: UpdateSettingsInput = serde_json::from_value(json!({
        "timezone": "America/Chicago",
        "nickname": "Prantor",
        "dailyGoalMinutes": 90,
        "customQuoteText": "Ship small steps daily.",
        "customQuoteAuthor": "Owner"
    }))
    .unwrap();
    let updated = settings_repo::update_settings(db.conn(), patch).unwrap();
    assert_eq!(updated.timezone, "America/Chicago");
    assert_eq!(updated.nickname.as_deref(), Some("Prantor"));
    assert_eq!(updated.daily_goal_minutes, 90);

    let now: DateTime<Utc> = "2026-06-01T15:00:00Z".parse().unwrap();
    let custom_q = settings_repo::get_daily_quote(db.conn(), now)
        .unwrap()
        .unwrap();
    assert!(custom_q.is_custom);
    assert_eq!(custom_q.text, "Ship small steps daily.");
    assert_eq!(custom_q.author, "Owner");

    // Clearing custom quote reverts to bundled 12-quote list.
    let clear_patch: UpdateSettingsInput = serde_json::from_value(json!({
        "customQuoteText": null,
        "customQuoteAuthor": null
    }))
    .unwrap();
    settings_repo::update_settings(db.conn(), clear_patch).unwrap();
    let bundled_q = settings_repo::get_daily_quote(db.conn(), now)
        .unwrap()
        .unwrap();
    assert!(!bundled_q.is_custom);
    assert!(!bundled_q.text.is_empty());

    // Invalid timezone fails cleanly.
    let bad = settings_repo::update_settings(
        db.conn(),
        UpdateSettingsInput {
            timezone: Some("Mars/Olympus".into()),
            ..Default::default()
        },
    );
    assert!(matches!(bad, Err(DbError::CoreStreak(_))));
}

#[test]
fn roadmap_markdown_create_archive_restore_and_permanent_delete() {
    let mut db = Database::open_in_memory().unwrap();
    let subj = roadmap_repo::create_subject(
        db.conn(),
        CreateSubjectInput {
            name: "Computer Science".into(),
            color: Some("#2e8b84".into()),
            icon: None,
        },
    )
    .unwrap();
    assert_eq!(subj.color, "#2E8B84");

    // Non-curated swatch is rejected.
    let bad_color = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Invalid Swatch".into(),
            description: None,
            color: Some("#FF00FF".into()),
            icon: None,
            status: None,
            target_days: None,
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![],
            markdown: None,
        },
    );
    assert!(matches!(bad_color, Err(DbError::Validation(_))));

    let detail = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: Some(subj.id.clone()),
            name: "Rust Systems".into(),
            description: Some("Core systems track".into()),
            color: Some("#3d6fb3".into()),
            icon: None,
            status: Some("active".into()),
            target_days: Some(30),
            default_timer_style: Some("pomodoro".into()),
            scratchpad: Some("Notes".into()),
            is_pinned: true,
            milestones: vec![],
            markdown: Some(
                "| Day | Milestone | Objective | Topics | Duration |\n| --- | --- | --- | --- | --- |\n| 1 | Ownership | Memory safety | [x] Moves\\n[x] Borrows | 4 |\n| 2 | Async | Futures | [ ] Pinning\\n[ ] Tokio | 6 |".into(),
            ),
        },
    )
    .unwrap();

    assert_eq!(detail.roadmap.color, "#3D6FB3");
    assert_eq!(detail.milestones.len(), 2);
    assert_eq!(detail.milestones[0].status, "completed");
    assert_eq!(detail.milestones[1].status, "pending");
    assert_eq!(detail.roadmap.completed_topics, 2);
    assert_eq!(detail.roadmap.total_topics, 4);

    // Log a session against this roadmap.
    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: Some(detail.roadmap.id.clone()),
            subject_id: None,
            topic_id: Some(detail.milestones[1].topics[0].id.clone()),
            title: "Async study".into(),
            mode: None,
            duration_minutes: 40,
            interruptions: 0,
            notes: None,
            occurred_at: Some("2026-06-01T14:00:00Z".parse().unwrap()),
        },
    )
    .unwrap();

    // Archiving hides from Active, shows in Archived, and preserves all-time topic/milestone counts.
    let archived = roadmap_repo::archive_roadmap(db.conn(), &detail.roadmap.id).unwrap();
    assert!(archived.archived_at.is_some());
    assert!(!archived.is_pinned);
    assert!(
        roadmap_repo::list_roadmaps(db.conn(), RoadmapListFilter::Active)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        roadmap_repo::list_roadmaps(db.conn(), RoadmapListFilter::Archived)
            .unwrap()
            .len(),
        1
    );

    let stats_archived =
        session_repo::get_stats(db.conn(), "2026-06-01T16:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(stats_archived.all_time_completed_topics, 2);
    assert_eq!(stats_archived.all_time_completed_milestones, 1);
    assert_eq!(stats_archived.total_minutes, 40);

    // Restore brings it back to Active.
    roadmap_repo::restore_roadmap(db.conn(), &detail.roadmap.id).unwrap();
    assert_eq!(
        roadmap_repo::list_roadmaps(db.conn(), RoadmapListFilter::Active)
            .unwrap()
            .len(),
        1
    );

    // Permanent delete removes roadmap/milestones/topics while keeping session minutes intact.
    roadmap_repo::delete_roadmap_permanently(db.conn(), &detail.roadmap.id).unwrap();
    let stats_deleted =
        session_repo::get_stats(db.conn(), "2026-06-01T16:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(stats_deleted.all_time_completed_topics, 0);
    assert_eq!(stats_deleted.all_time_completed_milestones, 0);
    assert_eq!(stats_deleted.total_minutes, 40);

    let sessions = session_repo::list_sessions(db.conn(), SessionFilter::default()).unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].roadmap_id, None);
    assert_eq!(sessions[0].topic_id, None);
}

#[test]
fn topic_toggles_roll_up_milestone_status_and_promote_planned_roadmap() {
    let mut db = Database::open_in_memory().unwrap();
    let detail = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Algorithms".into(),
            description: None,
            color: None,
            icon: None,
            status: Some("planned".into()),
            target_days: None,
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![CreateMilestoneInput {
                day_number: Some(1),
                title: "Graphs".into(),
                objective: None,
                duration_days: Some(5),
                topics: vec![
                    CreateTopicInput {
                        title: "BFS".into(),
                        done: false,
                    },
                    CreateTopicInput {
                        title: "DFS".into(),
                        done: false,
                    },
                ],
            }],
            markdown: None,
        },
    )
    .unwrap();

    let ms_id = &detail.milestones[0].id;
    let t1 = &detail.milestones[0].topics[0].id;
    let t2 = &detail.milestones[0].topics[1].id;

    let res1 = topic_repo::toggle_topic(db.conn_mut(), t1, true).unwrap();
    assert_eq!(res1.milestone_status, "partial");
    assert!(res1.milestone_completed_at.is_none());
    assert_eq!(
        roadmap_repo::get_roadmap(db.conn(), &detail.roadmap.id)
            .unwrap()
            .roadmap
            .status,
        "active"
    );

    let res2 = topic_repo::toggle_topic(db.conn_mut(), t2, true).unwrap();
    assert_eq!(res2.milestone_status, "completed");
    assert!(res2.milestone_completed_at.is_some());

    // Adding an unchecked topic reopens milestone to partial.
    let t3 = topic_repo::add_topic(db.conn_mut(), ms_id, "Dijkstra").unwrap();
    assert_eq!(
        roadmap_repo::get_roadmap(db.conn(), &detail.roadmap.id)
            .unwrap()
            .milestones[0]
            .status,
        "partial"
    );

    // Reorder topics cleanly.
    let reordered = topic_repo::reorder_topics(
        db.conn_mut(),
        ms_id,
        &[t3.id.clone(), t1.clone(), t2.clone()],
    )
    .unwrap();
    assert_eq!(
        reordered
            .iter()
            .map(|t| t.title.as_str())
            .collect::<Vec<_>>(),
        vec!["Dijkstra", "BFS", "DFS"]
    );

    topic_repo::delete_topic(db.conn_mut(), &t3.id).unwrap();
    assert_eq!(
        roadmap_repo::get_roadmap(db.conn(), &detail.roadmap.id)
            .unwrap()
            .milestones[0]
            .status,
        "completed"
    );
}

#[test]
fn milestone_reordering_resources_and_roadmap_updates() {
    let mut db = Database::open_in_memory().unwrap();
    let detail = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Linear Algebra".into(),
            description: None,
            color: Some("#7A5BB0".into()),
            icon: None,
            status: None,
            target_days: None,
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![
                CreateMilestoneInput {
                    day_number: Some(1),
                    title: "Vectors".into(),
                    objective: None,
                    duration_days: None,
                    topics: vec![],
                },
                CreateMilestoneInput {
                    day_number: Some(2),
                    title: "Eigenvalues".into(),
                    objective: None,
                    duration_days: None,
                    topics: vec![],
                },
            ],
            markdown: None,
        },
    )
    .unwrap();

    let reversed = roadmap_repo::reorder_milestones(
        db.conn_mut(),
        &detail.roadmap.id,
        &[
            detail.milestones[1].id.clone(),
            detail.milestones[0].id.clone(),
        ],
    )
    .unwrap();
    assert_eq!(reversed[0].title, "Eigenvalues");
    assert_eq!(reversed[0].day_number, 1);
    assert_eq!(reversed[1].title, "Vectors");
    assert_eq!(reversed[1].day_number, 2);

    let res = roadmap_repo::add_resource(
        db.conn(),
        AddResourceInput {
            roadmap_id: detail.roadmap.id.clone(),
            title: "3Blue1Brown".into(),
            url: "https://example.com".into(),
            resource_type: "video".into(),
        },
    )
    .unwrap();
    assert_eq!(
        roadmap_repo::get_roadmap(db.conn(), &detail.roadmap.id)
            .unwrap()
            .resources
            .len(),
        1
    );
    roadmap_repo::delete_resource(db.conn(), &res.id).unwrap();

    let updated = roadmap_repo::update_roadmap(
        db.conn(),
        &detail.roadmap.id,
        UpdateRoadmapInput {
            is_pinned: Some(true),
            scratchpad: Some(Some("Review basis changes".into())),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(updated.roadmap.is_pinned);
    assert_eq!(
        updated.roadmap.scratchpad.as_deref(),
        Some("Review basis changes")
    );
}

#[test]
fn session_logging_consumes_freezes_and_deletion_refunds_orphaned_freeze() {
    let mut db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        UpdateSettingsInput {
            timezone: Some("America/Chicago".into()),
            ..Default::default()
        },
    )
    .unwrap();

    // 2026-01-01 18:00 UTC = 2026-01-01 12:00 CST
    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: None,
            subject_id: None,
            topic_id: None,
            title: "Day 1".into(),
            mode: Some("focus".into()),
            duration_minutes: 30,
            interruptions: 0,
            notes: None,
            occurred_at: Some("2026-01-01T18:00:00Z".parse().unwrap()),
        },
    )
    .unwrap();

    // 2026-01-03 18:00 UTC (gap 2) -> consumes 1 freeze
    let s2 = session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: None,
            subject_id: None,
            topic_id: None,
            title: "Day 3".into(),
            mode: Some("focus".into()),
            duration_minutes: 45,
            interruptions: 1,
            notes: None,
            occurred_at: Some("2026-01-03T18:00:00Z".parse().unwrap()),
        },
    )
    .unwrap();
    assert_eq!(s2.local_date, "2026-01-03");

    let stats =
        session_repo::get_stats(db.conn(), "2026-01-03T20:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(stats.total_minutes, 75);
    // Under 0006_streak_policy, 0 banked freezes exist on day 1, so gap of 2 resets streak to 1.
    assert_eq!(stats.active_streak, 1);
    assert_eq!(stats.freezes_banked, 0);

    // Deleting the sole session on 2026-01-03 recomputes totals and restores day 1 streak.
    session_repo::delete_session(db.conn_mut(), &s2.id).unwrap();
    let after_del =
        session_repo::get_stats(db.conn(), "2026-01-02T20:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(after_del.total_minutes, 30);
    assert_eq!(after_del.active_streak, 1);
    assert_eq!(after_del.display_streak, 1);
    assert_eq!(after_del.freezes_banked, 0);

    // After 2+ days gap with 0 banked freezes, display streak drops to 0.
    let expired =
        session_repo::get_stats(db.conn(), "2026-01-08T18:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(expired.display_streak, 0);
}

#[test]
fn today_overview_computes_timezone_week_strip_and_merged_next_up() {
    let mut db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        UpdateSettingsInput {
            timezone: Some("America/Chicago".into()),
            ..Default::default()
        },
    )
    .unwrap();

    // 2026-12-06T03:00:00Z is Saturday 2026-12-05 21:00 CST in America/Chicago.
    let now: DateTime<Utc> = "2026-12-06T03:00:00Z".parse().unwrap();

    let rm = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Systems".into(),
            description: None,
            color: Some("#3D6FB3".into()),
            icon: None,
            status: None,
            target_days: None,
            default_timer_style: None,
            scratchpad: None,
            is_pinned: true,
            milestones: vec![CreateMilestoneInput {
                day_number: Some(1),
                title: "Processes".into(),
                objective: None,
                duration_days: None,
                topics: vec![
                    CreateTopicInput {
                        title: "Fork and exec".into(),
                        done: false,
                    },
                    CreateTopicInput {
                        title: "Signals".into(),
                        done: false,
                    },
                ],
            }],
            markdown: None,
        },
    )
    .unwrap();

    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: Some(rm.roadmap.id.clone()),
            subject_id: None,
            topic_id: None,
            title: "Saturday review".into(),
            mode: Some("focus".into()),
            duration_minutes: 45,
            interruptions: 0,
            notes: None,
            occurred_at: Some(now),
        },
    )
    .unwrap();

    // Seed a Saturday (day_of_week = 6) recurring schedule and a one-off task.
    db.conn()
        .execute(
            "INSERT INTO schedule (id, roadmap_id, title, kind, day_of_week, date, start_time, end_time, color, created_at, updated_at)
             VALUES ('sched-sat', ?1, 'OS Lab', 'study', 6, NULL, '14:00', '15:30', NULL, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')",
            [&rm.roadmap.id],
        )
        .unwrap();

    let task = today_repo::create_one_off_task(
        db.conn(),
        CreateOneOffTaskInput {
            title: "Read paper".into(),
            time: Some("18:00".into()),
            date: None,
        },
        now,
    )
    .unwrap();
    assert_eq!(task.date, "2026-12-05");

    let overview = today_repo::get_today_overview(db.conn(), now).unwrap();
    assert!(!overview.is_empty);
    assert_eq!(overview.today_date, "2026-12-05");
    assert_eq!(overview.greeting_period, "evening");
    assert_eq!(overview.week_days.len(), 7);
    assert_eq!(overview.week_days[0].weekday_label, "Sun");
    assert_eq!(overview.week_days[6].weekday_label, "Sat");
    assert!(overview.week_days[6].is_today);
    assert_eq!(overview.week_days[6].total_minutes, 45);
    assert_eq!(overview.week_total_minutes, 45);

    assert_eq!(overview.next_up.len(), 3);
    assert!(
        matches!(&overview.next_up[0], NextUpEntry::Schedule(s) if s.title == "OS Lab" && !s.done)
    );
    assert!(
        matches!(&overview.next_up[1], NextUpEntry::OneOff(o) if o.title == "Read paper" && !o.done)
    );
    assert!(matches!(&overview.next_up[2], NextUpEntry::Topic(t) if t.title == "Fork and exec"));

    // Toggle both one-off task and schedule completion.
    let done_task = today_repo::toggle_one_off_task(db.conn(), &task.id, true).unwrap();
    assert!(done_task.done);
    assert!(
        today_repo::toggle_schedule_completion(db.conn(), "sched-sat", "2026-12-05", true).unwrap()
    );

    let after = today_repo::get_today_overview(db.conn(), now).unwrap();
    assert!(matches!(&after.next_up[0], NextUpEntry::Schedule(s) if s.done));
    assert!(matches!(&after.next_up[1], NextUpEntry::OneOff(o) if o.done));
}

#[test]
fn timetable_schedule_crud_and_ics_expansion() {
    let mut db = Database::open_in_memory().unwrap();
    let patch: UpdateSettingsInput =
        serde_json::from_value(json!({ "timezone": "America/Chicago" })).unwrap();
    settings_repo::update_settings(db.conn(), patch).unwrap();

    // 2026-12-06 02:00Z == Saturday 2026-12-05 20:00 America/Chicago.
    let now: DateTime<Utc> = "2026-12-06T02:00:00Z".parse().unwrap();

    let rm = roadmap_repo::create_roadmap(
        db.conn_mut(),
        serde_json::from_value(json!({
            "name": "Algorithms",
            "color": "#3D6FB3"
        }))
        .unwrap(),
    )
    .unwrap();

    // Invalid time order is rejected cleanly.
    let bad = timetable_repo::create_schedule(
        db.conn(),
        CreateScheduleInput {
            title: "Bad".into(),
            kind: "class".into(),
            days_of_week: vec![1],
            date: None,
            repeat: None,
            start_time: "14:00".into(),
            end_time: "13:00".into(),
            roadmap_id: None,
            color: None,
        },
    );
    assert!(matches!(bad, Err(DbError::Validation(_))));

    // Multi-day recurring schedule (Sat=6, Mon=1) + one-time Sunday schedule.
    let recurring = timetable_repo::create_schedule(
        db.conn(),
        CreateScheduleInput {
            title: "CS Lecture".into(),
            kind: "class".into(),
            days_of_week: vec![6, 1],
            date: None,
            repeat: None,
            start_time: "09:00".into(),
            end_time: "10:15".into(),
            roadmap_id: Some(rm.roadmap.id.clone()),
            color: None,
        },
    )
    .unwrap();
    assert_eq!(recurring.len(), 2);

    let one_time = timetable_repo::create_schedule(
        db.conn(),
        CreateScheduleInput {
            title: "Mock Exam".into(),
            kind: "event".into(),
            days_of_week: vec![],
            date: Some("2026-12-06".into()),
            repeat: None,
            start_time: "11:00".into(),
            end_time: "12:30".into(),
            roadmap_id: None,
            color: Some("#B8613B".into()),
        },
    )
    .unwrap();
    assert_eq!(one_time.len(), 1);

    today_repo::create_one_off_task(
        db.conn(),
        CreateOneOffTaskInput {
            title: "Submit lab".into(),
            time: Some("17:00".into()),
            date: Some("2026-12-07".into()),
        },
        now,
    )
    .unwrap();

    // Import an .ics feed: weekly Saturday seminar at 16:00Z (= 10:00 America/Chicago)
    // plus an all-day event on Monday 2026-12-07.
    let raw_ics = "\
BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:sat-seminar\r\n\
SUMMARY:Weekly Seminar\r\n\
LOCATION:Room 204\r\n\
DTSTART:20261205T160000Z\r\n\
DTEND:20261205T170000Z\r\n\
RRULE:FREQ=WEEKLY;COUNT=4\r\n\
END:VEVENT\r\n\
BEGIN:VEVENT\r\n\
UID:mon-deadline\r\n\
SUMMARY:Project Freeze\r\n\
DTSTART;VALUE=DATE:20261207\r\n\
DTEND;VALUE=DATE:20261208\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";

    let source = timetable_repo::save_ics_source(
        db.conn(),
        "University Feed",
        "file",
        None,
        raw_ics,
        Some("#2E8B84"),
        now,
    )
    .unwrap();
    assert_eq!(source.event_count, 2);

    let week0 = timetable_repo::get_timetable_week(db.conn(), now, 0).unwrap();
    assert_eq!(week0.range_label, "Today first · Sat – Fri");
    assert_eq!(week0.days.len(), 7);
    assert_eq!(week0.days[0].date, "2026-12-05");
    assert!(week0.days[0].is_today);
    assert_eq!(week0.days[0].entries.len(), 2);
    assert!(matches!(
        &week0.days[0].entries[0],
        TimetableDayEntry::Schedule(s) if s.title == "CS Lecture" && !s.done
    ));
    assert!(matches!(
        &week0.days[0].entries[1],
        TimetableDayEntry::Ics(ev) if ev.title == "Weekly Seminar" && ev.start_time == "10:00"
    ));

    // Sunday 2026-12-06 has Mock Exam.
    assert_eq!(week0.days[1].date, "2026-12-06");
    assert!(matches!(
        &week0.days[1].entries[0],
        TimetableDayEntry::Schedule(s) if s.title == "Mock Exam"
    ));

    // Monday 2026-12-07 has all-day .ics, CS Lecture, and one-off task.
    assert_eq!(week0.days[2].date, "2026-12-07");
    assert_eq!(week0.days[2].entries.len(), 3);
    assert!(matches!(
        &week0.days[2].entries[0],
        TimetableDayEntry::Ics(ev) if ev.title == "Project Freeze" && ev.is_all_day
    ));

    // Next week (+1) expands the recurring seminar on Sat 2026-12-12.
    let week1 = timetable_repo::get_timetable_week(db.conn(), now, 1).unwrap();
    assert_eq!(week1.days[0].date, "2026-12-12");
    assert!(!week1.days[0].is_today);
    assert!(week1.days[0]
        .entries
        .iter()
        .any(|e| matches!(e, TimetableDayEntry::Ics(ev) if ev.title == "Weekly Seminar")));

    // Toggle source inactive hides .ics items while preserving cached events.
    let toggled = timetable_repo::toggle_calendar_source(db.conn(), &source.id, false).unwrap();
    assert!(!toggled.active);
    assert_eq!(toggled.event_count, 2);

    let week_hidden = timetable_repo::get_timetable_week(db.conn(), now, 0).unwrap();
    assert_eq!(week_hidden.days[0].entries.len(), 1);

    // Delete schedule & source.
    timetable_repo::delete_schedule(db.conn(), &one_time[0].id).unwrap();
    timetable_repo::delete_calendar_source(db.conn(), &source.id).unwrap();
    assert!(timetable_repo::list_calendar_sources(db.conn())
        .unwrap()
        .is_empty());
}

#[test]
fn analytics_overview_builds_heatmap_and_roadmap_breakdown() {
    let mut db = Database::open_in_memory().unwrap();
    let patch: UpdateSettingsInput =
        serde_json::from_value(json!({ "timezone": "UTC", "dailyGoalMinutes": 60 })).unwrap();
    settings_repo::update_settings(db.conn(), patch).unwrap();

    let now: DateTime<Utc> = "2026-12-05T18:00:00Z".parse().unwrap();
    let rm = roadmap_repo::create_roadmap(
        db.conn_mut(),
        serde_json::from_value(json!({
            "name": "Systems",
            "color": "#3D6FB3",
            "milestones": [{
                "title": "Week 1",
                "topics": [
                    { "title": "Sockets", "done": true },
                    { "title": "Epoll", "done": false }
                ]
            }]
        }))
        .unwrap(),
    )
    .unwrap();

    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: Some(rm.roadmap.id.clone()),
            subject_id: None,
            topic_id: None,
            title: "Sockets lab".into(),
            mode: Some("focus".into()),
            duration_minutes: 60,
            interruptions: 0,
            notes: None,
            occurred_at: Some(now),
        },
    )
    .unwrap();

    let analytics = session_repo::get_analytics_overview(db.conn(), now).unwrap();
    assert_eq!(analytics.heatmap_days.len(), 84);
    assert_eq!(analytics.active_days_last_30, 1);
    let today_cell = analytics
        .heatmap_days
        .iter()
        .find(|d| d.date == "2026-12-05")
        .unwrap();
    assert_eq!(today_cell.minutes, 60);
    assert_eq!(today_cell.level, 4);
    assert_eq!(analytics.roadmap_breakdown.len(), 1);
    assert_eq!(analytics.roadmap_breakdown[0].name, "Systems");
    assert_eq!(analytics.roadmap_breakdown[0].total_minutes, 60);
    assert_eq!(analytics.roadmap_breakdown[0].completed_topics, 1);
    assert_eq!(analytics.roadmap_breakdown[0].total_topics, 2);
}

#[test]
fn backup_export_restore_legacy_v3_import_and_markdown_export() {
    let mut db = Database::open_in_memory().unwrap();
    let now: DateTime<Utc> = "2026-12-05T18:00:00Z".parse().unwrap();

    // Import a legacy v3.0 JSON backup.
    let legacy_json = json!({
        "version": "3.0",
        "timestamp": "2026-12-01T00:00:00Z",
        "data": {
            "userSettings": {
                "timezone": "America/New_York",
                "timeFormat": "12h",
                "defaultTimerStyle": "pomodoro",
                "timerIncrement": 10,
                "autoConsumeFreeze": true
            },
            "subjects": [{ "id": "sub-1", "name": "CS", "color": "#112233" }],
            "trackers": [{
                "id": "trk-1",
                "name": "Rust Core",
                "subjectId": "sub-1",
                "color": "#3D6FB3",
                "targetDays": 30,
                "roadmap": [{
                    "dayNumber": 1,
                    "title": "Ownership",
                    "objective": "Master borrowing",
                    "topics": ["[x] Moves", "[ ] Lifetimes"],
                    "durationDays": 7
                }],
                "resources": [{ "title": "Rust Book", "url": "https://doc.rust-lang.org/book/", "type": "book" }]
            }],
            "entries": [{
                "id": "ent-1",
                "trackerId": "trk-1",
                "subjectId": "sub-1",
                "duration": 50,
                "data": { "title": "Borrow checker", "mode": "pomodoro" },
                "createdAt": "2026-12-05T15:00:00Z"
            }],
            "timetable": {
                "classSchedules": [{
                    "className": "Systems Lecture",
                    "dayOfWeek": 1,
                    "startTime": "09:00",
                    "endTime": "10:15",
                    "trackerId": "trk-1"
                }],
                "oneOffTasks": [{ "title": "Read RFC", "date": "2026-12-06", "completed": false }]
            }
        }
    })
    .to_string();

    let v3_summary =
        backup_repo::import_backup_json(db.conn_mut(), &legacy_json, ImportMode::Merge, now)
            .unwrap();
    assert_eq!(v3_summary.format, "legacy-v3.0");
    assert_eq!(v3_summary.roadmaps_imported, 1);
    assert_eq!(v3_summary.topics_imported, 2);
    assert_eq!(v3_summary.sessions_imported, 1);
    assert_eq!(v3_summary.schedules_imported, 1);
    assert_eq!(v3_summary.one_off_tasks_imported, 1);

    let rms = roadmap_repo::list_roadmaps(db.conn(), RoadmapListFilter::All).unwrap();
    assert_eq!(rms.len(), 1);
    assert_eq!(rms[0].completed_topics, 1);
    assert_eq!(rms[0].total_topics, 2);

    // Export Markdown and ensure it parses cleanly.
    let md = backup_repo::export_roadmap_markdown(db.conn(), &rms[0].id, true).unwrap();
    assert!(md.contains("Ownership"));
    assert!(md.contains("[x] Moves"));
    let fresh_copy = backup_repo::export_roadmap_markdown(db.conn(), &rms[0].id, false).unwrap();
    assert_eq!(fresh_copy, md.replace("[x]", "[ ]"));
    let reparsed = studynexus_core::parser::parse_markdown_table(&md).unwrap();
    assert_eq!(reparsed.len(), 1);
    assert_eq!(reparsed[0].topics.len(), 2);

    // Export desktop backup, restore into a fresh DB in Replace mode.
    let exported = backup_repo::export_backup_json(db.conn(), now).unwrap();
    let mut fresh = Database::open_in_memory().unwrap();
    let restore_summary =
        backup_repo::import_backup_json(fresh.conn_mut(), &exported, ImportMode::Replace, now)
            .unwrap();
    assert_eq!(restore_summary.format, backup_repo::DESKTOP_BACKUP_VERSION);
    assert_eq!(restore_summary.roadmaps_imported, 1);
    assert_eq!(restore_summary.sessions_imported, 1);
    assert_eq!(
        settings_repo::get_settings(fresh.conn()).unwrap().timezone,
        "America/New_York"
    );
}

#[test]
fn today_overview_merges_recurring_ics_classes_chronologically() {
    let db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        UpdateSettingsInput {
            timezone: Some("America/Chicago".into()),
            ..Default::default()
        },
    )
    .unwrap();

    // Friday 2026-12-11 18:00 UTC = 12:00 CST in America/Chicago.
    let now: DateTime<Utc> = "2026-12-11T18:00:00Z".parse().unwrap();

    // Add a manual schedule at 14:00 and a recurring .ics class on Fridays at 09:00.
    timetable_repo::create_schedule(
        db.conn(),
        CreateScheduleInput {
            roadmap_id: None,
            title: "Afternoon Lab".into(),
            kind: "study".into(),
            days_of_week: vec![5], // Friday
            date: None,
            repeat: None,
            start_time: "14:00".into(),
            end_time: "15:00".into(),
            color: None,
        },
    )
    .unwrap();

    let ics = "\
BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:csc-410@dsu\r\n\
SUMMARY:Parallel Computing CSC 410\r\n\
DTSTART;TZID=America/Chicago:20261204T090000\r\n\
DTEND;TZID=America/Chicago:20261204T095000\r\n\
RRULE:FREQ=WEEKLY;BYDAY=FR\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";

    timetable_repo::save_ics_source(
        db.conn(),
        "University Classes",
        "file",
        None,
        ics,
        Some("#2E8B84"),
        now,
    )
    .unwrap();

    let overview = today_repo::get_today_overview(db.conn(), now).unwrap();
    let class_titles: Vec<&str> = overview
        .next_up
        .iter()
        .filter_map(|e| match e {
            NextUpEntry::Ics(ev) => Some(ev.title.as_str()),
            NextUpEntry::Schedule(sc) => Some(sc.title.as_str()),
            _ => None,
        })
        .collect();

    assert_eq!(
        class_titles,
        vec!["Parallel Computing CSC 410", "Afternoon Lab"]
    );
}

#[test]
fn streak_policy_history_earns_freezes_and_prevents_retroactive_breakage() {
    let mut db = Database::open_in_memory().unwrap();
    settings_repo::update_settings(
        db.conn(),
        UpdateSettingsInput {
            timezone: Some("UTC".into()),
            ..Default::default()
        },
    )
    .unwrap();

    // Seed an initial policy on 2026-01-01 with Sunday (0) as rest day.
    let jan1: DateTime<Utc> = "2026-01-01T12:00:00Z".parse().unwrap();
    settings_repo::update_streak_policy(
        db.conn(),
        UpdateStreakPolicyInput {
            streak_mode: Some("standard".into()),
            min_daily_minutes: Some(15),
            rest_weekdays: Some(vec![0]),
        },
        jan1,
    )
    .unwrap();
    // Loosening (adding rest day) applies tomorrow (2026-01-02); tighten/set on 2026-01-01?
    // Let's log 7 qualified days starting 2026-01-05 (Mon) .. 2026-01-12 (Mon), skipping Sunday 2026-01-11.
    for day in [5, 6, 7, 8, 9, 10, 12] {
        let ts = format!("2026-01-{day:02}T12:00:00Z");
        session_repo::log_session(
            db.conn_mut(),
            LogSessionInput {
                roadmap_id: None,
                subject_id: None,
                topic_id: None,
                title: format!("Study {day}"),
                mode: Some("focus".into()),
                duration_minutes: 20,
                interruptions: 0,
                notes: None,
                occurred_at: Some(ts.parse().unwrap()),
            },
        )
        .unwrap();
    }

    // Also log a <15m session on 2026-01-13 -> should NOT qualify for streak!
    session_repo::log_session(
        db.conn_mut(),
        LogSessionInput {
            roadmap_id: None,
            subject_id: None,
            topic_id: None,
            title: "Short 5m".into(),
            mode: Some("focus".into()),
            duration_minutes: 5,
            interruptions: 0,
            notes: None,
            occurred_at: Some("2026-01-13T12:00:00Z".parse().unwrap()),
        },
    )
    .unwrap();

    let stats_jan13 =
        session_repo::get_stats(db.conn(), "2026-01-13T18:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(stats_jan13.display_streak, 7);
    assert_eq!(stats_jan13.freezes_banked, 1);
    assert!(!stats_jan13.today_qualified);

    // Switch rest day to Friday (5) starting 2026-02-01 (loosening -> effective_from = 2026-02-02).
    // Historical Sunday 2026-01-11 must remain a rest day in January!
    let feb1: DateTime<Utc> = "2026-02-01T12:00:00Z".parse().unwrap();
    let updated = settings_repo::update_streak_policy(
        db.conn(),
        UpdateStreakPolicyInput {
            rest_weekdays: Some(vec![5]),
            ..Default::default()
        },
        feb1,
    )
    .unwrap();
    assert!(updated.pending_policy.is_some());
    assert_eq!(updated.pending_policy.unwrap().effective_from, "2026-02-02");

    // Re-checking stats as of 2026-01-13 still sees streak = 7 (not broken retroactively).
    let stats_still_7 =
        session_repo::get_stats(db.conn(), "2026-01-13T18:00:00Z".parse().unwrap()).unwrap();
    assert_eq!(stats_still_7.longest_streak, 7);
}

#[test]
fn milestone_crud_syncs_roadmap_target_days() {
    let mut db = Database::open_in_memory().unwrap();
    let created = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Target Days Sync".into(),
            description: None,
            color: None,
            icon: None,
            status: None,
            target_days: Some(40),
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![CreateMilestoneInput {
                day_number: Some(1),
                title: "Phase 1".into(),
                objective: None,
                duration_days: Some(40),
                topics: vec![],
            }],
            markdown: None,
        },
    )
    .unwrap();
    let roadmap_id = created.roadmap.id;
    assert_eq!(created.roadmap.target_days, 40);

    // 1. Adding a 2-day milestone updates target_days -> 42.
    let ms2 = roadmap_repo::add_milestone(
        db.conn_mut(),
        &roadmap_id,
        CreateMilestoneInput {
            day_number: None,
            title: "Phase 2".into(),
            objective: None,
            duration_days: Some(2),
            topics: vec![],
        },
    )
    .unwrap();
    let detail_after_add = roadmap_repo::get_roadmap(db.conn(), &roadmap_id).unwrap();
    assert_eq!(detail_after_add.roadmap.target_days, 42);

    // 2. Updating ms2 duration_days 2 -> 5 updates target_days -> 45.
    roadmap_repo::update_milestone(
        db.conn(),
        &ms2.id,
        UpdateMilestoneInput {
            day_number: None,
            title: None,
            objective: None,
            status: None,
            duration_days: Some(5),
        },
    )
    .unwrap();
    let detail_after_update = roadmap_repo::get_roadmap(db.conn(), &roadmap_id).unwrap();
    assert_eq!(detail_after_update.roadmap.target_days, 45);

    // 3. Deleting ms2 updates target_days back to 40.
    roadmap_repo::delete_milestone(db.conn(), &ms2.id).unwrap();
    let detail_after_delete = roadmap_repo::get_roadmap(db.conn(), &roadmap_id).unwrap();
    assert_eq!(detail_after_delete.roadmap.target_days, 40);

    // 4. Deleting the LAST milestone must succeed cleanly without violating target_days > 0.
    let last_ms_id = detail_after_delete.milestones[0].id.clone();
    roadmap_repo::delete_milestone(db.conn(), &last_ms_id).unwrap();
    let detail_after_last = roadmap_repo::get_roadmap(db.conn(), &roadmap_id).unwrap();
    assert!(detail_after_last.milestones.is_empty());
    assert!(detail_after_last.roadmap.target_days >= 1);
}

#[test]
fn markdown_create_syncs_target_days_overdue_tasks_move_and_same_day_policy_tighten() {
    let mut db = Database::open_in_memory().unwrap();

    // M10: Markdown import with 2 milestones (3d + 4d = 7d) syncs target_days automatically.
    let md = "| Day | Milestone | Objective | Topics | Duration |\n| --- | --- | --- | --- | --- |\n| 1 | Intro | Basics | [ ] Setup | 3 |\n| 2 | Core | Practice | [ ] Build | 4 |";
    let created = roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "MD Sync".into(),
            description: None,
            color: None,
            icon: None,
            status: None,
            target_days: Some(90),
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![],
            markdown: Some(md.into()),
        },
    )
    .unwrap();
    assert_eq!(created.roadmap.target_days, 7);

    // M16: move_unfinished_tasks_to_tomorrow moves overdue tasks (date < today) as well as today's.
    let jan10: DateTime<Utc> = "2026-01-10T15:00:00Z".parse().unwrap();
    today_repo::create_one_off_task(
        db.conn(),
        CreateOneOffTaskInput {
            title: "Overdue task".into(),
            date: Some("2026-01-08".into()),
            time: None,
        },
        jan10,
    )
    .unwrap();
    let moved = today_repo::move_unfinished_tasks_to_tomorrow(db.conn(), jan10).unwrap();
    assert_eq!(moved, 1);

    // M16: Loosening then tightening on the same day removes the stale future policy row.
    settings_repo::update_streak_policy(
        db.conn(),
        UpdateStreakPolicyInput {
            streak_mode: Some("flexible".into()),
            min_daily_minutes: Some(10),
            ..Default::default()
        },
        jan10,
    )
    .unwrap();
    let tightened = settings_repo::update_streak_policy(
        db.conn(),
        UpdateStreakPolicyInput {
            streak_mode: Some("strict".into()),
            min_daily_minutes: Some(30),
            ..Default::default()
        },
        jan10,
    )
    .unwrap();
    assert!(tightened.pending_policy.is_none());
    assert_eq!(tightened.streak_mode, "strict");
}
