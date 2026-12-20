-- Indexes-only performance migration (zero table/column changes).
CREATE INDEX IF NOT EXISTS idx_session_topic_id ON session(topic_id);
CREATE INDEX IF NOT EXISTS idx_session_roadmap_topic ON session(roadmap_id, topic_id);
CREATE INDEX IF NOT EXISTS idx_session_subject_id ON session(subject_id);
CREATE INDEX IF NOT EXISTS idx_roadmap_subject_id ON roadmap(subject_id);
CREATE INDEX IF NOT EXISTS idx_schedule_date ON schedule(date);
CREATE INDEX IF NOT EXISTS idx_schedule_day_of_week ON schedule(day_of_week);
CREATE INDEX IF NOT EXISTS idx_schedule_roadmap_id ON schedule(roadmap_id);
CREATE INDEX IF NOT EXISTS idx_schedule_completion_date ON schedule_completion(date);
CREATE INDEX IF NOT EXISTS idx_one_off_task_completed_at ON one_off_task(completed_at)
  WHERE completed_at IS NOT NULL;
