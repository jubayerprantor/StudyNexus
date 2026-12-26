use serde_json::{json, Value};
use studynexus_desktop_lib::commands;
use studynexus_desktop_lib::db::models::{
    OverallStats, RoadmapDetail, RoadmapSummary, SessionRecord, SettingsRecord, ToggleTopicResult,
};
use studynexus_desktop_lib::db::Database;
use studynexus_desktop_lib::state::AppState;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::WebviewWindow;

fn setup_test_webview() -> (
    tauri::App<tauri::test::MockRuntime>,
    WebviewWindow<tauri::test::MockRuntime>,
) {
    let db = Database::open_in_memory().expect("in-memory db");
    let app = mock_builder()
        .manage(AppState::new(db).expect("app state"))
        .invoke_handler(commands::invoke_handler())
        .build(mock_context(noop_assets()))
        .expect("build mock app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("build mock webview");
    (app, webview)
}

fn invoke_ipc(
    webview: &WebviewWindow<tauri::test::MockRuntime>,
    cmd: &str,
    args: Value,
) -> Result<Value, Value> {
    let origin = if cfg!(target_os = "windows") {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };
    let req = InvokeRequest {
        cmd: cmd.to_string(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: origin.parse().unwrap(),
        body: InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    };
    get_ipc_response(webview, req).map(|body| body.deserialize::<Value>().unwrap())
}

#[test]
fn tauri_commands_end_to_end_ipc_harness() {
    let (_app, webview) = setup_test_webview();

    // 1. Settings commands
    let settings_val = invoke_ipc(&webview, "get_settings", json!({})).unwrap();
    let settings: SettingsRecord = serde_json::from_value(settings_val).unwrap();
    assert!(studynexus_core::streak::parse_timezone(&settings.timezone).is_ok());

    let updated_val = invoke_ipc(
        &webview,
        "update_settings",
        json!({ "input": { "timezone": "America/Chicago", "dailyGoalMinutes": 75 } }),
    )
    .unwrap();
    let updated: SettingsRecord = serde_json::from_value(updated_val).unwrap();
    assert_eq!(updated.timezone, "America/Chicago");
    assert_eq!(updated.daily_goal_minutes, 75);

    let quote_val = invoke_ipc(&webview, "get_quote", json!({})).unwrap();
    assert!(quote_val.get("text").is_some());

    // 2. Roadmap & markdown parse commands
    let parsed = invoke_ipc(
        &webview,
        "parse_roadmap_markdown",
        json!({
            "markdown": "| Day | Milestone | Objective | Topics | Duration |\n| --- | --- | --- | --- | --- |\n| 1 | Intro | Basics | [ ] Read ch 1\\n[ ] Exercises | 5 |"
        }),
    )
    .unwrap();
    assert_eq!(parsed.as_array().unwrap().len(), 1);

    let created_val = invoke_ipc(
        &webview,
        "create_roadmap",
        json!({
            "input": {
                "name": "Operating Systems",
                "color": "#2E8B84",
                "markdown": "| Day | Milestone | Objective | Topics | Duration |\n| --- | --- | --- | --- | --- |\n| 1 | Processes | Scheduling | [ ] Fork\\n[ ] Pipes | 5 |"
            }
        }),
    )
    .unwrap();
    let created: RoadmapDetail = serde_json::from_value(created_val).unwrap();
    assert_eq!(created.roadmap.name, "Operating Systems");
    assert_eq!(created.milestones[0].topics.len(), 2);

    // 3. Topic commands
    let topic_id = created.milestones[0].topics[0].id.clone();
    let toggle_val = invoke_ipc(
        &webview,
        "toggle_topic",
        json!({ "topicId": topic_id, "done": true }),
    )
    .unwrap();
    let toggled: ToggleTopicResult = serde_json::from_value(toggle_val).unwrap();
    assert!(toggled.topic.done);
    assert_eq!(toggled.milestone_status, "partial");

    // 4. Session & derived stats commands
    let sess_val = invoke_ipc(
        &webview,
        "log_session",
        json!({
            "input": {
                "roadmapId": created.roadmap.id,
                "topicId": toggled.topic.id,
                "title": "Studied fork()",
                "durationMinutes": 35
            }
        }),
    )
    .unwrap();
    let sess: SessionRecord = serde_json::from_value(sess_val).unwrap();
    assert_eq!(sess.duration_minutes, 35);

    let listed = invoke_ipc(&webview, "list_sessions", json!({ "filter": null })).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1);

    let stats_val = invoke_ipc(&webview, "get_stats", json!({})).unwrap();
    let stats: OverallStats = serde_json::from_value(stats_val).unwrap();
    assert_eq!(stats.total_minutes, 35);
    assert_eq!(stats.display_streak, 1);
    assert_eq!(stats.all_time_completed_topics, 1);

    // 5. Archive & delete commands + error mapping checks
    let archived_val = invoke_ipc(
        &webview,
        "archive_roadmap",
        json!({ "roadmapId": created.roadmap.id }),
    )
    .unwrap();
    let archived: RoadmapSummary = serde_json::from_value(archived_val).unwrap();
    assert!(archived.archived_at.is_some());

    invoke_ipc(
        &webview,
        "restore_roadmap",
        json!({ "roadmapId": created.roadmap.id }),
    )
    .unwrap();

    invoke_ipc(&webview, "delete_session", json!({ "sessionId": sess.id })).unwrap();

    let after_del: OverallStats =
        serde_json::from_value(invoke_ipc(&webview, "get_stats", json!({})).unwrap()).unwrap();
    assert_eq!(after_del.total_minutes, 0);

    let missing_err = invoke_ipc(
        &webview,
        "get_roadmap",
        json!({ "roadmapId": "missing-id" }),
    )
    .unwrap_err();
    assert_eq!(missing_err["code"], "not_found");

    let bad_color_err = invoke_ipc(
        &webview,
        "create_roadmap",
        json!({ "input": { "name": "Bad", "color": "#123456" } }),
    )
    .unwrap_err();
    assert_eq!(bad_color_err["code"], "validation");

    let created_task = invoke_ipc(
        &webview,
        "create_one_off_task",
        json!({ "input": { "title": "IPC Task" } }),
    )
    .unwrap();
    assert_eq!(created_task["title"], "IPC Task");

    let overview = invoke_ipc(&webview, "get_today_overview", json!({})).unwrap();
    assert_eq!(overview["weekDays"].as_array().unwrap().len(), 7);
    assert_eq!(overview["nextUp"].as_array().unwrap().len(), 2);

    let created_scheds = invoke_ipc(
        &webview,
        "create_schedule",
        json!({
            "input": {
                "title": "IPC Study Block",
                "kind": "study",
                "daysOfWeek": [0, 3],
                "date": null,
                "startTime": "08:30",
                "endTime": "09:30",
                "roadmapId": null,
                "color": "#4A7C59"
            }
        }),
    )
    .unwrap();
    assert_eq!(created_scheds.as_array().unwrap().len(), 2);
    let sched_id = created_scheds[0]["id"].as_str().unwrap().to_string();

    let ics_source = invoke_ipc(
        &webview,
        "add_ics_file_source",
        json!({
            "input": {
                "name": "Demo Feed",
                "rawIcs": "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u1\r\nSUMMARY:Check-in\r\nDTSTART:20261206T120000Z\r\nDTEND:20261206T130000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
                "color": "#7A5BB0"
            }
        }),
    )
    .unwrap();
    let src_id = ics_source["id"].as_str().unwrap().to_string();

    let tt = invoke_ipc(&webview, "get_timetable_week", json!({ "weekOffset": 0 })).unwrap();
    assert_eq!(tt["days"].as_array().unwrap().len(), 7);
    assert_eq!(tt["sources"].as_array().unwrap().len(), 1);

    invoke_ipc(
        &webview,
        "toggle_calendar_source",
        json!({ "sourceId": src_id, "active": false }),
    )
    .unwrap();
    invoke_ipc(
        &webview,
        "delete_calendar_source",
        json!({ "sourceId": src_id }),
    )
    .unwrap();
    invoke_ipc(
        &webview,
        "delete_schedule",
        json!({ "scheduleId": sched_id }),
    )
    .unwrap();
    invoke_ipc(
        &webview,
        "delete_one_off_task",
        json!({ "taskId": created_task["id"].as_str().unwrap() }),
    )
    .unwrap();

    let analytics = invoke_ipc(&webview, "get_analytics_overview", json!({})).unwrap();
    assert_eq!(analytics["heatmapDays"].as_array().unwrap().len(), 84);

    let exported_json = invoke_ipc(&webview, "export_backup_json", json!({})).unwrap();
    let exported_str = exported_json.as_str().unwrap();
    assert!(exported_str.contains("studynexus-desktop-1.0"));
}

#[test]
fn deleting_the_linked_topic_or_roadmap_updates_the_running_timer() {
    let (_app, webview) = setup_test_webview();
    let detail = invoke_ipc(
        &webview,
        "create_roadmap",
        json!({ "input": {
            "name": "Algorithms",
            "milestones": [{ "title": "Graphs", "topics": [{ "title": "BFS" }] }]
        }}),
    )
    .unwrap();
    let detail: RoadmapDetail = serde_json::from_value(detail).unwrap();
    let roadmap_id = &detail.roadmap.id;
    let topic_id = &detail.milestones[0].topics[0].id;
    invoke_ipc(&webview, "timer_start", json!({})).unwrap();
    invoke_ipc(
        &webview,
        "timer_configure_session",
        json!({ "input": { "title": "BFS", "roadmapId": roadmap_id, "topicId": topic_id } }),
    )
    .unwrap();

    invoke_ipc(&webview, "delete_topic", json!({ "topicId": topic_id })).unwrap();
    let state = invoke_ipc(&webview, "timer_get_state", json!({})).unwrap();
    assert_eq!(state["topicId"], Value::Null);
    assert_eq!(state["roadmapId"], json!(roadmap_id));

    invoke_ipc(
        &webview,
        "delete_roadmap_permanently",
        json!({ "roadmapId": roadmap_id }),
    )
    .unwrap();
    let state = invoke_ipc(&webview, "timer_get_state", json!({})).unwrap();
    assert_eq!(state["roadmapId"], Value::Null);
    assert_eq!(state["isRunning"], json!(true));
}

#[test]
fn every_change_tells_the_other_window() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tauri::Listener;

    let (app, webview) = setup_test_webview();
    let events = std::sync::Arc::new(AtomicUsize::new(0));
    let counter = events.clone();
    app.listen_any("data:changed", move |_| {
        counter.fetch_add(1, Ordering::SeqCst);
    });
    let change = |cmd: &str, args: Value| {
        let before = events.load(Ordering::SeqCst);
        let out = invoke_ipc(&webview, cmd, args).unwrap_or_else(|e| panic!("{cmd}: {e}"));
        assert_eq!(events.load(Ordering::SeqCst), before + 1, "{cmd}");
        out
    };
    let id_of = |v: &Value| v["id"].as_str().unwrap().to_string();

    let rm = change("create_roadmap", json!({ "input": { "name": "Calculus" } }));
    let rm_id = id_of(&rm["roadmap"]);
    change(
        "update_roadmap",
        json!({ "roadmapId": rm_id, "input": { "name": "Calculus I" } }),
    );
    let ms = change(
        "add_milestone",
        json!({ "roadmapId": rm_id, "input": { "title": "Limits", "topics": [] } }),
    );
    let ms_id = id_of(&ms);
    change(
        "reorder_milestones",
        json!({ "roadmapId": rm_id, "orderedIds": [ms_id] }),
    );
    let topic_id = id_of(&change(
        "add_topic",
        json!({ "milestoneId": ms_id, "title": "Epsilon" }),
    ));
    change(
        "update_topic_title",
        json!({ "topicId": topic_id, "title": "Delta" }),
    );
    change(
        "reorder_topics",
        json!({ "milestoneId": ms_id, "orderedIds": [topic_id] }),
    );
    change("delete_topic", json!({ "topicId": topic_id }));
    change("delete_milestone", json!({ "milestoneId": ms_id }));
    change("archive_roadmap", json!({ "roadmapId": rm_id }));
    change("restore_roadmap", json!({ "roadmapId": rm_id }));
    change("delete_roadmap_permanently", json!({ "roadmapId": rm_id }));

    let session_id = id_of(&change(
        "log_session",
        json!({ "input": { "title": "Reading", "durationMinutes": 20 } }),
    ));
    change(
        "update_session",
        json!({ "sessionId": session_id, "input": { "title": "Notes" } }),
    );
    change("delete_session", json!({ "sessionId": session_id }));

    let routine = change(
        "create_schedule",
        json!({ "input": { "title": "Lecture", "kind": "class", "daysOfWeek": [1], "startTime": "09:00", "endTime": "10:00" } }),
    );
    change(
        "set_schedule_skipped",
        json!({ "scheduleId": id_of(&routine[0]), "date": "2026-12-07", "skipped": true }),
    );
    change(
        "delete_schedule",
        json!({ "scheduleId": id_of(&routine[0]) }),
    );

    let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261207T090000Z\r\nDTEND:20261207T100000Z\r\nSUMMARY:Lab\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    let source_id = id_of(&change(
        "add_ics_file_source",
        json!({ "input": { "name": "Uni", "rawIcs": ics } }),
    ));
    change(
        "toggle_calendar_source",
        json!({ "sourceId": source_id, "active": false }),
    );
    change("delete_calendar_source", json!({ "sourceId": source_id }));
}

#[test]
fn the_widget_only_gets_the_commands_it_uses() {
    let (app, main) = setup_test_webview();
    let widget = tauri::WebviewWindowBuilder::new(&app, "float", Default::default())
        .build()
        .expect("build mock widget");

    for (cmd, args) in [
        ("get_settings", json!({})),
        ("get_today_overview", json!({})),
        ("list_roadmaps", json!({})),
        ("timer_get_state", json!({})),
        ("timer_start", json!({})),
        ("timer_pause", json!({})),
    ] {
        invoke_ipc(&widget, cmd, args).unwrap_or_else(|err| panic!("{cmd}: {err}"));
    }

    for cmd in [
        "clear_all_local_data",
        "import_backup_json",
        "export_backup_json",
        "restore_latest_local_backup",
        "restore_gdrive_snapshot",
        "undo_last_replace",
        "delete_roadmap_permanently",
        "bulk_delete_sessions",
        "delete_custom_theme",
        "disconnect_google_drive",
    ] {
        let err = invoke_ipc(&widget, cmd, json!({})).unwrap_err();
        assert_eq!(err["code"], "forbidden", "{cmd}");
    }

    // The main window still has them.
    invoke_ipc(&main, "export_backup_json", json!({})).unwrap();
}
