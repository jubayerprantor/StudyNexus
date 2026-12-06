CREATE TABLE settings (
    id                    TEXT PRIMARY KEY,
    singleton_guard       INTEGER NOT NULL UNIQUE DEFAULT 1 CHECK (singleton_guard = 1),
    name                  TEXT,
    nickname              TEXT,
    avatar_path           TEXT,
    timezone              TEXT NOT NULL DEFAULT 'UTC',
    time_format           TEXT NOT NULL DEFAULT '12h' CHECK (time_format IN ('12h', '24h')),
    default_timer_style   TEXT NOT NULL DEFAULT 'focus' CHECK (default_timer_style IN ('focus', 'pomodoro', 'continuous')),
    focus_duration_mins   INTEGER NOT NULL DEFAULT 25 CHECK (focus_duration_mins > 0),
    break_duration_mins   INTEGER NOT NULL DEFAULT 5 CHECK (break_duration_mins > 0),
    strict_focus          INTEGER NOT NULL DEFAULT 0 CHECK (strict_focus IN (0, 1)),
    timer_increment_mins  INTEGER NOT NULL DEFAULT 10 CHECK (timer_increment_mins > 0),
    auto_consume_freeze   INTEGER NOT NULL DEFAULT 1 CHECK (auto_consume_freeze IN (0, 1)),
    auto_start_pomodoro   INTEGER NOT NULL DEFAULT 0 CHECK (auto_start_pomodoro IN (0, 1)),
    show_quote            INTEGER NOT NULL DEFAULT 1 CHECK (show_quote IN (0, 1)),
    custom_quote_text     TEXT,
    custom_quote_author   TEXT,
    dashboard_metric      TEXT NOT NULL DEFAULT 'topics' CHECK (dashboard_metric IN ('topics', 'milestones')),
    daily_goal_minutes    INTEGER NOT NULL DEFAULT 60 CHECK (daily_goal_minutes >= 0),
    yearly_goal_hours     INTEGER NOT NULL DEFAULT 500 CHECK (yearly_goal_hours >= 0),
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);

CREATE TABLE subject (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL DEFAULT '#3D6FB3',
    icon        TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE roadmap (
    id                   TEXT PRIMARY KEY,
    subject_id           TEXT REFERENCES subject(id) ON DELETE SET NULL,
    name                 TEXT NOT NULL,
    description          TEXT,
    color                TEXT NOT NULL DEFAULT '#3D6FB3',
    icon                 TEXT,
    status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planned', 'paused', 'completed')),
    target_days          INTEGER NOT NULL DEFAULT 90 CHECK (target_days > 0),
    default_timer_style  TEXT NOT NULL DEFAULT 'focus' CHECK (default_timer_style IN ('focus', 'pomodoro', 'continuous')),
    scratchpad           TEXT,
    is_pinned            INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
    archived_at          TEXT,
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);
CREATE INDEX idx_roadmap_status ON roadmap(status);
CREATE INDEX idx_roadmap_archived_at ON roadmap(archived_at);

CREATE TABLE milestone (
    id             TEXT PRIMARY KEY,
    roadmap_id     TEXT NOT NULL REFERENCES roadmap(id) ON DELETE CASCADE,
    day_number     INTEGER NOT NULL,
    title          TEXT NOT NULL,
    objective      TEXT,
    status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partial', 'completed', 'missed')),
    completed_at   TEXT,
    duration_days  INTEGER NOT NULL DEFAULT 7 CHECK (duration_days > 0),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
CREATE INDEX idx_milestone_roadmap_day ON milestone(roadmap_id, day_number);

CREATE TABLE topic (
    id            TEXT PRIMARY KEY,
    milestone_id  TEXT NOT NULL REFERENCES milestone(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    done          INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    position      INTEGER NOT NULL DEFAULT 0,
    completed_at  TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX idx_topic_milestone_pos ON topic(milestone_id, position);

CREATE TABLE resource (
    id          TEXT PRIMARY KEY,
    roadmap_id  TEXT NOT NULL REFERENCES roadmap(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    url         TEXT NOT NULL,
    type        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX idx_resource_roadmap ON resource(roadmap_id);

CREATE TABLE session (
    id                TEXT PRIMARY KEY,
    roadmap_id        TEXT REFERENCES roadmap(id) ON DELETE SET NULL,
    subject_id        TEXT REFERENCES subject(id) ON DELETE SET NULL,
    topic_id          TEXT REFERENCES topic(id) ON DELETE SET NULL,
    title             TEXT NOT NULL,
    mode              TEXT NOT NULL DEFAULT 'focus' CHECK (mode IN ('focus', 'pomodoro', 'continuous')),
    duration_minutes  INTEGER NOT NULL CHECK (duration_minutes >= 1),
    interruptions     INTEGER NOT NULL DEFAULT 0 CHECK (interruptions >= 0),
    notes             TEXT,
    local_date        TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL
);
CREATE INDEX idx_session_created_at ON session(created_at);
CREATE INDEX idx_session_local_date ON session(local_date);
CREATE INDEX idx_session_roadmap ON session(roadmap_id);

CREATE TABLE schedule (
    id           TEXT PRIMARY KEY,
    roadmap_id   TEXT REFERENCES roadmap(id) ON DELETE SET NULL,
    title        TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'class' CHECK (kind IN ('class', 'study', 'task', 'event')),
    day_of_week  INTEGER CHECK (day_of_week BETWEEN 0 AND 6),
    date         TEXT,
    start_time   TEXT NOT NULL,
    end_time     TEXT NOT NULL,
    color        TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    CHECK (day_of_week IS NOT NULL OR date IS NOT NULL)
);

CREATE TABLE schedule_completion (
    id           TEXT PRIMARY KEY,
    schedule_id  TEXT NOT NULL REFERENCES schedule(id) ON DELETE CASCADE,
    date         TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE (schedule_id, date)
);

CREATE TABLE one_off_task (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    date          TEXT NOT NULL,
    time          TEXT,
    completed_at  TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX idx_one_off_task_date ON one_off_task(date);

CREATE TABLE calendar_source (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    source_kind     TEXT NOT NULL CHECK (source_kind IN ('url', 'file')),
    ical_url        TEXT,
    raw_ics         TEXT,
    color           TEXT NOT NULL DEFAULT '#7A5BB0',
    active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    last_synced_at  TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE calendar_event (
    id                  TEXT PRIMARY KEY,
    calendar_source_id  TEXT NOT NULL REFERENCES calendar_source(id) ON DELETE CASCADE,
    uid                 TEXT,
    title               TEXT NOT NULL,
    description         TEXT,
    location            TEXT,
    start_at            TEXT NOT NULL,
    end_at              TEXT NOT NULL,
    is_all_day          INTEGER NOT NULL DEFAULT 0 CHECK (is_all_day IN (0, 1)),
    recurrence          TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
CREATE INDEX idx_calendar_event_source ON calendar_event(calendar_source_id);

CREATE TABLE freeze_event (
    id             TEXT PRIMARY KEY,
    used_for_date  TEXT NOT NULL,
    freezes_used   INTEGER NOT NULL DEFAULT 1 CHECK (freezes_used > 0),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
CREATE INDEX idx_freeze_event_date ON freeze_event(used_for_date);
