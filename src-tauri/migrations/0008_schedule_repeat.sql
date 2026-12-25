-- Dated routines can repeat every N days or months. `date` is the first date, so versions that do
-- not know these columns still show that one.
ALTER TABLE schedule ADD COLUMN repeat_unit TEXT CHECK (repeat_unit IN ('day', 'month'));
ALTER TABLE schedule ADD COLUMN repeat_every INTEGER CHECK (repeat_every > 0);
ALTER TABLE schedule ADD COLUMN repeat_until TEXT;
