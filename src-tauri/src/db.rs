use rusqlite::{Connection, OptionalExtension, Result, params};
use std::path::Path;

use crate::models::{Book, Chapter, Character, Page, Progress, SearchHit, Word};

pub fn migrate(conn: &Connection) -> Result<()> {
    conn.execute_batch(include_str!("../migrations/001_init.sql"))?;
    conn.execute_batch(include_str!("../migrations/002_narration.sql"))?;
    conn.execute_batch(include_str!("../migrations/003_prompts.sql"))?;
    conn.execute_batch(include_str!("../migrations/004_model_cards.sql"))?;
    // 002: books.description + chapters.cover_path - added after 001 shipped; idempotent.
    let has_description: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('books') WHERE name = 'description'",
        [],
        |r| r.get(0),
    )?;
    if has_description == 0 {
        conn.execute_batch(
            "ALTER TABLE books ADD COLUMN description TEXT NOT NULL DEFAULT '';",
        )?;
    }
    let has_chapter_cover: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('chapters') WHERE name = 'cover_path'",
        [],
        |r| r.get(0),
    )?;
    if has_chapter_cover == 0 {
        conn.execute_batch(
            "ALTER TABLE chapters ADD COLUMN cover_path TEXT;",
        )?;
    }
    // Bundled catalog seed: new cards appear after an app update without any UI work.
    if let Ok(catalog) = serde_json::from_str(include_str!("../catalog/model-catalog.json")) {
        sync_model_catalog(conn, &catalog)?;
    }
    Ok(())
}

pub fn open_db(path: &Path) -> Result<Connection> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn create_book(conn: &Connection, title: &str, author: &str, cover_path: Option<&str>) -> Result<i64> {
    conn.execute(
        "INSERT INTO books (title, author, cover_path) VALUES (?1, ?2, ?3)",
        params![title, author, cover_path],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update_book_description(conn: &Connection, id: i64, description: &str) -> Result<()> {
    conn.execute(
        "UPDATE books SET description = ?1 WHERE id = ?2",
        params![description, id],
    )?;
    Ok(())
}

/// One descriptive prompt field per entity ('book'/'chapter'/'page'/'character').
/// Empty value deletes the row so the table stays lean.
pub fn set_prompt(conn: &Connection, entity_kind: &str, entity_id: i64, field: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        conn.execute(
            "DELETE FROM prompt_metadata WHERE entity_kind = ?1 AND entity_id = ?2 AND field = ?3",
            params![entity_kind, entity_id, field],
        )?;
    } else {
        conn.execute(
            "INSERT INTO prompt_metadata (entity_kind, entity_id, field, value) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(entity_kind, entity_id, field) DO UPDATE SET value = excluded.value",
            params![entity_kind, entity_id, field, value],
        )?;
    }
    Ok(())
}

pub fn get_prompts(conn: &Connection, entity_kind: &str, entity_id: i64) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT field, value FROM prompt_metadata WHERE entity_kind = ?1 AND entity_id = ?2 ORDER BY field",
    )?;
    let rows = stmt.query_map(params![entity_kind, entity_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

/// Upsert the bundled model catalog into model_cards (idempotent, per-card version).
pub fn sync_model_catalog(conn: &Connection, catalog: &serde_json::Value) -> Result<()> {
    let version = catalog.get("catalog_version").and_then(|v| v.as_str()).unwrap_or("");
    for card in catalog.get("cards").and_then(|c| c.as_array()).unwrap_or(&vec![]) {
        let get = |k: &str| card.get(k).and_then(|v| v.as_str()).unwrap_or("");
        conn.execute(
            "INSERT INTO model_cards (slug, title, subtitle, kind, version, size_estimate, disk_estimate,
                license, vram_note, source_url, icon_url, runtime_slug, disk_paths, install_spec, uninstall_spec, enabled)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, 1)
             ON CONFLICT(slug) DO UPDATE SET
                title = excluded.title, subtitle = excluded.subtitle, kind = excluded.kind,
                version = excluded.version, size_estimate = excluded.size_estimate,
                disk_estimate = excluded.disk_estimate, license = excluded.license,
                vram_note = excluded.vram_note, source_url = excluded.source_url,
                icon_url = excluded.icon_url, runtime_slug = excluded.runtime_slug,
                disk_paths = excluded.disk_paths, install_spec = excluded.install_spec,
                uninstall_spec = excluded.uninstall_spec",
            params![
                get("slug"),
                get("title"),
                get("subtitle"),
                get("kind"),
                get("version"),
                get("size_estimate"),
                get("disk_estimate"),
                get("license"),
                get("vram_note"),
                get("source_url"),
                get("icon_url"),
                card.get("runtime_slug").and_then(|v| v.as_str()),
                serde_json::to_string(card.get("disk_paths").unwrap_or(&serde_json::json!([]))).unwrap_or_default(),
                serde_json::to_string(card.get("install_spec").unwrap_or(&serde_json::json!([]))).unwrap_or_default(),
                serde_json::to_string(card.get("uninstall_spec").unwrap_or(&serde_json::json!([]))).unwrap_or_default(),
            ],
        )?;
    }
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('model_catalog_version', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![version],
    )?;
    Ok(())
}

pub fn list_books(conn: &Connection) -> Result<Vec<Book>> {
    let mut stmt = conn.prepare("SELECT id, title, author, cover_path, description, created_at FROM books ORDER BY id")?;
    let rows = stmt.query_map([], |r| {
        Ok(Book {
            id: r.get(0)?,
            title: r.get(1)?,
            author: r.get(2)?,
            cover_path: r.get(3)?,
            description: r.get(4)?,
            created_at: r.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn delete_book(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM books WHERE id = ?1", params![id])
}

/// Every on-disk asset path belonging to a book: its cover, chapter covers,
/// character portraits and page audio files. Collected BEFORE the rows
/// cascade so delete flows can remove the files from disk afterwards.
pub fn book_asset_paths(conn: &Connection, id: i64) -> Result<Vec<String>> {
    fn push(paths: &mut Vec<String>, v: Option<String>) {
        if let Some(p) = v.filter(|p| !p.is_empty()) {
            paths.push(p)
        }
    }
    let mut paths: Vec<String> = Vec::new();
    if let Ok(p) = conn.query_row("SELECT cover_path FROM books WHERE id = ?1", params![id], |r| {
        r.get::<_, Option<String>>(0)
    }) {
        push(&mut paths, p);
    }
    let mut stmt = conn.prepare("SELECT cover_path FROM chapters WHERE book_id = ?1")?;
    for row in stmt.query_map(params![id], |r| r.get::<_, Option<String>>(0))? {
        push(&mut paths, row?);
    }
    let mut stmt = conn.prepare("SELECT portrait_path FROM characters WHERE book_id = ?1")?;
    for row in stmt.query_map(params![id], |r| r.get::<_, Option<String>>(0))? {
        push(&mut paths, row?);
    }
    let mut stmt = conn.prepare(
        "SELECT p.audio_path FROM pages p JOIN chapters c ON c.id = p.chapter_id WHERE c.book_id = ?1",
    )?;
    for row in stmt.query_map(params![id], |r| r.get::<_, Option<String>>(0))? {
        push(&mut paths, row?);
    }
    Ok(paths)
}

pub fn add_chapter(conn: &Connection, book_id: i64, idx: i64, title: &str) -> Result<i64> {
    conn.execute(
        "INSERT INTO chapters (book_id, idx, title) VALUES (?1, ?2, ?3)",
        params![book_id, idx, title],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_chapters(conn: &Connection, book_id: i64) -> Result<Vec<Chapter>> {
    let mut stmt = conn.prepare(
        "SELECT id, book_id, idx, title, cover_path FROM chapters WHERE book_id = ?1 ORDER BY idx",
    )?;
    let rows = stmt.query_map(params![book_id], |r| {
        Ok(Chapter {
            id: r.get(0)?,
            book_id: r.get(1)?,
            idx: r.get(2)?,
            title: r.get(3)?,
            cover_path: r.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn update_chapter_cover(conn: &Connection, id: i64, cover_path: &str) -> Result<()> {
    conn.execute(
        "UPDATE chapters SET cover_path = ?1 WHERE id = ?2",
        params![cover_path, id],
    )?;
    Ok(())
}

const CHARACTER_COLS: &str = "id, book_id, idx, name, role, description, age, appearance, voice, notes, portrait_path";

fn character_from_row(r: &rusqlite::Row) -> rusqlite::Result<Character> {
    Ok(Character {
        id: r.get(0)?,
        book_id: r.get(1)?,
        idx: r.get(2)?,
        name: r.get(3)?,
        role: r.get(4)?,
        description: r.get(5)?,
        age: r.get(6)?,
        appearance: r.get(7)?,
        voice: r.get(8)?,
        notes: r.get(9)?,
        portrait_path: r.get(10)?,
    })
}

pub fn list_characters(conn: &Connection, book_id: i64) -> Result<Vec<Character>> {
    let sql = format!(
        "SELECT {CHARACTER_COLS} FROM characters WHERE book_id = ?1 ORDER BY idx, id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![book_id], character_from_row)?;
    rows.collect()
}

pub fn create_character(conn: &Connection, book_id: i64, c: &Character) -> Result<i64> {
    let next_idx: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(idx), -1) + 1 FROM characters WHERE book_id = ?1",
            params![book_id],
            |r| r.get(0),
        )?;
    conn.execute(
        "INSERT INTO characters (book_id, idx, name, role, description, age, appearance, voice, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![book_id, next_idx, c.name, c.role, c.description, c.age, c.appearance, c.voice, c.notes],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn update_character(conn: &Connection, c: &Character) -> Result<()> {
    conn.execute(
        "UPDATE characters SET name = ?1, role = ?2, description = ?3, age = ?4,
         appearance = ?5, voice = ?6, notes = ?7 WHERE id = ?8",
        params![c.name, c.role, c.description, c.age, c.appearance, c.voice, c.notes, c.id],
    )?;
    Ok(())
}

pub fn delete_character(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM characters WHERE id = ?1", params![id])
}

pub fn update_character_portrait(conn: &Connection, id: i64, portrait_path: &str) -> Result<()> {
    conn.execute(
        "UPDATE characters SET portrait_path = ?1 WHERE id = ?2",
        params![portrait_path, id],
    )?;
    Ok(())
}

fn validate_title(title: &str) -> Result<()> {
    if title.trim().is_empty() {
        return Err(rusqlite::Error::InvalidParameterName(
            "title must not be empty".into(),
        ));
    }
    Ok(())
}

/// Fail-fast rename: rejects empty/whitespace-only titles, stores the trimmed value.
pub fn update_book_title(conn: &Connection, id: i64, title: &str) -> Result<usize> {
    validate_title(title)?;
    conn.execute(
        "UPDATE books SET title = ?1 WHERE id = ?2",
        params![title.trim(), id],
    )
}

/// Fail-fast rename: rejects empty/whitespace-only titles, stores the trimmed value.
pub fn update_chapter_title(conn: &Connection, id: i64, title: &str) -> Result<usize> {
    validate_title(title)?;
    conn.execute(
        "UPDATE chapters SET title = ?1 WHERE id = ?2",
        params![title.trim(), id],
    )
}

pub fn delete_chapter(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM chapters WHERE id = ?1", params![id])
}

pub fn add_page(conn: &Connection, chapter_id: i64, idx: i64, title: &str, text: &str) -> Result<i64> {
    conn.execute(
        "INSERT INTO pages (chapter_id, idx, title, text) VALUES (?1, ?2, ?3, ?4)",
        params![chapter_id, idx, title, text],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_pages(conn: &Connection, chapter_id: i64) -> Result<Vec<Page>> {
    let mut stmt = conn.prepare(
        "SELECT id, chapter_id, idx, title, text, audio_path, duration, status
         FROM pages WHERE chapter_id = ?1 ORDER BY idx",
    )?;
    let rows = stmt.query_map(params![chapter_id], |r| {
        Ok(Page {
            id: r.get(0)?,
            chapter_id: r.get(1)?,
            idx: r.get(2)?,
            title: r.get(3)?,
            text: r.get(4)?,
            audio_path: r.get(5)?,
            duration: r.get(6)?,
            status: r.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn update_page_text(conn: &Connection, id: i64, text: &str) -> Result<usize> {
    conn.execute("UPDATE pages SET text = ?1 WHERE id = ?2", params![text, id])
}

pub fn update_page_title(conn: &Connection, id: i64, title: &str) -> Result<usize> {
    conn.execute("UPDATE pages SET title = ?1 WHERE id = ?2", params![title, id])
}

pub fn delete_page(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM pages WHERE id = ?1", params![id])
}

pub fn get_words(conn: &Connection, page_id: i64) -> Result<Vec<Word>> {
    let mut stmt = conn.prepare(
        "SELECT id, page_id, idx, text, start, end, char_start, char_end
         FROM words WHERE page_id = ?1 ORDER BY idx",
    )?;
    let rows = stmt.query_map(params![page_id], |r| {
        Ok(Word {
            id: r.get(0)?,
            page_id: r.get(1)?,
            idx: r.get(2)?,
            text: r.get(3)?,
            start: r.get(4)?,
            end: r.get(5)?,
            char_start: r.get(6)?,
            char_end: r.get(7)?,
        })
    })?;
    rows.collect()
}

/// Replace the narration data for a page in one transaction: word timings plus
/// pre-grouped sentence units (engine ground truth). Delete-then-insert keeps
/// idx sequences clean on regeneration.
pub fn save_narration(
    conn: &Connection,
    page_id: i64,
    words: &[(String, f64, f64, i64, i64)],
    sentences: &[(f64, f64, i64, i64)],
) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM words WHERE page_id = ?1", params![page_id])?;
    tx.execute(
        "DELETE FROM sentence_units WHERE page_id = ?1",
        params![page_id],
    )?;
    for (i, (text, start, end, cs, ce)) in words.iter().enumerate() {
        tx.execute(
            "INSERT INTO words (page_id, idx, text, start, end, char_start, char_end)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![page_id, i as i64, text, start, end, cs, ce],
        )?;
    }
    for (i, (start, end, cs, ce)) in sentences.iter().enumerate() {
        tx.execute(
            "INSERT INTO sentence_units (page_id, idx, start, end, char_start, char_end)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![page_id, i as i64, start, end, cs, ce],
        )?;
    }
    tx.commit()
}

pub struct SentenceUnit {
    pub idx: i64,
    pub start: f64,
    pub end: f64,
    pub char_start: i64,
    pub char_end: i64,
}

pub fn get_sentences(conn: &Connection, page_id: i64) -> Result<Vec<SentenceUnit>> {
    let mut stmt = conn.prepare(
        "SELECT idx, start, end, char_start, char_end
         FROM sentence_units WHERE page_id = ?1 ORDER BY idx",
    )?;
    let rows = stmt.query_map(params![page_id], |r| {
        Ok(SentenceUnit {
            idx: r.get(0)?,
            start: r.get(1)?,
            end: r.get(2)?,
            char_start: r.get(3)?,
            char_end: r.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn save_progress(conn: &Connection, chapter_id: i64, page_id: i64, position: f64) -> Result<usize> {
    conn.execute(
        "INSERT INTO progress (chapter_id, page_id, position) VALUES (?1, ?2, ?3)
         ON CONFLICT(chapter_id) DO UPDATE SET page_id = excluded.page_id,
         position = excluded.position, updated_at = datetime('now')",
        params![chapter_id, page_id, position],
    )
}

pub fn get_progress(conn: &Connection, chapter_id: i64) -> Result<Option<Progress>> {
    let mut stmt = conn.prepare(
        "SELECT chapter_id, page_id, position, updated_at FROM progress WHERE chapter_id = ?1",
    )?;
    stmt.query_row(params![chapter_id], |r| {
        Ok(Progress {
            chapter_id: r.get(0)?,
            page_id: r.get(1)?,
            position: r.get(2)?,
            updated_at: r.get(3)?,
        })
    })
    .optional()
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<usize> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
}

/// Turn a narrated page back into a fresh draft: drop the WAV file (caller removes it),
/// clear words and clear the audio fields so Generate (not Regenerate) shows next.
pub fn reset_page_audio(conn: &Connection, page_id: i64) -> Result<(String,)> {
    let audio_path: Option<String> = conn
        .query_row(
            "SELECT audio_path FROM pages WHERE id = ?1",
            params![page_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
        .map(|o| o.flatten())?;
    conn.execute("DELETE FROM words WHERE page_id = ?1", params![page_id])?;
    conn.execute(
        "DELETE FROM sentence_units WHERE page_id = ?1",
        params![page_id],
    )?;
    conn.execute("DELETE FROM settings WHERE key = ?1", params![format!("words:{page_id}")])?;
    conn.execute("DELETE FROM settings WHERE key = ?1", params![format!("sentences:{page_id}")])?;
    conn.execute(
        "UPDATE pages SET audio_path = NULL, duration = 0, status = 'draft' WHERE id = ?1",
        params![page_id],
    )?;
    Ok((audio_path.unwrap_or_default(),))
}

pub fn get_settings(conn: &Connection) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare("SELECT key, value FROM settings ORDER BY key")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

pub fn search_pages(conn: &Connection, query: &str) -> Result<Vec<SearchHit>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, c.id, p.id, b.title, c.title, p.title,
                snippet(pages_fts, 1, '<b>', '</b>', '...', 12) AS snip
         FROM pages_fts f
         JOIN pages p ON p.id = f.rowid
         JOIN chapters c ON c.id = p.chapter_id
         JOIN books b ON b.id = c.book_id
         WHERE pages_fts MATCH ?1
         ORDER BY rank",
    )?;
    let rows = stmt.query_map(params![query], |r| {
        Ok(SearchHit {
            book_id: r.get(0)?,
            chapter_id: r.get(1)?,
            page_id: r.get(2)?,
            book_title: r.get(3)?,
            chapter_title: r.get(4)?,
            page_title: r.get(5)?,
            snippet: r.get(6)?,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static SEQ: AtomicUsize = AtomicUsize::new(0);

    fn test_db() -> Connection {
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let path = std::env::temp_dir()
            .join(format!("hst_core_test_{}_{}.db", std::process::id(), n));
        let _ = std::fs::remove_file(&path);
        open_db(&path).expect("open_db")
    }

    #[test]
    fn migration_creates_all_tables() {
        let conn = test_db();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','trigger') ORDER BY name")
            .unwrap();
        let names: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .collect::<Result<_>>()
            .unwrap();
        for expected in [
            "books", "chapters", "pages", "words", "progress", "settings",
            "pages_fts", "pages_fts_data", "pages_fts_idx", "pages_fts_config",
            "pages_ai", "pages_ad", "pages_au",
        ] {
            assert!(names.contains(&expected.to_string()), "missing {expected}");
        }
    }

    #[test]
    fn create_book_chapter_page_list_ordered_idx() {
        let conn = test_db();
        let book = create_book(&conn, "Test Book", "Author", None).unwrap();
        let ch = add_chapter(&conn, book, 1, "Chapter One").unwrap();
        let p2 = add_page(&conn, ch, 1, "Page B", "second text").unwrap();
        let p0 = add_page(&conn, ch, 0, "Page A", "first text").unwrap();
        let pages = list_pages(&conn, ch).unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[0].id, p0);
        assert_eq!(pages[1].id, p2);
        assert_eq!(pages[0].idx, 0);
        assert_eq!(list_chapters(&conn, book).unwrap()[0].title, "Chapter One");
        assert_eq!(list_books(&conn).unwrap()[0].title, "Test Book");
    }

    #[test]
    fn update_page_text_and_get_words_roundtrip() {
        let conn = test_db();
        let book = create_book(&conn, "B", "", None).unwrap();
        let ch = add_chapter(&conn, book, 0, "C").unwrap();
        let page = add_page(&conn, ch, 0, "Page", "old text").unwrap();
        update_page_text(&conn, page, "new text entirely").unwrap();
        assert_eq!(list_pages(&conn, ch).unwrap()[0].text, "new text entirely");
        conn.execute(
            "INSERT INTO words (page_id, idx, text, start, end, char_start, char_end)
             VALUES (?1, 0, 'new', 0.0, 0.4, 0, 3),
                    (?1, 1, 'text', 0.4, 0.8, 4, 8)",
            params![page],
        )
        .unwrap();
        let words = get_words(&conn, page).unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!(words[1].text, "text");
        assert_eq!(words[1].char_end, 8);
    }

    #[test]
    fn rename_book_and_chapter_roundtrip() {
        let conn = test_db();
        let book = create_book(&conn, "Old Book", "A", None).unwrap();
        let ch = add_chapter(&conn, book, 0, "Old Chapter").unwrap();
        update_book_title(&conn, book, "New Book").unwrap();
        update_chapter_title(&conn, ch, "New Chapter").unwrap();
        assert_eq!(list_books(&conn).unwrap()[0].title, "New Book");
        assert_eq!(list_chapters(&conn, book).unwrap()[0].title, "New Chapter");
        // Fail-fast: empty or whitespace-only titles are rejected, old value survives.
        assert!(update_book_title(&conn, book, "   ").is_err());
        assert!(update_chapter_title(&conn, ch, "").is_err());
        assert_eq!(list_books(&conn).unwrap()[0].title, "New Book");
        assert_eq!(list_chapters(&conn, book).unwrap()[0].title, "New Chapter");
        // Whitespace is trimmed on save.
        update_book_title(&conn, book, "  Trimmed  ").unwrap();
        assert_eq!(list_books(&conn).unwrap()[0].title, "Trimmed");
    }

    #[test]
    fn character_crud_roundtrip() {
        let conn = test_db();
        let book = create_book(&conn, "B", "", None).unwrap();
        let mk = |name: &str| Character {
            id: 0,
            book_id: book,
            idx: 0,
            name: name.to_string(),
            role: "Protagonist".into(),
            description: "A young keeper.".into(),
            age: "17".into(),
            appearance: "Copper hair".into(),
            voice: "af_heart".into(),
            notes: "".into(),
            portrait_path: None,
        };
        let id1 = create_character(&conn, book, &mk("Rinka")).unwrap();
        let id2 = create_character(&conn, book, &mk("Orlan")).unwrap();
        assert_eq!(id2, id1 + 1); // sequential idx
        let all = list_characters(&conn, book).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].name, "Rinka");
        assert_eq!(all[0].role, "Protagonist");
        // Update mutates only the target row.
        let mut edited = mk("Rinka Ashen");
        edited.id = id1;
        edited.description = "A young lighthouse keeper.".into();
        update_character(&conn, &edited).unwrap();
        let after = list_characters(&conn, book).unwrap();
        assert_eq!(after[0].name, "Rinka Ashen");
        assert_eq!(after[1].name, "Orlan");
        // Portrait update roundtrip.
        update_character_portrait(&conn, id1, "Z:/portraits/char-1.png").unwrap();
        assert_eq!(list_characters(&conn, book).unwrap()[0]
            .portrait_path
            .as_deref(), Some("Z:/portraits/char-1.png"));
        // Delete removes only the target.
        delete_character(&conn, id2).unwrap();
        assert_eq!(list_characters(&conn, book).unwrap().len(), 1);
        // Cascade: deleting the book removes its characters.
        delete_book(&conn, book).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM characters", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn delete_chapter_cascades_pages() {
        let conn = test_db();
        let book = create_book(&conn, "B", "", None).unwrap();
        let ch = add_chapter(&conn, book, 0, "C").unwrap();
        let page = add_page(&conn, ch, 0, "Page", "body").unwrap();
        delete_chapter(&conn, ch).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM pages WHERE id = ?1", params![page], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn search_pages_finds_unique_phrase() {
        let conn = test_db();
        let book = create_book(&conn, "B", "", None).unwrap();
        let ch = add_chapter(&conn, book, 0, "C").unwrap();
        let page = add_page(&conn, ch, 0, "Page", "the quixotic lantern hummed quietly").unwrap();
        add_page(&conn, ch, 1, "Other", "nothing special here").unwrap();
        let hits = search_pages(&conn, "quixotic lantern").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].page_id, page);
        assert_eq!(hits[0].book_id, book);
        assert_eq!(hits[0].chapter_id, ch);
        assert!(hits[0].snippet.contains("quixotic"));
        assert!(search_pages(&conn, "zzzznotfound").unwrap().is_empty());
    }

    #[test]
    fn progress_settings_upsert_roundtrip() {
        let conn = test_db();
        let book = create_book(&conn, "B", "", None).unwrap();
        let ch = add_chapter(&conn, book, 0, "C").unwrap();
        let page = add_page(&conn, ch, 0, "Page", "t").unwrap();
        save_progress(&conn, ch, page, 3.5).unwrap();
        save_progress(&conn, ch, page, 9.0).unwrap();
        let p = get_progress(&conn, ch).unwrap().unwrap();
        assert_eq!(p.page_id, page);
        assert_eq!(p.position, 9.0);
        assert!(get_progress(&conn, 999).unwrap().is_none());
        set_setting(&conn, "voice", "af_heart").unwrap();
        set_setting(&conn, "voice", "af_nova").unwrap();
        set_setting(&conn, "speed", "1.0").unwrap();
        assert_eq!(get_settings(&conn).unwrap(), vec![
            ("model_catalog_version".to_string(), "1.0.0".to_string()),
            ("speed".to_string(), "1.0".to_string()),
            ("voice".to_string(), "af_nova".to_string()),
        ]);
    }
}
