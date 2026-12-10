-- Add per-topic Markdown notes and JSON resource links.
ALTER TABLE topic ADD COLUMN notes_markdown TEXT;
ALTER TABLE topic ADD COLUMN resources_json TEXT NOT NULL DEFAULT '[]';
