CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  cover_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, title TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, title TEXT NOT NULL DEFAULT 'Page',
  text TEXT NOT NULL,
  audio_path TEXT, duration REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, text TEXT NOT NULL,
  start REAL NOT NULL, end REAL NOT NULL,
  char_start INTEGER NOT NULL, char_end INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_words_page ON words(page_id, idx);
CREATE INDEX IF NOT EXISTS idx_pages_chapter ON pages(chapter_id, idx);

CREATE TABLE IF NOT EXISTS progress (
  chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL, position REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  title, text, content='pages', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2');

CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
  INSERT INTO pages_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;
CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
END;
CREATE TRIGGER IF NOT EXISTS pages_au AFTER UPDATE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
  INSERT INTO pages_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  appearance TEXT NOT NULL DEFAULT '',
  voice TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  portrait_path TEXT);
CREATE INDEX IF NOT EXISTS idx_characters_book ON characters(book_id, idx);
