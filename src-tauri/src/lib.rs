mod commands;
mod db;
mod mcp;
mod models;

use std::sync::Mutex;

use tauri::Manager;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Serves <data_root>/engine to the WebView. Browser fetch() cannot read local
        // paths like Z:/..., so transformers.js loads model/tokenizer files over
        // http://hale-engine.localhost/... (Windows scheme form) - fully local, no HF.
        .register_asynchronous_uri_scheme_protocol("hale-engine", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                responder.respond(serve_engine_file(&app, &request));
            });
        })
        .setup(|app| {
            app.manage(AppState {
                db: Mutex::new(None),
                data_root: Mutex::new(None),
            });
            // Restore a previously configured data root; otherwise the wizard runs.
            if let Ok(config_dir) = app.path().app_config_dir() {
                if let Some(root) = commands::read_pointer(&config_dir) {
                    if let Err(e) = restore_data_root(app, &root) {
                        eprintln!("data root restore skipped: {e}");
                    }
                }
            }
            // Auto-start the embedded MCP server when the user enabled it.
            {
                let state = app.state::<AppState>();
                let root = match commands::data_root(&state) {
                    Ok(r) => r,
                    Err(_) => return Ok(()),
                };
                if root.is_dir() {
                    let conn = match db::open_db(&root.join("hale-story.db")) {
                        Ok(c) => c,
                        Err(_) => return Ok(()),
                    };
                    let enabled: String = conn
                        .query_row(
                            "SELECT value FROM settings WHERE key = 'mcp_enabled'",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap_or_default();
                    if enabled == "1" {
                        let port: String = conn
                            .query_row(
                                "SELECT value FROM settings WHERE key = 'mcp_port'",
                                [],
                                |r| r.get(0),
                            )
                            .unwrap_or_else(|_| "8765".into());
                        if let Ok(port) = port.parse::<u16>() {
                            if let Err(e) = mcp::start(port, &root.to_string_lossy(), app.handle().clone()) {
                                eprintln!("mcp autostart skipped: {e}");
                            }
                        }
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::init_data_root,
            commands::get_data_root,
            commands::create_book,
            commands::list_books,
            commands::delete_book,
            commands::add_chapter,
            commands::list_chapters,
            commands::set_chapter_cover,
            commands::create_character,
            commands::list_characters,
            commands::update_character,
            commands::delete_character,
            commands::set_character_portrait,
            commands::mcp_info,
            commands::mcp_start,
            commands::mcp_stop,
            commands::update_book_title,
            commands::update_book_description,
            commands::update_chapter_title,
            commands::delete_chapter,
            commands::add_page,
            commands::list_pages,
            commands::update_page_text,
            commands::reset_page_audio,
            commands::update_page_title,
            commands::delete_page,
            commands::get_words,
            commands::save_page_audio,
            commands::set_cover,
            commands::download_model,
            commands::model_exists,
            commands::search_pages,
            commands::save_progress,
            commands::get_progress,
            commands::get_settings,
            commands::set_setting,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Opens the DB from a stored pointer and wires state + asset scope.
fn restore_data_root(app: &tauri::App, root: &std::path::Path) -> Result<(), String> {
    let conn = db::open_db(&root.join("hale-story.db"))
        .map_err(|e| format!("cannot open database at {}: {e}", root.display()))?;
    app.asset_protocol_scope()
        .allow_directory(root, true)
        .map_err(|e| format!("cannot grant asset access: {e}"))?;
    let state = app.state::<AppState>();
    *state.db.lock().map_err(|e| e.to_string())? = Some(conn);
    *state.data_root.lock().map_err(|e| e.to_string())? = Some(root.to_path_buf());
    Ok(())
}

/// Validates and decodes the engine-relative path from a hale-engine request.
/// Rejects empty paths and anything escaping the engine folder.
fn safe_engine_rel(raw: &str) -> Option<std::path::PathBuf> {
    let rel = percent_decode(raw);
    if rel.is_empty() {
        return None;
    }
    let path = std::path::Path::new(&rel);
    if path.components().any(|c| {
        matches!(
            c,
            std::path::Component::ParentDir
                | std::path::Component::RootDir
                | std::path::Component::Prefix(_)
        )
    }) {
        return None;
    }
    Some(path.to_path_buf())
}

fn serve_engine_file(
    app: &tauri::AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let fail = |code: u16, msg: &str| {
        tauri::http::Response::builder()
            .status(code)
            .header("Access-Control-Allow-Origin", "*")
            .body(msg.as_bytes().to_vec())
            .expect("static response body")
    };
    let state = app.state::<AppState>();
    let root = match state.data_root.lock() {
        Ok(guard) => match guard.clone() {
            Some(root) => root,
            None => return fail(503, "Data folder is not configured."),
        },
        Err(_) => return fail(500, "Internal state error."),
    };
    let Some(rel_path) = safe_engine_rel(request.uri().path().trim_start_matches('/')) else {
        return fail(400, "Invalid engine file path.");
    };
    let full = root.join("engine").join(&rel_path);
    match std::fs::read(&full) {
        Ok(bytes) => tauri::http::Response::builder()
            .status(200)
            .header("Access-Control-Allow-Origin", "*")
            .header("Content-Type", mime_for(&full))
            .body(bytes)
            .expect("valid response body"),
        Err(_) => fail(
            404,
            &format!(
                "Engine file not found: {} (engine folder: {})",
                rel_path.display(),
                root.join("engine").display()
            ),
        ),
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("json") => "application/json",
        Some("txt") => "text/plain",
        // ES modules require a JavaScript MIME type or dynamic import() is blocked.
        Some("mjs") | Some("js") => "text/javascript",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;

    #[test]
    fn percent_decode_roundtrip() {
        assert_eq!(
            percent_decode("hexgrad/Kokoro-82M/tokenizer.json"),
            "hexgrad/Kokoro-82M/tokenizer.json"
        );
        assert_eq!(percent_decode("a%20b"), "a b");
        assert_eq!(percent_decode("bad%2"), "bad%2"); // truncated escape stays literal
        assert_eq!(percent_decode("%zz"), "%zz"); // invalid hex stays literal
    }

    #[test]
    fn engine_rel_rejects_traversal_and_empty() {
        assert!(safe_engine_rel("hexgrad/Kokoro-82M/onnx/model.onnx").is_some());
        assert!(safe_engine_rel("").is_none());
        assert!(safe_engine_rel("../secret.txt").is_none());
        assert!(safe_engine_rel("a/../../b").is_none());
        assert!(safe_engine_rel("/abs").is_none());
    }

    #[test]
    fn mime_matches_known_extensions() {
        assert_eq!(mime_for(std::path::Path::new("x/tokenizer.json")), "application/json");
        assert_eq!(mime_for(std::path::Path::new("x/notes.txt")), "text/plain");
        assert_eq!(mime_for(std::path::Path::new("x/model.onnx")), "application/octet-stream");
    }
}
