-- Add auto-cleanup retention preference for completed one-off tasks.
ALTER TABLE settings
    ADD COLUMN completed_task_retention TEXT NOT NULL DEFAULT 'next_day'
    CHECK (completed_task_retention IN ('next_day', 'after_7_days', 'never'));
