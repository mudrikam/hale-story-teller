//! MCP server embedded in the app: serves the same tools over plain HTTP on
//! 127.0.0.1. App running = MCP running; toggled from Settings. No spawn, no
//! separate binary. Transport: POST /mcp with JSON-RPC, responds application/json.

use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

const PROTOCOL_VERSION: &str = "2024-11-05";
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];

static RUNNING: AtomicBool = AtomicBool::new(false);
static PORT: AtomicU16 = AtomicU16::new(0);
static SHUTDOWN: AtomicBool = AtomicBool::new(false);
static DATA_ROOT: Mutex<Option<String>> = Mutex::new(None);
static APP: OnceLock<AppHandle> = OnceLock::new();
static SESSION_ID: Mutex<Option<String>> = Mutex::new(None);
static SESSION_SEQ: AtomicU64 = AtomicU64::new(0);

/// Tell the WebView that library data changed outside it (realtime sync).
fn notify_library_changed() {
    if let Some(app) = APP.get() {
        let _ = app.emit("hale-library-changed", ());
    }
}

fn data_root_str() -> String {
    DATA_ROOT.lock().ok().and_then(|g| g.clone()).unwrap_or_default()
}

pub fn running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

pub fn port() -> u16 {
    PORT.load(Ordering::SeqCst)
}

pub fn start(port: u16, data_root: &str, app: AppHandle) -> Result<(), String> {
    // Register the app handle (and root) BEFORE the already-up check so a server
    // started by autostart still gets the handle on a later start() call.
    eprintln!("[mcp] start() called: port={port} (registering app handle)");
    if let Ok(mut guard) = DATA_ROOT.lock() {
        *guard = Some(data_root.to_string());
    }
    let _ = APP.set(app.clone());
    if RUNNING.load(Ordering::SeqCst) {
        return Ok(()); // already up
    }
    SHUTDOWN.store(false, Ordering::SeqCst);
    // One stable session id per server process (stateless mode per the
    // Streamable HTTP spec): every response carries it, and any client-side
    // session header is accepted - never enforced.
    if let Ok(mut guard) = SESSION_ID.lock() {
        *guard = Some(format!("hale-{}-{}", std::process::id(), port));
    }
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("cannot bind 127.0.0.1:{port}: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("cannot set nonblocking: {e}"))?;
    PORT.store(port, Ordering::SeqCst);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if SHUTDOWN.load(Ordering::SeqCst) {
                break;
            }
            match stream {
                Ok(s) => {
                    let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                    std::thread::spawn(|| handle_conn(s));
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(_) => break,
            }
        }
        RUNNING.store(false, Ordering::SeqCst);
    });
    RUNNING.store(true, Ordering::SeqCst);
    Ok(())
}

pub fn stop() {
    let port = PORT.load(Ordering::SeqCst);
    SHUTDOWN.store(true, Ordering::SeqCst);
    // Nudge the accept loop out of its sleep by connecting once.
    if let Ok(s) = TcpStream::connect(("127.0.0.1", port)) {
        drop(s);
    }
    // DETERMINISTIC shutdown: wait until the port is actually free (connection
    // refused), up to ~2s. Without this, an immediate restart races the dying
    // listener and fails with os error 10048 (address already in use).
    for _ in 0..100 {
        if TcpStream::connect(("127.0.0.1", port)).is_err() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    RUNNING.store(false, Ordering::SeqCst);
}

fn db() -> Result<rusqlite::Connection, String> {
    let conn = rusqlite::Connection::open(PathBuf::from(data_root_str()).join("hale-story.db"))
        .map_err(|e| format!("cannot open db: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn query_json(conn: &rusqlite::Connection, sql: &str, args: &[&dyn rusqlite::ToSql]) -> Result<Value, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let cols: Vec<String> = stmt.column_names().into_iter().map(|c| c.to_string()).collect();
    let mut rows = stmt.query(args).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::new();
        for (i, col) in cols.iter().enumerate() {
            let v: Value = match row.get_ref(i).map_err(|e| e.to_string())? {
                rusqlite::types::ValueRef::Null => Value::Null,
                rusqlite::types::ValueRef::Integer(n) => json!(n),
                rusqlite::types::ValueRef::Real(f) => json!(f),
                rusqlite::types::ValueRef::Text(t) => json!(String::from_utf8_lossy(t).into_owned()),
                rusqlite::types::ValueRef::Blob(_) => Value::Null,
            };
            obj.insert(col.clone(), v);
        }
        out.push(Value::Object(obj));
    }
    Ok(json!(out))
}

fn exec(conn: &rusqlite::Connection, sql: &str, args: &[&dyn rusqlite::ToSql]) -> Result<usize, String> {
    conn.execute(sql, args).map_err(|e| e.to_string())
}

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn arg_i64(args: &Value, key: &str) -> Result<i64, String> {
    args.get(key)
        .and_then(|v| v.as_i64())
        .ok_or_else(|| format!("missing integer arg: {key}"))
}

fn need_str(args: &Value, key: &str) -> Result<String, String> {
    let t = arg_str(args, key).unwrap_or_default().trim().to_string();
    if t.is_empty() {
        return Err(format!("{key} is required"));
    }
    Ok(t)
}

fn next_idx(conn: &rusqlite::Connection, table: &str, book_id: i64) -> Result<i64, String> {
    let sql = format!("SELECT COALESCE(MAX(idx) + 1, 0) FROM {table} WHERE book_id = ?");
    conn.query_row(&sql, [book_id], |r| r.get(0)).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- operations

fn op_list_books(_args: &Value) -> Result<Value, String> {
    let conn = db()?;
    query_json(
        &conn,
        r#"SELECT b.id, b.title, b.author, b.cover_path,
                  (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapters,
                  (SELECT COUNT(*) FROM pages p JOIN chapters c2 ON p.chapter_id = c2.id
                    WHERE c2.book_id = b.id) AS pages,
                  (SELECT COUNT(*) FROM pages p JOIN chapters c2 ON p.chapter_id = c2.id
                    WHERE c2.book_id = b.id AND p.status = 'ready') AS narrated,
                  (SELECT COUNT(*) FROM characters ch WHERE ch.book_id = b.id) AS characters
           FROM books b ORDER BY b.id"#,
        &[],
    )
}

fn op_create_book(args: &Value) -> Result<Value, String> {
    let title = need_str(args, "title")?;
    let conn = db()?;
    exec(
        &conn,
        "INSERT INTO books (title, author, description) VALUES (?, ?, ?)",
        &[&title, &arg_str(args, "author").unwrap_or_default(), &arg_str(args, "description").unwrap_or_default()],
    )?;
    Ok(json!({"created": true, "book_id": conn.last_insert_rowid(), "title": title}))
}

fn op_update_book(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let mut sets: Vec<String> = Vec::new();
    let mut vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    for key in ["title", "author", "description"] {
        if let Some(v) = arg_str(args, key) {
            if key == "title" {
                if v.trim().is_empty() {
                    return Err("title cannot be empty".into());
                }
                sets.push("title = ?".into());
                vals.push(Box::new(v.trim().to_string()));
            } else {
                sets.push(format!("{key} = ?"));
                vals.push(Box::new(v));
            }
        }
    }
    if sets.is_empty() {
        return Err("nothing to update: pass title/author/description".into());
    }
    vals.push(Box::new(book_id));
    let conn = db()?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|b| b.as_ref()).collect();
    exec(&conn, &format!("UPDATE books SET {} WHERE id = ?", sets.join(", ")), &refs)?;
    Ok(json!({"updated": true, "book_id": book_id}))
}

fn op_delete_book(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = db()?;
    let title: String = conn
        .query_row("SELECT title FROM books WHERE id = ?", [book_id], |r| r.get(0))
        .map_err(|_| format!("book {book_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        let detail: String = conn
            .query_row(
                r#"SELECT (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) || ' chapter(s), ' ||
                          (SELECT COUNT(*) FROM pages p JOIN chapters c2 ON p.chapter_id = c2.id
                            WHERE c2.book_id = b.id) || ' page(s)'
                   FROM books b WHERE b.id = ?"#,
                [book_id],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| "?".into());
        return Ok(json!({"dry_run": true, "message": format!("deleting this book also deletes {detail}. Re-call with confirm=true to execute.")}));
    }
    // Collect the book's on-disk assets BEFORE the cascade so the audio
    // folder, covers and portraits do not linger as orphans after the delete.
    let paths = crate::db::book_asset_paths(&conn, book_id).map_err(|e| e.to_string())?;
    exec(&conn, "DELETE FROM books WHERE id = ?", &[&book_id])?;
    let root = data_root_str();
    if !root.is_empty() {
        let _ = std::fs::remove_dir_all(PathBuf::from(&root).join("audio").join(book_id.to_string()));
        for p in &paths {
            let _ = std::fs::remove_file(p);
        }
    }
    Ok(json!({"deleted": true, "book_id": book_id, "title": title}))
}

fn op_get_stats(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = db()?;
    let rows = query_json(
        &conn,
        r#"SELECT b.title,
                  (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id) AS chapters,
                  (SELECT COUNT(*) FROM pages p JOIN chapters c2 ON p.chapter_id = c2.id
                    WHERE c2.book_id = b.id) AS pages,
                  (SELECT COUNT(*) FROM pages p JOIN chapters c2 ON p.chapter_id = c2.id
                    WHERE c2.book_id = b.id AND p.status = 'ready') AS narrated,
                  (SELECT COALESCE(SUM(p.duration), 0) FROM pages p
                    JOIN chapters c2 ON p.chapter_id = c2.id WHERE c2.book_id = b.id) AS total_audio_sec,
                  (SELECT COUNT(*) FROM characters ch WHERE ch.book_id = b.id) AS characters
           FROM books b WHERE b.id = ?"#,
        &[&book_id],
    )?;
    Ok(rows.get(0).cloned().unwrap_or(Value::Null))
}

fn op_add_chapter(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let title = need_str(args, "title")?;
    let conn = db()?;
    let idx = next_idx(&conn, "chapters", book_id)?;
    exec(&conn, "INSERT INTO chapters (book_id, idx, title) VALUES (?, ?, ?)", &[&book_id, &idx, &title])?;
    Ok(json!({"created": true, "chapter_id": conn.last_insert_rowid(), "title": title}))
}

fn op_list_chapters(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = db()?;
    query_json(
        &conn,
        "SELECT id, idx, title, cover_path FROM chapters WHERE book_id = ? ORDER BY idx",
        &[&book_id],
    )
}

fn op_rename_chapter(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let title = need_str(args, "title")?;
    let conn = db()?;
    exec(&conn, "UPDATE chapters SET title = ? WHERE id = ?", &[&title, &chapter_id])?;
    Ok(json!({"renamed": true, "chapter_id": chapter_id, "title": title}))
}

fn op_delete_chapter(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let conn = db()?;
    let title: String = conn
        .query_row("SELECT title FROM chapters WHERE id = ?", [chapter_id], |r| r.get(0))
        .map_err(|_| format!("chapter {chapter_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        let pages: i64 = conn
            .query_row("SELECT COUNT(*) FROM pages WHERE chapter_id = ?", [chapter_id], |r| r.get(0))
            .unwrap_or(0);
        return Ok(json!({"dry_run": true, "message": format!("deleting this chapter also deletes {pages} page(s). Re-call with confirm=true to execute.")}));
    }
    exec(&conn, "DELETE FROM chapters WHERE id = ?", &[&chapter_id])?;
    Ok(json!({"deleted": true, "chapter_id": chapter_id, "title": title}))
}

fn op_add_page(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let text = arg_str(args, "text").unwrap_or_default();
    let conn = db()?;
    let idx: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(idx) + 1, 0) FROM pages WHERE chapter_id = ?",
            [chapter_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let title = match arg_str(args, "title") {
        Some(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => format!("Page {}", idx + 1),
    };
    exec(
        &conn,
        "INSERT INTO pages (chapter_id, idx, title, text) VALUES (?, ?, ?, ?)",
        &[&chapter_id, &idx, &title, &text],
    )?;
    let page_id = conn.last_insert_rowid();
    exec(&conn, "INSERT INTO pages_fts(rowid, title, text) VALUES (?, ?, ?)", &[&page_id, &title, &text])?;
    Ok(json!({"created": true, "page_id": page_id, "title": title}))
}

fn op_list_pages(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let conn = db()?;
    query_json(
        &conn,
        "SELECT id, idx, title, status, duration, substr(text, 1, 120) AS preview FROM pages WHERE chapter_id = ? ORDER BY idx",
        &[&chapter_id],
    )
}

fn op_get_page(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let conn = db()?;
    let rows = query_json(
        &conn,
        "SELECT id, chapter_id, idx, title, text, status, duration, audio_path FROM pages WHERE id = ?",
        &[&page_id],
    )?;
    Ok(rows.get(0).cloned().unwrap_or(Value::Null))
}

fn fts_sync_update(conn: &rusqlite::Connection, page_id: i64) -> Result<(), String> {
    let (title, text): (String, String) = conn
        .query_row(
            "SELECT title, text FROM pages WHERE id = ?",
            [page_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    exec(
        conn,
        "INSERT INTO pages_fts(pages_fts, rowid, title, text) SELECT 'delete', id, title, text FROM pages WHERE id = ?",
        &[&page_id],
    )?;
    exec(conn, "INSERT INTO pages_fts(rowid, title, text) VALUES (?, ?, ?)", &[&page_id, &title, &text])?;
    Ok(())
}

fn op_update_page_text(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let text = arg_str(args, "text").unwrap_or_default();
    let conn = db()?;
    exec(&conn, "UPDATE pages SET text = ?, status = 'draft' WHERE id = ?", &[&text, &page_id])?;
    fts_sync_update(&conn, page_id)?;
    Ok(json!({"updated": true, "page_id": page_id, "status": "draft (regenerate audio in the app)"}))
}

fn op_update_page_title(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let title = need_str(args, "title")?;
    let conn = db()?;
    exec(&conn, "UPDATE pages SET title = ? WHERE id = ?", &[&title, &page_id])?;
    fts_sync_update(&conn, page_id)?;
    Ok(json!({"renamed": true, "page_id": page_id, "title": title}))
}

fn op_delete_page(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let conn = db()?;
    let (title, text): (String, String) = conn
        .query_row("SELECT title, text FROM pages WHERE id = ?", [page_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok(json!({"dry_run": true, "message": format!("page '{title}' will be deleted. Re-call with confirm=true to execute.")}));
    }
    exec(&conn, "DELETE FROM pages WHERE id = ?", &[&page_id])?;
    exec(
        &conn,
        "INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', ?, ?, ?)",
        &[&page_id, &title, &text],
    )?;
    Ok(json!({"deleted": true, "page_id": page_id, "title": title}))
}

fn op_search_pages(args: &Value) -> Result<Value, String> {
    let query = need_str(args, "query")?;
    let conn = db()?;
    query_json(
        &conn,
        r#"SELECT b.id AS book_id, b.title AS book, c.title AS chapter, p.id AS page_id,
                  p.title AS page, snippet(pages_fts, 1, '<b>', '</b>', '...', 10) AS snippet
           FROM pages_fts f
           JOIN pages p ON p.id = f.rowid
           JOIN chapters c ON c.id = p.chapter_id
           JOIN books b ON b.id = c.book_id
           WHERE pages_fts MATCH ? ORDER BY rank LIMIT 20"#,
        &[&query],
    )
}

fn op_list_characters(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = db()?;
    query_json(
        &conn,
        "SELECT id, idx, name, role, description, age, appearance, voice, notes, portrait_path FROM characters WHERE book_id = ? ORDER BY idx, id",
        &[&book_id],
    )
}

fn op_create_character(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let name = need_str(args, "name")?;
    let conn = db()?;
    let idx = next_idx(&conn, "characters", book_id)?;
    let role = arg_str(args, "role").unwrap_or_default();
    let description = arg_str(args, "description").unwrap_or_default();
    let age = arg_str(args, "age").unwrap_or_default();
    let appearance = arg_str(args, "appearance").unwrap_or_default();
    let voice = arg_str(args, "voice").unwrap_or_default();
    validate_voice(&voice)?;
    let notes = arg_str(args, "notes").unwrap_or_default();
    exec(
        &conn,
        r#"INSERT INTO characters (book_id, idx, name, role, description, age, appearance, voice, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
        &[&book_id, &idx, &name, &role, &description, &age, &appearance, &voice, &notes],
    )?;
    Ok(json!({"created": true, "character_id": conn.last_insert_rowid(), "name": name}))
}

fn op_update_character(args: &Value) -> Result<Value, String> {
    let character_id = arg_i64(args, "character_id")?;
    let mut sets: Vec<String> = Vec::new();
    let mut vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    for key in ["name", "role", "description", "age", "appearance", "voice", "notes"] {
        if let Some(v) = arg_str(args, key) {
            if key == "name" && v.trim().is_empty() {
                return Err("name cannot be empty".into());
            }
            if key == "voice" {
                validate_voice(&v)?;
            }
            sets.push(format!("{key} = ?"));
            vals.push(Box::new(v));
        }
    }
    if sets.is_empty() {
        return Err("nothing to update".into());
    }
    vals.push(Box::new(character_id));
    let conn = db()?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|b| b.as_ref()).collect();
    exec(&conn, &format!("UPDATE characters SET {} WHERE id = ?", sets.join(", ")), &refs)?;
    Ok(json!({"updated": true, "character_id": character_id}))
}

/// Valid narration voice ids for character.voice. Agents call this BEFORE
/// setting a character's voice - guessing is how the invalid descriptions
/// ended up in the column in the first place.
fn op_list_voices() -> Result<Value, String> {
    let conn = db()?;
    // The app's active narrator voice (settings key 'voice'; empty = app
    // default af_heart). Returned so agents never assign it to a character.
    let stored: String = conn
        .query_row("SELECT value FROM settings WHERE key = 'voice'", [], |r| {
            r.get(0)
        })
        .unwrap_or_default();
    let narrator_voice = if stored.is_empty() { "af_heart".to_string() } else { stored };
    Ok(json!({
        "voices": VOICE_IDS,
        "narrator_voice": narrator_voice,
        "catalog": VOICE_META
            .iter()
            .map(|(id, gender, accent, character, age, grade, usable)| {
                json!({
                    "id": id, "gender": gender, "accent": accent,
                    "character": character, "age": age, "grade": grade,
                    "usable_as_character_audio": usable,
                })
            })
            .collect::<Vec<_>>(),
        "default": "",
        "note": "Set character.voice to one of these ids (or empty = follow the app's narrator voice setting). Voice is an audio id, never a personality description; speaking-style notes belong in the character's prompt fields. To choose a voice for a character: match gender, accent, and AGE to the character as the story establishes them (age is a perceptual estimate from voice analysis, not an official label), then weigh character traits (warm/energetic/solemn/whisper-like) against the character's temperament, and prefer a higher grade for voices that must carry long dialogue. usable_as_character_audio=false marks whisper-like voices - narration and atmosphere only, never a character's speaking voice. narrator_voice is the app's active narrator setting - it is RESERVED for narration: never assign it to a character and never use it as a dialogue voice on a page. There are no preset role-to-voice mappings; reason from the catalog and explain your choice.",
    }))
}

fn op_get_voice_guide() -> Result<Value, String> {
    Ok(json!({"guide": voice_guide_text()}))
}

fn op_list_skills() -> Result<Value, String> {
    Ok(json!({
        "skills": SKILLS
            .iter()
            .map(|(id, title, description, _)| json!({"id": id, "title": title, "description": description}))
            .collect::<Vec<_>>(),
        "note": "Fetch each skill's full text with get_skill before any story work.",
    }))
}

fn op_get_skill(args: &Value) -> Result<Value, String> {
    let id = args.get("id").and_then(|v| v.as_str()).ok_or("missing id")?;
    let s = SKILLS
        .iter()
        .find(|(sid, _, _, _)| *sid == id)
        .ok_or_else(|| format!("unknown skill id: {id} - call list_skills first"))?;
    Ok(json!({"id": s.0, "title": s.1, "text": s.3}))
}

fn op_delete_character(args: &Value) -> Result<Value, String> {
    let character_id = arg_i64(args, "character_id")?;
    let conn = db()?;
    let name: String = conn
        .query_row("SELECT name FROM characters WHERE id = ?", [character_id], |r| r.get(0))
        .map_err(|_| format!("character {character_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok(json!({"dry_run": true, "message": format!("character '{name}' will be deleted. Re-call with confirm=true to execute.")}));
    }
    exec(&conn, "DELETE FROM characters WHERE id = ?", &[&character_id])?;
    Ok(json!({"deleted": true, "character_id": character_id, "name": name}))
}

fn op_copy_image(args: &Value, dest_dir: &str, stem: &str, column: &str, table: &str, id_key: &str) -> Result<Value, String> {
    let id = arg_i64(args, id_key)?;
    let src = PathBuf::from(arg_str(args, "image_path").ok_or("image_path is required")?);
    if !src.is_file() {
        return Err(format!("image not found: {}", src.display()));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or("image has no extension")?;
    if !["png", "jpg", "jpeg", "webp", "gif", "svg"].contains(&ext.as_str()) {
        return Err(format!("unsupported image type: {ext}"));
    }
    let target_dir = PathBuf::from(data_root_str()).join(dest_dir);
    std::fs::create_dir_all(&target_dir).map_err(|e| format!("cannot create {dest_dir}: {e}"))?;
    let dest = target_dir.join(format!("{stem}-{id}.{ext}"));
    std::fs::copy(&src, &dest).map_err(|e| format!("cannot copy image: {e}"))?;
    let path_str = dest.to_string_lossy().into_owned();
    let conn = db()?;
    exec(&conn, &format!("UPDATE {table} SET {column} = ? WHERE id = ?"), &[&path_str, &id])?;
    Ok(json!({"saved": true, "path": path_str}))
}

fn op_set_cover(args: &Value) -> Result<Value, String> {
    op_copy_image(args, "covers", "cover", "cover_path", "books", "book_id")
}

fn op_set_chapter_cover(args: &Value) -> Result<Value, String> {
    op_copy_image(args, "covers", "ch", "cover_path", "chapters", "chapter_id")
}

fn op_set_character_portrait(args: &Value) -> Result<Value, String> {
    op_copy_image(args, "portraits", "char", "portrait_path", "characters", "character_id")
}

fn op_get_progress(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let conn = db()?;
    query_json(
        &conn,
        "SELECT page_id, position, updated_at FROM progress WHERE chapter_id = ?",
        &[&chapter_id],
    )
}

fn op_model_status(_args: &Value) -> Result<Value, String> {
    let root = PathBuf::from(data_root_str());
    let model = root.join("engine/hexgrad/Kokoro-82M/onnx/model.onnx");
    let tokenizer = root.join("engine/hexgrad/Kokoro-82M/tokenizer.json");
    Ok(json!({
        "data_root": root.to_string_lossy(),
        "model_onnx": model.is_file(),
        "tokenizer": tokenizer.is_file(),
        "ready": model.is_file() && tokenizer.is_file(),
    }))
}

// ---------------------------------------------------------------- dispatch

fn dispatch(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_books" => op_list_books(args),
        "create_book" => op_create_book(args),
        "update_book" => op_update_book(args),
        "delete_book" => op_delete_book(args),
        "get_stats" => op_get_stats(args),
        "add_chapter" => op_add_chapter(args),
        "list_chapters" => op_list_chapters(args),
        "rename_chapter" => op_rename_chapter(args),
        "delete_chapter" => op_delete_chapter(args),
        "add_page" => op_add_page(args),
        "list_pages" => op_list_pages(args),
        "get_page" => op_get_page(args),
        "update_page_text" => op_update_page_text(args),
        "update_page_title" => op_update_page_title(args),
        "delete_page" => op_delete_page(args),
        "search_pages" => op_search_pages(args),
        "list_characters" => op_list_characters(args),
        "list_voices" => op_list_voices(),
        "get_voice_guide" => op_get_voice_guide(),
        "list_skills" => op_list_skills(),
        "get_skill" => op_get_skill(args),
        "create_character" => op_create_character(args),
        "update_character" => op_update_character(args),
        "delete_character" => op_delete_character(args),
        "set_character_portrait" => op_set_character_portrait(args),
        "set_cover" => op_set_cover(args),
        "set_chapter_cover" => op_set_chapter_cover(args),
        "get_progress" => op_get_progress(args),
        "model_status" => op_model_status(args),
        "set_prompt" => op_set_prompt(args),
        "get_prompts" => op_get_prompts(args),
        _ => Err(format!("unknown tool: {name}")),
    }
}

/// Generic descriptive-prompt setter: entity_kind (book|chapter|page|character),
/// entity_id, field (artstyle/cover/negative/setting/scene/mood/characters/camera/look), value.
fn op_set_prompt(args: &Value) -> Result<Value, String> {
    let kind = arg_str(args, "entity_kind").unwrap_or_default();
    if !matches!(kind.as_str(), "book" | "chapter" | "page" | "character") {
        return Err("entity_kind must be book, chapter, page, or character".into());
    }
    let id = args
        .get(&format!("{kind}_id"))
        .and_then(|v| v.as_i64())
        .or_else(|| args.get("entity_id").and_then(|v| v.as_i64()))
        .ok_or_else(|| format!("missing {kind}_id"))?;
    let field = arg_str(args, "field").ok_or("missing field")?;
    let value = arg_str(args, "value").unwrap_or_default();
    let c = db()?;
    crate::db::set_prompt(&c, &kind, id, &field, &value).map_err(|e| e.to_string())?;
    Ok(json!({"ok": true}))
}

fn op_get_prompts(args: &Value) -> Result<Value, String> {
    let kind = arg_str(args, "entity_kind").unwrap_or_default();
    let id = args
        .get(&format!("{kind}_id"))
        .and_then(|v| v.as_i64())
        .or_else(|| args.get("entity_id").and_then(|v| v.as_i64()))
        .ok_or_else(|| format!("missing {kind}_id"))?;
    let c = db()?;
    let rows = crate::db::get_prompts(&c, &kind, id).map_err(|e| e.to_string())?;
    let mut map = serde_json::Map::new();
    for (k, v) in rows {
        map.insert(k, json!(v));
    }
    Ok(json!({kind: {"id": id, "prompts": map}}))
}

/// (name, description, schema-properties, required) - mirrors the app's data model.
fn tools() -> Value {
    let obj = |props: Value, required: Value| {
        let mut m = props.as_object().cloned().unwrap_or_default();
        m.insert("type".into(), json!("object"));
        if required.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
            m.insert("required".into(), required);
        }
        Value::Object(m)
    };
    let int = || json!({"type": "integer"});
    let s = || json!({"type": "string"});
    let os = || json!({"type": "string"});
    let b = || json!({"type": "boolean"});
    let p = |pairs: &[(&str, Value)]| Value::Object(pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect());

    json!([
        tool("list_books", "List all books with chapter/page/narration/character counts.", obj(p(&[]), json!([]))),
        tool("create_book", "Create a book.", obj(p(&[("title", s()), ("author", os()), ("description", os())]), json!(["title"]))),
        tool("update_book", "Update book title/author/description.", obj(p(&[("book_id", int()), ("title", os()), ("author", os()), ("description", os())]), json!(["book_id"]))),
        tool("delete_book", "Delete a book and everything under it (cascades). confirm=true executes.", obj(p(&[("book_id", int()), ("confirm", b())]), json!(["book_id"]))),
        tool("get_stats", "Stats for one book: chapters, pages, narrated, total audio, characters.", obj(p(&[("book_id", int())]), json!(["book_id"]))),
        tool("add_chapter", "Add a chapter to a book.", obj(p(&[("book_id", int()), ("title", s())]), json!(["book_id", "title"]))),
        tool("list_chapters", "List chapters of a book.", obj(p(&[("book_id", int())]), json!(["book_id"]))),
        tool("rename_chapter", "Rename a chapter.", obj(p(&[("chapter_id", int()), ("title", s())]), json!(["chapter_id", "title"]))),
        tool("delete_chapter", "Delete a chapter (pages cascade). confirm=true executes.", obj(p(&[("chapter_id", int()), ("confirm", b())]), json!(["chapter_id"]))),
        tool("add_page", "Write a story page (title optional, defaults to Page N).", obj(p(&[("chapter_id", int()), ("title", os()), ("text", s())]), json!(["chapter_id", "text"]))),
        tool("list_pages", "List pages of a chapter (previews).", obj(p(&[("chapter_id", int())]), json!(["chapter_id"]))),
        tool("get_page", "Full page content.", obj(p(&[("page_id", int())]), json!(["page_id"]))),
        tool("update_page_text", "Replace page text. Resets status to draft (regenerate audio in the app).", obj(p(&[("page_id", int()), ("text", s())]), json!(["page_id", "text"]))),
        tool("update_page_title", "Rename a page.", obj(p(&[("page_id", int()), ("title", s())]), json!(["page_id", "title"]))),
        tool("delete_page", "Delete a page. confirm=true executes.", obj(p(&[("page_id", int()), ("confirm", b())]), json!(["page_id"]))),
        tool("search_pages", "Full-text search across all books (FTS5).", obj(p(&[("query", s())]), json!(["query"]))),
        tool("list_characters", "List characters of a book (full metadata).", obj(p(&[("book_id", int())]), json!(["book_id"]))),
        tool("list_voices", "List all valid TTS voice ids for a character's voice field. ALWAYS call this before setting or fixing a character voice - never guess an id.", obj(p(&[]), json!([]))),
        tool("get_voice_guide", "The voice-script authoring guide. ALWAYS call this before writing, rewriting, or editing any story text - it defines the @voice{...} marker syntax, attribution rules, and voice assignment.", obj(p(&[]), json!([]))),
        tool("list_skills", "List all authoring skills (id, title, description) the agent must load before story work - includes the novel craft and voice-script guides.", obj(p(&[]), json!([]))),
        tool("get_skill", "Fetch the full text of one skill by id (from list_skills). Load every skill before writing, rewriting, or editing story text.", obj(p(&[("id", s())]), json!(["id"]))),
        tool("create_character", "Create a character: name required; role/description/age/appearance/notes optional; voice MUST be a voice id chosen from the voice enum (empty = narrator default), never a personality description.", obj(p(&[("book_id", int()), ("name", s()), ("role", os()), ("description", os()), ("age", os()), ("appearance", os()), ("voice", voice_schema()), ("notes", os())]), json!(["book_id", "name"]))),
        tool("update_character", "Update any character fields (pass only what changes). voice MUST be a voice id from the voice enum (empty = narrator default), never a personality description.", obj(p(&[("character_id", int()), ("name", os()), ("role", os()), ("description", os()), ("age", os()), ("appearance", os()), ("voice", voice_schema()), ("notes", os())]), json!(["character_id"]))),
        tool("delete_character", "Delete a character. confirm=true executes.", obj(p(&[("character_id", int()), ("confirm", b())]), json!(["character_id"]))),
        tool("set_character_portrait", "Set a character's portrait from a local image path.", obj(p(&[("character_id", int()), ("image_path", s())]), json!(["character_id", "image_path"]))),
        tool("set_cover", "Set a book's cover from a local image path.", obj(p(&[("book_id", int()), ("image_path", s())]), json!(["book_id", "image_path"]))),
        tool("set_chapter_cover", "Set a chapter's cover from a local image path.", obj(p(&[("chapter_id", int()), ("image_path", s())]), json!(["chapter_id", "image_path"]))),
        tool("get_progress", "Reading progress of a chapter (page + position).", obj(p(&[("chapter_id", int())]), json!(["chapter_id"]))),
        tool("set_prompt", "Store one descriptive prompt field. entity_kind: book|chapter|page|character; entity_id; field: book=artstyle|cover|negative, chapter=setting, page=scene|mood|characters|camera, character=look; value (empty clears).", obj(p(&[("entity_kind", s()), ("entity_id", int()), ("field", s()), ("value", os())]), json!(["entity_kind", "entity_id", "field"]))),
        tool("get_prompts", "Read all prompt fields of one entity as a map.", obj(p(&[("entity_kind", s()), ("entity_id", int())]), json!(["entity_kind", "entity_id"]))),
        tool("model_status", "Whether the local TTS model files are present.", obj(p(&[]), json!([]))),
    ])
}

fn tool(name: &str, description: &str, schema: Value) -> Value {
    json!({"name": name, "description": description, "inputSchema": schema})
}

/// Skills embedded at build time from src-tauri/skills/*.md - edit the files,
/// rebuild, and every MCP client picks up the new text. (id, title, description)
/// The markdown body is returned as-is by get_skill.
pub const SKILLS: &[(&str, &str, &str, &str)] = &[
    (
        "voice-script",
        "Voice Script Authoring Guide",
        "Marker syntax (@voice{...}), attribution rules, and voice assignment for dialogue in story pages.",
        include_str!("../skills/voice-script.md"),
    ),
    (
        "novel-craft",
        "Novel Craft",
        "Novel craft and anti-slop rules for fiction writing: output contract, rewrite discipline, banned phrases, clarity and register rules, and book-app MCP procedure.",
        include_str!("../skills/novel-craft.md"),
    ),
];

/// The voice-script authoring guide (skill "voice-script") - kept as its own
/// tool so existing agent prompts keep working.
pub fn voice_guide_text() -> &'static str {
    include_str!("../skills/voice-script.md")
}

/// Narration voice ids available in the app (mirrors src/lib/story.ts VOICES).
/// Each entry: (id, gender, accent, character, age, grade, usable as
/// character audio). Character traits, ages, and pacing are perceptual
/// estimates from voice analysis (VoiceRankings via the Kokoro English Voice
/// Quality Report), not official labels; grades ARE official (Kokoro
/// VOICES.md, higher = better trained). usable=false marks whisper-like
/// voices - narration/atmosphere only, never character audio. Agents MATCH a
/// character to a voice by reading these fields; no preset role assignments.
pub const VOICE_META: &[(&str, &str, &str, &str, &str, &str, bool)] = &[
    ("af_heart", "female", "American", "warm, conversational, breathy, relaxed", "young adult", "A", true),
    ("af_bella", "female", "American", "natural, intimate, slightly husky, vocal fry", "young adult", "A-", true),
    ("af_nicole", "female", "American", "whisper-soft, deeply intimate, ASMR-like, very breathy, very slow", "mature adult", "B-", false),
    ("af_alloy", "female", "American", "bright, cheerful, crisp, fast", "mature adult", "C", true),
    ("af_aoede", "female", "American", "warm, velvety, intimate, empathetic", "young adult", "C+", true),
    ("af_jessica", "female", "American", "bright, energetic, breathy, fast", "young adult", "D", true),
    ("af_kore", "female", "American", "warm, empathetic, calm, professional", "mature adult", "C+", true),
    ("af_nova", "female", "American", "polished, professional, clear, fast", "young adult", "C", true),
    ("af_river", "female", "American", "relaxed, textured, casual, fast", "young adult", "D", true),
    ("af_sarah", "female", "American", "polite, approachable, clean", "young adult", "C+", true),
    ("af_sky", "female", "American", "professional, smooth, consistent, fast", "mature adult", "C-", true),
    ("am_adam", "male", "American", "polished, trustworthy, neighborly, clean, fast", "mature adult", "F+", true),
    ("am_echo", "male", "American", "soft, intimate, breathy baritone, gentle, reassuring", "young adult", "D", true),
    ("am_eric", "male", "American", "relaxed, modern, slight huskiness, authentic, fast", "young adult", "D", true),
    ("am_fenrir", "male", "American", "confident, energetic, velvety, upbeat", "young adult", "C+", true),
    ("am_liam", "male", "American", "cheerful, articulate, crisp, very fast", "young adult", "D", true),
    ("am_michael", "male", "American", "deep, warm, grounded, calm, authoritative, deliberate pace", "mature adult", "C+", true),
    ("am_onyx", "male", "American", "deep, resonant, patient, calm", "mature adult", "D", true),
    ("am_puck", "male", "American", "youthful, enthusiastic, bouncy, eager", "young adult", "C+", true),
    ("am_santa", "male", "American", "rich, jolly, theatrical, grandfatherly", "senior", "D-", true),
    ("bf_alice", "female", "British", "polished, articulate, RP accent, glass-like texture", "young adult", "D", true),
    ("bf_emma", "female", "British", "polished, inviting, clear, friendly, fast", "young adult", "B-", true),
    ("bf_isabella", "female", "British", "warm, articulate, gentle breathiness, lively", "young adult", "C", true),
    ("bf_lily", "female", "British", "polished, articulate, calm", "young adult", "D", true),
    ("bm_daniel", "male", "British", "crisp, articulate, modern, professional, fast", "young adult", "D", true),
    ("bm_fable", "male", "British", "refined, velvety, storytelling cadence, intimate, sophisticated", "young adult", "C", true),
    ("bm_george", "male", "British", "distinguished, polished, reassuring, calm, authoritative, steady", "mature adult", "C", true),
    ("bm_lewis", "male", "British", "deep, sophisticated, calm, composed", "mature adult", "D+", true),
];

/// Flat id list derived from the catalog (used by the voice enum + validation).
const VOICE_IDS: &[&str] = &[
    "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole",
    "af_nova", "af_river", "af_sarah", "af_sky", "am_adam", "am_echo", "am_eric", "am_fenrir",
    "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa", "bf_alice", "bf_emma",
    "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
];

/// Server-side guard: the voice column is a TTS voice id, never prose. Schema
/// enums are advisory only - agents can (and do) ignore them, so the op layer
/// rejects anything that is not a known voice id (or empty = narrator default).
fn validate_voice(voice: &str) -> Result<(), String> {
    if voice.is_empty() || VOICE_IDS.contains(&voice) {
        return Ok(());
    }
    Err(format!(
        "Invalid voice \"{}\": it must be a TTS voice id from the enum, not a personality or speaking-style description. Valid ids: {}. For speaking-style notes use the character's prompt fields (set_prompt) instead.",
        voice,
        VOICE_IDS.join(", ")
    ))
}

/// Schema for character voice fields: an enum CHOICE, never free text.
/// Agents kept filling this with personality descriptions - the schema now
/// makes the valid values explicit.
fn voice_schema() -> Value {
    let mut ids: Vec<Value> = vec![json!("")];
    for v in VOICE_IDS {
        ids.push(json!(v));
    }
    json!({
        "type": "string",
        "enum": ids,
        "description": "Audio voice id for this character. MUST be one of the enum values (or empty = narrator default). This is a TTS voice id, NOT a personality or speaking-style description."
    })
}

fn handle_jsonrpc(req: &Value) -> Option<Value> {
    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("").to_string();
    let id = req.get("id").cloned();
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    let result: Result<Value, String> = match method.as_str() {
        "initialize" => {
            // Echo the client's protocol version only when we support it;
            // otherwise respond with our own so the handshake never mismatches.
            let requested = params.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("");
            let version = if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested) {
                requested.to_string()
            } else {
                PROTOCOL_VERSION.to_string()
            };
            Ok(json!({
                "protocolVersion": version,
                "capabilities": {"tools": {"listChanged": true}},
                "serverInfo": {"name": "hale-story-teller", "version": env!("CARGO_PKG_VERSION")},
            }))
        }
        "tools/list" => Ok(json!({"tools": tools(), "nextCursor": null})),
        "tools/call" => {
            let name = params.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            Ok(match dispatch(&name, &args) {
                Ok(v) => {
                    if matches!(
                        name.as_str(),
                        "create_book" | "update_book" | "delete_book"
                            | "add_chapter" | "rename_chapter" | "delete_chapter"
                            | "add_page" | "update_page_text" | "update_page_title" | "delete_page"
                            | "create_character" | "update_character" | "delete_character"
                            | "set_character_portrait" | "set_cover" | "set_chapter_cover"
                            | "set_prompt"
                    ) {
                        notify_library_changed();
                    }
                    json!({
                        "content": [{"type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_else(|_| v.to_string())}],
                        "isError": false,
                    })
                }
                Err(e) => json!({"content": [{"type": "text", "text": e}], "isError": true}),
            })
        }
        m if m.starts_with("notifications/") => return None,
        other => return Some(json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": format!("method not found: {other}")}})),
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result.unwrap_or_else(|_| json!({"isError": true}))}))
}

fn handle_conn(stream: TcpStream) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }
    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                let lower = line.to_ascii_lowercase();
                if let Some(v) = lower.strip_prefix("content-length:") {
                    content_length = v.trim().parse().unwrap_or(0);
                }
                if line.trim().is_empty() {
                    break;
                }
            }
            Err(_) => return,
        }
    }
    let mut body = vec![0u8; content_length];
    if content_length > 0 && reader.read_exact(&mut body).is_err() {
        return;
    }

    // Streamable HTTP compliance: POST = JSON-RPC (notifications -> 202, no
    // body); GET/DELETE = no SSE stream and no session termination -> 405 with
    // Allow, per spec - a 404 makes clients treat the endpoint as missing and
    // degrade the connection (tools never get indexed).
    let is_post_mcp = request_line.starts_with("POST /mcp");
    let is_get_mcp = request_line.starts_with("GET /mcp");
    let is_delete_mcp = request_line.starts_with("DELETE /mcp");
    let parsed: Option<Value> = if is_post_mcp {
        serde_json::from_slice::<Value>(&body).ok()
    } else {
        None
    };
    let (status_line, body_out) = if is_post_mcp {
        match &parsed {
            Some(req) => match handle_jsonrpc(req) {
                Some(resp) => (
                    "HTTP/1.1 200 OK".to_string(),
                    serde_json::to_vec(&resp).unwrap_or_default(),
                ),
                None => ("HTTP/1.1 202 Accepted".to_string(), Vec::new()),
            },
            None => ("HTTP/1.1 200 OK".to_string(), b"{}".to_vec()),
        }
    } else if is_get_mcp || is_delete_mcp {
        ("HTTP/1.1 405 Method Not Allowed".to_string(), Vec::new())
    } else {
        ("HTTP/1.1 404 Not Found".to_string(), b"not found".to_vec())
    };
    let session = SESSION_ID
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| "hale-session".to_string());

    // CRLF built from byte values - no CR escape sequences in source text.
    // "Allow" carries its own CRLF so the header block ends with exactly one
    // blank line after the last header - no stray CRLF before the body
    // (an extra CRLF shifts the body and truncates every JSON response by 2).
    let crlf = String::from_utf8(vec![13u8, 10u8]).unwrap();
    let allow = if is_get_mcp || is_delete_mcp { format!("Allow: POST{crlf}") } else { String::new() };
    let resp = format!(
        "{status_line}{crlf}Content-Type: application/json{crlf}Content-Length: {}{crlf}Mcp-Session-Id: {session}{crlf}{allow}{crlf}",
        body_out.len()
    );
    let mut out = resp.into_bytes();
    out.extend_from_slice(&body_out);
    if let Ok(mut s) = stream.try_clone() {
        let _ = s.write_all(&out);
    }
    let _ = stream.shutdown(std::net::Shutdown::Both);
}
