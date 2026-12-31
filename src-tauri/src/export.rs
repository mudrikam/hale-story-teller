//! Export: upstream per-page/chapter/book ZIP (txt + SRT + WAV + metadata.json)
//! plus our whole-book plain text / DOCX / PDF writers (no extra crates: DOCX is
//! a zip of two XML parts, PDF is a hand-rolled Helvetica writer).
use std::io::Write;
use std::path::{Path, PathBuf};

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

// ---- Whole-book text writers: TXT / DOCX / PDF ------------------------------

pub struct PageRow {
    pub chapter: String,
    pub title: String,
    pub text: String,
}

/// Flatten a book into an ordered list of pages.
/// Dialogue is always quoted in exports (matches the app reader): keep
/// existing quotes, add straight quotes otherwise.
fn normalize_dialogue(spoken: &str) -> String {
    let t = spoken.trim();
    let quotes = ['"', '\u{201C}', '\u{201D}'];
    if let (Some(first), Some(last)) = (t.chars().next(), t.chars().last()) {
        if t.chars().count() >= 2 && quotes.contains(&first) && quotes.contains(&last) {
            return t.to_string();
        }
    }
    format!("\"{}\"", t)
}

/// Strip voice-script markers from page text for clean exports:
/// `@voice{dialog}` -> `dialog`, and line shorthand `@voice: text` -> `text`.
/// Hand-rolled scanner - no regex dependency; mirrors src/lib/voiceScript.ts.
pub fn strip_voice_script(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        let rest = &text[i..];
        // Line shorthand: "@id:" at the start of a line - only consumes that
        // line, never the rest of the text.
        if i == 0 || bytes[i - 1] == b'\n' {
            if rest.starts_with('@') {
                if let Some(colon) = rest.find(':') {
                    let id = &rest[1..colon];
                    if !id.is_empty()
                        && id
                            .chars()
                            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
                    {
                        let line_end = i + rest.find('\n').unwrap_or(rest.len());
                        let spoken = text[i + colon + 1..line_end].trim_start();
                        out.push_str(&normalize_dialogue(spoken));
                        i = line_end;
                        continue;
                    }
                }
            }
        }
        // Inline marker: "@id{" ... unescaped "}"
        if bytes[i] == b'@' {
            let after = &rest[1..];
            if let Some(brace) = after.find('{') {
                let id = &after[..brace];
                if !id.is_empty()
                    && id
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
                {
                    let body_start = i + 1 + brace + 1;
                    let body = &text[body_start..];
                    let mut escaped = false;
                    let mut end = None;
                    for (off, b) in body.bytes().enumerate() {
                        if escaped {
                            escaped = false;
                            continue;
                        }
                        match b {
                            b'\\' => escaped = true,
                            b'}' => {
                                end = Some(body_start + off);
                                break;
                            }
                            _ => {}
                        }
                    }
                    if let Some(end) = end {
                        let spoken = text[body_start..end].replace("\\{", "{").replace("\\}", "}");
                        out.push_str(&normalize_dialogue(&spoken));
                        i = end + 1;
                        continue;
                    }
                }
            }
        }
        // Plain character (UTF-8 safe: copy the full char).
        let ch_len = utf8_len(bytes[i]);
        out.push_str(&text[i..i + ch_len]);
        i += ch_len;
    }
    out
}

fn utf8_len(b: u8) -> usize {
    match b {
        0x00..=0x7F => 1,
        0xC0..=0xDF => 2,
        0xE0..=0xEF => 3,
        _ => 4,
    }
}

pub fn collect(conn: &Connection, book_id: i64) -> Result<(String, String, String, Vec<PageRow>), String> {
    let (title, author, description): (String, String, String) = conn
        .query_row(
            "SELECT title, author, COALESCE(description, '') FROM books WHERE id = ?1",
            [book_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("book {book_id}: {e}"))?;
    let mut stmt = conn
        .prepare(
            "SELECT c.title, p.title, p.text
             FROM pages p JOIN chapters c ON c.id = p.chapter_id
             WHERE c.book_id = ?1
             ORDER BY c.idx, p.idx",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([book_id], |r| {
            Ok(PageRow {
                chapter: r.get(0)?,
                title: r.get(1)?,
                text: strip_voice_script(&r.get::<_, String>(2)?),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok((title, author, description, rows))
}

pub fn write_txt(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
    let mut out = String::new();
    out.push_str(title);
    out.push_str("\n\n");
    if !author.is_empty() {
        out.push_str(&format!("by {}\n\n", author));
    }
    if !description.is_empty() {
        out.push_str(description);
        out.push_str("\n\n");
    }
    out.push_str("---\n\n");
    let mut last_chapter = String::new();
    for row in rows {
        if row.chapter != last_chapter {
            out.push_str(&format!("\n{}\n\n", row.chapter));
            last_chapter = row.chapter.clone();
        }
        out.push_str(&format!("{}\n\n{}\n\n", row.title, row.text.replace("\r\n", "\n")));
    }
    std::fs::write(dest, out).map_err(|e| format!("write {}: {e}", dest.display()))
}

fn esc_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// One paragraph with optional bold/size styling.
fn docx_para(text: &str, size: u32, bold: bool) -> String {
    let mut runs = String::new();
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            runs.push_str("<w:r><w:br/></w:r>");
        }
        runs.push_str(&format!(
            "<w:r><w:rPr>{}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>",
            if bold {
                format!("<w:b/><w:sz w:val=\"{}\"/>", size * 2)
            } else {
                format!("<w:sz w:val=\"{}\"/>", size * 2)
            },
            esc_xml(line)
        ));
    }
    format!("<w:p><w:pPr><w:spacing w:after=\"120\"/></w:pPr>{}</w:p>", runs)
}

pub fn write_docx(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
    let mut body = String::new();
    body.push_str(&docx_para(title, 20, true));
    if !author.is_empty() {
        body.push_str(&docx_para(&format!("by {}", author), 11, false));
    }
    if !description.is_empty() {
        body.push_str(&docx_para(description, 11, false));
    }
    let mut last_chapter = String::new();
    for row in rows {
        if row.chapter != last_chapter {
            body.push_str(&docx_para(&row.chapter, 15, true));
            last_chapter = row.chapter.clone();
        }
        body.push_str(&docx_para(&row.title, 12, true));
        body.push_str(&docx_para(&row.text.replace("\r\n", "\n"), 11, false));
    }
    let document = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>"#,
        body
    );
    let content_types = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#;
    let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;

    let file = std::fs::File::create(dest).map_err(|e| format!("create {}: {e}", dest.display()))?;
    let mut zip = ZipWriter::new(file);
    let opt = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, body) in [
        ("[Content_Types].xml", content_types),
        ("_rels/.rels", rels),
        ("word/document.xml", document.as_str()),
    ] {
        zip.start_file(name, opt).map_err(|e| e.to_string())?;
        zip.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

// ---- PDF --------------------------------------------------------------------

/// Helvetica-ish width table is overkill: use a fixed average glyph width.
const PDF_CHARS_PER_LINE: usize = 92;
const PDF_LINES_PER_PAGE: usize = 46;

fn pdf_esc(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        match ch {
            '(' | ')' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            c if (c as u32) < 32 => out.push(' '),
            c if (c as u32) < 256 => out.push(c),
            _ => out.push('?'),
        }
    }
    out
}

fn wrap(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    for para in text.replace("\r\n", "\n").split('\n') {
        let mut cur = String::new();
        for word in para.split_whitespace() {
            if cur.len() + word.len() + 1 > PDF_CHARS_PER_LINE {
                lines.push(std::mem::take(&mut cur));
            }
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(word);
        }
        lines.push(cur);
    }
    lines
}

pub fn write_pdf(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
    // Build the logical text stream, then paginate.
    let mut lines: Vec<(String, u32)> = Vec::new(); // (text, font size)
    lines.push((title.to_string(), 22));
    if !author.is_empty() {
        lines.push((format!("by {}", author), 12));
    }
    if !description.is_empty() {
        lines.push((String::new(), 11));
        for l in wrap(description) {
            lines.push((l, 11));
        }
    }
    lines.push((String::new(), 11));
    let mut last_chapter = String::new();
    for row in rows {
        if row.chapter != last_chapter {
            lines.push((String::new(), 11));
            lines.push((row.chapter.clone(), 16));
            last_chapter = row.chapter.clone();
        }
        lines.push((row.title.clone(), 13));
        for l in wrap(&row.text) {
            lines.push((l, 11));
        }
        lines.push((String::new(), 11));
    }

    let mut pages: Vec<Vec<(String, u32)>> = Vec::new();
    let mut cur: Vec<(String, u32)> = Vec::new();
    let mut used = 0usize;
    for (text, size) in lines {
        let cost = if size >= 16 { 2 } else { 1 };
        if used + cost > PDF_LINES_PER_PAGE {
            pages.push(std::mem::take(&mut cur));
            used = 0;
        }
        cur.push((text, size));
        used += cost;
    }
    if !cur.is_empty() || pages.is_empty() {
        pages.push(cur);
    }

    // Objects: 1 catalog, 2 pages, 3 font, then (page, content) pairs.
    let mut objects: Vec<String> = Vec::new();
    let page_ids: Vec<usize> = (0..pages.len()).map(|i| 4 + i * 2).collect();
    objects.push("<< /Type /Catalog /Pages 2 0 R >>".to_string());
    let kids: Vec<String> = page_ids.iter().map(|id| format!("{id} 0 R")).collect();
    objects.push(format!(
        "<< /Type /Pages /Kids [{}] /Count {} >>",
        kids.join(" "),
        pages.len()
    ));
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string());

    for (i, page) in pages.iter().enumerate() {
        let mut stream = String::from("BT\n");
        let mut y = 780;
        for (text, size) in page {
            stream.push_str(&format!(
                "/F1 {} Tf 1 0 0 1 56 {} Tm ({}) Tj\n",
                size,
                y,
                pdf_esc(text)
            ));
            y -= if *size >= 16 { 30 } else { 16 };
        }
        stream.push_str("ET\n");
        let content_id = page_ids[i] + 1;
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
        ));
        objects.push(format!(
            "<< /Length {} >>\nstream\n{}endstream",
            stream.len(),
            stream
        ));
    }

    let mut pdf = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (idx, body) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.push_str(&format!("{} 0 obj\n{}\nendobj\n", idx + 1, body));
    }
    let xref_pos = pdf.len();
    pdf.push_str(&format!("xref\n0 {}\n", objects.len() + 1));
    pdf.push_str("0000000000 65535 f \n");
    for off in offsets {
        pdf.push_str(&format!("{:010} 00000 n \n", off));
    }
    pdf.push_str(&format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
        objects.len() + 1,
        xref_pos
    ));
    std::fs::write(dest, pdf.as_bytes()).map_err(|e| format!("write {}: {e}", dest.display()))
}

pub fn run(conn: &Connection, book_id: i64, format: &str, dest: &Path) -> Result<String, String> {
    let (title, author, description, rows) = collect(conn, book_id)?;
    match format {
        "txt" => write_txt(dest, &title, &author, &description, &rows)?,
        "docx" => write_docx(dest, &title, &author, &description, &rows)?,
        "pdf" => write_pdf(dest, &title, &author, &description, &rows)?,
        other => return Err(format!("unsupported export format: {other}")),
    }
    Ok(dest.to_string_lossy().into_owned())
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

    // ---- whole-book text writers ----

    fn seed() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        let book = crate::db::create_book(&conn, "Uji Buku", "SHL", None).unwrap();
        crate::db::update_book_description(&conn, book, "Sinopsis uji.").unwrap();
        let ch = crate::db::add_chapter(&conn, book, 0, "Bab Satu").unwrap();
        crate::db::add_page(&conn, ch, 0, "Halaman A", "Paragraf pertama. Paragraf kedua!").unwrap();
        crate::db::add_page(&conn, ch, 1, "Halaman B", "Teks dengan (tanda) \\ miring.").unwrap();
        conn
    }

    fn tmp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join("hale_export_tests");
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    #[test]
    fn strip_voice_script_removes_inline_and_line_markers() {
        let src = "The mother waited. @af_bella{Are you hurt, Rinka? Tell me the truth.} The girl looked down.\n@af_kore: Just tired, Mom. Really - just tired.\nEmail a@b.com stays.";
        let out = strip_voice_script(src);
        // Dialogue always ends up quoted (existing quotes kept, missing added).
        assert!(out.contains("\"Are you hurt, Rinka? Tell me the truth.\""));
        assert!(out.contains("\"Just tired, Mom. Really - just tired.\""));
        assert!(out.contains("Email a@b.com stays."));
        assert!(!out.contains("@af_bella"));
        assert!(!out.contains("@af_kore"));
        // Escaped braces inside dialogue survive as literal braces (per spec).
        // " and so on." sits OUTSIDE the marker -> narrator text, after the quote.
        let esc = strip_voice_script("He said @af_kore{set \\{\\}} and so on.");
        assert!(esc.contains("\"set {}\" and so on."));
    }

    #[test]
    fn exports_all_three_formats() {
        let conn = seed();
        for fmt in ["txt", "docx", "pdf"] {
            let dest = tmp(&format!("buku.{fmt}"));
            run(&conn, 1, fmt, &dest).unwrap();
            let bytes = std::fs::read(&dest).unwrap();
            assert!(bytes.len() > 100, "{fmt} too small: {}", bytes.len());
            match fmt {
                "txt" => assert!(String::from_utf8_lossy(&bytes).contains("Bab Satu")),
                "docx" => assert_eq!(&bytes[..2], b"PK", "docx must be a zip"),
                "pdf" => assert!(bytes.starts_with(b"%PDF-1.4")),
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn unknown_format_is_rejected() {
        let conn = seed();
        assert!(run(&conn, 1, "rtf", &tmp("x.rtf")).is_err());
    }

    /// Optional real-data check: set HALE_EXPORT_DB to a hale-story.db path.
    #[test]
    fn exports_a_real_book_when_available() {
        let Ok(db_path) = std::env::var("HALE_EXPORT_DB") else {
            return;
        };
        let conn = Connection::open(db_path).unwrap();
        let (title, _author, _desc, rows) = collect(&conn, 1).unwrap();
        assert!(!rows.is_empty(), "book 1 has no pages");
        for fmt in ["txt", "docx", "pdf"] {
            let dest = tmp(&format!("real.{fmt}"));
            run(&conn, 1, fmt, &dest).unwrap();
            let size = std::fs::metadata(&dest).unwrap().len();
            assert!(size > 1000, "{fmt} suspiciously small: {size}");
            println!("{title} -> {fmt}: {size} bytes");
        }
    }
}
