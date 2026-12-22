use std::io::Write;

use chrono::Utc;
use flate2::write::GzEncoder;
use flate2::Compression;
use studynexus_desktop_lib::backup_sync::{
    build_sync_status, decompress_snapshot_bytes, is_supported_snapshot_name,
    parse_gdrive_snapshot_list, read_latest_safety_backup_json, select_desktop_gdrive_prune_ids,
    snapshot_device_type, write_pre_restore_safety_backup, MAX_DECOMPRESSED_SNAPSHOT_BYTES,
};
use studynexus_desktop_lib::db::backup_repo::{
    export_backup_json_with_themes, import_backup_json, preview_restore_diff, ImportMode,
};
use studynexus_desktop_lib::db::models::CreateRoadmapInput;
use studynexus_desktop_lib::db::{roadmap_repo, Database};

#[test]
fn snapshot_history_parsing_recognizes_unified_and_legacy_names() {
    let raw = serde_json::json!({
        "files": [
            {
                "id": "file-1",
                "name": "sn-backup-20261219-143000-android.json.gz",
                "modifiedTime": "2026-12-19T14:30:00Z",
                "size": "48210"
            },
            {
                "id": "file-2",
                "name": "sn-backup-20261219-120000-desktop.json.gz",
                "modifiedTime": "2026-12-19T12:00:00Z",
                "size": 51200
            },
            {
                "id": "file-3",
                "name": "studynexus-snapshot-20261218T090000Z.json.gz",
                "modifiedTime": "2026-12-18T09:00:00Z",
                "size": "39000"
            },
            {
                "id": "ignore-me",
                "name": "random-notes.txt",
                "modifiedTime": "2026-12-18T09:00:00Z",
                "size": "120"
            }
        ]
    });
    let bytes = serde_json::to_vec(&raw).expect("serialize drive list");
    let parsed = parse_gdrive_snapshot_list(&bytes).expect("parse drive list");
    assert_eq!(parsed.len(), 3);

    assert_eq!(parsed[0].device_type, "Android");
    assert_eq!(parsed[0].size_bytes, Some(48210));
    assert_eq!(parsed[1].device_type, "Desktop");
    assert_eq!(parsed[1].size_bytes, Some(51200));
    assert_eq!(parsed[2].device_type, "Desktop");

    assert!(is_supported_snapshot_name(
        "sn-backup-20261219-143000-android.json.gz"
    ));
    assert!(is_supported_snapshot_name(
        "studynexus-snapshot-20261218T090000Z.json.gz"
    ));
    assert!(!is_supported_snapshot_name("notes.json"));
    assert_eq!(
        snapshot_device_type("sn-backup-20261219-143000-android.json.gz"),
        "Android"
    );
    assert_eq!(
        snapshot_device_type("sn-backup-20261219-143000-desktop.json.gz"),
        "Desktop"
    );
}

#[test]
fn desktop_rotation_preserves_android_snapshots_and_keeps_7_desktop() {
    let mut files = Vec::new();
    for i in 1..=9 {
        files.push(serde_json::json!({
            "id": format!("desk-{i}"),
            "name": format!("sn-backup-2026122{i}-100000-desktop.json.gz"),
            "modifiedTime": "2026-12-22T10:00:00Z",
            "size": 1024
        }));
    }
    for i in 1..=3 {
        files.push(serde_json::json!({
            "id": format!("andr-{i}"),
            "name": format!("sn-backup-2026121{i}-100000-android.json.gz"),
            "modifiedTime": "2026-12-10T10:00:00Z",
            "size": 1024
        }));
    }
    let bytes = serde_json::to_vec(&serde_json::json!({ "files": files })).unwrap();
    let parsed = parse_gdrive_snapshot_list(&bytes).unwrap();
    let prune_ids = select_desktop_gdrive_prune_ids(&parsed, 7);
    assert_eq!(prune_ids, vec!["desk-8".to_string(), "desk-9".to_string()]);
}

#[test]
fn diff_preview_counts_and_warns_when_snapshot_has_fewer_data() {
    let dir = tempfile::tempdir().expect("tempdir");
    let mut db = Database::open_at(
        &dir.path().join("studynexus.db"),
        &dir.path().join("backups"),
    )
    .expect("open db");

    // Empty snapshot JSON exported before adding local roadmaps.
    let empty_snapshot =
        export_backup_json_with_themes(db.conn(), Utc::now(), None, None).expect("export");

    roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Rust Systems".into(),
            description: None,
            color: None,
            icon: None,
            status: None,
            target_days: Some(14),
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![],
            markdown: None,
        },
    )
    .expect("create roadmap");

    let preview = preview_restore_diff(
        db.conn(),
        &empty_snapshot,
        Some("sn-backup-20261219-120000-desktop.json.gz".into()),
        2,
    )
    .expect("preview diff");

    assert_eq!(preview.local.roadmaps, 1);
    assert_eq!(preview.local.custom_themes, 2);
    assert_eq!(preview.snapshot.roadmaps, 0);
    assert!(preview.warns_fewer_data);
}

#[test]
fn pre_restore_safety_backup_rotates_and_restores_cleanly() {
    let dir = tempfile::tempdir().expect("tempdir");
    let app_data = dir.path();
    let mut db = Database::open_at(&app_data.join("studynexus.db"), &app_data.join("backups"))
        .expect("open db");

    let empty_json =
        export_backup_json_with_themes(db.conn(), Utc::now(), None, None).expect("export empty");

    roadmap_repo::create_roadmap(
        db.conn_mut(),
        CreateRoadmapInput {
            subject_id: None,
            name: "Keep Me".into(),
            description: None,
            color: None,
            icon: None,
            status: None,
            target_days: Some(10),
            default_timer_style: None,
            scratchpad: None,
            is_pinned: false,
            milestones: vec![],
            markdown: None,
        },
    )
    .expect("create roadmap");

    write_pre_restore_safety_backup(app_data, db.conn(), Utc::now(), None, None)
        .expect("write safety backup");

    let status = build_sync_status(app_data);
    assert!(status.has_pre_restore_safety_backup);

    // Replace local DB with empty snapshot, then undo via safety backup.
    import_backup_json(db.conn_mut(), &empty_json, ImportMode::Replace, Utc::now())
        .expect("replace with empty");
    let (_, safety_json) = read_latest_safety_backup_json(app_data).expect("read safety backup");
    let summary = import_backup_json(db.conn_mut(), &safety_json, ImportMode::Replace, Utc::now())
        .expect("undo replace");
    assert_eq!(summary.roadmaps_imported, 1);
}

#[test]
fn legacy_v3_diff_preview_counts_trackers_entries_and_timetable() {
    let db = Database::open_in_memory().expect("in-memory db");
    let legacy_json = serde_json::json!({
        "version": "3.0",
        "data": {
            "trackers": [
                {
                    "id": "t1",
                    "name": "Algorithms",
                    "roadmap": [
                        {
                            "title": "Graphs",
                            "topics": [
                                { "title": "BFS", "done": true },
                                { "title": "DFS", "done": false }
                            ]
                        }
                    ]
                }
            ],
            "entries": [
                { "title": "BFS study", "durationMinutes": 45, "createdAt": "2026-01-10T10:00:00Z" },
                { "title": "DFS study", "durationMinutes": 30, "createdAt": "2026-01-11T10:00:00Z" }
            ],
            "timetable": {
                "classSchedules": [
                    { "title": "CS 101", "dayOfWeek": 1, "startTime": "09:00", "endTime": "10:00" }
                ],
                "oneOffTasks": [
                    { "title": "Submit lab", "date": "2026-01-12" }
                ]
            }
        }
    })
    .to_string();

    let diff = preview_restore_diff(db.conn(), &legacy_json, Some("legacy.json".to_string()), 0)
        .expect("legacy v3 preview diff");
    assert_eq!(diff.format, "legacy-v3.0");
    assert_eq!(diff.snapshot.roadmaps, 1);
    assert_eq!(diff.snapshot.topics, 2);
    assert_eq!(diff.snapshot.sessions, 2);
    assert_eq!(diff.snapshot.schedules, 1);
    assert_eq!(diff.snapshot.one_off_tasks, 1);
    assert!(!diff.warns_fewer_data);
}

#[test]
fn decompress_snapshot_bytes_rejects_gzip_bomb_over_50mb() {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    let chunk = vec![b'a'; 1024 * 1024];
    for _ in 0..51 {
        encoder.write_all(&chunk).expect("write chunk");
    }
    let gz = encoder.finish().expect("finish gzip");
    assert!(gz.len() < 1024 * 1024);

    let err = decompress_snapshot_bytes(&gz).expect_err("must reject > 50 MB decompressed payload");
    assert!(
        err.contains("exceeds maximum size"),
        "unexpected error: {err}, limit={MAX_DECOMPRESSED_SNAPSHOT_BYTES}"
    );
}
