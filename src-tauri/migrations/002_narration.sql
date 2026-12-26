-- Narration rework: sentence units are first-class data (engine ground truth),
-- stored next to word timings - no settings-table caching hacks.
CREATE TABLE IF NOT EXISTS sentence_units (
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  start REAL NOT NULL, end REAL NOT NULL,
  char_start INTEGER NOT NULL, char_end INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sentence_units_page ON sentence_units(page_id, idx);
