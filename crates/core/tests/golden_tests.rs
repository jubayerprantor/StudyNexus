use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use studynexus_core::parser::{
    parse_markdown_table, parse_markdown_table_raw, ParseError, RawParsedMilestone,
};
use studynexus_core::quotes::{quote_for_instant, FALLBACK_QUOTES};
use studynexus_core::stats::{display_streak_for_gap, format_duration};
use studynexus_core::streak::{
    derive_stats, local_date_in_tz, parse_timezone, plan_freeze_for_new_session, FreezeEventRecord,
    SessionDayRecord,
};
use studynexus_core::timer::{
    session_duration_minutes, TimerConfig, TimerEvent, TimerMode, TimerPhase, TimerState,
};

// ---------------------------------------------------------------------------
// Parser golden tests
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParserFixture {
    valid_cases: Vec<ParserValidCase>,
    error_cases: Vec<ParserErrorCase>,
}

#[derive(Deserialize)]
struct ParserValidCase {
    name: String,
    markdown: String,
    expected: ParserExpected,
}

#[derive(Deserialize)]
struct ParserExpected {
    roadmap: Vec<RawParsedMilestone>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParserErrorCase {
    name: String,
    markdown: String,
    expected_error: String,
}

#[test]
fn golden_parser_matches_legacy() {
    let fixture: ParserFixture =
        serde_json::from_str(include_str!("fixtures/parser.json")).unwrap();

    for case in fixture.valid_cases {
        let actual = parse_markdown_table_raw(&case.markdown)
            .unwrap_or_else(|e| panic!("parser case '{}' failed: {e}", case.name));
        assert_eq!(actual, case.expected.roadmap, "case '{}'", case.name);

        let structured = parse_markdown_table(&case.markdown).unwrap();
        assert_eq!(structured.len(), actual.len(), "case '{}'", case.name);
        for (s_row, r_row) in structured.iter().zip(actual.iter()) {
            assert_eq!(
                s_row.topics.len(),
                r_row.topics.len(),
                "case '{}'",
                case.name
            );
            for (s_topic, r_topic) in s_row.topics.iter().zip(r_row.topics.iter()) {
                let expected_done = r_topic.starts_with("[x]");
                assert_eq!(s_topic.done, expected_done, "case '{}'", case.name);
                assert!(!s_topic.title.starts_with("[x]") && !s_topic.title.starts_with("[ ]"));
            }
        }
    }

    for err_case in fixture.error_cases {
        let err = parse_markdown_table_raw(&err_case.markdown)
            .expect_err(&format!("error case '{}' should fail", err_case.name));
        assert_eq!(err, ParseError::MissingHeader, "case '{}'", err_case.name);
        assert_eq!(
            err.to_string(),
            err_case.expected_error,
            "case '{}'",
            err_case.name
        );
    }
}

// ---------------------------------------------------------------------------
// Streak golden tests
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct StreakFixture {
    scenarios: Vec<StreakScenario>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StreakScenario {
    name: String,
    timezone: String,
    auto_consume_freeze: bool,
    steps: Vec<StreakStep>,
    display_checks: Vec<DisplayCheck>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StreakStep {
    timestamp: String,
    streak: u32,
    longest_streak: u32,
    streak_freezes: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DisplayCheck {
    at: String,
    displayed_streak: u32,
}

#[test]
fn golden_streak_matches_legacy() {
    let fixture: StreakFixture =
        serde_json::from_str(include_str!("fixtures/streak.json")).unwrap();

    for sc in fixture.scenarios {
        let tz = parse_timezone(&sc.timezone).unwrap();
        let mut sessions: Vec<SessionDayRecord> = Vec::new();
        let mut freezes: Vec<FreezeEventRecord> = Vec::new();

        for (idx, step) in sc.steps.iter().enumerate() {
            let dt: DateTime<Utc> = step.timestamp.parse().unwrap();
            let local_date = local_date_in_tz(dt, tz);
            let last_date = sessions.iter().map(|s| s.local_date).max();

            if let Some(ev) =
                plan_freeze_for_new_session(last_date, &freezes, local_date, sc.auto_consume_freeze)
            {
                freezes.push(ev);
            }
            sessions.push(SessionDayRecord {
                local_date,
                duration_minutes: 25,
            });

            let derived = derive_stats(&sessions, &freezes, local_date, sc.auto_consume_freeze);
            assert_eq!(
                derived.active_streak, step.streak,
                "scenario '{}' step {}",
                sc.name, idx
            );
            assert_eq!(
                derived.longest_streak, step.longest_streak,
                "scenario '{}' step {}",
                sc.name, idx
            );
            assert_eq!(
                derived.freezes_remaining_in_month, step.streak_freezes,
                "scenario '{}' step {}",
                sc.name, idx
            );
        }

        for check in sc.display_checks {
            let dt: DateTime<Utc> = check.at.parse().unwrap();
            let today = local_date_in_tz(dt, tz);
            let derived = derive_stats(&sessions, &freezes, today, sc.auto_consume_freeze);
            assert_eq!(
                derived.display_streak, check.displayed_streak,
                "scenario '{}' display check at {}",
                sc.name, check.at
            );
        }
    }
}

#[test]
fn deleting_session_recomputes_totals_and_streaks_without_drift() {
    let d1 = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    let d2 = NaiveDate::from_ymd_opt(2026, 6, 2).unwrap();
    let d3 = NaiveDate::from_ymd_opt(2026, 6, 3).unwrap();

    let mut sessions = vec![
        SessionDayRecord {
            local_date: d1,
            duration_minutes: 30,
        },
        SessionDayRecord {
            local_date: d2,
            duration_minutes: 45,
        },
        SessionDayRecord {
            local_date: d3,
            duration_minutes: 20,
        },
    ];
    let full = derive_stats(&sessions, &[], d3, true);
    assert_eq!(full.total_minutes, 95);
    assert_eq!(full.active_streak, 3);
    assert_eq!(full.longest_streak, 3);

    // Delete middle day session -> streak splits into [d1] and [d3] (gap 2 without freeze).
    sessions.remove(1);
    let after_delete = derive_stats(&sessions, &[], d3, true);
    assert_eq!(after_delete.total_minutes, 50);
    assert_eq!(after_delete.active_streak, 1);
    assert_eq!(after_delete.longest_streak, 1);
}

// ---------------------------------------------------------------------------
// Stats engine golden tests
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StatsFixture {
    format_cases: Vec<FormatCase>,
    display_edge_cases: Vec<DisplayEdgeCase>,
}

#[derive(Deserialize)]
struct FormatCase {
    minutes: u64,
    expected: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DisplayEdgeCase {
    name: String,
    last_entry_at: Option<String>,
    stored_streak: u32,
    timezone: String,
    streak_freezes: u32,
    auto_consume_freeze: bool,
    now: String,
    expected: u32,
}

#[test]
fn golden_stats_matches_legacy() {
    let fixture: StatsFixture = serde_json::from_str(include_str!("fixtures/stats.json")).unwrap();

    for c in fixture.format_cases {
        assert_eq!(format_duration(c.minutes), c.expected);
    }

    for c in fixture.display_edge_cases {
        let tz = parse_timezone(&c.timezone).unwrap();
        let now_dt: DateTime<Utc> = c.now.parse().unwrap();
        let today = local_date_in_tz(now_dt, tz);
        let last_date = c
            .last_entry_at
            .as_deref()
            .map(|s| local_date_in_tz(s.parse::<DateTime<Utc>>().unwrap(), tz));

        let actual = display_streak_for_gap(
            last_date,
            c.stored_streak,
            today,
            c.streak_freezes,
            c.auto_consume_freeze,
        );
        assert_eq!(actual, c.expected, "edge case '{}'", c.name);
    }
}

// ---------------------------------------------------------------------------
// Timer golden tests
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimerFixture {
    duration_cases: Vec<DurationCase>,
    transition_cases: Vec<TransitionCase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DurationCase {
    seconds: u64,
    expected_minutes: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransitionCase {
    name: String,
    config: TimerFixtureConfig,
    actions: Vec<TimerAction>,
    expected_intermediate: Option<TimerExpected>,
    follow_up_actions: Option<Vec<TimerAction>>,
    expected: TimerExpected,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimerFixtureConfig {
    mode: TimerMode,
    focus_duration_secs: u64,
    break_duration_secs: u64,
    auto_start_next_pomodoro: bool,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum TimerAction {
    Start {
        #[serde(rename = "nowMs")]
        now_ms: u64,
    },
    Pause {
        #[serde(rename = "nowMs")]
        now_ms: u64,
    },
    Advance {
        #[serde(rename = "nowMs")]
        now_ms: u64,
    },
    Stop {
        #[serde(rename = "nowMs")]
        now_ms: u64,
    },
    AddTime {
        mins: u64,
        #[serde(rename = "nowMs")]
        now_ms: u64,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TimerExpected {
    phase: TimerPhase,
    is_running: bool,
    logged_minutes: Option<Option<u32>>,
    interruptions: Option<u32>,
    remaining_secs: Option<u64>,
    accumulated_focus_secs: Option<u64>,
}

fn apply_actions(
    state: &mut TimerState,
    actions: &[TimerAction],
    last_now_ms: &mut u64,
    logged_minutes: &mut Option<u32>,
    last_interruptions: &mut u32,
) {
    for action in actions {
        let events = match *action {
            TimerAction::Start { now_ms } => {
                *last_now_ms = now_ms;
                state.start(now_ms);
                vec![]
            }
            TimerAction::Pause { now_ms } => {
                *last_now_ms = now_ms;
                state.pause(now_ms)
            }
            TimerAction::Advance { now_ms } => {
                *last_now_ms = now_ms;
                state.advance_to(now_ms)
            }
            TimerAction::Stop { now_ms } => {
                *last_now_ms = now_ms;
                state.stop(now_ms)
            }
            TimerAction::AddTime { mins, now_ms } => {
                *last_now_ms = now_ms;
                state.add_time(mins, now_ms)
            }
        };

        for ev in events {
            match ev {
                TimerEvent::SessionCompleted(session) => {
                    *logged_minutes = Some(session.duration_minutes);
                    *last_interruptions = session.interruptions;
                }
                TimerEvent::SessionDiscarded { .. } => {
                    *logged_minutes = None;
                    *last_interruptions = 0;
                }
                TimerEvent::PhaseChanged { .. } => {}
            }
        }
    }
}

fn assert_expected_timer(
    name: &str,
    state: &TimerState,
    now_ms: u64,
    logged_minutes: Option<u32>,
    last_interruptions: u32,
    expected: &TimerExpected,
) {
    let snap = state.snapshot_at(now_ms);
    assert_eq!(snap.phase, expected.phase, "case '{name}' phase");
    assert_eq!(
        snap.is_running, expected.is_running,
        "case '{name}' is_running"
    );
    if let Some(exp_logged) = expected.logged_minutes {
        assert_eq!(logged_minutes, exp_logged, "case '{name}' loggedMinutes");
    }
    if let Some(exp_int) = expected.interruptions {
        assert_eq!(last_interruptions, exp_int, "case '{name}' interruptions");
    }
    if let Some(exp_rem) = expected.remaining_secs {
        assert_eq!(snap.display_secs, exp_rem, "case '{name}' remainingSecs");
    }
    if let Some(exp_acc) = expected.accumulated_focus_secs {
        assert_eq!(
            snap.accumulated_focus_secs, exp_acc,
            "case '{name}' accumulatedFocusSecs"
        );
    }
}

#[test]
fn golden_timer_matches_legacy() {
    let fixture: TimerFixture = serde_json::from_str(include_str!("fixtures/timer.json")).unwrap();

    for c in fixture.duration_cases {
        assert_eq!(
            session_duration_minutes(c.seconds),
            c.expected_minutes,
            "seconds={}",
            c.seconds
        );
    }

    for tc in fixture.transition_cases {
        let mut state = TimerState::new(TimerConfig {
            mode: tc.config.mode,
            focus_duration_secs: tc.config.focus_duration_secs,
            break_duration_secs: tc.config.break_duration_secs,
            auto_start_pomodoro: tc.config.auto_start_next_pomodoro,
        });
        let mut last_now_ms = 0;
        let mut logged_minutes = None;
        let mut last_interruptions = 0;

        apply_actions(
            &mut state,
            &tc.actions,
            &mut last_now_ms,
            &mut logged_minutes,
            &mut last_interruptions,
        );

        if let Some(inter) = &tc.expected_intermediate {
            assert_expected_timer(
                &format!("{} (intermediate)", tc.name),
                &state,
                last_now_ms,
                logged_minutes,
                last_interruptions,
                inter,
            );
        }

        if let Some(follow_ups) = &tc.follow_up_actions {
            apply_actions(
                &mut state,
                follow_ups,
                &mut last_now_ms,
                &mut logged_minutes,
                &mut last_interruptions,
            );
        }

        assert_expected_timer(
            &tc.name,
            &state,
            last_now_ms,
            logged_minutes,
            last_interruptions,
            &tc.expected,
        );
    }
}

// ---------------------------------------------------------------------------
// Quotes golden tests
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct QuotesFixture {
    quotes: Vec<QuoteEntry>,
}

#[derive(Deserialize)]
struct QuoteEntry {
    q: String,
    a: String,
}

#[test]
fn golden_quotes_match_legacy() {
    let fixture: QuotesFixture =
        serde_json::from_str(include_str!("fixtures/quotes.json")).unwrap();
    assert_eq!(FALLBACK_QUOTES.len(), 12);
    assert_eq!(fixture.quotes.len(), 12);

    for (rust_q, json_q) in FALLBACK_QUOTES.iter().zip(fixture.quotes.iter()) {
        assert_eq!(rust_q.text, json_q.q);
        assert_eq!(rust_q.author, json_q.a);
    }

    let utc_now: DateTime<Utc> = "2026-06-01T15:00:00Z".parse().unwrap();
    let tz = parse_timezone("America/Chicago").unwrap();
    let selected = quote_for_instant(utc_now, tz);
    assert!(selected.formatted().contains("—"));
}

#[test]
fn add_time_before_start_preserves_target_duration() {
    let mut state = TimerState::new(TimerConfig::default());
    assert_eq!(state.phase, TimerPhase::Idle);
    assert_eq!(state.phase_target_secs, 25 * 60);

    state.add_time(10, 1_000);
    assert_eq!(state.phase_target_secs, 35 * 60);

    state.start(2_000);
    assert_eq!(state.phase, TimerPhase::Focus);
    assert!(state.is_running);
    assert_eq!(state.phase_target_secs, 35 * 60);
    assert_eq!(state.snapshot_at(2_000).display_secs, 35 * 60);
}
