//! Markdown roadmap table parser ported from `legacy/src/lib/parser.ts`.

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Errors returned while parsing a markdown roadmap table.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ParseError {
    #[error("Could not find a valid Markdown table header.")]
    MissingHeader,
}

/// A parsed topic belonging to a milestone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedTopic {
    pub title: String,
    pub done: bool,
}

impl ParsedTopic {
    /// Converts a legacy topic string (possibly prefixed with `[x]` or `[ ]`) into a structured topic.
    pub fn from_raw(raw: &str) -> Self {
        let trimmed = raw.trim();
        if let Some(rest) = trimmed.strip_prefix("[x]") {
            Self {
                title: rest.trim().to_string(),
                done: true,
            }
        } else if let Some(rest) = trimmed.strip_prefix("[ ]") {
            Self {
                title: rest.trim().to_string(),
                done: false,
            }
        } else {
            Self {
                title: trimmed.to_string(),
                done: false,
            }
        }
    }
}

/// A milestone parsed from a markdown roadmap table row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedMilestone {
    pub day_number: u32,
    pub title: String,
    pub objective: String,
    pub topics: Vec<ParsedTopic>,
    pub duration_days: u32,
}

/// Parses a markdown roadmap table into structured milestones and topics.
pub fn parse_markdown_table(markdown: &str) -> Result<Vec<ParsedMilestone>, ParseError> {
    let raw_rows = parse_markdown_table_raw(markdown)?;
    Ok(raw_rows
        .into_iter()
        .map(|row| ParsedMilestone {
            day_number: row.day_number,
            title: row.title,
            objective: row.objective,
            topics: row
                .topics
                .iter()
                .map(|t| ParsedTopic::from_raw(t))
                .collect(),
            duration_days: row.duration_days,
        })
        .collect())
}

/// Legacy-compatible raw output matching `legacy/src/lib/parser.ts` (keeps `[x]` / `[ ]` prefixes).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawParsedMilestone {
    pub day_number: u32,
    pub title: String,
    pub objective: String,
    pub topics: Vec<String>,
    pub duration_days: u32,
}

/// Parses a markdown roadmap table returning raw topic strings exactly as `legacy/src/lib/parser.ts` does.
pub fn parse_markdown_table_raw(markdown: &str) -> Result<Vec<RawParsedMilestone>, ParseError> {
    let lines: Vec<&str> = markdown.trim().split('\n').collect();

    let header_index = lines
        .iter()
        .position(|line| {
            let lower = line.to_lowercase();
            line.contains('|') && (lower.contains("day") || lower.contains("milestone"))
        })
        .ok_or(ParseError::MissingHeader)?;

    let headers: Vec<&str> = split_table_cells(lines[header_index]);

    let task_col_idx = headers.iter().position(|h| {
        let lower = h.to_lowercase();
        lower.contains("topics") || lower.contains("tasks")
    });

    let duration_col_idx = headers.iter().position(|h| {
        let lower = h.to_lowercase();
        lower.contains("duration") || lower.contains("allocated days")
    });

    let mut roadmap = Vec::new();
    for row in lines.iter().skip(header_index + 2) {
        if !row.contains('|') {
            continue;
        }
        let cells = split_table_cells(row);
        if cells.len() < 2 {
            continue;
        }

        let day_number = js_parse_int(cells[0])
            .filter(|&n| n > 0)
            .map(|n| n as u32)
            .unwrap_or_else(|| roadmap.len() as u32 + 1);

        let cleaned_title = strip_html_tags(cells[1]);
        let title = if cleaned_title.is_empty() {
            "Untitled Milestone".to_string()
        } else {
            cleaned_title
        };

        let objective = cells.get(2).map(|c| strip_html_tags(c)).unwrap_or_default();

        let topics = match task_col_idx {
            Some(idx) => extract_topic_strings(cells.get(idx).copied().unwrap_or("")),
            None => Vec::new(),
        };

        let duration_days = duration_col_idx
            .and_then(|idx| cells.get(idx))
            .and_then(|cell| js_parse_int(cell))
            .filter(|&n| n > 0)
            .map(|n| n as u32)
            .unwrap_or(7);

        roadmap.push(RawParsedMilestone {
            day_number,
            title,
            objective,
            topics,
            duration_days,
        });
    }

    Ok(roadmap)
}

fn split_table_cells(line: &str) -> Vec<&str> {
    line.split('|')
        .map(|cell| cell.trim())
        .filter(|cell| !cell.is_empty())
        .collect()
}

/// Strips HTML tags using the same `<[^>]*>?` scan as `legacy/src/lib/parser.ts`.
fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' {
            for inner in chars.by_ref() {
                if inner == '>' {
                    break;
                }
            }
        } else {
            out.push(ch);
        }
    }
    out
}

/// Mimics JavaScript `parseInt` on base-10 leading integers.
fn js_parse_int(input: &str) -> Option<i64> {
    let trimmed = input.trim_start();
    let (sign, rest) = if let Some(r) = trimmed.strip_prefix('-') {
        (-1_i64, r)
    } else if let Some(r) = trimmed.strip_prefix('+') {
        (1_i64, r)
    } else {
        (1_i64, trimmed)
    };

    let digit_len = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_len == 0 {
        return None;
    }

    rest[..digit_len].parse::<i64>().ok().map(|v| v * sign)
}

fn extract_topic_strings(task_cell: &str) -> Vec<String> {
    let clean = strip_html_tags(task_cell).replace("\\n", "\n");
    let checkbox_matches = extract_checkbox_matches(&clean);
    if !checkbox_matches.is_empty() {
        return checkbox_matches;
    }

    split_topic_delimiters(&clean)
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| s.chars().count() > 2)
        .collect()
}

fn extract_checkbox_matches(input: &str) -> Vec<String> {
    let mut matches = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0;

    while i + 3 < bytes.len() {
        let is_checkbox = bytes[i] == b'['
            && (bytes[i + 1] == b' ' || bytes[i + 1] == b'x' || bytes[i + 1] == b'X')
            && bytes[i + 2] == b']';

        if is_checkbox {
            let mut end = i + 3;
            while end < bytes.len() && bytes[end] != b'[' && bytes[end] != b'\n' {
                end += 1;
            }
            if end > i + 3 {
                matches.push(input[i..end].trim().to_string());
            }
            i = end;
        } else {
            // Advance safely on UTF-8 char boundary.
            let ch_len = input[i..].chars().next().map_or(1, char::len_utf8);
            i += ch_len;
        }
    }

    matches
}

fn split_topic_delimiters(input: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let bytes = input.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        let rest = &input[i..];
        let ch = rest.chars().next().expect("valid UTF-8 offset");

        if matches!(ch, '\n' | ',' | '•' | ';') {
            parts.push(&input[start..i]);
            i += ch.len_utf8();
            start = i;
            continue;
        }

        if ch.is_ascii_digit() {
            let digits = bytes[i..].iter().take_while(|b| b.is_ascii_digit()).count();
            if i + digits < bytes.len() && bytes[i + digits] == b'.' {
                parts.push(&input[start..i]);
                i += digits + 1;
                start = i;
                continue;
            }
        }

        i += ch.len_utf8();
    }

    parts.push(&input[start..]);
    parts
}
