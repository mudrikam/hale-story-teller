-- Prompt metadata: descriptive, composable image-prompt fields (not generation commands).
-- Each field inherits context upward: book artstyle -> chapter setting -> page scene.
CREATE TABLE IF NOT EXISTS prompt_metadata (
  entity_kind TEXT NOT NULL,   -- 'book' | 'chapter' | 'page' | 'character'
  entity_id INTEGER NOT NULL,
  field TEXT NOT NULL,         -- 'artstyle' | 'cover' | 'negative' | 'setting' | 'scene' | 'mood' | 'characters' | 'camera' | 'look'
  value TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entity_kind, entity_id, field)
);
CREATE INDEX IF NOT EXISTS idx_prompt_entity ON prompt_metadata(entity_kind, entity_id);
