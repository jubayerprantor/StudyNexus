-- Dates on which a repeating routine does not take place, as a JSON array of YYYY-MM-DD.
ALTER TABLE schedule ADD COLUMN skipped_dates TEXT NOT NULL DEFAULT '[]';
