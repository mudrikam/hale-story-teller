// Model manager: declarative install spec + one step interpreter.
// A card's install_spec is a JSON array of steps; every step is either already
// satisfied (skipped on reinstall) or executed with live progress events.
// Nothing here duplicates tts.rs - the step runners call the proven helpers.
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::commands::{engine_root, AppState};
use crate::tts;

const CATALOG_JSON: &str = include_str!("../catalog/model-catalog.json");

static INSTALLING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Serialize, Clone)]
struct ModelStatus {
    slug: String,
    stage: String,
    detail: String,
    pct: u8,
}

fn emit(app: &AppHandle, slug: &str, stage: &str, detail: &str, pct: u8) {
    let _ = app.emit(
        "hale-model-status",
        ModelStatus {
            slug: slug.to_string(),
            stage: stage.to_string(),
            detail: detail.to_string(),
            pct,
        },
    );
}

#[derive(Serialize, Clone)]
pub struct CardRow {
    pub slug: String,
    pub title: String,
    pub subtitle: String,
    pub kind: String,
    pub version: String,
    pub size_estimate: String,
    pub disk_estimate: String,
    pub license: String,
    pub vram_note: String,
    pub source_url: String,
    pub icon_url: String,
    pub runtime_slug: Option<String>,
    pub disk_paths: Vec<String>,
    pub install_spec: Value,
    pub uninstall_spec: Value,
    // state
    pub status: String,
    pub installed_version: String,
    pub size_bytes: i64,
    pub error: String,
}

pub fn catalog() -> Value {
    serde_json::from_str(CATALOG_JSON)
        .unwrap_or(serde_json::json!({ "catalog_version": "0", "cards": [] }))
}

pub fn sync_catalog(conn: &Connection) {
    if let Ok(c) = serde_json::from_str(CATALOG_JSON) {
        if let Err(e) = crate::db::sync_model_catalog(conn, &c) {
            eprintln!("model catalog sync failed: {e}");
        }
    }
}

fn card_from_row(r: &rusqlite::Row) -> rusqlite::Result<CardRow> {
    // LEFT JOIN model_state: a fresh library has no state row yet - all these may be NULL.
    let status: Option<String> = r.get(15)?;
    let installed_version: Option<String> = r.get(16)?;
    let size_bytes: Option<i64> = r.get(17)?;
    let error: Option<String> = r.get(18)?;
    Ok(CardRow {
        slug: r.get(0)?,
        title: r.get(1)?,
        subtitle: r.get(2)?,
        kind: r.get(3)?,
        version: r.get(4)?,
        size_estimate: r.get(5)?,
        disk_estimate: r.get(6)?,
        license: r.get(7)?,
        vram_note: r.get(8)?,
        source_url: r.get(9)?,
        icon_url: r.get(10)?,
        runtime_slug: r.get(11)?,
        disk_paths: serde_json::from_str(&r.get::<_, String>(12)?).unwrap_or_default(),
        install_spec: serde_json::from_str(&r.get::<_, String>(13)?).unwrap_or_default(),
        uninstall_spec: serde_json::from_str(&r.get::<_, String>(14)?).unwrap_or_default(),
        status: status.unwrap_or_else(|| "not_installed".to_string()),
        installed_version: installed_version.unwrap_or_default(),
        size_bytes: size_bytes.unwrap_or(0),
        error: error.unwrap_or_default(),
    })
}

const CARD_COLS: &str = "c.slug, c.title, c.subtitle, c.kind, c.version, c.size_estimate, c.disk_estimate, \
    c.license, c.vram_note, c.source_url, c.icon_url, c.runtime_slug, c.disk_paths, c.install_spec, \
    c.uninstall_spec, s.status, s.installed_version, s.size_bytes, s.error";

/// List every enabled card joined with its install state. Fast: sizes come from
/// model_state (persisted), never from a synchronous disk walk.
pub fn list_cards(conn: &Connection, root: &Path) -> Result<Vec<CardRow>, String> {
    sync_state_from_disk(conn, root);
    // An "installing" row that survived an app restart is an interrupted install:
    // nothing runs in this session yet (INSTALLING starts false), so surface it
    // as an error with the repair path (Reinstall) instead of a hung progress bar.
    if !INSTALLING.load(std::sync::atomic::Ordering::SeqCst) {
        let _ = conn.execute(
            "UPDATE model_state SET status = 'error', \
                 error = 'Install was interrupted (app closed mid-install). Reinstall to repair.' \
             WHERE status = 'installing'",
            [],
        );
    }
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {CARD_COLS} FROM model_cards c \
             LEFT JOIN model_state s ON s.slug = c.slug WHERE c.enabled = 1 ORDER BY c.kind, c.slug"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], card_from_row)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Attribute downloaded bytes to the installing card (recorded in the DB - no scanning).
fn add_disk_bytes(conn: &Connection, slug: &str, bytes: u64) {
    if bytes == 0 {
        return;
    }
    let _ = conn.execute(
        "INSERT INTO model_state (slug, status, size_bytes) VALUES (?1, 'installing', ?2)
         ON CONFLICT(slug) DO UPDATE SET size_bytes = size_bytes + excluded.size_bytes",
        rusqlite::params![slug, bytes as i64],
    );
}

fn load_card(conn: &Connection, slug: &str) -> Result<CardRow, String> {
    conn.query_row(
        &format!(
            "SELECT {CARD_COLS} FROM model_cards c \
             LEFT JOIN model_state s ON s.slug = c.slug WHERE c.slug = ?1"
        ),
        [slug],
        card_from_row,
    )
    .map_err(|e| format!("unknown model card: {e}"))
}

fn read_steps(conn: &Connection, slug: &str) -> Vec<String> {
    conn.query_row(
        "SELECT steps_done FROM model_state WHERE slug = ?1",
        [slug],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
    .unwrap_or_default()
}

fn mark_step(conn: &Connection, slug: &str, step_id: &str) {
    let mut done = read_steps(conn, slug);
    if !done.iter().any(|s| s == step_id) {
        done.push(step_id.to_string());
    }
    let _ = conn.execute(
        "INSERT INTO model_state (slug, status, steps_done) VALUES (?1, 'installing', ?2)
         ON CONFLICT(slug) DO UPDATE SET steps_done = excluded.steps_done, status = 'installing'",
        rusqlite::params![slug, serde_json::to_string(&done).unwrap_or_default()],
    );
}

fn set_state(conn: &Connection, slug: &str, status: &str, version: &str, error: &str) {
    let _ = conn.execute(
        "INSERT INTO model_state (slug, status, installed_version, installed_at, error, steps_done)
         VALUES (?1, ?2, ?3, datetime('now'), ?4, '[]')
         ON CONFLICT(slug) DO UPDATE SET status = excluded.status, installed_version = excluded.installed_version,
             installed_at = excluded.installed_at, error = excluded.error",
        rusqlite::params![slug, status, version, error],
    );
}

/// True when a card's install is considered complete.
fn is_ready(conn: &Connection, slug: &str) -> bool {
    conn.query_row("SELECT status FROM model_state WHERE slug = ?1", [slug], |r| {
        r.get::<_, String>(0)
    })
    .map(|s| s == "ready")
    .unwrap_or(false)
}

/// Fill in state ONLY for cards never installed (no state row): a pre-manager
/// install is detected by its own artifact. Never overrides error/installing.
fn sync_state_from_disk(conn: &Connection, root: &Path) {
    let engine = tts::engine_dir(root);
    let checks: [(&str, bool); 2] = [
        ("python-torch-cuda", engine.join("python.exe").is_file()),
        ("kokoro-82m-tts", engine.join("server.py").is_file()),
    ];
    for (slug, present) in checks {
        if !present {
            continue;
        }
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM model_state WHERE slug = ?1",
                [slug],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if exists == 0 {
            let version: String = conn
                .query_row("SELECT version FROM model_cards WHERE slug = ?1", [slug], |r| {
                    r.get(0)
                })
                .unwrap_or_default();
            set_state(conn, slug, "ready", &version, "");
        }
    }
}

fn step_id(step: &Value) -> &str {
    step.get("id").and_then(|v| v.as_str()).unwrap_or("step")
}

/// Execute one install step; returns true when skipped (already satisfied).
fn run_step(
    app: &AppHandle,
    root: &Path,
    conn: &Connection,
    slug: &str,
    step: &Value,
    base_pct: f64,
    span_pct: f64,
) -> Result<bool, String> {
    let id = step_id(step);
    let kind = step.get("step").and_then(|v| v.as_str()).unwrap_or("");
    let stage = step.get("stage").and_then(|v| v.as_str()).unwrap_or(id);
    let pct = |p: u8| (base_pct as u8).saturating_add(((span_pct * p as f64) / 100.0) as u8);
    let engine = tts::engine_dir(root);

    match kind {
        "python_embed" => {
            if engine.join("python.exe").is_file() {
                mark_step(conn, slug, id);
                return Ok(true);
            }
            let url = step.get("url").and_then(|v| v.as_str()).unwrap_or_default();
            emit(app, slug, stage, "fetching embeddable python", pct(2));
            let zip_path = engine.join("python-embed.zip");
            std::fs::create_dir_all(&engine).map_err(|e| format!("mkdir engine: {e}"))?;
            let n = tts::download(app, stage, url, &zip_path)?;
            add_disk_bytes(conn, slug, n);
            tts::extract_zip(&zip_path, &engine)?;
            let _ = std::fs::remove_file(&zip_path);
            // Embeddable python ships with site-packages disabled - enable it.
            std::fs::write(engine.join("python312._pth"), "python312.zip\n.\nimport site\n")
                .map_err(|e| format!("write pth: {e}"))?;
        }
        "pip_bootstrap" => {
            // Satisfied when pip already answers.
            if tts::run_py(app, &engine, &["-m", "pip", "--version"], stage, pct(50)).is_ok() {
                mark_step(conn, slug, id);
                return Ok(true);
            }
            emit(app, slug, stage, "bootstrapping pip", pct(4));
            let get_pip = engine.join("get-pip.py");
            if !get_pip.is_file() {
                let n = tts::download(app, stage, "https://bootstrap.pypa.io/get-pip.py", &get_pip)?;
                add_disk_bytes(conn, slug, n);
            }
            tts::run_py(app, &engine, &[get_pip.to_string_lossy().as_ref(), "--no-warn-script-location"], stage, pct(6))?;
        }
        "pip_install" => {
            let args: Vec<String> = step
                .get("args")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                .unwrap_or_default();
            if args.is_empty() {
                return Err(format!("pip_install step {id} has no args"));
            }
            emit(app, slug, stage, &format!("pip install {}", args.join(" ")), pct(10));
            let mut py_args = vec![
                "-m".to_string(),
                "pip".to_string(),
                "install".to_string(),
                "--no-warn-script-location".to_string(),
            ];
            py_args.extend(args);
            let refs: Vec<&str> = py_args.iter().map(|s| s.as_str()).collect();
            tts::run_py(app, &engine, &refs, stage, pct(10))?;
        }
        "pip_uninstall" => {
            let args: Vec<String> = step
                .get("args")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                .unwrap_or_default();
            emit(app, slug, stage, &format!("pip uninstall {}", args.join(" ")), pct(40));
            let mut py_args = vec![
                "-m".to_string(),
                "pip".to_string(),
                "uninstall".to_string(),
                "-y".to_string(),
            ];
            py_args.extend(args);
            let refs: Vec<&str> = py_args.iter().map(|s| s.as_str()).collect();
            tts::run_py(app, &engine, &refs, stage, pct(40))?;
        }
        "write_file" => {
            let name = step.get("name").and_then(|v| v.as_str()).unwrap_or("file");
            let asset = step.get("asset").and_then(|v| v.as_str()).unwrap_or("");
            let content = match asset {
                "tts_server" => Some(include_str!("../../tts_server.py")),
                _ => None,
            };
            let Some(content) = content else {
                return Err(format!("write_file step {id}: unknown asset {asset}"));
            };
            let dir = root.join("engine").join("tts");
            std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir: {e}"))?;
            std::fs::write(dir.join(name), content).map_err(|e| format!("write {name}: {e}"))?;
        }
        "remove_dir" => {
            let rel = step.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let target = root.join(rel);
            if target.exists() {
                std::fs::remove_dir_all(&target)
                    .map_err(|e| format!("remove {}: {e}", target.display()))?;
            }
        }
        other => return Err(format!("unknown step type: {other}")),
    }
    mark_step(conn, slug, id);
    Ok(false)
}

fn run_spec(
    app: &AppHandle,
    root: &Path,
    conn: &Connection,
    slug: &str,
    spec: &Value,
    pct_from: u8,
    pct_to: u8,
) -> Result<(), String> {
    let steps = spec.as_array().cloned().unwrap_or_default();
    if steps.is_empty() {
        return Ok(());
    }
    let span = pct_to - pct_from;
    for (i, step) in steps.iter().enumerate() {
        let base = pct_from as f64 + span as f64 * (i as f64 / steps.len() as f64);
        run_step(app, root, conn, slug, step, base, span as f64 / steps.len() as f64)?;
    }
    Ok(())
}

/// Open (and create) the ENGINE state DB: catalog + install state live beside
/// the engine, so they survive library switches and app reinstalls. The per-
/// library DB no longer owns engine state at all.
fn with_conn_engine<T>(engine_root: &Path, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
    let dir = engine_root.join("engine");
    std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir engine: {e}"))?;
    let conn = Connection::open(dir.join("state.db")).map_err(|e| e.to_string())?;
    conn.execute_batch(include_str!("../migrations/004_model_cards.sql"))
        .map_err(|e| format!("engine state db init: {e}"))?;
    // sync_model_catalog records the version in a settings table; the engine
    // state DB only runs migration 004, so create that table here too.
    conn.execute_batch("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
        .map_err(|e| format!("engine state db init: {e}"))?;
    sync_catalog(&conn);
    f(&conn)
}

/// Install a card (background thread): runtime dependency first, then the card.
pub fn install(app: AppHandle, root: PathBuf, slug: String) {
    // A second click must NOT clobber the live progress with a stale "busy 0%" event.
    if INSTALLING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let app2 = app.clone();
    std::thread::spawn(move || {
        let r = install_sync(&app2, &root, &slug);
        if let Err(e) = r {
            let _ = with_conn_engine(&root, |conn| {
                set_state(conn, &slug, "error", "", &e);
                Ok(())
            });
            emit(&app2, &slug, "error", &e, 100);
        }
        INSTALLING.store(false, std::sync::atomic::Ordering::SeqCst);
    });
}

fn install_sync(app: &AppHandle, root: &Path, slug: &str) -> Result<(), String> {
    with_conn_engine(root, |conn| {
        let card = load_card(conn, slug)?;
        set_state(conn, slug, "installing", "", "");
        emit(app, slug, "starting", &format!("installing {}", card.title), 1);

        // 1) dependency runtime first (skips everything already satisfied)
        if let Some(runtime_slug) = card.runtime_slug.clone() {
            if !is_ready(conn, &runtime_slug) {
                let rt = load_card(conn, &runtime_slug)?;
                emit(app, slug, "runtime", &format!("installing dependency: {}", rt.title), 2);
                run_spec(app, root, conn, &runtime_slug, &rt.install_spec, 2, 55)?;
                set_state(conn, &runtime_slug, "ready", &rt.version, "");
            }
        }

        // 2) the card itself
        run_spec(app, root, conn, slug, &card.install_spec, 55, 95)?;
        set_state(conn, slug, "ready", &card.version, "");
        emit(app, slug, "done", "installed", 100);
        Ok(())
    })
}

/// Delete a card's files. Refuses to remove a runtime that other cards depend on.
pub fn uninstall(app: AppHandle, root: PathBuf, slug: String) {
    let app2 = app.clone();
    std::thread::spawn(move || {
        let r = with_conn_engine(&root, |conn| {
            let card = load_card(conn, &slug)?;
            if card.kind == "runtime" {
                let dependents: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM model_cards WHERE runtime_slug = ?1",
                        [&slug],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if dependents > 0 {
                    return Err(format!(
                        "{slug} is used by {dependents} installed model(s). Remove them first."
                    ));
                }
            }
            crate::tts::stop_server();
            run_spec(&app2, &root, conn, &slug, &card.uninstall_spec, 10, 90)?;
            set_state(conn, &slug, "not_installed", "", "");
            Ok(())
        });
        if let Err(e) = r {
            emit(&app2, &slug, "error", &e, 100);
        } else {
            let _ = with_conn_engine(&root, |conn| {
                let _ = conn.execute(
                    "UPDATE model_state SET size_bytes = 0 WHERE slug = ?1",
                    rusqlite::params![slug],
                );
                Ok(())
            });
            emit(&app2, &slug, "done", "removed", 100);
        }
    });
}

/// Reinstall = TRUE clean reinstall per user intent: stop server, uninstall the
/// card's own artifacts, wipe ALL progress, then run every install step fresh.
pub fn reinstall(app: AppHandle, root: PathBuf, slug: String) {
    if INSTALLING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let app2 = app.clone();
    std::thread::spawn(move || {
        let r = with_conn_engine(&root, |conn| {
            let card = load_card(conn, &slug)?;
            crate::tts::stop_server();
            emit(&app2, &slug, "reinstall", "removing old files", 5);
            // 1) clean: remove the card's own artifacts (packages, caches, files)
            run_spec(&app2, &root, conn, &slug, &card.uninstall_spec, 5, 30)?;
            // 2) wipe all progress so every install step runs fresh
            set_state(conn, &slug, "not_installed", "", "");
            emit(&app2, &slug, "reinstall", "installing fresh", 30);
            // 3) fresh install, every step (set_state above cleared steps_done)
            run_spec(&app2, &root, conn, &slug, &card.install_spec, 30, 95)?;
            set_state(conn, &slug, "ready", &card.version, "");
            Ok(())
        });
        if let Err(e) = r {
            let _ = with_conn_engine(&root, |conn| {
                set_state(conn, &slug, "error", "", &e);
                Ok(())
            });
            emit(&app2, &slug, "error", &e, 100);
        } else {
            emit(&app2, &slug, "done", "reinstalled", 100);
        }
        INSTALLING.store(false, std::sync::atomic::Ordering::SeqCst);
    });
}

#[tauri::command]
pub fn model_cards_list(state: State<AppState>) -> Result<Vec<CardRow>, String> {
    let root = engine_root(&state)?;
    with_conn_engine(&root, |conn| list_cards(conn, &root))
}

#[tauri::command]
pub fn model_install(app: AppHandle, state: State<AppState>, slug: String) -> Result<(), String> {
    let engine = engine_root(&state)?;
    install(app, engine, slug);
    Ok(())
}

#[tauri::command]
pub fn model_delete(app: AppHandle, state: State<AppState>, slug: String) -> Result<(), String> {
    let engine = engine_root(&state)?;
    uninstall(app, engine, slug);
    Ok(())
}

#[tauri::command]
pub fn model_reinstall(app: AppHandle, state: State<AppState>, slug: String) -> Result<(), String> {
    let engine = engine_root(&state)?;
    reinstall(app, engine, slug);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_parses_and_has_kokoro() {
        let cat = catalog();
        let cards = cat.get("cards").and_then(|c| c.as_array()).unwrap();
        assert!(
            cards
                .iter()
                .any(|c| c.get("slug").and_then(|s| s.as_str()) == Some("kokoro-82m-tts"))
        );
        assert!(
            cards
                .iter()
                .any(|c| c.get("slug").and_then(|s| s.as_str()) == Some("python-torch-cuda"))
        );
    }

    #[test]
    fn catalog_upsert_is_idempotent() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/004_model_cards.sql")).unwrap();
        sync_catalog(&conn);
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM model_cards", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
        sync_catalog(&conn);
        let n2: i64 = conn
            .query_row("SELECT COUNT(*) FROM model_cards", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n2, 2);
    }
}
