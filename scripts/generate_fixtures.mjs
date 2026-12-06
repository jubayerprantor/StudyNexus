/**
 * Golden test fixture generator for `crates/core`.
 *
 * Reads the legacy TypeScript implementations in `legacy/src/lib/` (read-only)
 * and emits deterministic JSON fixtures to `crates/core/tests/fixtures/`.
 *
 * Usage: node scripts/generate_fixtures.mjs
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const LEGACY_LIB = path.join(ROOT, "legacy", "src", "lib");
const FIXTURES_DIR = path.join(ROOT, "crates", "core", "tests", "fixtures");

fs.mkdirSync(FIXTURES_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Helper: deterministic Date override so legacy code using `new Date()` runs
// reproducibly at fixed instants while keeping real `Date` slots for `Intl`.
// ---------------------------------------------------------------------------
const RealDate = globalThis.Date;

function withFixedNow(isoString, fn) {
  const fixedMs = RealDate.parse(isoString);
  if (Number.isNaN(fixedMs)) {
    throw new Error(`Invalid ISO timestamp: ${isoString}`);
  }
  const ProxyDate = new Proxy(RealDate, {
    construct(_target, args) {
      return args.length === 0 ? new RealDate(fixedMs) : new RealDate(...args);
    },
    apply(_target, _thisArg, args) {
      return args.length === 0
        ? new RealDate(fixedMs).toString()
        : RealDate(...args);
    },
    get(target, prop, receiver) {
      if (prop === "now") return () => fixedMs;
      return Reflect.get(target, prop, receiver);
    },
  });
  globalThis.Date = ProxyDate;
  try {
    return fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

async function withFixedNowAsync(isoString, fn) {
  const fixedMs = RealDate.parse(isoString);
  const ProxyDate = new Proxy(RealDate, {
    construct(_target, args) {
      return args.length === 0 ? new RealDate(fixedMs) : new RealDate(...args);
    },
    apply(_target, _thisArg, args) {
      return args.length === 0
        ? new RealDate(fixedMs).toString()
        : RealDate(...args);
    },
    get(target, prop, receiver) {
      if (prop === "now") return () => fixedMs;
      return Reflect.get(target, prop, receiver);
    },
  });
  globalThis.Date = ProxyDate;
  try {
    return await fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

// ---------------------------------------------------------------------------
// 1. Parser fixtures (directly importing legacy/src/lib/parser.ts)
// ---------------------------------------------------------------------------
async function generateParserFixtures() {
  const parserMod = await import(pathToFileURL(path.join(LEGACY_LIB, "parser.ts")).href);
  const { parseMarkdownTable } = parserMod;

  const validInputs = [
    {
      name: "checkbox_topics_and_duration",
      markdown: `
| Day | Milestone | Objective | Topics | Duration |
| --- | --------- | --------- | ------ | -------- |
| 1 | Ownership Basics | Understand moves and borrows | [x] Stack vs Heap\\n[ ] Move semantics\\n[x] Borrowing rules | 5 |
| 2 | Lifetimes | Annotate references | [ ] Function lifetimes\\n[ ] Struct lifetimes | 3 |
`,
    },
    {
      name: "comma_bullet_semicolon_numbered_topics_and_html",
      markdown: `
| Milestone | Title | Description | Tasks | Allocated Days |
| :--- | :--- | :--- | :--- | :--- |
| 1 | <b>HTML &amp; Parsing</b> | <em>Learn core rules</em> | Variables, Control Flow; • Pattern Matching\\n1. Enums 2. Traits | 10 |
| Day 2 | Missing Duration & Short Tokens | Check defaults | a, ab, abc, def | |
`,
    },
    {
      name: "default_duration_7_when_column_absent",
      markdown: `
| Day | Title | Objective | Topics |
| --- | ----- | --------- | ------ |
| 1 | Graphs | BFS and DFS | Adjacency lists, BFS queue, DFS recursion |
| non-numeric | Dynamic Programming | Memoization | 1. Top-down 2. Bottom-up |
`,
    },
    {
      name: "preamble_text_before_and_after_table",
      markdown: `
Here is your study roadmap:

| Day | Milestone | Objective | Topics | Duration |
| --- | --------- | --------- | ------ | -------- |
| 3 | Concurrency | Safe threads | [ ] Send and Sync [ ] Channels | 4 |

Good luck!
`,
    },
  ];

  const validCases = validInputs.map(({ name, markdown }) => {
    const result = parseMarkdownTable(markdown);
    return {
      name,
      markdown,
      expected: {
        roadmap: result.roadmap,
      },
    };
  });

  const errorInputs = [
    { name: "empty_input", markdown: "" },
    { name: "no_pipe_table", markdown: "Day 1: Intro\nMilestone: Basics" },
    {
      name: "missing_day_or_milestone_header",
      markdown: "| Week | Topic | Notes |\n| --- | --- | --- |\n| 1 | Rust | Start |",
    },
  ];

  const errorCases = errorInputs.map(({ name, markdown }) => {
    let errorMessage = null;
    try {
      parseMarkdownTable(markdown);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }
    return { name, markdown, expectedError: errorMessage };
  });

  const fixture = {
    source: "legacy/src/lib/parser.ts",
    validCases,
    errorCases,
  };
  fs.writeFileSync(
    path.join(FIXTURES_DIR, "parser.json"),
    JSON.stringify(fixture, null, 2) + "\n",
    "utf8"
  );
}

// ---------------------------------------------------------------------------
// 2. Streak fixtures (executing exact algorithm from legacy/src/lib/streak.ts)
// ---------------------------------------------------------------------------
function loadLegacyUpdateUserStreak(state) {
  const raw = fs.readFileSync(path.join(LEGACY_LIB, "streak.ts"), "utf8");
  const stripped = raw
    .replace(/^import\s+\{\s*prisma\s*\}\s+from\s+"@\/lib\/prisma";\s*/m, "")
    .replace(
      "export async function updateUserStreak(userId: string)",
      "async function updateUserStreak(userId)"
    );

  const prismaMock = {
    user: {
      async findUnique() {
        return {
          timezone: state.timezone,
          autoConsumeFreeze: state.autoConsumeFreeze,
        };
      },
    },
    globalStats: {
      async findUnique() {
        return state.stats ? { ...state.stats } : null;
      },
      async upsert({ update, create }) {
        if (state.stats) {
          state.stats = {
            ...state.stats,
            lastEntryAt: update.lastEntryAt,
            streak: update.streak,
            longestStreak: update.longestStreak.set,
            streakFreezes: update.streakFreezes,
            freezesResetAt: update.freezesResetAt,
          };
        } else {
          state.stats = {
            streak: create.streak,
            longestStreak: create.longestStreak,
            lastEntryAt: create.lastEntryAt,
            streakFreezes: create.streakFreezes,
            freezesResetAt: create.freezesResetAt,
          };
        }
        return { ...state.stats };
      },
    },
  };

  const factory = new Function(
    "prisma",
    `${stripped}\nreturn updateUserStreak;`
  );
  return factory(prismaMock);
}

async function generateStreakFixtures() {
  const statsMod = await import(pathToFileURL(path.join(LEGACY_LIB, "stats-engine.ts")).href);
  const { getDisplayStreak } = statsMod;

  const scenarios = [
    {
      name: "consecutive_and_same_day_in_utc",
      timezone: "UTC",
      autoConsumeFreeze: true,
      events: [
        "2026-01-01T10:00:00Z",
        "2026-01-01T22:00:00Z", // diff 0
        "2026-01-02T09:00:00Z", // diff 1
        "2026-01-03T23:59:00Z", // diff 1
      ],
      displayChecks: [
        { at: "2026-01-03T23:59:30Z" }, // diff 0 -> 3
        { at: "2026-01-04T20:00:00Z" }, // diff 1 -> 3
        { at: "2026-01-05T10:00:00Z" }, // diff 2, 3 freezes -> 3
        { at: "2026-01-08T10:00:00Z" }, // diff 5 -> 0
      ],
    },
    {
      name: "freeze_recovery_gaps_2_3_4_and_exhaustion",
      timezone: "UTC",
      autoConsumeFreeze: true,
      events: [
        "2026-01-01T12:00:00Z", // streak 1, freezes 3
        "2026-01-03T12:00:00Z", // gap 2 -> uses 1 freeze (left 2), streak 2
        "2026-01-06T12:00:00Z", // gap 3 -> uses 2 freezes (left 0), streak 3
        "2026-01-08T12:00:00Z", // gap 2, 0 freezes left -> reset to 1, freezes 0
      ],
      displayChecks: [
        { at: "2026-01-09T12:00:00Z" }, // diff 1 -> 1
        { at: "2026-01-10T12:00:00Z" }, // diff 2, 0 freezes -> 0
      ],
    },
    {
      name: "max_recoverable_gap_4_uses_all_3_freezes",
      timezone: "UTC",
      autoConsumeFreeze: true,
      events: [
        "2026-03-01T12:00:00Z", // streak 1, freezes 3
        "2026-03-05T12:00:00Z", // gap 4 -> uses 3 freezes (left 0), streak 2
        "2026-03-06T12:00:00Z", // gap 1 -> streak 3, longest 3
        "2026-03-11T12:00:00Z", // gap 5 -> reset to 1, longest stays 3
      ],
      displayChecks: [
        { at: "2026-03-11T18:00:00Z" }, // diff 0 -> 1
      ],
    },
    {
      name: "monthly_freeze_reset_across_month_boundary",
      timezone: "UTC",
      autoConsumeFreeze: true,
      events: [
        "2026-01-25T12:00:00Z", // streak 1, freezes 3
        "2026-01-29T12:00:00Z", // gap 4 -> uses 3 freezes (left 0 in Jan), streak 2
        "2026-01-31T12:00:00Z", // gap 2 with 0 freezes -> reset to 1
        "2026-02-02T12:00:00Z", // gap 2 across month boundary -> Feb resets to 3 then uses 1 (left 2), streak 2
      ],
      displayChecks: [
        { at: "2026-02-04T12:00:00Z" }, // diff 2, 2 freezes -> 2
        { at: "2026-02-05T12:00:00Z" }, // diff 3, 2 freezes -> 2
        { at: "2026-02-06T12:00:00Z" }, // diff 4, only 2 freezes -> 0
      ],
    },
    {
      name: "auto_consume_freeze_off",
      timezone: "UTC",
      autoConsumeFreeze: false,
      events: [
        "2026-04-01T12:00:00Z", // streak 1, freezes 3
        "2026-04-02T12:00:00Z", // streak 2, freezes 3
        "2026-04-04T12:00:00Z", // gap 2, autoConsume off -> reset to 1, freezes stay 3
      ],
      displayChecks: [
        { at: "2026-04-05T12:00:00Z" }, // diff 1 -> 1
        { at: "2026-04-06T12:00:00Z" }, // diff 2, autoConsume off -> 0
      ],
    },
    {
      name: "timezone_day_boundary_america_chicago",
      timezone: "America/Chicago",
      autoConsumeFreeze: true,
      events: [
        // 2026-01-15T05:30:00Z is 2026-01-14 23:30 CST in America/Chicago (UTC-6)
        "2026-01-15T05:30:00Z",
        // 2026-01-15T06:30:00Z is 2026-01-15 00:30 CST -> consecutive day!
        "2026-01-15T06:30:00Z",
        // 2026-01-16T04:00:00Z is 2026-01-15 22:00 CST -> same local day!
        "2026-01-16T04:00:00Z",
      ],
      displayChecks: [
        // 2026-01-17T05:00:00Z is 2026-01-16 23:00 CST -> diff 1 -> 2
        { at: "2026-01-17T05:00:00Z" },
      ],
    },
  ];

  const results = [];
  for (const sc of scenarios) {
    const state = {
      timezone: sc.timezone,
      autoConsumeFreeze: sc.autoConsumeFreeze,
      stats: null,
    };
    const updateUserStreak = loadLegacyUpdateUserStreak(state);

    const stepOutputs = [];
    for (const ts of sc.events) {
      const updated = await withFixedNowAsync(ts, () => updateUserStreak("u1"));
      stepOutputs.push({
        timestamp: ts,
        streak: updated.streak,
        longestStreak: updated.longestStreak,
        streakFreezes: updated.streakFreezes,
      });
    }

    const displayOutputs = sc.displayChecks.map(({ at }) => {
      const displayed = withFixedNow(at, () =>
        getDisplayStreak(
          state.stats?.lastEntryAt ?? null,
          state.stats?.streak ?? 0,
          sc.timezone,
          state.stats?.streakFreezes ?? 0,
          sc.autoConsumeFreeze
        )
      );
      return { at, displayedStreak: displayed };
    });

    results.push({
      name: sc.name,
      timezone: sc.timezone,
      autoConsumeFreeze: sc.autoConsumeFreeze,
      steps: stepOutputs,
      displayChecks: displayOutputs,
    });
  }

  fs.writeFileSync(
    path.join(FIXTURES_DIR, "streak.json"),
    JSON.stringify({ source: "legacy/src/lib/streak.ts", scenarios: results }, null, 2) + "\n",
    "utf8"
  );
}

// ---------------------------------------------------------------------------
// 3. Stats engine fixtures (directly importing legacy/src/lib/stats-engine.ts)
// ---------------------------------------------------------------------------
async function generateStatsFixtures() {
  const statsMod = await import(pathToFileURL(path.join(LEGACY_LIB, "stats-engine.ts")).href);
  const { getDisplayStreak, formatDuration } = statsMod;

  const formatCases = [0, 1, 59, 60, 61, 125, 600].map((minutes) => ({
    minutes,
    expected: formatDuration(minutes),
  }));

  const displayEdgeCases = [
    {
      name: "null_last_entry",
      lastEntryAt: null,
      storedStreak: 5,
      timezone: "UTC",
      streakFreezes: 3,
      autoConsumeFreeze: true,
      now: "2026-05-10T12:00:00Z",
    },
    {
      name: "same_day_zero_diff",
      lastEntryAt: "2026-05-10T01:00:00Z",
      storedStreak: 4,
      timezone: "UTC",
      streakFreezes: 0,
      autoConsumeFreeze: false,
      now: "2026-05-10T23:00:00Z",
    },
    {
      name: "yesterday_diff_1",
      lastEntryAt: "2026-05-09T20:00:00Z",
      storedStreak: 4,
      timezone: "UTC",
      streakFreezes: 0,
      autoConsumeFreeze: false,
      now: "2026-05-10T08:00:00Z",
    },
    {
      name: "gap_2_with_1_freeze",
      lastEntryAt: "2026-05-08T12:00:00Z",
      storedStreak: 4,
      timezone: "UTC",
      streakFreezes: 1,
      autoConsumeFreeze: true,
      now: "2026-05-10T12:00:00Z",
    },
    {
      name: "gap_4_with_3_freezes",
      lastEntryAt: "2026-05-06T12:00:00Z",
      storedStreak: 7,
      timezone: "UTC",
      streakFreezes: 3,
      autoConsumeFreeze: true,
      now: "2026-05-10T12:00:00Z",
    },
    {
      name: "gap_4_with_2_freezes_insufficient",
      lastEntryAt: "2026-05-06T12:00:00Z",
      storedStreak: 7,
      timezone: "UTC",
      streakFreezes: 2,
      autoConsumeFreeze: true,
      now: "2026-05-10T12:00:00Z",
    },
    {
      name: "gap_5_always_zero",
      lastEntryAt: "2026-05-05T12:00:00Z",
      storedStreak: 7,
      timezone: "UTC",
      streakFreezes: 3,
      autoConsumeFreeze: true,
      now: "2026-05-10T12:00:00Z",
    },
  ].map((c) => ({
    ...c,
    expected: withFixedNow(c.now, () =>
      getDisplayStreak(
        c.lastEntryAt ? new RealDate(c.lastEntryAt) : null,
        c.storedStreak,
        c.timezone,
        c.streakFreezes,
        c.autoConsumeFreeze
      )
    ),
  }));

  fs.writeFileSync(
    path.join(FIXTURES_DIR, "stats.json"),
    JSON.stringify(
      {
        source: "legacy/src/lib/stats-engine.ts",
        formatCases,
        displayEdgeCases,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
}

// ---------------------------------------------------------------------------
// 4. Timer fixtures (matching TimerContext.tsx & HANDOFF.md section 5)
// ---------------------------------------------------------------------------
function generateTimerFixtures() {
  // Exact rounding rule from legacy/src/lib/TimerContext.tsx:213-214
  const legacyRoundMinutes = (finalElapsedSeconds) => {
    if (finalElapsedSeconds < 60) return null;
    return Math.max(1, Math.round(finalElapsedSeconds / 60));
  };

  const durationCases = [0, 1, 30, 59, 60, 61, 89, 90, 149, 150, 1500, 3600].map(
    (seconds) => ({
      seconds,
      expectedMinutes: legacyRoundMinutes(seconds),
    })
  );

  // State machine transition scenarios matching TimerContext.tsx & section 5
  const transitionCases = [
    {
      name: "focus_completes_logs_and_returns_to_idle",
      config: {
        mode: "focus",
        focusDurationSecs: 1500,
        breakDurationSecs: 300,
        autoStartNextPomodoro: false,
      },
      actions: [
        { type: "start", nowMs: 0 },
        { type: "advance", nowMs: 1_500_000 },
      ],
      expected: {
        phase: "idle",
        isRunning: false,
        loggedMinutes: 25,
        interruptions: 0,
      },
    },
    {
      name: "focus_stopped_under_60s_discards",
      config: {
        mode: "focus",
        focusDurationSecs: 1500,
        breakDurationSecs: 300,
        autoStartNextPomodoro: false,
      },
      actions: [
        { type: "start", nowMs: 1000 },
        { type: "advance", nowMs: 60_000 }, // 59s elapsed
        { type: "stop", nowMs: 60_000 },
      ],
      expected: {
        phase: "idle",
        isRunning: false,
        loggedMinutes: null,
        interruptions: 0,
      },
    },
    {
      name: "focus_pause_resume_add_time_and_stop",
      config: {
        mode: "focus",
        focusDurationSecs: 120,
        breakDurationSecs: 60,
        autoStartNextPomodoro: false,
      },
      actions: [
        { type: "start", nowMs: 0 },
        { type: "advance", nowMs: 60_000 },
        { type: "pause", nowMs: 60_000 }, // +1 interruption
        { type: "add_time", mins: 5, nowMs: 70_000 },
        { type: "start", nowMs: 70_000 },
        { type: "advance", nowMs: 100_000 }, // +30s => 90s total => 2 mins
        { type: "stop", nowMs: 100_000 },
      ],
      expected: {
        phase: "idle",
        isRunning: false,
        loggedMinutes: 2,
        interruptions: 1,
      },
    },
    {
      name: "pomodoro_focus_to_auto_break_then_paused_focus",
      config: {
        mode: "pomodoro",
        focusDurationSecs: 1500,
        breakDurationSecs: 300,
        autoStartNextPomodoro: false,
      },
      actions: [
        { type: "start", nowMs: 0 },
        { type: "advance", nowMs: 1_500_000 }, // focus ends -> break auto-starts
      ],
      expectedIntermediate: {
        phase: "break",
        isRunning: true,
        remainingSecs: 300,
        accumulatedFocusSecs: 1500,
      },
      followUpActions: [
        { type: "advance", nowMs: 1_800_000 }, // break ends -> focus paused
      ],
      expected: {
        phase: "focus",
        isRunning: false,
        remainingSecs: 1500,
        accumulatedFocusSecs: 1500,
      },
    },
    {
      name: "pomodoro_auto_starts_next_focus_and_aggregates_sessions_excluding_break",
      config: {
        mode: "pomodoro",
        focusDurationSecs: 1500,
        breakDurationSecs: 300,
        autoStartNextPomodoro: true,
      },
      actions: [
        { type: "start", nowMs: 0 },
        { type: "advance", nowMs: 1_500_000 }, // focus 1 ends -> break auto-starts
        { type: "advance", nowMs: 1_800_000 }, // break ends -> focus 2 auto-starts
        { type: "advance", nowMs: 2_100_000 }, // +300s in focus 2 => 1800s focus total (30m)
        { type: "stop", nowMs: 2_100_000 },
      ],
      expected: {
        phase: "idle",
        isRunning: false,
        loggedMinutes: 30,
        interruptions: 0,
      },
    },
    {
      name: "continuous_counts_up_and_logs_on_stop",
      config: {
        mode: "continuous",
        focusDurationSecs: 1500,
        breakDurationSecs: 300,
        autoStartNextPomodoro: false,
      },
      actions: [
        { type: "start", nowMs: 0 },
        { type: "advance", nowMs: 90_000 },
        { type: "stop", nowMs: 90_000 },
      ],
      expected: {
        phase: "idle",
        isRunning: false,
        loggedMinutes: 2,
        interruptions: 0,
      },
    },
  ];

  fs.writeFileSync(
    path.join(FIXTURES_DIR, "timer.json"),
    JSON.stringify(
      {
        source: "legacy/src/lib/TimerContext.tsx + legacy/src/hooks/useTimerEngine.ts",
        durationCases,
        transitionCases,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
}

// ---------------------------------------------------------------------------
// 5. Quotes fixtures (extracting fallbackQuotes from legacy/src/lib/quotes.ts)
// ---------------------------------------------------------------------------
function generateQuotesFixtures() {
  const raw = fs.readFileSync(path.join(LEGACY_LIB, "quotes.ts"), "utf8");
  const match = raw.match(/const fallbackQuotes\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) {
    throw new Error("Could not extract fallbackQuotes from legacy/src/lib/quotes.ts");
  }
  const fallbackQuotes = vm.runInNewContext(match[1]);
  fs.writeFileSync(
    path.join(FIXTURES_DIR, "quotes.json"),
    JSON.stringify(
      {
        source: "legacy/src/lib/quotes.ts",
        quotes: fallbackQuotes,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
}

await generateParserFixtures();
await generateStreakFixtures();
await generateStatsFixtures();
generateTimerFixtures();
generateQuotesFixtures();
console.log("Generated golden fixtures in:", FIXTURES_DIR);
