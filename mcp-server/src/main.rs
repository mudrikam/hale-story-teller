//! Hale Story Teller - MCP stdio server (Rust).
//!
//! Lets an AI agent (Hermes or any MCP client) manage the app's data: books,
//! chapters, pages (story writing), characters, covers and reading progress.
//! Reads and writes the same SQLite DB + data folder the desktop app uses, so
//! changes made by the agent appear in the app on its next data reload.
//!
//! MCP stdio transport is newline-delimited JSON-RPC (no framing headers).
//!
//! Env:
//!   HALE_DATA_ROOT  data folder (default: Z:/Tools/Hale Data)

use serde_json::{json, Map, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;

const PROTOCOL_VERSION: &str = "2024-11-05";
const SERVER_INFO: (&str, &str) = ("hale-story-teller", "1.0.0");

fn data_root() -> PathBuf {
    PathBuf::from(std::env::var("HALE_DATA_ROOT").unwrap_or_else(|_| "Z:/Tools/Hale Data".into()))
}

fn db_path() -> PathBuf {
    data_root().join("hale-story.db")
}

fn open_db() -> Result<rusqlite::Connection, String> {
    let path = db_path();
    if !path.is_file() {
        return Err(format!(
            "database not found: {} (set HALE_DATA_ROOT)",
            path.display()
        ));
    }
    let conn = rusqlite::Connection::open(&path)
        .map_err(|e| format!("cannot open db: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("cannot set busy timeout: {e}"))?;
    Ok(conn)
}

/// Run a SELECT and return rows as JSON objects (column name -> typed value).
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
                rusqlite::types::ValueRef::Text(t) => {
                    json!(String::from_utf8_lossy(t).into_owned())
                }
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
    let v = arg_str(args, key).unwrap_or_default();
    let t = v.trim().to_string();
    if t.is_empty() {
        return Err(format!("{key} is required"));
    }
    Ok(t)
}

fn next_idx(conn: &rusqlite::Connection, table: &str, book_id: i64) -> Result<i64, String> {
    let sql = format!("SELECT COALESCE(MAX(idx) + 1, 0) FROM {table} WHERE book_id = ?");
    conn.query_row(&sql, [book_id], |r| r.get(0))
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- operations

fn op_list_books(args: &Value) -> Result<Value, String> {
    let conn = open_db()?;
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
    let conn = open_db()?;
    exec(
        &conn,
        "INSERT INTO books (title, author, description) VALUES (?, ?, ?)",
        &[&title, &arg_str(args, "author").unwrap_or_default(), &arg_str(args, "description").unwrap_or_default()],
    )
    .map_err(|e| e.to_string())?;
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
                sets.push("title = ?".to_string());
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
    let conn = open_db()?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|b| b.as_ref()).collect();
    exec(&conn, &format!("UPDATE books SET {} WHERE id = ?", sets.join(", ")), &refs)
        .map_err(|e| e.to_string())?;
    Ok(json!({"updated": true, "book_id": book_id}))
}

fn op_delete_book(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = open_db()?;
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
        return Ok(json!({
            "dry_run": true,
            "message": format!("deleting this book also deletes {detail}. Re-call with confirm=true to execute.")
        }));
    }
    exec(&conn, "DELETE FROM books WHERE id = ?", &[&book_id]).map_err(|e| e.to_string())?;
    Ok(json!({"deleted": true, "book_id": book_id, "title": title}))
}

fn op_get_stats(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = open_db()?;
    query_json(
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
    )
}

fn op_add_chapter(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let title = need_str(args, "title")?;
    let conn = open_db()?;
    let idx = next_idx(&conn, "chapters", book_id)?;
    exec(
        &conn,
        "INSERT INTO chapters (book_id, idx, title) VALUES (?, ?, ?)",
        &[&book_id, &idx, &title],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({"created": true, "chapter_id": conn.last_insert_rowid(), "title": title}))
}

fn op_list_chapters(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let conn = open_db()?;
    query_json(
        &conn,
        "SELECT id, idx, title, cover_path FROM chapters WHERE book_id = ? ORDER BY idx",
        &[&book_id],
    )
}

fn op_rename_chapter(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let title = need_str(args, "title")?;
    let conn = open_db()?;
    exec(&conn, "UPDATE chapters SET title = ? WHERE id = ?", &[&title, &chapter_id])
        .map_err(|e| e.to_string())?;
    Ok(json!({"renamed": true, "chapter_id": chapter_id, "title": title}))
}

fn op_delete_chapter(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let conn = open_db()?;
    let title: String = conn
        .query_row("SELECT title FROM chapters WHERE id = ?", [chapter_id], |r| r.get(0))
        .map_err(|_| format!("chapter {chapter_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        let pages: i64 = conn
            .query_row("SELECT COUNT(*) FROM pages WHERE chapter_id = ?", [chapter_id], |r| r.get(0))
            .unwrap_or(0);
        return Ok(json!({
            "dry_run": true,
            "message": format!("deleting this chapter also deletes {pages} page(s). Re-call with confirm=true to execute.")
        }));
    }
    exec(&conn, "DELETE FROM chapters WHERE id = ?", &[&chapter_id]).map_err(|e| e.to_string())?;
    Ok(json!({"deleted": true, "chapter_id": chapter_id, "title": title}))
}

fn op_add_page(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let text = arg_str(args, "text").unwrap_or_default();
    let conn = open_db()?;
    let idx: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(idx) + 1, 0) FROM pages WHERE chapter_id = ?",
            [chapter_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let title = match arg_str(args, "title") {
        Some(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => format!("Page {idx}"),
    };
    exec(
        &conn,
        "INSERT INTO pages (chapter_id, idx, title, text) VALUES (?, ?, ?, ?)",
        &[&chapter_id, &idx, &title, &text],
    )
    .map_err(|e| e.to_string())?;
    let page_id = conn.last_insert_rowid();
    exec(
        &conn,
        "INSERT INTO pages_fts(rowid, title, text) VALUES (?, ?, ?)",
        &[&page_id, &title, &text],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({"created": true, "page_id": page_id, "title": title}))
}

fn op_list_pages(args: &Value) -> Result<Value, String> {
    let chapter_id = arg_i64(args, "chapter_id")?;
    let conn = open_db()?;
    query_json(
        &conn,
        r#"SELECT id, idx, title, status, duration, substr(text, 1, 120) AS preview
           FROM pages WHERE chapter_id = ? ORDER BY idx"#,
        &[&chapter_id],
    )
}

fn op_get_page(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let conn = open_db()?;
    query_json(
        &conn,
        "SELECT id, chapter_id, idx, title, text, status, duration, audio_path FROM pages WHERE id = ?",
        &[&page_id],
    )
}

/// Keep the FTS index in sync after a page UPDATE (app triggers only fire on the app).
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
    exec(
        conn,
        "INSERT INTO pages_fts(rowid, title, text) VALUES (?, ?, ?)",
        &[&page_id, &title, &text],
    )?;
    Ok(())
}

fn op_update_page_text(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let text = arg_str(args, "text").unwrap_or_default();
    let conn = open_db()?;
    exec(
        &conn,
        "UPDATE pages SET text = ?, status = 'draft' WHERE id = ?",
        &[&text, &page_id],
    )
    .map_err(|e| e.to_string())?;
    fts_sync_update(&conn, page_id)?;
    Ok(json!({"updated": true, "page_id": page_id, "status": "draft (regenerate audio in the app)"}))
}

fn op_update_page_title(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let title = need_str(args, "title")?;
    let conn = open_db()?;
    exec(&conn, "UPDATE pages SET title = ? WHERE id = ?", &[&title, &page_id])
        .map_err(|e| e.to_string())?;
    fts_sync_update(&conn, page_id)?;
    Ok(json!({"renamed": true, "page_id": page_id, "title": title}))
}

fn op_delete_page(args: &Value) -> Result<Value, String> {
    let page_id = arg_i64(args, "page_id")?;
    let conn = open_db()?;
    let (title, text): (String, String) = conn
        .query_row(
            "SELECT title, text FROM pages WHERE id = ?",
            [page_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| format!("page {page_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok(json!({
            "dry_run": true,
            "message": format!("page '{title}' will be deleted. Re-call with confirm=true to execute.")
        }));
    }
    exec(&conn, "DELETE FROM pages WHERE id = ?", &[&page_id]).map_err(|e| e.to_string())?;
    exec(
        &conn,
        "INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', ?, ?, ?)",
        &[&page_id, &title, &text],
    )?;
    Ok(json!({"deleted": true, "page_id": page_id, "title": title}))
}

fn op_search_pages(args: &Value) -> Result<Value, String> {
    let query = need_str(args, "query")?;
    let conn = open_db()?;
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
    let conn = open_db()?;
    query_json(
        &conn,
        r#"SELECT id, idx, name, role, description, age, appearance, voice, notes, portrait_path
           FROM characters WHERE book_id = ? ORDER BY idx, id"#,
        &[&book_id],
    )
}

fn op_create_character(args: &Value) -> Result<Value, String> {
    let book_id = arg_i64(args, "book_id")?;
    let name = need_str(args, "name")?;
    let conn = open_db()?;
    let idx = next_idx(&conn, "characters", book_id)?;
    let role = arg_str(args, "role").unwrap_or_default();
    let description = arg_str(args, "description").unwrap_or_default();
    let age = arg_str(args, "age").unwrap_or_default();
    let appearance = arg_str(args, "appearance").unwrap_or_default();
    let voice = arg_str(args, "voice").unwrap_or_default();
    let notes = arg_str(args, "notes").unwrap_or_default();
    exec(
        &conn,
        r#"INSERT INTO characters (book_id, idx, name, role, description, age, appearance, voice, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
        &[&book_id, &idx, &name, &role, &description, &age, &appearance, &voice, &notes],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({"created": true, "character_id": conn.last_insert_rowid(), "name": name}))
}

fn op_update_character(args: &Value) -> Result<Value, String> {
    let character_id = arg_i64(args, "character_id")?;
    let mut sets = Vec::new();
    let mut vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    for key in ["name", "role", "description", "age", "appearance", "voice", "notes"] {
        if let Some(v) = arg_str(args, key) {
            if key == "name" && v.trim().is_empty() {
                return Err("name cannot be empty".into());
            }
            sets.push(format!("{key} = ?"));
            vals.push(Box::new(v));
        }
    }
    if sets.is_empty() {
        return Err("nothing to update".into());
    }
    vals.push(Box::new(character_id));
    let conn = open_db()?;
    let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|b| b.as_ref()).collect();
    exec(&conn, &format!("UPDATE characters SET {} WHERE id = ?", sets.join(", ")), &refs)
        .map_err(|e| e.to_string())?;
    Ok(json!({"updated": true, "character_id": character_id}))
}

fn op_delete_character(args: &Value) -> Result<Value, String> {
    let character_id = arg_i64(args, "character_id")?;
    let conn = open_db()?;
    let name: String = conn
        .query_row("SELECT name FROM characters WHERE id = ?", [character_id], |r| r.get(0))
        .map_err(|_| format!("character {character_id} not found"))?;
    if !args.get("confirm").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Ok(json!({
            "dry_run": true,
            "message": format!("character '{name}' will be deleted. Re-call with confirm=true to execute.")
        }));
    }
    exec(&conn, "DELETE FROM characters WHERE id = ?", &[&character_id]).map_err(|e| e.to_string())?;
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
    let target_dir = data_root().join(dest_dir);
    std::fs::create_dir_all(&target_dir).map_err(|e| format!("cannot create {dest_dir}: {e}"))?;
    let dest = target_dir.join(format!("{stem}-{id}.{ext}"));
    std::fs::copy(&src, &dest).map_err(|e| format!("cannot copy image: {e}"))?;
    let path_str = dest.to_string_lossy().into_owned();
    let conn = open_db()?;
    exec(&conn, &format!("UPDATE {table} SET {column} = ? WHERE id = ?"), &[&path_str, &id])
        .map_err(|e| e.to_string())?;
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
    let conn = open_db()?;
    query_json(
        &conn,
        "SELECT page_id, position, updated_at FROM progress WHERE chapter_id = ?",
        &[&chapter_id],
    )
}

fn op_model_status(_args: &Value) -> Result<Value, String> {
    let root = data_root();
    let model = root.join("engine/hexgrad/Kokoro-82M/onnx/model.onnx");
    let tokenizer = root.join("engine/hexgrad/Kokoro-82M/tokenizer.json");
    Ok(json!({
        "data_root": root.to_string_lossy(),
        "model_onnx": model.is_file(),
        "tokenizer": tokenizer.is_file(),
        "ready": model.is_file() && tokenizer.is_file(),
    }))
}

// ---------------------------------------------------------------- tool catalog

struct Tool {
    name: &'static str,
    description: &'static str,
    schema: Value,
}

fn tool(name: &'static str, description: &'static str, schema: Value) -> Tool {
    Tool { name, description, schema }
}

fn tools() -> Vec<Tool> {
    let obj = |mut props: Map<String, Value>, required: &[&str]| {
        if !required.is_empty() {
            props.insert(
                "required".into(),
                json!(required.iter().map(|s| s.to_string()).collect::<Vec<_>>()),
            );
        }
        props.insert("type".into(), json!("object"));
        Value::Object(props)
    };
    let int = || json!({"type": "integer"});
    let str_t = || json!({"type": "string"});
    let opt_str = || json!({"type": "string"});

    vec![
        tool("list_books", "List all books with chapter/page/narration/character counts.", obj(Map::new(), &[])),
        tool("create_book", "Create a book.", obj(
            [("title".into(), str_t()), ("author".into(), opt_str()), ("description".into(), opt_str())].into_iter().collect(),
            &["title"],
        )),
        tool("update_book", "Update book title/author/description.", obj(
            [("book_id".into(), int()), ("title".into(), opt_str()), ("author".into(), opt_str()), ("description".into(), opt_str())].into_iter().collect(),
            &["book_id"],
        )),
        tool("delete_book", "Delete a book and everything under it (cascades). confirm=true executes.", obj(
            [("book_id".into(), int()), ("confirm".into(), json!({"type": "boolean"}))].into_iter().collect(),
            &["book_id"],
        )),
        tool("get_stats", "Stats for one book: chapters, pages, narrated, total audio, characters.", obj(
            [("book_id".into(), int())].into_iter().collect(),
            &["book_id"],
        )),
        tool("add_chapter", "Add a chapter to a book.", obj(
            [("book_id".into(), int()), ("title".into(), str_t())].into_iter().collect(),
            &["book_id", "title"],
        )),
        tool("list_chapters", "List chapters of a book.", obj(
            [("book_id".into(), int())].into_iter().collect(),
            &["book_id"],
        )),
        tool("rename_chapter", "Rename a chapter.", obj(
            [("chapter_id".into(), int()), ("title".into(), str_t())].into_iter().collect(),
            &["chapter_id", "title"],
        )),
        tool("delete_chapter", "Delete a chapter (pages cascade). confirm=true executes.", obj(
            [("chapter_id".into(), int()), ("confirm".into(), json!({"type": "boolean"}))].into_iter().collect(),
            &["chapter_id"],
        )),
        tool("add_page", "Write a story page (title optional, defaults to Page N).", obj(
            [("chapter_id".into(), int()), ("title".into(), opt_str()), ("text".into(), str_t())].into_iter().collect(),
            &["chapter_id", "text"],
        )),
        tool("list_pages", "List pages of a chapter (previews).", obj(
            [("chapter_id".into(), int())].into_iter().collect(),
            &["chapter_id"],
        )),
        tool("get_page", "Full page content.", obj(
            [("page_id".into(), int())].into_iter().collect(),
            &["page_id"],
        )),
        tool("update_page_text", "Replace page text. Resets status to draft (regenerate audio in the app).", obj(
            [("page_id".into(), int()), ("text".into(), str_t())].into_iter().collect(),
            &["page_id", "text"],
        )),
        tool("update_page_title", "Rename a page.", obj(
            [("page_id".into(), int()), ("title".into(), str_t())].into_iter().collect(),
            &["page_id", "title"],
        )),
        tool("delete_page", "Delete a page. confirm=true executes.", obj(
            [("page_id".into(), int()), ("confirm".into(), json!({"type": "boolean"}))].into_iter().collect(),
            &["page_id"],
        )),
        tool("search_pages", "Full-text search across all books (FTS5).", obj(
            [("query".into(), str_t())].into_iter().collect(),
            &["query"],
        )),
        tool("list_characters", "List characters of a book (full metadata).", obj(
            [("book_id".into(), int())].into_iter().collect(),
            &["book_id"],
        )),
        tool("create_character", "Create a character: name required; role/description/age/appearance/voice/notes optional.", obj(
            [
                ("book_id".into(), int()),
                ("name".into(), str_t()),
                ("role".into(), opt_str()),
                ("description".into(), opt_str()),
                ("age".into(), opt_str()),
                ("appearance".into(), opt_str()),
                ("voice".into(), opt_str()),
                ("notes".into(), opt_str()),
            ].into_iter().collect(),
            &["book_id", "name"],
        )),
        tool("update_character", "Update any character fields (pass only what changes).", obj(
            [
                ("character_id".into(), int()),
                ("name".into(), opt_str()),
                ("role".into(), opt_str()),
                ("description".into(), opt_str()),
                ("age".into(), opt_str()),
                ("appearance".into(), opt_str()),
                ("voice".into(), opt_str()),
                ("notes".into(), opt_str()),
            ].into_iter().collect(),
            &["character_id"],
        )),
        tool("delete_character", "Delete a character. confirm=true executes.", obj(
            [("character_id".into(), int()), ("confirm".into(), json!({"type": "boolean"}))].into_iter().collect(),
            &["character_id"],
        )),
        tool("set_character_portrait", "Set a character's portrait from a local image path.", obj(
            [("character_id".into(), int()), ("image_path".into(), str_t())].into_iter().collect(),
            &["character_id", "image_path"],
        )),
        tool("set_cover", "Set a book's cover from a local image path.", obj(
            [("book_id".into(), int()), ("image_path".into(), str_t())].into_iter().collect(),
            &["book_id", "image_path"],
        )),
        tool("set_chapter_cover", "Set a chapter's cover from a local image path.", obj(
            [("chapter_id".into(), int()), ("image_path".into(), str_t())].into_iter().collect(),
            &["chapter_id", "image_path"],
        )),
        tool("get_progress", "Reading progress of a chapter (page + position).", obj(
            [("chapter_id".into(), int())].into_iter().collect(),
            &["chapter_id"],
        )),
        tool("model_status", "Whether the local TTS model files are present.", obj(Map::new(), &[])),
    ]
}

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
        "create_character" => op_create_character(args),
        "update_character" => op_update_character(args),
        "delete_character" => op_delete_character(args),
        "set_character_portrait" => op_set_character_portrait(args),
        "set_cover" => op_set_cover(args),
        "set_chapter_cover" => op_set_chapter_cover(args),
        "get_progress" => op_get_progress(args),
        "model_status" => op_model_status(args),
        _ => Err(format!("unknown tool: {name}")),
    }
}

fn respond(id: Option<Value>, result: Value) {
    let msg = json!({"jsonrpc": "2.0", "id": id, "result": result});
    println!("{msg}");
}

fn main() {
    let stdin = std::io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        let line = line.trim().to_string();
        if line.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("").to_string();
        let id = req.get("id").cloned();
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

        if method == "initialize" {
            let ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(PROTOCOL_VERSION)
                .to_string();
            respond(
                id,
                json!({
                    "protocolVersion": ver,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": SERVER_INFO.0, "version": SERVER_INFO.1},
                }),
            );
        } else if method == "tools/list" {
            let tools: Vec<Value> = tools()
                .iter()
                .map(|t| json!({"name": t.name, "description": t.description, "inputSchema": t.schema}))
                .collect();
            respond(id, json!({"tools": tools}));
        } else if method == "tools/call" {
            let name = params.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let result = match dispatch(&name, &args) {
                Ok(v) => {
                    let text = serde_json::to_string_pretty(&v).unwrap_or_else(|_| v.to_string());
                    json!({"content": [{"type": "text", "text": text}], "isError": false})
                }
                Err(e) => json!({"content": [{"type": "text", "text": e}], "isError": true}),
            };
            respond(id, result);
        } else if method.starts_with("notifications/") {
            // notifications need no response
        } else if id.is_some() {
            let msg = json!({
                "jsonrpc": "2.0", "id": id,
                "error": {"code": -32601, "message": format!("method not found: {method}")}
            });
            println!("{msg}");
        }
    }
}
