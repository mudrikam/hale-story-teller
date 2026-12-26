-- Model manager: catalog (what is offered) + state (what is installed) are separate.
-- Cards are SEEDED from the bundled catalog/model-catalog.json by db::sync_catalog.
CREATE TABLE IF NOT EXISTS model_cards (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,             -- 'runtime' | 'tts' | 'image'
  version TEXT NOT NULL DEFAULT '',
  size_estimate TEXT NOT NULL DEFAULT '',
  disk_estimate TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  vram_note TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  icon_url TEXT NOT NULL DEFAULT '',
  runtime_slug TEXT,              -- dependency: install this card first
  disk_paths TEXT NOT NULL DEFAULT '[]',  -- JSON array of data-root-relative dirs owned by the card
  install_spec TEXT NOT NULL DEFAULT '[]',  -- JSON array of steps
  uninstall_spec TEXT NOT NULL DEFAULT '[]',-- JSON array of steps
  enabled INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS model_state (
  slug TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'not_installed', -- not_installed|installing|ready|error
  installed_version TEXT NOT NULL DEFAULT '',
  installed_at TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  steps_done TEXT NOT NULL DEFAULT '[]',  -- JSON array of completed step ids
  error TEXT NOT NULL DEFAULT '');
