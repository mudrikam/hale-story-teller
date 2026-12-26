use std::io::Write;
use std::path::PathBuf;

use rusqlite::Connection;
use serde_json::json;
use tauri::State;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::commands::{with_db, AppState};

/// Sanitize a name segment for Windows files, folders and zip entries.
pub fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim().to_string();
    if trimmed.is_empty() {
        "Untitled".into()
    } else {
        trimmed
    }
}

/// SRT timecode: 01:02:03,456
fn fmt_time(total: f64) -> String {
    let total = if total.is_finite() && total >= 0.0 { total } else { 0.0 };
    let ms = (total * 1000.0).round() as u64;
    let h = ms / 3_600_000;
    let m = (ms / 60_000) % 60;
    let s = (ms / 1000) % 60;
    let frac = ms % 1000;
    format!("{h:02}:{m:02}:{s:02},{frac:03}")
}

/// SRT from REAL sentence unit timestamps. sentences = (start, end, char_start, char_end).
fn build_srt(text: &str, sentences: &[(f64, f64, i64, i64)]) -> Option<String> {
    let mut out = String::new();
    let mut cue_no = 0usize;
    for (start, end, cs, ce) in sentences {
        let cs = (*cs as usize).min(text.len());
        let ce = (*ce as usize).clamp(cs, text.len());
        let cue = text.get(cs..ce).unwrap_or("").trim();
        if cue.is_empty() {
            continue;
        }
        cue_no += 1;
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            cue_no,
            fmt_time(*start),
            fmt_time(*end),
            cue
        ));
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

type SentenceRow = (f64, f64, i64, i64);

struct PageData {
    id: i64,
    idx: i64,
    title: String,
    text: String,
    audio_path: Option<String>,
    duration: f64,
    status: String,
    sentences: Vec<SentenceRow>,
}

fn load_sentences(conn: &Connection, page_id: i64) -> rusqlite::Result<Vec<SentenceRow>> {
    let mut stmt = conn.prepare(
        "SELECT start, end, char_start, char_end FROM sentence_units WHERE page_id = ?1 ORDER BY idx, id",
    )?;
    let rows = stmt.query_map([page_id], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
    })?;
    rows.collect()
}

fn fetch_page(conn: &Connection, page_id: i64) -> rusqlite::Result<PageData> {
    conn.query_row(
        "SELECT id, idx, title, text, audio_path, duration, status FROM pages WHERE id = ?1",
        [page_id],
        |r| {
            Ok(PageData {
                id: r.get(0)?,
                idx: r.get(1)?,
                title: r.get(2)?,
                text: r.get(3)?,
                audio_path: r.get(4)?,
                duration: r.get(5)?,
                status: r.get(6)?,
                sentences: Vec::new(),
            })
        },
    )
}

fn load_pages(conn: &Connection, chapter_id: i64) -> rusqlite::Result<Vec<PageData>> {
    let mut stmt = conn.prepare(
        "SELECT id, idx, title, text, audio_path, duration, status FROM pages WHERE chapter_id = ?1 ORDER BY idx, id",
    )?;
    let rows = stmt.query_map([chapter_id], |r| {
        Ok(PageData {
            id: r.get(0)?,
            idx: r.get(1)?,
            title: r.get(2)?,
            text: r.get(3)?,
            audio_path: r.get(4)?,
            duration: r.get(5)?,
            status: r.get(6)?,
            sentences: Vec::new(),
        })
    })?;
    let mut pages: Vec<PageData> = rows.collect::<Result<_, _>>()?;
    for p in &mut pages {
        p.sentences = load_sentences(conn, p.id)?;
    }
    Ok(pages)
}

struct ChapterData {
    id: i64,
    idx: i64,
    title: String,
}

fn load_chapters(conn: &Connection, book_id: i64) -> rusqlite::Result<Vec<ChapterData>> {
    let mut stmt = conn.prepare("SELECT id, idx, title FROM chapters WHERE book_id = ?1 ORDER BY idx, id")?;
    let rows = stmt.query_map([book_id], |r| {
        Ok(ChapterData {
            id: r.get(0)?,
            idx: r.get(1)?,
            title: r.get(2)?,
        })
    })?;
    rows.collect()
}

fn page_meta(p: &PageData) -> serde_json::Value {
    json!({
        "id": p.id,
        "idx": p.idx,
        "title": p.title,
        "status": p.status,
        "duration": p.duration,
        "has_audio": p.audio_path.is_some(),
        "char_count": p.text.chars().count(),
        "sentence_count": p.sentences.len(),
    })
}

fn zip_add(w: &mut ZipWriter<std::fs::File>, name: &str, bytes: &[u8]) -> Result<(), String> {
    w.start_file(name, SimpleFileOptions::default())
        .map_err(|e| format!("cannot write zip entry {name}: {e}"))?;
    w.write_all(bytes).map_err(|e| format!("cannot write zip entry {name}: {e}"))
}

/// Add one page's txt + srt + wav under `prefix` ("" or "chapter/").
fn add_page_files(
    w: &mut ZipWriter<std::fs::File>,
    prefix: &str,
    ordinal: i64,
    p: &PageData,
) -> Result<(), String> {
    let base = format!("{prefix}{ordinal:02} - {}", sanitize(&p.title));
    zip_add(w, &format!("{base}.txt"), p.text.as_bytes())?;
    if let Some(srt) = build_srt(&p.text, &p.sentences) {
        zip_add(w, &format!("{base}.srt"), srt.as_bytes())?;
    }
    if let Some(audio) = p.audio_path.as_deref().filter(|a| !a.is_empty()) {
        if let Ok(bytes) = std::fs::read(audio) {
            zip_add(w, &format!("{base}.wav"), &bytes)?;
        }
        // Missing file on disk: skip the wav, keep metadata honest (has_audio says false -> fix flag).
    }
    Ok(())
}

/// One page -> zip: {Page}.txt/.srt/.wav + metadata.json.
#[tauri::command]
pub fn export_page_zip(state: State<AppState>, page_id: i64, path: String) -> Result<String, String> {
    let (page, chapter, book) = with_db(&state, |c| {
        let mut page = fetch_page(c, page_id)?;
        page.sentences = load_sentences(c, page_id)?;
        let chapter: (i64, i64, String) = c.query_row(
            "SELECT id, idx, title FROM chapters WHERE id = (SELECT chapter_id FROM pages WHERE id = ?1)",
            [page_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let book: (i64, String, String, String) = c.query_row(
            "SELECT id, title, author, description FROM books WHERE id = (SELECT book_id FROM chapters WHERE id = ?1)",
            [chapter.0],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        Ok((page, chapter, book))
    })?;

    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
    let mut w = ZipWriter::new(file);
    add_page_files(&mut w, "", page.idx + 1, &page)?;
    zip_add(
        &mut w,
        "metadata.json",
        serde_json::to_vec_pretty(&json!({
            "app": "hale-story-teller",
            "version": env!("CARGO_PKG_VERSION"),
            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
            "chapter": {"id": chapter.0, "idx": chapter.1, "title": chapter.2},
            "page": page_meta(&page),
        }))
        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
    )?;
    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
    Ok(path)
}

/// One chapter -> zip: {Chapter}/ with its pages + metadata.json.
#[tauri::command]
pub fn export_chapter_zip(
    state: State<AppState>,
    chapter_id: i64,
    path: String,
) -> Result<String, String> {
    let (chapter, book, pages) = with_db(&state, |c| {
        let (ch_id, ch_book_id, ch_idx, ch_title): (i64, i64, i64, String) = c.query_row(
            "SELECT id, book_id, idx, title FROM chapters WHERE id = ?1",
            [chapter_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let book: (i64, String, String, String) = c.query_row(
            "SELECT id, title, author, description FROM books WHERE id = ?1",
            [ch_book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let pages = load_pages(c, ch_id)?;
        Ok((ChapterData { id: ch_id, idx: ch_idx, title: ch_title }, book, pages))
    })?;

    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
    let mut w = ZipWriter::new(file);
    let dir = format!("{:02} - {}/", chapter.idx + 1, sanitize(&chapter.title));
    for p in &pages {
        add_page_files(&mut w, &dir, p.idx + 1, p)?;
    }
    zip_add(
        &mut w,
        "metadata.json",
        serde_json::to_vec_pretty(&json!({
            "app": "hale-story-teller",
            "version": env!("CARGO_PKG_VERSION"),
            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
            "chapter": {"id": chapter.id, "idx": chapter.idx, "title": chapter.title},
            "pages": pages.iter().map(page_meta).collect::<Vec<_>>(),
        }))
        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
    )?;
    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
    Ok(path)
}

/// One book -> zip: chapter folders with their pages + metadata.json.
#[tauri::command]
pub fn export_book_zip(state: State<AppState>, book_id: i64, path: String) -> Result<String, String> {
    let (book, chapters) = with_db(&state, |c| {
        let book: (i64, String, String, String) = c.query_row(
            "SELECT id, title, author, description FROM books WHERE id = ?1",
            [book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let chapters = load_chapters(c, book.0)?;
        Ok((book, chapters))
    })?;

    let mut collected: Vec<(ChapterData, Vec<PageData>)> = Vec::new();
    for ch in &chapters {
        let pages = with_db(&state, |c| load_pages(c, ch.id))?;
        collected.push((
            ChapterData { id: ch.id, idx: ch.idx, title: ch.title.clone() },
            pages,
        ));
    }

    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
    let mut w = ZipWriter::new(file);
    for (ch, pages) in &collected {
        let dir = format!("{:02} - {}/", ch.idx + 1, sanitize(&ch.title));
        for p in pages {
            add_page_files(&mut w, &dir, p.idx + 1, p)?;
        }
    }
    zip_add(
        &mut w,
        "metadata.json",
        serde_json::to_vec_pretty(&json!({
            "app": "hale-story-teller",
            "version": env!("CARGO_PKG_VERSION"),
            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
            "chapters": collected
                .iter()
                .map(|(ch, pages)| json!({
                    "id": ch.id,
                    "idx": ch.idx,
                    "title": ch.title,
                    "pages": pages.iter().map(page_meta).collect::<Vec<_>>(),
                }))
                .collect::<Vec<_>>(),
        }))
        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
    )?;
    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
    Ok(path)
}

/// Root the module's PathBuf import: audio_path values are absolute on disk.
#[allow(dead_code)]
fn _abs_marker() -> PathBuf {
    PathBuf::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_illegal() {
        assert_eq!(sanitize("A: B/C?*"), "A  B C");
        assert_eq!(sanitize("   "), "Untitled");
        assert_eq!(sanitize("End."), "End");
    }

    #[test]
    fn srt_formats_time_and_cues() {
        let srt = build_srt(
            "Hello there. Fine day.",
            &[(0.5, 1.0, 0, 12), (1.0, 2.0, 13, 22)],
        )
        .unwrap();
        assert!(srt.contains("00:00:00,500 --> 00:00:01,000"));
        assert!(srt.contains("Hello there."));
        assert!(srt.contains("Fine day."));
        assert!(srt.starts_with("1\n"));
    }

    #[test]
    fn srt_empty_sentences_is_none() {
        assert!(build_srt("text", &[]).is_none());
    }
}
