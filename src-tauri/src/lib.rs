mod commands;
mod db;
mod export;
mod mcp;
mod models;
mod models_manager;
mod tts;

use std::sync::Mutex;

use tauri::Manager;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // Window title always reflects the built version (single source: tauri.conf.json).
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_title(format!("Hale Story Teller v{}", app.package_info().version).as_str());
            }
            app.manage(AppState {
                db: Mutex::new(None),
                data_root: Mutex::new(None),
                engine_root: Mutex::new(None),
            });
            // Restore the user-defined ENGINE root + active LIBRARY from the
            // hale config (migrating a legacy data_root.json pointer once).
            let config_dir = match app.path().app_config_dir() {
                Ok(d) => d,
                Err(_) => return Ok(()),
            };
            let cfg = commands::load_hale_config(&config_dir);
            if let Some(engine) = cfg.engine_root.as_ref().and_then(|p| {
                let p = std::path::PathBuf::from(p);
                p.is_absolute().then_some(p)
            }) {
                if let Ok(mut guard) = app.state::<AppState>().engine_root.lock() {
                    *guard = Some(engine);
                }
            }
            if let Some(active) = cfg
                .active_library_id
                .as_ref()
                .and_then(|id| cfg.libraries.iter().find(|l| &l.id == id))
                .map(|l| l.path.clone())
            {
                let root = std::path::PathBuf::from(&active);
                if let Err(e) = restore_data_root(app, &root) {
                    eprintln!("data root restore skipped: {e}");
                }
            } else if let Some(legacy) = commands::read_pointer(&config_dir) {
                // Fresh hale.json without an active library but with a legacy
                // pointer: load it so the app still boots into the old folder.
                if let Err(e) = restore_data_root(app, &legacy) {
                    eprintln!("legacy data root restore skipped: {e}");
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
            commands::complete_setup,
            commands::get_app_config,
            commands::set_engine_root,
            commands::add_library,
            commands::switch_library,
            commands::remove_library,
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
            commands::set_prompt,
            commands::get_prompts,
            export::export_page_zip,
            export::export_chapter_zip,
            export::export_book_zip,
            commands::export_book,
            commands::voice_guide,
            commands::skills_all,
            commands::voice_catalog,
            commands::purge_orphans,
            models_manager::model_cards_list,
            models_manager::model_install,
            models_manager::model_delete,
            models_manager::model_reinstall,
            commands::update_page_title,
            commands::delete_page,
            commands::get_words,
            commands::save_page_audio,
            commands::save_narration,
            commands::get_sentences,
            commands::set_cover,
            commands::tts_status,
            commands::tts_provision,
            commands::tts_generate,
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


#[cfg(test)]
mod protocol_tests {
    // percent_decode + safe_engine_rel + mime_for were removed with the hale-engine
    // protocol (the webview no longer loads engine files; inference is native now).
}
