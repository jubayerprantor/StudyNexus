-- Streak policy history (append-only) for deterministic replay without retroactive breakage.
CREATE TABLE IF NOT EXISTS streak_policy_history (
    id                 TEXT PRIMARY KEY,
    effective_from     TEXT NOT NULL UNIQUE,
    streak_mode        TEXT NOT NULL CHECK (streak_mode IN ('standard', 'strict', 'flexible')),
    min_daily_minutes  INTEGER NOT NULL CHECK (min_daily_minutes >= 10),
    rest_weekdays_json TEXT NOT NULL DEFAULT '[]',
    created_at         TEXT NOT NULL
);

INSERT OR IGNORE INTO streak_policy_history
    (id, effective_from, streak_mode, min_daily_minutes, rest_weekdays_json, created_at)
VALUES
    ('baseline', '1970-01-01', 'standard', 15, '[]', '1970-01-01T00:00:00Z');
