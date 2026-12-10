-- Allow 'work' in schedule.kind CHECK constraint while preserving existing data and FKs.
CREATE TABLE _tmp_schedule_completion AS SELECT * FROM schedule_completion;
DROP TABLE schedule_completion;

CREATE TABLE _tmp_schedule AS SELECT * FROM schedule;
DROP TABLE schedule;

CREATE TABLE schedule (
    id           TEXT PRIMARY KEY,
    roadmap_id   TEXT REFERENCES roadmap(id) ON DELETE SET NULL,
    title        TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'class' CHECK (kind IN ('class', 'study', 'task', 'event', 'work')),
    day_of_week  INTEGER CHECK (day_of_week BETWEEN 0 AND 6),
    date         TEXT,
    start_time   TEXT NOT NULL,
    end_time     TEXT NOT NULL,
    color        TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    CHECK (day_of_week IS NOT NULL OR date IS NOT NULL)
);

INSERT INTO schedule SELECT * FROM _tmp_schedule;
DROP TABLE _tmp_schedule;

CREATE TABLE schedule_completion (
    id           TEXT PRIMARY KEY,
    schedule_id  TEXT NOT NULL REFERENCES schedule(id) ON DELETE CASCADE,
    date         TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE (schedule_id, date)
);

INSERT INTO schedule_completion SELECT * FROM _tmp_schedule_completion;
DROP TABLE _tmp_schedule_completion;
