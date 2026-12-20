//! Repository for subjects, roadmaps, milestones, resources, and archival.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, Row};
use studynexus_core::parser::parse_markdown_table;

use super::models::{
    AddResourceInput, CreateMilestoneInput, CreateRoadmapInput, CreateSubjectInput,
    MilestoneWithTopics, ResourceRecord, RoadmapDetail, RoadmapListFilter, RoadmapSummary,
    SubjectRecord, TopicRecord, UpdateMilestoneInput, UpdateResourceInput, UpdateRoadmapInput,
};
use super::topic_repo::map_topic_row;
use super::{
    from_sqlite_bool, new_id, normalize_curated_color, now_utc_rfc3339, to_sqlite_bool,
    validate_exact_id_set, validate_milestone_status, validate_roadmap_status,
    validate_timer_style, DbError, DEFAULT_ROADMAP_COLOR,
};

fn map_subject_row(row: &Row<'_>) -> Result<SubjectRecord, rusqlite::Error> {
    Ok(SubjectRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        color: row.get(2)?,
        icon: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn map_roadmap_summary_row(row: &Row<'_>) -> Result<RoadmapSummary, rusqlite::Error> {
    Ok(RoadmapSummary {
        id: row.get(0)?,
        subject_id: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        color: row.get(4)?,
        icon: row.get(5)?,
        status: row.get(6)?,
        target_days: row.get(7)?,
        default_timer_style: row.get(8)?,
        scratchpad: row.get(9)?,
        is_pinned: from_sqlite_bool(row.get(10)?),
        archived_at: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        total_milestones: row.get(14)?,
        completed_milestones: row.get(15)?,
        total_topics: row.get(16)?,
        completed_topics: row.get(17)?,
        total_minutes: row.get(18)?,
    })
}

const ROADMAP_SUMMARY_SQL: &str = "
SELECT
    r.id,
    r.subject_id,
    r.name,
    r.description,
    r.color,
    r.icon,
    r.status,
    r.target_days,
    r.default_timer_style,
    r.scratchpad,
    r.is_pinned,
    r.archived_at,
    r.created_at,
    r.updated_at,
    COALESCE(ms.total_milestones, 0),
    COALESCE(ms.completed_milestones, 0),
    COALESCE(tp.total_topics, 0),
    COALESCE(tp.completed_topics, 0),
    COALESCE(ss.total_minutes, 0)
FROM roadmap r
LEFT JOIN (
    SELECT roadmap_id,
           COUNT(*) AS total_milestones,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_milestones
    FROM milestone
    GROUP BY roadmap_id
) ms ON ms.roadmap_id = r.id
LEFT JOIN (
    SELECT m.roadmap_id,
           COUNT(*) AS total_topics,
           SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS completed_topics
    FROM topic t
    JOIN milestone m ON m.id = t.milestone_id
    GROUP BY m.roadmap_id
) tp ON tp.roadmap_id = r.id
LEFT JOIN (
    SELECT roadmap_id, SUM(duration_minutes) AS total_minutes
    FROM session
    WHERE roadmap_id IS NOT NULL
    GROUP BY roadmap_id
) ss ON ss.roadmap_id = r.id
";

/// Creates a new subject with a curated color.
pub fn create_subject(
    conn: &Connection,
    input: CreateSubjectInput,
) -> Result<SubjectRecord, DbError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(DbError::Validation("subject name cannot be empty".into()));
    }
    let color = match input.color {
        Some(ref c) => normalize_curated_color(c)?,
        None => DEFAULT_ROADMAP_COLOR.to_string(),
    };
    let id = new_id();
    let now = now_utc_rfc3339();
    conn.execute(
        "INSERT INTO subject (id, name, color, icon, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![id, name, color, input.icon, now],
    )?;
    conn.query_row(
        "SELECT id, name, color, icon, created_at, updated_at FROM subject WHERE id = ?1",
        params![id],
        map_subject_row,
    )
    .map_err(DbError::Sqlite)
}

/// Lists roadmaps with aggregated milestone, topic, and session-minute totals.
pub fn list_roadmaps(
    conn: &Connection,
    filter: RoadmapListFilter,
) -> Result<Vec<RoadmapSummary>, DbError> {
    let where_clause = match filter {
        RoadmapListFilter::Active => "WHERE r.archived_at IS NULL",
        RoadmapListFilter::Archived => "WHERE r.archived_at IS NOT NULL",
        RoadmapListFilter::All => "",
    };
    let sql = format!(
        "{ROADMAP_SUMMARY_SQL} {where_clause} ORDER BY r.is_pinned DESC, r.updated_at DESC, r.id ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt
        .query_map([], map_roadmap_summary_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Fetches full roadmap detail including ordered milestones, topics, and resources.
pub fn get_roadmap(conn: &Connection, roadmap_id: &str) -> Result<RoadmapDetail, DbError> {
    let summary_sql = format!("{ROADMAP_SUMMARY_SQL} WHERE r.id = ?1");
    let roadmap = conn
        .query_row(&summary_sql, params![roadmap_id], map_roadmap_summary_row)
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("roadmap '{roadmap_id}'")))?;

    let mut ms_stmt = conn.prepare(
        "SELECT id, roadmap_id, day_number, title, objective, status, completed_at,
                duration_days, created_at, updated_at
         FROM milestone
         WHERE roadmap_id = ?1
         ORDER BY day_number ASC, created_at ASC",
    )?;
    let mut milestones: Vec<MilestoneWithTopics> = ms_stmt
        .query_map(params![roadmap_id], |row| {
            Ok(MilestoneWithTopics {
                id: row.get(0)?,
                roadmap_id: row.get(1)?,
                day_number: row.get(2)?,
                title: row.get(3)?,
                objective: row.get(4)?,
                status: row.get(5)?,
                completed_at: row.get(6)?,
                duration_days: row.get(7)?,
                logged_minutes: 0,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
                topics: Vec::new(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut topic_stmt = conn.prepare(
        "SELECT t.id, t.milestone_id, t.title, t.done, t.position, t.completed_at,
                t.notes_markdown, t.resources_json, t.created_at, t.updated_at
         FROM topic t
         JOIN milestone m ON m.id = t.milestone_id
         WHERE m.roadmap_id = ?1
         ORDER BY t.position ASC, t.created_at ASC",
    )?;
    let topics: Vec<TopicRecord> = topic_stmt
        .query_map(params![roadmap_id], map_topic_row)?
        .collect::<Result<Vec<_>, _>>()?;

    let mut mins_stmt = conn.prepare(
        "SELECT topic_id, COALESCE(SUM(duration_minutes), 0)
         FROM session
         WHERE roadmap_id = ?1 AND topic_id IS NOT NULL
         GROUP BY topic_id",
    )?;
    let mut topic_minutes_map: HashMap<String, i64> = HashMap::new();
    let mins_rows = mins_stmt.query_map(params![roadmap_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    for row in mins_rows {
        let (tid, mins) = row?;
        topic_minutes_map.insert(tid, mins);
    }

    let mut by_milestone: HashMap<String, Vec<TopicRecord>> = HashMap::new();
    for mut topic in topics {
        topic.logged_minutes = topic_minutes_map.get(&topic.id).copied().unwrap_or(0);
        by_milestone
            .entry(topic.milestone_id.clone())
            .or_default()
            .push(topic);
    }
    for ms in &mut milestones {
        if let Some(list) = by_milestone.remove(&ms.id) {
            ms.logged_minutes = list.iter().map(|t| t.logged_minutes).sum();
            ms.topics = list;
        }
    }

    let mut res_stmt = conn.prepare(
        "SELECT id, roadmap_id, title, url, type, created_at, updated_at
         FROM resource
         WHERE roadmap_id = ?1
         ORDER BY created_at ASC",
    )?;
    let resources = res_stmt
        .query_map(params![roadmap_id], |row| {
            Ok(ResourceRecord {
                id: row.get(0)?,
                roadmap_id: row.get(1)?,
                title: row.get(2)?,
                url: row.get(3)?,
                resource_type: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(RoadmapDetail {
        roadmap,
        milestones,
        resources,
    })
}

/// Creates a roadmap together with milestones and topics (from structured input or markdown).
pub fn create_roadmap(
    conn: &mut Connection,
    input: CreateRoadmapInput,
) -> Result<RoadmapDetail, DbError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(DbError::Validation("roadmap name cannot be empty".into()));
    }

    let color = match input.color {
        Some(ref c) => normalize_curated_color(c)?,
        None => DEFAULT_ROADMAP_COLOR.to_string(),
    };
    let status = input.status.unwrap_or_else(|| "active".to_string());
    validate_roadmap_status(&status)?;

    let target_days = input.target_days.unwrap_or(90);
    if target_days <= 0 {
        return Err(DbError::Validation("target_days must be > 0".into()));
    }

    let default_timer_style = input
        .default_timer_style
        .unwrap_or_else(|| "focus".to_string());
    validate_timer_style(&default_timer_style)?;

    let milestones_to_create =
        resolve_initial_milestones(&input.milestones, input.markdown.as_deref())?;

    let roadmap_id = new_id();
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    if let Some(ref subject_id) = input.subject_id {
        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM subject WHERE id = ?1",
                params![subject_id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!("subject '{subject_id}'")));
        }
    }

    tx.execute(
        "INSERT INTO roadmap (
            id, subject_id, name, description, color, icon, status, target_days,
            default_timer_style, scratchpad, is_pinned, archived_at, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?12)",
        params![
            roadmap_id,
            input.subject_id,
            name,
            input.description,
            color,
            input.icon,
            status,
            target_days,
            default_timer_style,
            input.scratchpad,
            to_sqlite_bool(input.is_pinned),
            now,
        ],
    )?;

    let has_milestones = !milestones_to_create.is_empty();
    for (idx, ms) in milestones_to_create.into_iter().enumerate() {
        let ms_title = ms.title.trim();
        if ms_title.is_empty() {
            return Err(DbError::Validation(
                "milestone title cannot be empty".into(),
            ));
        }
        let day_number = ms.day_number.unwrap_or(idx as i64 + 1);
        let duration_days = ms.duration_days.unwrap_or(7).max(1);

        let all_done = !ms.topics.is_empty() && ms.topics.iter().all(|t| t.done);
        let some_done = ms.topics.iter().any(|t| t.done);
        let (ms_status, ms_completed_at) = if all_done {
            ("completed", Some(now.clone()))
        } else if some_done {
            ("partial", None)
        } else {
            ("pending", None)
        };

        let milestone_id = new_id();
        tx.execute(
            "INSERT INTO milestone (
                id, roadmap_id, day_number, title, objective, status,
                completed_at, duration_days, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![
                milestone_id,
                roadmap_id,
                day_number,
                ms_title,
                ms.objective,
                ms_status,
                ms_completed_at,
                duration_days,
                now,
            ],
        )?;

        for (pos, topic) in ms.topics.into_iter().enumerate() {
            let topic_title = topic.title.trim();
            if topic_title.is_empty() {
                continue;
            }
            let topic_completed_at = if topic.done { Some(now.clone()) } else { None };
            tx.execute(
                "INSERT INTO topic (
                    id, milestone_id, title, done, position, completed_at, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![
                    new_id(),
                    milestone_id,
                    topic_title,
                    to_sqlite_bool(topic.done),
                    pos as i64,
                    topic_completed_at,
                    now,
                ],
            )?;
        }
    }

    if has_milestones {
        recalculate_roadmap_target_days(&tx, &roadmap_id, &now)?;
    }

    tx.commit()?;
    get_roadmap(conn, &roadmap_id)
}

fn resolve_initial_milestones(
    structured: &[CreateMilestoneInput],
    markdown: Option<&str>,
) -> Result<Vec<CreateMilestoneInput>, DbError> {
    let md_trimmed = markdown.map(str::trim).filter(|s| !s.is_empty());
    if !structured.is_empty() && md_trimmed.is_some() {
        return Err(DbError::Validation(
            "provide either milestones or markdown, not both".into(),
        ));
    }

    if let Some(md) = md_trimmed {
        let parsed = parse_markdown_table(md)?;
        return Ok(parsed
            .into_iter()
            .map(|row| CreateMilestoneInput {
                day_number: Some(i64::from(row.day_number)),
                title: row.title,
                objective: if row.objective.is_empty() {
                    None
                } else {
                    Some(row.objective)
                },
                duration_days: Some(i64::from(row.duration_days)),
                topics: row
                    .topics
                    .into_iter()
                    .map(|t| super::models::CreateTopicInput {
                        title: t.title,
                        done: t.done,
                    })
                    .collect(),
            })
            .collect());
    }

    Ok(structured.to_vec())
}

/// Updates roadmap metadata fields.
pub fn update_roadmap(
    conn: &Connection,
    roadmap_id: &str,
    input: UpdateRoadmapInput,
) -> Result<RoadmapDetail, DbError> {
    let mut detail = get_roadmap(conn, roadmap_id)?;
    let r = &mut detail.roadmap;

    if let Some(subject_id) = input.subject_id {
        if let Some(ref sid) = subject_id {
            let exists: Option<String> = conn
                .query_row(
                    "SELECT id FROM subject WHERE id = ?1",
                    params![sid],
                    |row| row.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(DbError::NotFound(format!("subject '{sid}'")));
            }
        }
        r.subject_id = subject_id;
    }
    if let Some(name) = input.name {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::Validation("roadmap name cannot be empty".into()));
        }
        r.name = trimmed.to_string();
    }
    if let Some(description) = input.description {
        r.description = description;
    }
    if let Some(color) = input.color {
        r.color = normalize_curated_color(&color)?;
    }
    if let Some(icon) = input.icon {
        r.icon = icon;
    }
    if let Some(status) = input.status {
        validate_roadmap_status(&status)?;
        r.status = status;
    }
    if let Some(target_days) = input.target_days {
        if target_days <= 0 {
            return Err(DbError::Validation("target_days must be > 0".into()));
        }
        r.target_days = target_days;
    }
    if let Some(style) = input.default_timer_style {
        validate_timer_style(&style)?;
        r.default_timer_style = style;
    }
    if let Some(scratchpad) = input.scratchpad {
        r.scratchpad = scratchpad;
    }
    if let Some(is_pinned) = input.is_pinned {
        r.is_pinned = is_pinned;
    }

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE roadmap SET
            subject_id = ?2,
            name = ?3,
            description = ?4,
            color = ?5,
            icon = ?6,
            status = ?7,
            target_days = ?8,
            default_timer_style = ?9,
            scratchpad = ?10,
            is_pinned = ?11,
            updated_at = ?12
         WHERE id = ?1",
        params![
            roadmap_id,
            r.subject_id,
            r.name,
            r.description,
            r.color,
            r.icon,
            r.status,
            r.target_days,
            r.default_timer_style,
            r.scratchpad,
            to_sqlite_bool(r.is_pinned),
            now,
        ],
    )?;

    get_roadmap(conn, roadmap_id)
}

/// Soft-archives a roadmap so it leaves active lists while preserving all-time stats and session links.
pub fn archive_roadmap(conn: &Connection, roadmap_id: &str) -> Result<RoadmapSummary, DbError> {
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE roadmap
         SET archived_at = COALESCE(archived_at, ?2), is_pinned = 0, updated_at = ?2
         WHERE id = ?1",
        params![roadmap_id, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'")));
    }
    Ok(get_roadmap(conn, roadmap_id)?.roadmap)
}

/// Restores a previously archived roadmap back to active lists.
pub fn restore_roadmap(conn: &Connection, roadmap_id: &str) -> Result<RoadmapSummary, DbError> {
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE roadmap SET archived_at = NULL, updated_at = ?2 WHERE id = ?1",
        params![roadmap_id, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'")));
    }
    Ok(get_roadmap(conn, roadmap_id)?.roadmap)
}

/// Permanently deletes a roadmap and cascades its milestones/topics/resources.
/// Linked sessions remain intact with `roadmap_id` set to `NULL`.
pub fn delete_roadmap_permanently(conn: &Connection, roadmap_id: &str) -> Result<(), DbError> {
    let deleted = conn.execute("DELETE FROM roadmap WHERE id = ?1", params![roadmap_id])?;
    if deleted == 0 {
        return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'")));
    }
    Ok(())
}

/// Appends a milestone to `roadmap_id`.
pub fn add_milestone(
    conn: &mut Connection,
    roadmap_id: &str,
    input: CreateMilestoneInput,
) -> Result<MilestoneWithTopics, DbError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(DbError::Validation(
            "milestone title cannot be empty".into(),
        ));
    }
    let duration_days = input.duration_days.unwrap_or(7);
    if duration_days <= 0 {
        return Err(DbError::Validation("duration_days must be > 0".into()));
    }

    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let exists: Option<String> = tx
        .query_row(
            "SELECT id FROM roadmap WHERE id = ?1",
            params![roadmap_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'")));
    }

    let day_number = match input.day_number {
        Some(d) => d,
        None => tx.query_row(
            "SELECT COALESCE(MAX(day_number) + 1, 1) FROM milestone WHERE roadmap_id = ?1",
            params![roadmap_id],
            |r| r.get(0),
        )?,
    };

    let milestone_id = new_id();
    let all_done = !input.topics.is_empty() && input.topics.iter().all(|t| t.done);
    let some_done = input.topics.iter().any(|t| t.done);
    let (status, completed_at) = if all_done {
        ("completed", Some(now.clone()))
    } else if some_done {
        ("partial", None)
    } else {
        ("pending", None)
    };

    tx.execute(
        "INSERT INTO milestone (
            id, roadmap_id, day_number, title, objective, status,
            completed_at, duration_days, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            milestone_id,
            roadmap_id,
            day_number,
            title,
            input.objective,
            status,
            completed_at,
            duration_days,
            now,
        ],
    )?;

    let mut created_topics = Vec::new();
    for (pos, topic) in input.topics.into_iter().enumerate() {
        let t_title = topic.title.trim();
        if t_title.is_empty() {
            continue;
        }
        let topic_id = new_id();
        let t_completed = if topic.done { Some(now.clone()) } else { None };
        tx.execute(
            "INSERT INTO topic (
                id, milestone_id, title, done, position, completed_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                topic_id,
                milestone_id,
                t_title,
                to_sqlite_bool(topic.done),
                pos as i64,
                t_completed,
                now,
            ],
        )?;
        created_topics.push(TopicRecord {
            id: topic_id,
            milestone_id: milestone_id.clone(),
            title: t_title.to_string(),
            done: topic.done,
            position: pos as i64,
            completed_at: t_completed,
            notes_markdown: None,
            resources: Vec::new(),
            logged_minutes: 0,
            created_at: now.clone(),
            updated_at: now.clone(),
        });
    }

    recalculate_roadmap_target_days(&tx, roadmap_id, &now)?;
    tx.commit()?;
    Ok(MilestoneWithTopics {
        id: milestone_id,
        roadmap_id: roadmap_id.to_string(),
        day_number,
        title: title.to_string(),
        objective: input.objective,
        status: status.to_string(),
        completed_at,
        duration_days,
        logged_minutes: 0,
        created_at: now.clone(),
        updated_at: now,
        topics: created_topics,
    })
}

fn recalculate_roadmap_target_days(
    conn: &Connection,
    roadmap_id: &str,
    now: &str,
) -> Result<(), DbError> {
    let (count, sum_days): (i64, i64) = conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(duration_days), 0) FROM milestone WHERE roadmap_id = ?1",
        params![roadmap_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if count == 0 {
        return Ok(());
    }
    let target_days = sum_days.max(1);
    conn.execute(
        "UPDATE roadmap SET target_days = ?2, updated_at = ?3 WHERE id = ?1",
        params![roadmap_id, target_days, now],
    )?;
    Ok(())
}

type MilestoneRowTuple = (
    String,
    i64,
    String,
    Option<String>,
    String,
    Option<String>,
    i64,
);

/// Updates milestone properties (including manual status updates when desired).
pub fn update_milestone(
    conn: &Connection,
    milestone_id: &str,
    input: UpdateMilestoneInput,
) -> Result<(), DbError> {
    let existing: Option<MilestoneRowTuple> = conn
        .query_row(
            "SELECT roadmap_id, day_number, title, objective, status, completed_at, duration_days
             FROM milestone WHERE id = ?1",
            params![milestone_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()?;
    let (
        roadmap_id,
        mut day_number,
        mut title,
        mut objective,
        mut status,
        mut completed_at,
        mut duration_days,
    ) = existing.ok_or_else(|| DbError::NotFound(format!("milestone '{milestone_id}'")))?;

    if let Some(d) = input.day_number {
        day_number = d;
    }
    if let Some(t) = input.title {
        let trimmed = t.trim();
        if trimmed.is_empty() {
            return Err(DbError::Validation(
                "milestone title cannot be empty".into(),
            ));
        }
        title = trimmed.to_string();
    }
    if let Some(obj) = input.objective {
        objective = obj;
    }
    let now = now_utc_rfc3339();
    if let Some(st) = input.status {
        validate_milestone_status(&st)?;
        completed_at = if st == "completed" {
            completed_at.or_else(|| Some(now.clone()))
        } else {
            None
        };
        status = st;
    }
    let duration_changed = input.duration_days.is_some();
    if let Some(days) = input.duration_days {
        if days <= 0 {
            return Err(DbError::Validation("duration_days must be > 0".into()));
        }
        duration_days = days;
    }

    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE milestone
         SET day_number = ?2, title = ?3, objective = ?4, status = ?5,
             completed_at = ?6, duration_days = ?7, updated_at = ?8
         WHERE id = ?1",
        params![
            milestone_id,
            day_number,
            title,
            objective,
            status,
            completed_at,
            duration_days,
            now,
        ],
    )?;
    if duration_changed {
        recalculate_roadmap_target_days(&tx, &roadmap_id, &now)?;
    }
    tx.commit()?;
    Ok(())
}

/// Deletes a milestone and its child topics, syncing `roadmap.target_days` atomically.
pub fn delete_milestone(conn: &Connection, milestone_id: &str) -> Result<(), DbError> {
    let tx = conn.unchecked_transaction()?;
    let roadmap_id: Option<String> = tx
        .query_row(
            "SELECT roadmap_id FROM milestone WHERE id = ?1",
            params![milestone_id],
            |r| r.get(0),
        )
        .optional()?;
    let roadmap_id =
        roadmap_id.ok_or_else(|| DbError::NotFound(format!("milestone '{milestone_id}'")))?;
    tx.execute("DELETE FROM milestone WHERE id = ?1", params![milestone_id])?;
    recalculate_roadmap_target_days(&tx, &roadmap_id, &now_utc_rfc3339())?;
    tx.commit()?;
    Ok(())
}

/// Reorders milestones in `roadmap_id` transactionally, assigning `day_number = 1..=N`.
pub fn reorder_milestones(
    conn: &mut Connection,
    roadmap_id: &str,
    ordered_ids: &[String],
) -> Result<Vec<MilestoneWithTopics>, DbError> {
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let mut stmt = tx.prepare("SELECT id FROM milestone WHERE roadmap_id = ?1")?;
    let existing_ids: Vec<String> = stmt
        .query_map(params![roadmap_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    if existing_ids.is_empty() {
        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM roadmap WHERE id = ?1",
                params![roadmap_id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!("roadmap '{roadmap_id}'")));
        }
    }

    validate_exact_id_set(ordered_ids, &existing_ids, "milestone")?;

    for (idx, id) in ordered_ids.iter().enumerate() {
        tx.execute(
            "UPDATE milestone SET day_number = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, (idx + 1) as i64, now],
        )?;
    }
    tx.commit()?;
    Ok(get_roadmap(conn, roadmap_id)?.milestones)
}

/// Adds a resource link to a roadmap.
pub fn add_resource(conn: &Connection, input: AddResourceInput) -> Result<ResourceRecord, DbError> {
    let title = input.title.trim();
    let url = input.url.trim();
    let resource_type = input.resource_type.trim();
    if title.is_empty() || url.is_empty() || resource_type.is_empty() {
        return Err(DbError::Validation(
            "resource title, url, and type cannot be empty".into(),
        ));
    }
    if !super::is_valid_http_url(url) {
        return Err(DbError::Validation(
            "resource url must be a valid http:// or https:// URL".into(),
        ));
    }

    let roadmap_exists: Option<String> = conn
        .query_row(
            "SELECT id FROM roadmap WHERE id = ?1",
            params![input.roadmap_id],
            |r| r.get(0),
        )
        .optional()?;
    if roadmap_exists.is_none() {
        return Err(DbError::NotFound(format!("roadmap '{}'", input.roadmap_id)));
    }

    let id = new_id();
    let now = now_utc_rfc3339();
    conn.execute(
        "INSERT INTO resource (id, roadmap_id, title, url, type, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![id, input.roadmap_id, title, url, resource_type, now],
    )?;

    Ok(ResourceRecord {
        id,
        roadmap_id: input.roadmap_id,
        title: title.to_string(),
        url: url.to_string(),
        resource_type: resource_type.to_string(),
        created_at: now.clone(),
        updated_at: now,
    })
}

/// Updates an existing roadmap resource link (title, url, and/or type).
pub fn update_resource(
    conn: &Connection,
    resource_id: &str,
    input: UpdateResourceInput,
) -> Result<ResourceRecord, DbError> {
    let existing = conn
        .query_row(
            "SELECT id, roadmap_id, title, url, type, created_at, updated_at
             FROM resource WHERE id = ?1",
            params![resource_id],
            |row| {
                Ok(ResourceRecord {
                    id: row.get(0)?,
                    roadmap_id: row.get(1)?,
                    title: row.get(2)?,
                    url: row.get(3)?,
                    resource_type: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("resource '{resource_id}'")))?;

    let title = match input.title {
        Some(t) => {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("resource title cannot be empty".into()));
            }
            trimmed
        }
        None => existing.title,
    };

    let url = match input.url {
        Some(u) => {
            let trimmed = u.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("resource url cannot be empty".into()));
            }
            if !super::is_valid_http_url(&trimmed) {
                return Err(DbError::Validation(
                    "resource url must be a valid http:// or https:// URL".into(),
                ));
            }
            trimmed
        }
        None => existing.url,
    };

    let resource_type = match input.resource_type {
        Some(rt) => {
            let trimmed = rt.trim().to_string();
            if trimmed.is_empty() {
                return Err(DbError::Validation("resource type cannot be empty".into()));
            }
            trimmed
        }
        None => existing.resource_type,
    };

    let now = now_utc_rfc3339();
    conn.execute(
        "UPDATE resource SET title = ?2, url = ?3, type = ?4, updated_at = ?5 WHERE id = ?1",
        params![resource_id, title, url, resource_type, now],
    )?;

    Ok(ResourceRecord {
        id: existing.id,
        roadmap_id: existing.roadmap_id,
        title,
        url,
        resource_type,
        created_at: existing.created_at,
        updated_at: now,
    })
}

/// Deletes a resource link.
pub fn delete_resource(conn: &Connection, resource_id: &str) -> Result<(), DbError> {
    let deleted = conn.execute("DELETE FROM resource WHERE id = ?1", params![resource_id])?;
    if deleted == 0 {
        return Err(DbError::NotFound(format!("resource '{resource_id}'")));
    }
    Ok(())
}
