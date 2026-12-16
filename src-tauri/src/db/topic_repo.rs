//! Repository for milestone topics and automatic milestone status rollup.

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::models::{ToggleTopicResult, TopicRecord, TopicResource};
use super::{
    from_sqlite_bool, new_id, now_utc_rfc3339, promote_roadmap_if_inactive,
    recalculate_milestone_status, to_sqlite_bool, validate_exact_id_set, DbError,
};

pub(crate) fn map_topic_row(row: &Row<'_>) -> Result<TopicRecord, rusqlite::Error> {
    let raw_resources: Option<String> = row.get(7)?;
    let resources = raw_resources
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<TopicResource>>(s).ok())
        .unwrap_or_default();
    Ok(TopicRecord {
        id: row.get(0)?,
        milestone_id: row.get(1)?,
        title: row.get(2)?,
        done: from_sqlite_bool(row.get(3)?),
        position: row.get(4)?,
        completed_at: row.get(5)?,
        notes_markdown: row.get(6)?,
        resources,
        logged_minutes: 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
    })
}

fn fetch_topic(conn: &Connection, topic_id: &str) -> Result<TopicRecord, DbError> {
    let mut topic = conn
        .query_row(
            "SELECT id, milestone_id, title, done, position, completed_at,
                    notes_markdown, resources_json, created_at, updated_at
             FROM topic WHERE id = ?1",
            params![topic_id],
            map_topic_row,
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("topic '{topic_id}'")))?;
    let logged_minutes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_minutes), 0) FROM session WHERE topic_id = ?1",
        params![topic_id],
        |r| r.get(0),
    )?;
    topic.logged_minutes = logged_minutes;
    Ok(topic)
}

/// Toggles a topic's completion state and recalculates its parent milestone status.
///
/// Checking a topic also promotes a `planned` or `paused` parent roadmap to `active`.
pub fn toggle_topic(
    conn: &mut Connection,
    topic_id: &str,
    done: bool,
) -> Result<ToggleTopicResult, DbError> {
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let (milestone_id, roadmap_id): (String, String) = tx
        .query_row(
            "SELECT t.milestone_id, m.roadmap_id
             FROM topic t
             JOIN milestone m ON m.id = t.milestone_id
             WHERE t.id = ?1",
            params![topic_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("topic '{topic_id}'")))?;

    let completed_at = if done { Some(now.clone()) } else { None };
    tx.execute(
        "UPDATE topic SET done = ?2, completed_at = ?3, updated_at = ?4 WHERE id = ?1",
        params![topic_id, to_sqlite_bool(done), completed_at, now],
    )?;

    if done {
        promote_roadmap_if_inactive(&tx, &roadmap_id, &now)?;
    }

    let (milestone_status, milestone_completed_at) =
        recalculate_milestone_status(&tx, &milestone_id, &now, false)?;
    let topic = fetch_topic(&tx, topic_id)?;
    tx.commit()?;

    Ok(ToggleTopicResult {
        topic,
        milestone_status,
        milestone_completed_at,
    })
}

/// Appends a new unchecked topic to `milestone_id` and updates parent milestone status.
pub fn add_topic(
    conn: &mut Connection,
    milestone_id: &str,
    title: &str,
) -> Result<TopicRecord, DbError> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(DbError::Validation("topic title cannot be empty".into()));
    }

    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let exists: Option<String> = tx
        .query_row(
            "SELECT id FROM milestone WHERE id = ?1",
            params![milestone_id],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(DbError::NotFound(format!("milestone '{milestone_id}'")));
    }

    let next_pos: i64 = tx.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM topic WHERE milestone_id = ?1",
        params![milestone_id],
        |r| r.get(0),
    )?;

    let id = new_id();
    tx.execute(
        "INSERT INTO topic (id, milestone_id, title, done, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?5)",
        params![id, milestone_id, trimmed, next_pos, now],
    )?;

    recalculate_milestone_status(&tx, milestone_id, &now, false)?;
    let topic = fetch_topic(&tx, &id)?;
    tx.commit()?;
    Ok(topic)
}

/// Renames an existing topic.
pub fn update_topic_title(
    conn: &Connection,
    topic_id: &str,
    title: &str,
) -> Result<TopicRecord, DbError> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err(DbError::Validation("topic title cannot be empty".into()));
    }
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE topic SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![topic_id, trimmed, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("topic '{topic_id}'")));
    }
    fetch_topic(conn, topic_id)
}

/// Updates a topic's Markdown notes (`None` when blank).
pub fn update_topic_notes(
    conn: &Connection,
    topic_id: &str,
    notes_markdown: Option<String>,
) -> Result<TopicRecord, DbError> {
    let normalized = notes_markdown.filter(|s| !s.trim().is_empty());
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE topic SET notes_markdown = ?2, updated_at = ?3 WHERE id = ?1",
        params![topic_id, normalized, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("topic '{topic_id}'")));
    }
    fetch_topic(conn, topic_id)
}

/// Validates and updates a topic's resource links (`resources_json`).
pub fn update_topic_resources(
    conn: &Connection,
    topic_id: &str,
    resources: Vec<TopicResource>,
) -> Result<TopicRecord, DbError> {
    let mut sanitized = Vec::with_capacity(resources.len());
    for res in resources {
        let title = res.title.trim();
        let url = res.url.trim();
        if title.is_empty() {
            return Err(DbError::Validation("resource title cannot be empty".into()));
        }
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Err(DbError::Validation(
                "resource URL must start with http:// or https://".into(),
            ));
        }
        sanitized.push(TopicResource {
            title: title.to_string(),
            url: url.to_string(),
        });
    }
    let json = serde_json::to_string(&sanitized)
        .map_err(|e| DbError::Validation(format!("failed to serialize resources: {e}")))?;
    let now = now_utc_rfc3339();
    let changed = conn.execute(
        "UPDATE topic SET resources_json = ?2, updated_at = ?3 WHERE id = ?1",
        params![topic_id, json, now],
    )?;
    if changed == 0 {
        return Err(DbError::NotFound(format!("topic '{topic_id}'")));
    }
    fetch_topic(conn, topic_id)
}

/// Deletes a topic, compacts sibling positions, and recalculates parent milestone status.
pub fn delete_topic(conn: &mut Connection, topic_id: &str) -> Result<(), DbError> {
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let milestone_id: String = tx
        .query_row(
            "SELECT milestone_id FROM topic WHERE id = ?1",
            params![topic_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| DbError::NotFound(format!("topic '{topic_id}'")))?;

    tx.execute("DELETE FROM topic WHERE id = ?1", params![topic_id])?;

    let mut stmt = tx.prepare(
        "SELECT id FROM topic WHERE milestone_id = ?1 ORDER BY position ASC, created_at ASC",
    )?;
    let sibling_ids: Vec<String> = stmt
        .query_map(params![milestone_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    for (pos, id) in sibling_ids.iter().enumerate() {
        tx.execute(
            "UPDATE topic SET position = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, pos as i64, now],
        )?;
    }

    recalculate_milestone_status(&tx, &milestone_id, &now, true)?;
    tx.commit()?;
    Ok(())
}

/// Reorders all topics within `milestone_id` transactionally according to `ordered_ids`.
pub fn reorder_topics(
    conn: &mut Connection,
    milestone_id: &str,
    ordered_ids: &[String],
) -> Result<Vec<TopicRecord>, DbError> {
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let mut stmt = tx.prepare("SELECT id FROM topic WHERE milestone_id = ?1")?;
    let existing_ids: Vec<String> = stmt
        .query_map(params![milestone_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    if existing_ids.is_empty() {
        let milestone_exists: Option<String> = tx
            .query_row(
                "SELECT id FROM milestone WHERE id = ?1",
                params![milestone_id],
                |r| r.get(0),
            )
            .optional()?;
        if milestone_exists.is_none() {
            return Err(DbError::NotFound(format!("milestone '{milestone_id}'")));
        }
    }

    validate_exact_id_set(ordered_ids, &existing_ids, "topic")?;

    for (pos, id) in ordered_ids.iter().enumerate() {
        tx.execute(
            "UPDATE topic SET position = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, pos as i64, now],
        )?;
    }

    let mut out_stmt = tx.prepare(
        "SELECT id, milestone_id, title, done, position, completed_at,
                notes_markdown, resources_json, created_at, updated_at
         FROM topic WHERE milestone_id = ?1 ORDER BY position ASC",
    )?;
    let updated = out_stmt
        .query_map(params![milestone_id], map_topic_row)?
        .collect::<Result<Vec<_>, _>>()?;
    drop(out_stmt);
    tx.commit()?;
    Ok(updated)
}

/// Moves a topic to another milestone within the same roadmap, preserving completion,
/// notes, and resources, and recalculates both source and target milestone statuses.
pub fn move_topic_to_milestone(
    conn: &mut Connection,
    topic_id: &str,
    target_milestone_id: &str,
) -> Result<TopicRecord, DbError> {
    let now = now_utc_rfc3339();
    let tx = conn.transaction()?;

    let current: Option<(String, String)> = tx
        .query_row(
            "SELECT t.milestone_id, m.roadmap_id
             FROM topic t
             JOIN milestone m ON m.id = t.milestone_id
             WHERE t.id = ?1",
            params![topic_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (source_milestone_id, source_roadmap_id) =
        current.ok_or_else(|| DbError::NotFound(format!("topic '{topic_id}'")))?;

    let target_roadmap_id: Option<String> = tx
        .query_row(
            "SELECT roadmap_id FROM milestone WHERE id = ?1",
            params![target_milestone_id],
            |r| r.get(0),
        )
        .optional()?;
    let target_roadmap_id = target_roadmap_id
        .ok_or_else(|| DbError::NotFound(format!("milestone '{target_milestone_id}'")))?;

    if source_roadmap_id != target_roadmap_id {
        return Err(DbError::Validation(
            "cannot move a topic to a milestone in a different roadmap".into(),
        ));
    }

    if source_milestone_id == target_milestone_id {
        tx.commit()?;
        return fetch_topic(conn, topic_id);
    }

    let next_pos: i64 = tx.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM topic WHERE milestone_id = ?1",
        params![target_milestone_id],
        |r| r.get(0),
    )?;

    tx.execute(
        "UPDATE topic SET milestone_id = ?2, position = ?3, updated_at = ?4 WHERE id = ?1",
        params![topic_id, target_milestone_id, next_pos, now],
    )?;

    // Re-sequence remaining topics in the source milestone cleanly.
    let mut src_stmt = tx.prepare(
        "SELECT id FROM topic WHERE milestone_id = ?1 ORDER BY position ASC, created_at ASC",
    )?;
    let remaining_ids: Vec<String> = src_stmt
        .query_map(params![source_milestone_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(src_stmt);

    for (pos, id) in remaining_ids.iter().enumerate() {
        tx.execute(
            "UPDATE topic SET position = ?2 WHERE id = ?1",
            params![id, pos as i64],
        )?;
    }

    recalculate_milestone_status(&tx, &source_milestone_id, &now, true)?;
    recalculate_milestone_status(&tx, target_milestone_id, &now, true)?;

    tx.commit()?;
    fetch_topic(conn, topic_id)
}
