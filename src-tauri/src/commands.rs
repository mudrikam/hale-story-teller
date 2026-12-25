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

const ENGINE_MODEL_ID_DIR: &str = "hexgrad/Kokoro-82M";
/// Official ONNX export of Kokoro v1.0 (fp32) - the source the wizard model URL points to.
/// hexgrad/Kokoro-82M hosts only .pth weights; the ONNX lives in the onnx-community export.
const ENGINE_MODEL_URL_DEFAULT: &str =
    "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx";
/// Small config/tokenizer files required by transformers.js next to the model.
const ENGINE_SMALL_FILES: [(&str, &str); 3] = [
    (
        "config.json",
        "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/config.json",
    ),
    (
        "tokenizer.json",
        "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/tokenizer.json",
    ),
    (
        "tokenizer_config.json",
        "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/tokenizer_config.json",
    ),
];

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

fn with_db<T>(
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

fn engine_dir(state: &AppState) -> Result<PathBuf, String> {
    Ok(data_root(&state)?.join("engine"))
}

fn layout_dir(state: &AppState) -> Result<PathBuf, String> {
    Ok(engine_dir(state)?.join(ENGINE_MODEL_ID_DIR))
}

#[tauri::command]
pub fn model_exists_impl(state: &AppState) -> Result<bool, String> {
    let layout = layout_dir(state)?;
    Ok(layout.join("onnx/model.onnx").is_file()
        && layout.join("config.json").is_file()
        && layout.join("tokenizer.json").is_file())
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

#[tauri::command]
pub fn model_exists(state: State<AppState>) -> Result<bool, String> {
    model_exists_impl(&state)
}

/// Streaming download with progress callbacks. Writes to <dest>.part, renames on success.
fn stream_download(
    mut on_progress: impl FnMut(u64, Option<u64>),
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    let response = ureq::get(url)
        .call()
        .map_err(|e| format!("download failed ({url}): {e}"))?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(format!("download failed ({url}): HTTP {status}"));
    }
    let total: Option<u64> = response
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok());
    let mut reader = response.into_body().into_reader();

    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create target folder: {e}"))?;
    }
    let part = dest.with_extension("part");
    let mut file = std::fs::File::create(&part).map_err(|e| format!("cannot create temp file: {e}"))?;

    use std::io::Read;
    let mut buf = [0u8; 262_144];
    let mut downloaded: u64 = 0;
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        std::io::Write::write_all(&mut file, &buf[..n])
            .map_err(|e| format!("cannot write download: {e}"))?;
        downloaded += n as u64;
        on_progress(downloaded, total);
    }
    drop(file);
    if downloaded == 0 {
        let _ = std::fs::remove_file(&part);
        return Err(format!("download produced an empty file: {url}"));
    }
    if let Some(total) = total {
        if downloaded != total {
            let _ = std::fs::remove_file(&part);
            return Err(format!(
                "download incomplete: got {downloaded} of {total} bytes from {url}"
            ));
        }
    }
    if dest.exists() {
        std::fs::remove_file(dest).map_err(|e| format!("cannot replace old file: {e}"))?;
    }
    std::fs::rename(&part, dest).map_err(|e| format!("cannot finalize download: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn download_model(app: AppHandle, state: State<AppState>, url: String) -> Result<String, String> {
    let engine = engine_dir(&state)?;
    let contract_file = engine.join("kokoro-v1_0.onnx");
    let url = if url.trim().is_empty() { ENGINE_MODEL_URL_DEFAULT.to_string() } else { url };
    stream_download(
        |downloaded, total| {
            let _ = app.emit(
                "model-download",
                json!({ "name": "kokoro-v1_0.onnx", "downloaded": downloaded, "total": total }),
            );
        },
        &url,
        &contract_file,
    )?;

    // transformers.js layout the engine loads from: <engine>/<model_id>/onnx/model.onnx
    let layout = layout_dir(&state)?;
    let layout_model = layout.join("onnx/model.onnx");
    std::fs::create_dir_all(layout_model.parent().unwrap())
        .map_err(|e| format!("cannot create engine layout: {e}"))?;
    std::fs::copy(&contract_file, &layout_model)
        .map_err(|e| format!("cannot copy model into engine layout: {e}"))?;

    for (name, file_url) in ENGINE_SMALL_FILES {
        let dest = layout.join(name);
        stream_download(|_, _| {}, file_url, &dest)?;
    }
    Ok(contract_file.to_string_lossy().into_owned())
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
    fn model_exists_tracks_layout_files() {
        let root = temp_dir("model_root");
        let cfg = temp_dir("model_cfg");
        let conn = init_core(&root, &cfg).unwrap();
        let state = AppState {
            db: Mutex::new(Some(conn)),
            data_root: Mutex::new(Some(root.clone())),
        };
        assert!(!model_exists_impl(&state).unwrap());
        let layout = root.join("engine").join(ENGINE_MODEL_ID_DIR);
        std::fs::create_dir_all(layout.join("onnx")).unwrap();
        for f in ["config.json", "tokenizer.json"] {
            std::fs::write(layout.join(f), b"{}").unwrap();
        }
        std::fs::write(layout.join("onnx/model.onnx"), b"onnx").unwrap();
        assert!(model_exists_impl(&state).unwrap());
    }

    #[test]
    #[ignore = "hits the network; run with: cargo test -- --ignored"]
    fn stream_download_live_fetches_small_file() {
        let root = temp_dir("live_dl");
        let dest = root.join("config.json");
        let mut last = (0u64, None::<u64>);
        stream_download(
            |d, t| last = (d, t),
            ENGINE_SMALL_FILES[0].1,
            &dest,
        )
        .unwrap();
        assert!(dest.is_file());
        assert!(std::fs::metadata(&dest).unwrap().len() > 40);
        assert!(last.0 > 40);
        assert_eq!(last.0, last.1.unwrap_or(last.0));
        // Valid JSON.
        let text = std::fs::read_to_string(&dest).unwrap();
        assert!(text.trim_start().starts_with('{'));
    }
}
