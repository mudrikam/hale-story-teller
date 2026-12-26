// Hale TTS engine: the proven KPipeline (Python) as a resident local server.
// The engine is NOT code in this repo - it is an installed component that lives in
// <data_root>/engine/tts (python embeddable + packages + server script), auto-graded
// by provisioning on first run. The app only ever talks to it over HTTP on 127.0.0.1.
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const TTS_PORT: u16 = 8815;
const PYTHON_EMBED_URL: &str = "https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip";
const GET_PIP_URL: &str = "https://bootstrap.pypa.io/get-pip.py";

/// The engine server script, written into engine/tts during provisioning.
/// One file: POST /tts -> continuous WAV (KPipeline chunking) + real word timings.
const SERVER_PY: &str = include_str!("../../tts_server.py");

static PROVISIONING: AtomicBool = AtomicBool::new(false);
static SERVER: OnceLock<Mutex<Option<Child>>> = OnceLock::new();

fn server_lock() -> &'static Mutex<Option<Child>> {
    SERVER.get_or_init(|| Mutex::new(None))
}

pub fn engine_dir(root: &Path) -> PathBuf {
    root.join("engine").join("tts")
}

pub fn engine_ready(root: &Path) -> bool {
    engine_dir(root).join("python.exe").is_file()
}

#[derive(Serialize, Clone)]
struct TtsStatus {
    stage: String,
    detail: String,
    pct: u8,
}

fn emit(app: &AppHandle, stage: &str, detail: &str, pct: u8) {
    let _ = app.emit(
        "hale-tts-status",
        TtsStatus {
            stage: stage.to_string(),
            detail: detail.to_string(),
            pct,
        },
    );
}

/// Stream-download `url` to `dest` with progress events (counted in MiB).
/// Returns the number of bytes written (the caller records it - no disk walks).
pub(crate) fn download(app: &AppHandle, stage: &str, url: &str, dest: &Path) -> Result<u64, String> {
    let resp = ureq::get(url)
        .header("User-Agent", "hale-story-teller")
        .call()
        .map_err(|e| format!("download {url}: {e}"))?;
    let total: u64 = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut reader = resp.into_body().into_reader();
    let mut file = std::fs::File::create(dest)
        .map_err(|e| format!("cannot create {}: {e}", dest.display()))?;
    let mut buf = [0u8; 65536];
    let mut got: u64 = 0;
    let mut last_pct = 255u8;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("download read: {e}"))?;
        if n == 0 {
            break;
        }
        std::io::Write::write_all(&mut file, &buf[..n])
            .map_err(|e| format!("download write: {e}"))?;
        got += n as u64;
        if total > 0 {
            let pct = ((got as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as u8;
            if pct != last_pct && pct % 2 == 0 {
                last_pct = pct;
                emit(
                    app,
                    stage,
                    &format!("{} / {} MiB", got / 1_048_576, total / 1_048_576),
                    pct,
                );
            }
        }
    }
    Ok(got)
}

/// Unzip `zip_path` into `dest` (flate2-free: shipped inside the `zip` crate).
pub(crate) fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("open zip: {e}"))?;
    let mut archive = zip::ZipArchive::new(std::io::BufReader::new(file))
        .map_err(|e| format!("read zip: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("zip entry: {e}"))?;
        let Some(name) = entry.enclosed_name() else { continue };
        let out = dest.join(&name);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| format!("mkdir {name:?}: {e}"))?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("mkdir parent: {e}"))?;
        }
        let mut out_file = std::fs::File::create(&out).map_err(|e| format!("create {name:?}: {e}"))?;
        std::io::copy(&mut entry, &mut out_file).map_err(|e| format!("unzip {name:?}: {e}"))?;
    }
    Ok(())
}

/// Run `python args...` as a child, streaming stderr lines as status events
/// (pip progress goes to stderr and uses \\r in-place lines).
pub(crate) fn run_py(app: &AppHandle, engine: &Path, args: &[&str], stage: &str, pct: u8) -> Result<(), String> {
    let exe = engine.join("python.exe");
    let mut cmd = std::process::Command::new(&exe);
    cmd.args(args)
        .current_dir(engine)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("cannot run {}: {e}", exe.display()))?;
    let mut out = child.stdout.take().expect("piped stdout");
    let mut err = child.stderr.take().expect("piped stderr");
    let err_app = app.clone();
    let stage_owned = stage.to_string();
    let reader = std::thread::spawn(move || {
        let stage = stage_owned;
        let mut stream = Vec::new();
        let mut byte = [0u8; 1];
        let mut stderr_tail = String::new();
        let mut ok = true;
        loop {
            match err.read(&mut byte) {
                Ok(0) => break,
                Ok(_) => {
                    stream.push(byte[0]);
                    if byte[0] == b'\r' || byte[0] == b'\n' {
                        if !stream.is_empty() {
                            let line = String::from_utf8_lossy(&stream).to_string();
                            stream.clear();
                            let line = line.trim().to_string();
                            if !line.is_empty() {
                                stderr_tail = line.clone();
                                emit(&err_app, &stage, &line, pct);
                            }
                        }
                    }
                }
                Err(_) => {
                    ok = false;
                    break;
                }
            }
        }
        if !stream.is_empty() {
            stderr_tail = String::from_utf8_lossy(&stream).to_string();
        }
        (ok, stderr_tail)
    });
    let mut out_s = String::new();
    let _ = BufReader::new(&mut out).read_to_string(&mut out_s);
    let status = child.wait().map_err(|e| format!("wait: {e}"))?;
    let (_, stderr_tail) = reader.join().map_err(|_| "stderr reader panicked".to_string())?;
    if !status.success() {
        emit(app, stage, &format!("FAILED: {stderr_tail}"), pct);
        return Err(format!("{stage} failed: {stderr_tail}"));
    }
    emit(app, stage, "done", pct);
    Ok(())
}

/// Provision the engine into <data_root>/engine/tts (runs on a background thread).
pub fn provision(app: AppHandle, root: PathBuf) {
    if PROVISIONING.swap(true, Ordering::SeqCst) {
        return; // already running
    }
    let app2 = app.clone();
    std::thread::spawn(move || {
        let r = provision_sync(&app2, &root);
        if let Err(e) = r {
            emit(&app2, "error", &e, 100);
        }
        PROVISIONING.store(false, Ordering::SeqCst);
    });
}

fn provision_sync(app: &AppHandle, root: &Path) -> Result<(), String> {
    let engine = engine_dir(root);
    std::fs::create_dir_all(&engine).map_err(|e| format!("mkdir engine: {e}"))?;
    let zip_path = engine.join("python-embed.zip");
    if !engine.join("python.exe").is_file() {
        emit(app, "download-python", "fetching embeddable python", 2);
        download(app, "download-python", PYTHON_EMBED_URL, &zip_path)?;
        extract_zip(&zip_path, &engine)?;
        std::fs::remove_file(&zip_path).ok();
        // Embeddable python ships with site-packages disabled - enable it.
        let pth = engine.join("python312._pth");
        std::fs::write(&pth, "python312.zip\n.\nimport site\n")
            .map_err(|e| format!("write pth: {e}"))?;
    }
    emit(app, "pip-bootstrap", "bootstrapping pip", 4);
    let get_pip = engine.join("get-pip.py");
    if !get_pip.is_file() {
        download(app, "pip-bootstrap", GET_PIP_URL, &get_pip)?;
    }
    run_py(app, &engine, &[get_pip.to_string_lossy().as_ref(), "--no-warn-script-location"], "pip-bootstrap", 6)?;
    emit(app, "install-torch", "downloading torch CUDA (~2.7 GB, one time)", 8);
    run_py(
        app,
        &engine,
        &[
            "-m",
            "pip",
            "install",
            "--no-warn-script-location",
            "torch",
            "--index-url",
            "https://download.pytorch.org/whl/cu124",
        ],
        "install-torch",
        10,
    )?;
    emit(app, "install-engine", "installing kokoro engine packages", 60);
    run_py(
        app,
        &engine,
        &[
            "-m",
            "pip",
            "install",
            "--no-warn-script-location",
            "kokoro",
            "soundfile",
        ],
        "install-engine",
        62,
    )?;
    std::fs::write(engine.join("server.py"), SERVER_PY)
        .map_err(|e| format!("write server.py: {e}"))?;
    emit(app, "done", "TTS engine installed", 100);
    Ok(())
}

/// Spawn the resident engine server (stdout+stderr -> engine/tts/server.log).
pub fn spawn_server_root(root: &Path) -> Result<u32, String> {
    {
        let mut guard = server_lock().lock().map_err(|e| e.to_string())?;
        if let Some(child) = guard.as_mut() {
            if let Ok(Some(_)) = child.try_wait() {
                // exited; fall through to respawn
            } else {
                return Ok(child.id());
            }
        }
    }
    let engine = engine_dir(root);
    let exe = engine.join("python.exe");
    let script = engine.join("server.py");
    if !exe.is_file() || !script.is_file() {
        return Err(format!(
            "TTS engine not installed at {}. Run provisioning first.",
            engine.display()
        ));
    }
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(engine.join("server.log"))
        .map_err(|e| format!("open server.log: {e}"))?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg(script)
        .arg(TTS_PORT.to_string())
        .env("HALE_DATA_ROOT", root.to_string_lossy().as_ref())
        .stdout(log)
        .stderr(log_err);
    let child = cmd.spawn().map_err(|e| format!("spawn engine: {e}"))?;
    let pid = child.id();
    if let Ok(mut guard) = server_lock().lock() {
        *guard = Some(child);
    }
    Ok(pid)
}

/// True when something is listening on the engine port.
pub fn server_up() -> bool {
    std::net::TcpStream::connect(("127.0.0.1", TTS_PORT)).is_ok()
}

/// Stop the resident engine server if it is running (delete/reinstall support).
pub fn stop_server() {
    if let Ok(mut guard) = server_lock().lock() {
        if let Some(child) = guard.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *guard = None;
    }
}

/// True while the provisioning thread is running.
pub fn provisioning_done() -> bool {
    !PROVISIONING.load(Ordering::SeqCst)
}

/// Wait until the engine server answers /health (spawn if not running).
pub fn wait_healthy_root(root: &Path, timeout_secs: u64) -> Result<(), String> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(timeout_secs);
    while std::time::Instant::now() < deadline {
        if server_up() {
            return Ok(());
        }
        spawn_server_root(root)?;
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    Err("TTS engine did not become healthy - check engine/tts/server.log in the data folder".into())
}

#[derive(Serialize)]
pub struct TtsResult {
    pub wav_b64: String,
    pub sample_rate: u32,
    pub duration: f64,
    pub words: Vec<[f64; 4]>,
    pub sentences: Vec<[f64; 4]>,
}

/// Ensure engine + server are ready, then synthesize `text`.
pub fn generate_blocking(
    root: &Path,
    text: &str,
    voice: &str,
    speed: f64,
) -> Result<TtsResult, String> {
    if !engine_ready(root) {
        return Err("TTS engine is not installed yet. Provisioning is required.".into());
    }
    wait_healthy_root(root, 90)?;
    let resp = ureq::post(&format!("http://127.0.0.1:{TTS_PORT}/tts"))
        .send_json(&serde_json::json!({ "text": text, "voice": voice, "speed": speed }))
        .map_err(|e| format!("TTS request failed: {e}"))?;
    let mut body = String::new();
    resp.into_body()
        .into_reader()
        .read_to_string(&mut body)
        .map_err(|e| format!("TTS read: {e}"))?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(|e| format!("TTS json: {e}"))?;
    if parsed.get("error").is_some() {
        return Err(format!("TTS engine error: {}", parsed["error"].as_str().unwrap_or("unknown")));
    }
    let words: Vec<[f64; 4]> = parse_pairs(parsed.get("words"));
    let sentences: Vec<[f64; 4]> = parse_pairs(parsed.get("sentences"));
    Ok(TtsResult {
        wav_b64: parsed["wav_b64"].as_str().unwrap_or_default().to_string(),
        sample_rate: parsed["sample_rate"].as_u64().unwrap_or(24000) as u32,
        duration: parsed["duration"].as_f64().unwrap_or(0.0),
        words,
        sentences,
    })
}

fn parse_pairs(v: Option<&serde_json::Value>) -> Vec<[f64; 4]> {
    v.and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|w| {
                    let arr = w.as_array()?;
                    Some([
                        arr.first()?.as_f64()?,
                        arr.get(1)?.as_f64()?,
                        arr.get(2)?.as_f64()?,
                        arr.get(3)?.as_f64()?,
                    ])
                })
                .collect()
        })
        .unwrap_or_default()
}
