use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db;
use crate::models::{Book, Chapter, Character, Page, Progress, SearchHit};

/// Fail-fast error shown when a command is called before the data root is configured.
pub const DATA_ROOT_ERR: &str =
    "Data folder is not configured. Complete the setup wizard first.";

#[derive(Default)]
pub struct AppState {
    pub db: Mutex<Option<Connection>>,
    pub data_root: Mutex<Option<PathBuf>>,
}

pub fn data_root(state: &AppState) -> Result<PathBuf, String> {
    state
        .data_root
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| DATA_ROOT_ERR.to_string())
}

pub fn with_db<T>(
    state: &AppState,
    f: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let guard = state.db.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| DATA_ROOT_ERR.to_string())?;
    f(conn).map_err(|e| e.to_string())
}

/// Pointer file lives in the app config dir; the user's data lives only in data_root.
pub fn pointer_file(config_dir: &Path) -> PathBuf {
    config_dir.join("data_root.json")
}

pub fn read_pointer(config_dir: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(pointer_file(config_dir)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let p = PathBuf::from(v.get("data_root")?.as_str()?);
    if p.is_absolute() {
        Some(p)
    } else {
        None
    }
}

pub fn write_pointer(config_dir: &Path, root: &Path) -> Result<(), String> {
    std::fs::create_dir_all(config_dir).map_err(|e| format!("cannot create config dir: {e}"))?;
    let payload = json!({ "data_root": root.to_string_lossy() });
    std::fs::write(pointer_file(config_dir), payload.to_string())
        .map_err(|e| format!("cannot write data_root pointer: {e}"))
}

/// Shared setup used by init_data_root (and tests): folders, DB, pointer.
pub fn init_core(root: &Path, config_dir: &Path) -> Result<Connection, String> {
    if !root.is_absolute() {
        return Err(format!("data folder must be an absolute path: {}", root.display()));
    }
    for sub in ["audio", "covers", "engine"] {
        std::fs::create_dir_all(root.join(sub))
            .map_err(|e| format!("cannot create {} in data folder: {e}", sub))?;
    }
    let conn = db::open_db(&root.join("hale-story.db"))
        .map_err(|e| format!("cannot open database: {e}"))?;
    write_pointer(config_dir, root)?;
    Ok(conn)
}

#[tauri::command]
pub fn init_data_root(
    app: AppHandle,
    state: State<AppState>,
    path: String,
) -> Result<String, String> {
    let root = PathBuf::from(path.trim());
    if path.trim().is_empty() {
        return Err("Data folder path is empty.".into());
    }
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("cannot resolve app config dir: {e}"))?;
    let conn = init_core(&root, &config_dir)?;
    app.asset_protocol_scope()
        .allow_directory(&root, true)
        .map_err(|e| format!("cannot grant asset access to data folder: {e}"))?;
    *state.db.lock().map_err(|e| e.to_string())? = Some(conn);
    *state.data_root.lock().map_err(|e| e.to_string())? = Some(root.clone());
    Ok(root.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn get_data_root(state: State<AppState>) -> Result<String, String> {
    Ok(data_root(&state)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn create_book(state: State<AppState>, title: String, author: String) -> Result<i64, String> {
    with_db(&state, |c| db::create_book(c, &title, &author, None))
}

#[tauri::command]
pub fn list_books(state: State<AppState>) -> Result<Vec<Book>, String> {
    with_db(&state, |c| db::list_books(c))
}

#[tauri::command]
pub fn delete_book(state: State<AppState>, id: i64) -> Result<(), String> {
    with_db(&state, |c| db::delete_book(c, id)).map(|_| ())
}

#[tauri::command]
pub fn add_chapter(state: State<AppState>, book_id: i64, title: String) -> Result<i64, String> {
    with_db(&state, |c| {
        let idx: i64 = c.query_row(
            "SELECT COALESCE(MAX(idx) + 1, 0) FROM chapters WHERE book_id = ?1",
            rusqlite::params![book_id],
            |r| r.get(0),
        )?;
        db::add_chapter(c, book_id, idx, &title)
    })
}

#[tauri::command]
pub fn list_chapters(state: State<AppState>, book_id: i64) -> Result<Vec<Chapter>, String> {
    with_db(&state, |c| db::list_chapters(c, book_id))
}

#[tauri::command]
pub fn create_character(
    state: State<AppState>,
    book_id: i64,
    character: Character,
) -> Result<i64, String> {
    if character.name.trim().is_empty() {
        return Err("Character name cannot be empty.".to_string());
    }
    with_db(&state, |c| db::create_character(c, book_id, &character))
}

#[tauri::command]
pub fn list_characters(state: State<AppState>, book_id: i64) -> Result<Vec<Character>, String> {
    with_db(&state, |c| db::list_characters(c, book_id))
}

#[tauri::command]
pub fn update_character(state: State<AppState>, character: Character) -> Result<(), String> {
    if character.name.trim().is_empty() {
        return Err("Character name cannot be empty.".to_string());
    }
    with_db(&state, |c| db::update_character(c, &character))
}

#[tauri::command]
pub fn delete_character(state: State<AppState>, id: i64) -> Result<(), String> {
    with_db(&state, |c| db::delete_character(c, id)).map(|_| ())
}

#[tauri::command]
pub fn set_character_portrait(
    state: State<AppState>,
    character_id: i64,
    src_path: String,
) -> Result<String, String> {
    let root = data_root(&state)?;
    let src = PathBuf::from(&src_path);
    if !src.is_file() {
        return Err(format!("Portrait file not found: {}", src.display()));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Portrait file has no extension.".to_string())?;
    if !["png", "jpg", "jpeg", "webp", "gif", "svg"].contains(&ext.as_str()) {
        return Err(format!("Unsupported portrait image type: {ext}"));
    }
    // "char-" prefix keeps portraits from colliding with book/chapter cover ids.
    let dest = root
        .join("portraits")
        .join(format!("char-{character_id}.{ext}"));
    std::fs::copy(&src, &dest).map_err(|e| format!("cannot copy portrait: {e}"))?;
    let path_str = dest.to_string_lossy().into_owned();
    with_db(&state, |c| {
        db::update_character_portrait(c, character_id, &path_str)
    })?;
    Ok(path_str)
}

#[tauri::command]
pub fn update_book_title(state: State<AppState>, id: i64, title: String) -> Result<(), String> {
    with_db(&state, |c| db::update_book_title(c, id, &title)).map(|_| ())
}

#[tauri::command]
pub fn update_book_description(
    state: State<AppState>,
    id: i64,
    description: String,
) -> Result<(), String> {
    with_db(&state, |c| db::update_book_description(c, id, &description)).map(|_| ())
}

#[tauri::command]
pub fn update_chapter_title(state: State<AppState>, id: i64, title: String) -> Result<(), String> {
    with_db(&state, |c| db::update_chapter_title(c, id, &title)).map(|_| ())
}

#[tauri::command]
pub fn delete_chapter(state: State<AppState>, id: i64) -> Result<(), String> {
    with_db(&state, |c| db::delete_chapter(c, id)).map(|_| ())
}

#[tauri::command]
pub fn add_page(
    state: State<AppState>,
    chapter_id: i64,
    title: String,
    text: String,
) -> Result<i64, String> {
    with_db(&state, |c| {
        let idx: i64 = c.query_row(
            "SELECT COALESCE(MAX(idx) + 1, 0) FROM pages WHERE chapter_id = ?1",
            rusqlite::params![chapter_id],
            |r| r.get(0),
        )?;
        db::add_page(c, chapter_id, idx, &title, &text)
    })
}

#[tauri::command]
pub fn list_pages(state: State<AppState>, chapter_id: i64) -> Result<Vec<Page>, String> {
    with_db(&state, |c| db::list_pages(c, chapter_id))
}

#[tauri::command]
pub fn update_page_text(state: State<AppState>, id: i64, text: String) -> Result<(), String> {
    with_db(&state, |c| db::update_page_text(c, id, &text)).map(|_| ())
}

#[tauri::command]
pub fn update_page_title(state: State<AppState>, id: i64, title: String) -> Result<(), String> {
    with_db(&state, |c| db::update_page_title(c, id, &title)).map(|_| ())
}

#[tauri::command]
pub fn delete_page(state: State<AppState>, id: i64) -> Result<(), String> {
    with_db(&state, |c| db::delete_page(c, id)).map(|_| ())
}

#[tauri::command]
pub fn get_words(state: State<AppState>, page_id: i64) -> Result<Vec<crate::models::Word>, String> {
    with_db(&state, |c| db::get_words(c, page_id))
}

#[tauri::command]
pub fn save_progress(
    state: State<AppState>,
    chapter_id: i64,
    page_id: i64,
    position: f64,
) -> Result<(), String> {
    with_db(&state, |c| db::save_progress(c, chapter_id, page_id, position)).map(|_| ())
}

#[tauri::command]
pub fn get_progress(state: State<AppState>, chapter_id: i64) -> Result<Option<Progress>, String> {
    with_db(&state, |c| db::get_progress(c, chapter_id))
}

#[tauri::command]
pub fn search_pages(state: State<AppState>, query: String) -> Result<Vec<SearchHit>, String> {
    with_db(&state, |c| db::search_pages(c, &query))
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Result<Vec<(String, String)>, String> {
    with_db(&state, |c| db::get_settings(c))
}

#[tauri::command]
pub fn set_setting(state: State<AppState>, key: String, value: String) -> Result<(), String> {
    with_db(&state, |c| db::set_setting(c, &key, &value)).map(|_| ())
}

#[tauri::command]
pub fn save_page_audio_impl(
    state: &AppState,
    book_id: i64,
    page_id: i64,
    bytes_base64: String,
) -> Result<String, String> {
    let root = data_root(&state)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|e| format!("invalid base64 audio payload: {e}"))?;
    if bytes.is_empty() {
        return Err("Audio payload is empty.".into());
    }
    let dir = root.join("audio").join(book_id.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create audio folder: {e}"))?;
    // Unique filename per generation: overwriting the same WAV while the WebView
    // <audio> element still holds it open fails (Windows file lock) and leaves
    // stale/corrupt audio behind. A new path forces the element to reload.
    let old_path: Option<String> = with_db(state, |c| {
        c.query_row("SELECT audio_path FROM pages WHERE id = ?1", [page_id], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()
        .map(|o| o.flatten())
    })?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dest = dir.join(format!("{page_id}-{stamp}.wav"));
    std::fs::write(&dest, &bytes).map_err(|e| format!("cannot write audio file: {e}"))?;
    if let Some(old) = old_path.filter(|p| !p.is_empty()) {
        let _ = std::fs::remove_file(old); // best-effort cleanup; lock-safe to skip
    }
    let path_str = dest.to_string_lossy().into_owned();
    with_db(state, |c| {
        c.execute(
            "UPDATE pages SET audio_path = ?1, status = 'ready' WHERE id = ?2",
            rusqlite::params![path_str, page_id],
        )
    })?;
    Ok(path_str)
}

#[tauri::command]
pub fn reset_page_audio(state: State<AppState>, id: i64) -> Result<(), String> {
    let (old_path,) = with_db(&state, |c| db::reset_page_audio(c, id))?;
    if !old_path.is_empty() {
        // Best-effort: the WebView may still hold the file open; orphan is harmless.
        let _ = std::fs::remove_file(old_path);
    }
    Ok(())
}

#[tauri::command]
pub fn save_page_audio(
    state: State<AppState>,
    book_id: i64,
    page_id: i64,
    bytes_base64: String,
) -> Result<String, String> {
    save_page_audio_impl(&state, book_id, page_id, bytes_base64)
}

/// Set one descriptive prompt field (entity_kind: book|chapter|page|character).
#[tauri::command]
pub fn set_prompt(
    state: State<AppState>,
    app: AppHandle,
    entity_kind: String,
    entity_id: i64,
    field: String,
    value: String,
) -> Result<(), String> {
    with_db(&state, |c| {
        db::set_prompt(c, &entity_kind, entity_id, &field, &value)
    })?;
    let _ = app.emit("hale-library-changed", ());
    Ok(())
}

/// Read all prompt fields of one entity as a map.
#[tauri::command]
pub fn get_prompts(
    state: State<AppState>,
    entity_kind: String,
    entity_id: i64,
) -> Result<std::collections::HashMap<String, String>, String> {
    with_db(&state, |c| {
        db::get_prompts(c, &entity_kind, entity_id)
            .map(|rows| rows.into_iter().collect())
    })
}

#[tauri::command]
pub fn set_cover(state: State<AppState>, book_id: i64, src_path: String) -> Result<String, String> {
    let root = data_root(&state)?;
    let src = PathBuf::from(&src_path);
    if !src.is_file() {
        return Err(format!("Cover file not found: {}", src.display()));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Cover file has no extension.".to_string())?;
    if !["png", "jpg", "jpeg", "webp", "gif", "svg"].contains(&ext.as_str()) {
        return Err(format!("Unsupported cover image type: {ext}"));
    }
    let dest = root.join("covers").join(format!("{book_id}.{ext}"));
    std::fs::copy(&src, &dest).map_err(|e| format!("cannot copy cover: {e}"))?;
    let path_str = dest.to_string_lossy().into_owned();
    with_db(&state, |c| {
        c.execute(
            "UPDATE books SET cover_path = ?1 WHERE id = ?2",
            rusqlite::params![path_str, book_id],
        )
    })?;
    Ok(path_str)
}

#[tauri::command]
pub fn set_chapter_cover(
    state: State<AppState>,
    chapter_id: i64,
    src_path: String,
) -> Result<String, String> {
    let root = data_root(&state)?;
    let src = PathBuf::from(&src_path);
    if !src.is_file() {
        return Err(format!("Cover file not found: {}", src.display()));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Cover file has no extension.".to_string())?;
    if !["png", "jpg", "jpeg", "webp", "gif", "svg"].contains(&ext.as_str()) {
        return Err(format!("Unsupported cover image type: {ext}"));
    }
    // "ch-" prefix keeps chapter covers from colliding with book cover ids.
    let dest = root.join("covers").join(format!("ch-{chapter_id}.{ext}"));
    std::fs::copy(&src, &dest).map_err(|e| format!("cannot copy cover: {e}"))?;
    let path_str = dest.to_string_lossy().into_owned();
    with_db(&state, |c| db::update_chapter_cover(c, chapter_id, &path_str))?;
    Ok(path_str)
}

#[tauri::command]
pub fn tts_status(state: State<AppState>) -> Result<serde_json::Value, String> {
    let root = data_root(&state)?;
    Ok(json!({
        "ready": crate::tts::engine_ready(&root),
        "provisioning": !crate::tts::provisioning_done(),
        "server_up": crate::tts::server_up(),
        "url": format!("http://127.0.0.1:{}/tts", crate::tts::TTS_PORT),
    }))
}

#[tauri::command]
pub fn tts_provision(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let root = data_root(&state)?;
    crate::tts::provision(app, root);
    Ok(())
}

/// Synthesize `text` via the engine server; returns wav base64 + real word timings.
/// The caller (frontend) persists audio + words through the usual save commands.
#[tauri::command]
pub async fn tts_generate(
    state: State<'_, AppState>,
    text: String,
    voice: String,
    speed: f64,
) -> Result<serde_json::Value, String> {
    let root = data_root(&state)?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::tts::generate_blocking(&root, &text, &voice, speed)
    })
    .await
    .map_err(|e| format!("tts join: {e}"))??;
    Ok(json!({
        "wav_b64": result.wav_b64,
        "sample_rate": result.sample_rate,
        "duration": result.duration,
        "words": result.words,
        "sentences": result.sentences,
    }))
}

/// Persist the engine narration for a page in one shot: word timings + sentence
/// units into their tables (replaces the settings-cache workaround entirely).
#[tauri::command]
pub fn save_narration(
    state: State<AppState>,
    page_id: i64,
    words: Vec<(String, f64, f64, i64, i64)>,
    sentences: Vec<(f64, f64, i64, i64)>,
) -> Result<(), String> {
    let guard = state.db.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or_else(|| DATA_ROOT_ERR.to_string())?;
    db::save_narration(conn, page_id, &words, &sentences).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
pub struct SentenceUnitOut {
    pub idx: i64,
    pub start: f64,
    pub end: f64,
    pub char_start: i64,
    pub char_end: i64,
}

#[tauri::command]
pub fn get_sentences(state: State<AppState>, page_id: i64) -> Result<Vec<SentenceUnitOut>, String> {
    with_db(&state, |c| db::get_sentences(c, page_id)).map(|rows| {
        rows.into_iter()
            .map(|r| SentenceUnitOut {
                idx: r.idx,
                start: r.start,
                end: r.end,
                char_start: r.char_start,
                char_end: r.char_end,
            })
            .collect()
    })
}

/// Info for the Settings "MCP Server" card: where the sidecar binary is, the
/// data paths it serves, and a ready-to-paste Hermes config.
#[tauri::command]
pub fn mcp_info(state: State<AppState>) -> Result<serde_json::Value, String> {
    let root = data_root(&state)?;
    Ok(json!({
        "running": crate::mcp::running(),
        "port": crate::mcp::port(),
        "url": format!("http://127.0.0.1:{}/mcp", crate::mcp::port()),
        "db_path": root.join("hale-story.db").to_string_lossy(),
        "data_root": root.to_string_lossy(),
    }))
}

#[tauri::command]
pub fn mcp_start(app: AppHandle, state: State<AppState>, port: u16) -> Result<(), String> {
    let root = data_root(&state)?;
    crate::mcp::start(port, &root.to_string_lossy(), app)
}

#[tauri::command]
pub fn mcp_stop() -> Result<(), String> {
    crate::mcp::stop();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "hst_cmd_test_{}_{}_{}",
            std::process::id(),
            name,
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos()
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn pointer_roundtrip() {
        let cfg = temp_dir("pointer_cfg");
        let root = temp_dir("pointer_root");
        assert!(read_pointer(&cfg).is_none());
        write_pointer(&cfg, &root).unwrap();
        let read = read_pointer(&cfg).expect("pointer should exist");
        assert_eq!(read, root);
        // Relative paths are rejected as unsafe.
        std::fs::write(pointer_file(&cfg), r#"{"data_root":"rel/path"}"#).unwrap();
        assert!(read_pointer(&cfg).is_none());
    }

    #[test]
    fn init_core_creates_layout_pointer_and_db() {
        let root = temp_dir("init_root");
        let cfg = temp_dir("init_cfg");
        init_core(&root, &cfg).unwrap();
        for sub in ["audio", "covers", "engine"] {
            assert!(root.join(sub).is_dir(), "missing {sub}");
        }
        assert!(root.join("hale-story.db").is_file());
        assert_eq!(read_pointer(&cfg).unwrap(), root);
        // init_core is idempotent (second run keeps working, CREATE TABLE IF NOT EXISTS).
        init_core(&root, &cfg).unwrap();
    }

    #[test]
    fn save_page_audio_writes_file_and_marks_ready() {
        let root = temp_dir("audio_root");
        let cfg = temp_dir("audio_cfg");
        let conn = init_core(&root, &cfg).unwrap();
        let book = db::create_book(&conn, "B", "", None).unwrap();
        let ch = db::add_chapter(&conn, book, 0, "C").unwrap();
        let page = db::add_page(&conn, ch, 0, "Page", "text").unwrap();

        // Minimal silent WAV frame (header + 8 zero bytes), base64-encoded.
        let mut wav = vec![0u8; 44 + 8];
        wav[..4].copy_from_slice(b"RIFF");
        wav[8..12].copy_from_slice(b"WAVE");
        let b64 = STANDARD.encode(&wav);

        let state = AppState {
            db: Mutex::new(Some(conn)),
            data_root: Mutex::new(Some(root.clone())),
        };
        let out = save_page_audio_impl(&state, book, page, b64.clone()).unwrap();
        assert!(out.starts_with(root.join("audio").join(book.to_string()).to_str().unwrap()));
        assert!(PathBuf::from(&out).is_file());
        // Regenerating writes a NEW file (no overwrite lock) and removes the old one.
        let out2 = save_page_audio_impl(&state, book, page, b64).unwrap();
        assert_ne!(out, out2);
        assert!(PathBuf::from(&out2).is_file());
        assert!(!PathBuf::from(&out).is_file());
        let pages = db::list_pages(state.db.lock().unwrap().as_ref().unwrap(), ch).unwrap();
        assert_eq!(pages[0].status, "ready");
        assert_eq!(pages[0].audio_path.as_deref(), Some(out2.as_str()));
    }

    #[test]
    fn reset_page_audio_clears_narration() {
        let root = temp_dir("reset_root");
        let cfg = temp_dir("reset_cfg");
        let conn = init_core(&root, &cfg).unwrap();
        let book = db::create_book(&conn, "B", "", None).unwrap();
        let ch = db::add_chapter(&conn, book, 0, "C").unwrap();
        let page = db::add_page(&conn, ch, 0, "Page", "text").unwrap();

        let mut wav = vec![0u8; 44 + 8];
        wav[..4].copy_from_slice(b"RIFF");
        wav[8..12].copy_from_slice(b"WAVE");
        let b64 = STANDARD.encode(&wav);

        let state = AppState {
            db: Mutex::new(Some(conn)),
            data_root: Mutex::new(Some(root.clone())),
        };
        let out = save_page_audio_impl(&state, book, page, b64).unwrap();
        assert!(PathBuf::from(&out).is_file());

        let guard = state.db.lock().unwrap();
        let c = guard.as_ref().unwrap();
        c.execute(
            "INSERT INTO words (page_id, idx, text, start, end, char_start, char_end) VALUES (?1, 0, 'x', 0, 0, 0, 0)",
            [page],
        )
        .unwrap();
        db::set_setting(c, &format!("words:{page}"), "[]").unwrap();

        db::reset_page_audio(c, page).unwrap();
        let pages = db::list_pages(c, ch).unwrap();
        assert_eq!(pages[0].status, "draft");
        assert_eq!(pages[0].audio_path, None);
        assert_eq!(pages[0].duration, 0.0);
        assert_eq!(db::get_words(c, page).unwrap().len(), 0);
    }

    #[test]
    fn engine_ready_checks_python() {
        let root = temp_dir("tts_engine_root");
        assert!(!crate::tts::engine_ready(&root));
        let engine = root.join("engine").join("tts");
        std::fs::create_dir_all(&engine).unwrap();
        std::fs::write(engine.join("python.exe"), b"stub").unwrap();
        assert!(crate::tts::engine_ready(&root));
    }

    #[test]
    fn save_narration_roundtrip_replaces_rows() {
        let root = temp_dir("narr_root");
        let cfg = temp_dir("narr_cfg");
        let conn = init_core(&root, &cfg).unwrap();
        let book = db::create_book(&conn, "B", "", None).unwrap();
        let ch = db::add_chapter(&conn, book, 0, "C").unwrap();
        let page = db::add_page(&conn, ch, 0, "Page", "Hello there. Nice day.").unwrap();

        let words = vec![
            ("Hello".into(), 0.1, 0.3, 0, 5),
            ("there.".into(), 0.3, 0.6, 6, 12),
            ("Nice".into(), 0.8, 1.0, 13, 17),
            ("day.".into(), 1.0, 1.2, 18, 22),
        ];
        let sentences = vec![(0.1, 0.6, 0, 12), (0.8, 1.2, 13, 22)];
        db::save_narration(&conn, page, &words, &sentences).unwrap();

        let got_words = db::get_words(&conn, page).unwrap();
        assert_eq!(got_words.len(), 4);
        assert_eq!(got_words[1].text, "there.");
        let got_sentences = db::get_sentences(&conn, page).unwrap();
        assert_eq!(got_sentences.len(), 2);
        assert_eq!(got_sentences[0].char_start, 0);
        assert_eq!(got_sentences[1].char_end, 22);

        // Regeneration replaces rows (no duplicates).
        db::save_narration(&conn, page, &[("One".into(), 0.0, 0.5, 0, 3)], &[(0.0, 0.5, 0, 3)]).unwrap();
        assert_eq!(db::get_words(&conn, page).unwrap().len(), 1);
        assert_eq!(db::get_sentences(&conn, page).unwrap().len(), 1);

        // Clearing the page wipes narration.
        db::reset_page_audio(&conn, page).unwrap();
        assert!(db::get_words(&conn, page).unwrap().is_empty());
        assert!(db::get_sentences(&conn, page).unwrap().is_empty());
    }
}
