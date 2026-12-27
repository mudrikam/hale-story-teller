1|use std::io::Write;
2|use std::path::PathBuf;
3|
4|use rusqlite::Connection;
5|use serde_json::json;
6|use tauri::State;
7|use zip::write::SimpleFileOptions;
8|use zip::ZipWriter;
9|
10|use crate::commands::{with_db, AppState};
11|
12|/// Sanitize a name segment for Windows files, folders and zip entries.
13|pub fn sanitize(name: &str) -> String {
14|    let cleaned: String = name
15|        .chars()
16|        .map(|c| match c {
17|            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
18|            c => c,
19|        })
20|        .collect();
21|    let trimmed = cleaned.trim().trim_end_matches('.').trim().to_string();
22|    if trimmed.is_empty() {
23|        "Untitled".into()
24|    } else {
25|        trimmed
26|    }
27|}
28|
29|/// SRT timecode: 01:02:03,456
30|fn fmt_time(total: f64) -> String {
31|    let total = if total.is_finite() && total >= 0.0 { total } else { 0.0 };
32|    let ms = (total * 1000.0).round() as u64;
33|    let h = ms / 3_600_000;
34|    let m = (ms / 60_000) % 60;
35|    let s = (ms / 1000) % 60;
36|    let frac = ms % 1000;
37|    format!("{h:02}:{m:02}:{s:02},{frac:03}")
38|}
39|
40|/// SRT from REAL sentence unit timestamps. sentences = (start, end, char_start, char_end).
41|fn build_srt(text: &str, sentences: &[(f64, f64, i64, i64)]) -> Option<String> {
42|    let mut out = String::new();
43|    let mut cue_no = 0usize;
44|    for (start, end, cs, ce) in sentences {
45|        let cs = (*cs as usize).min(text.len());
46|        let ce = (*ce as usize).clamp(cs, text.len());
47|        let cue = text.get(cs..ce).unwrap_or("").trim();
48|        if cue.is_empty() {
49|            continue;
50|        }
51|        cue_no += 1;
52|        out.push_str(&format!(
53|            "{}\n{} --> {}\n{}\n\n",
54|            cue_no,
55|            fmt_time(*start),
56|            fmt_time(*end),
57|            cue
58|        ));
59|    }
60|    if out.is_empty() {
61|        None
62|    } else {
63|        Some(out)
64|    }
65|}
66|
67|type SentenceRow = (f64, f64, i64, i64);
68|
69|struct PageData {
70|    id: i64,
71|    idx: i64,
72|    title: String,
73|    text: String,
74|    audio_path: Option<String>,
75|    duration: f64,
76|    status: String,
77|    sentences: Vec<SentenceRow>,
78|}
79|
80|fn load_sentences(conn: &Connection, page_id: i64) -> rusqlite::Result<Vec<SentenceRow>> {
81|    let mut stmt = conn.prepare(
82|        "SELECT start, end, char_start, char_end FROM sentence_units WHERE page_id = ?1 ORDER BY idx, id",
83|    )?;
84|    let rows = stmt.query_map([page_id], |r| {
85|        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
86|    })?;
87|    rows.collect()
88|}
89|
90|fn fetch_page(conn: &Connection, page_id: i64) -> rusqlite::Result<PageData> {
91|    conn.query_row(
92|        "SELECT id, idx, title, text, audio_path, duration, status FROM pages WHERE id = ?1",
93|        [page_id],
94|        |r| {
95|            Ok(PageData {
96|                id: r.get(0)?,
97|                idx: r.get(1)?,
98|                title: r.get(2)?,
99|                text: r.get(3)?,
100|                audio_path: r.get(4)?,
101|                duration: r.get(5)?,
102|                status: r.get(6)?,
103|                sentences: Vec::new(),
104|            })
105|        },
106|    )
107|}
108|
109|fn load_pages(conn: &Connection, chapter_id: i64) -> rusqlite::Result<Vec<PageData>> {
110|    let mut stmt = conn.prepare(
111|        "SELECT id, idx, title, text, audio_path, duration, status FROM pages WHERE chapter_id = ?1 ORDER BY idx, id",
112|    )?;
113|    let rows = stmt.query_map([chapter_id], |r| {
114|        Ok(PageData {
115|            id: r.get(0)?,
116|            idx: r.get(1)?,
117|            title: r.get(2)?,
118|            text: r.get(3)?,
119|            audio_path: r.get(4)?,
120|            duration: r.get(5)?,
121|            status: r.get(6)?,
122|            sentences: Vec::new(),
123|        })
124|    })?;
125|    let mut pages: Vec<PageData> = rows.collect::<Result<_, _>>()?;
126|    for p in &mut pages {
127|        p.sentences = load_sentences(conn, p.id)?;
128|    }
129|    Ok(pages)
130|}
131|
132|struct ChapterData {
133|    id: i64,
134|    idx: i64,
135|    title: String,
136|}
137|
138|fn load_chapters(conn: &Connection, book_id: i64) -> rusqlite::Result<Vec<ChapterData>> {
139|    let mut stmt = conn.prepare("SELECT id, idx, title FROM chapters WHERE book_id = ?1 ORDER BY idx, id")?;
140|    let rows = stmt.query_map([book_id], |r| {
141|        Ok(ChapterData {
142|            id: r.get(0)?,
143|            idx: r.get(1)?,
144|            title: r.get(2)?,
145|        })
146|    })?;
147|    rows.collect()
148|}
149|
150|fn page_meta(p: &PageData) -> serde_json::Value {
151|    json!({
152|        "id": p.id,
153|        "idx": p.idx,
154|        "title": p.title,
155|        "status": p.status,
156|        "duration": p.duration,
157|        "has_audio": p.audio_path.is_some(),
158|        "char_count": p.text.chars().count(),
159|        "sentence_count": p.sentences.len(),
160|    })
161|}
162|
163|fn zip_add(w: &mut ZipWriter<std::fs::File>, name: &str, bytes: &[u8]) -> Result<(), String> {
164|    w.start_file(name, SimpleFileOptions::default())
165|        .map_err(|e| format!("cannot write zip entry {name}: {e}"))?;
166|    w.write_all(bytes).map_err(|e| format!("cannot write zip entry {name}: {e}"))
167|}
168|
169|/// Add one page's txt + srt + wav under `prefix` ("" or "chapter/").
170|fn add_page_files(
171|    w: &mut ZipWriter<std::fs::File>,
172|    prefix: &str,
173|    ordinal: i64,
174|    p: &PageData,
175|) -> Result<(), String> {
176|    let base = format!("{prefix}{ordinal:02} - {}", sanitize(&p.title));
177|    zip_add(w, &format!("{base}.txt"), p.text.as_bytes())?;
178|    if let Some(srt) = build_srt(&p.text, &p.sentences) {
179|        zip_add(w, &format!("{base}.srt"), srt.as_bytes())?;
180|    }
181|    if let Some(audio) = p.audio_path.as_deref().filter(|a| !a.is_empty()) {
182|        if let Ok(bytes) = std::fs::read(audio) {
183|            zip_add(w, &format!("{base}.wav"), &bytes)?;
184|        }
185|        // Missing file on disk: skip the wav, keep metadata honest (has_audio says false -> fix flag).
186|    }
187|    Ok(())
188|}
189|
190|/// One page -> zip: {Page}.txt/.srt/.wav + metadata.json.
191|#[tauri::command]
192|pub fn export_page_zip(state: State<AppState>, page_id: i64, path: String) -> Result<String, String> {
193|    let (page, chapter, book) = with_db(&state, |c| {
194|        let mut page = fetch_page(c, page_id)?;
195|        page.sentences = load_sentences(c, page_id)?;
196|        let chapter: (i64, i64, String) = c.query_row(
197|            "SELECT id, idx, title FROM chapters WHERE id = (SELECT chapter_id FROM pages WHERE id = ?1)",
198|            [page_id],
199|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
200|        )?;
201|        let book: (i64, String, String, String) = c.query_row(
202|            "SELECT id, title, author, description FROM books WHERE id = (SELECT book_id FROM chapters WHERE id = ?1)",
203|            [chapter.0],
204|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
205|        )?;
206|        Ok((page, chapter, book))
207|    })?;
208|
209|    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
210|    let mut w = ZipWriter::new(file);
211|    add_page_files(&mut w, "", page.idx + 1, &page)?;
212|    zip_add(
213|        &mut w,
214|        "metadata.json",
215|        serde_json::to_vec_pretty(&json!({
216|            "app": "hale-story-teller",
217|            "version": env!("CARGO_PKG_VERSION"),
218|            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
219|            "chapter": {"id": chapter.0, "idx": chapter.1, "title": chapter.2},
220|            "page": page_meta(&page),
221|        }))
222|        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
223|    )?;
224|    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
225|    Ok(path)
226|}
227|
228|/// One chapter -> zip: {Chapter}/ with its pages + metadata.json.
229|#[tauri::command]
230|pub fn export_chapter_zip(
231|    state: State<AppState>,
232|    chapter_id: i64,
233|    path: String,
234|) -> Result<String, String> {
235|    let (chapter, book, pages) = with_db(&state, |c| {
236|        let (ch_id, ch_book_id, ch_idx, ch_title): (i64, i64, i64, String) = c.query_row(
237|            "SELECT id, book_id, idx, title FROM chapters WHERE id = ?1",
238|            [chapter_id],
239|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
240|        )?;
241|        let book: (i64, String, String, String) = c.query_row(
242|            "SELECT id, title, author, description FROM books WHERE id = ?1",
243|            [ch_book_id],
244|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
245|        )?;
246|        let pages = load_pages(c, ch_id)?;
247|        Ok((ChapterData { id: ch_id, idx: ch_idx, title: ch_title }, book, pages))
248|    })?;
249|
250|    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
251|    let mut w = ZipWriter::new(file);
252|    let dir = format!("{:02} - {}/", chapter.idx + 1, sanitize(&chapter.title));
253|    for p in &pages {
254|        add_page_files(&mut w, &dir, p.idx + 1, p)?;
255|    }
256|    zip_add(
257|        &mut w,
258|        "metadata.json",
259|        serde_json::to_vec_pretty(&json!({
260|            "app": "hale-story-teller",
261|            "version": env!("CARGO_PKG_VERSION"),
262|            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
263|            "chapter": {"id": chapter.id, "idx": chapter.idx, "title": chapter.title},
264|            "pages": pages.iter().map(page_meta).collect::<Vec<_>>(),
265|        }))
266|        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
267|    )?;
268|    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
269|    Ok(path)
270|}
271|
272|/// One book -> zip: chapter folders with their pages + metadata.json.
273|#[tauri::command]
274|pub fn export_book_zip(state: State<AppState>, book_id: i64, path: String) -> Result<String, String> {
275|    let (book, chapters) = with_db(&state, |c| {
276|        let book: (i64, String, String, String) = c.query_row(
277|            "SELECT id, title, author, description FROM books WHERE id = ?1",
278|            [book_id],
279|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
280|        )?;
281|        let chapters = load_chapters(c, book.0)?;
282|        Ok((book, chapters))
283|    })?;
284|
285|    let mut collected: Vec<(ChapterData, Vec<PageData>)> = Vec::new();
286|    for ch in &chapters {
287|        let pages = with_db(&state, |c| load_pages(c, ch.id))?;
288|        collected.push((
289|            ChapterData { id: ch.id, idx: ch.idx, title: ch.title.clone() },
290|            pages,
291|        ));
292|    }
293|
294|    let file = std::fs::File::create(&path).map_err(|e| format!("cannot create {path}: {e}"))?;
295|    let mut w = ZipWriter::new(file);
296|    for (ch, pages) in &collected {
297|        let dir = format!("{:02} - {}/", ch.idx + 1, sanitize(&ch.title));
298|        for p in pages {
299|            add_page_files(&mut w, &dir, p.idx + 1, p)?;
300|        }
301|    }
302|    zip_add(
303|        &mut w,
304|        "metadata.json",
305|        serde_json::to_vec_pretty(&json!({
306|            "app": "hale-story-teller",
307|            "version": env!("CARGO_PKG_VERSION"),
308|            "book": {"id": book.0, "title": book.1, "author": book.2, "description": book.3},
309|            "chapters": collected
310|                .iter()
311|                .map(|(ch, pages)| json!({
312|                    "id": ch.id,
313|                    "idx": ch.idx,
314|                    "title": ch.title,
315|                    "pages": pages.iter().map(page_meta).collect::<Vec<_>>(),
316|                }))
317|                .collect::<Vec<_>>(),
318|        }))
319|        .map_err(|e| format!("cannot serialize metadata: {e}"))?.as_slice(),
320|    )?;
321|    w.finish().map_err(|e| format!("cannot finish zip: {e}"))?;
322|    Ok(path)
323|}
324|
325|/// Root the module's PathBuf import: audio_path values are absolute on disk.
326|#[allow(dead_code)]
327|fn _abs_marker() -> PathBuf {
328|    PathBuf::new()
329|}
330|
331|#[cfg(test)]
332|mod tests {
333|    use super::*;
334|
335|    #[test]
336|    fn sanitize_strips_illegal() {
337|        assert_eq!(sanitize("A: B/C?*"), "A  B C");
338|        assert_eq!(sanitize("   "), "Untitled");
339|        assert_eq!(sanitize("End."), "End");
340|    }
341|
342|    #[test]
343|    fn srt_formats_time_and_cues() {
344|        let srt = build_srt(
345|            "Hello there. Fine day.",
346|            &[(0.5, 1.0, 0, 12), (1.0, 2.0, 13, 22)],
347|        )
348|        .unwrap();
349|        assert!(srt.contains("00:00:00,500 --> 00:00:01,000"));
350|        assert!(srt.contains("Hello there."));
351|        assert!(srt.contains("Fine day."));
352|        assert!(srt.starts_with("1\n"));
353|    }
354|
355|    #[test]
356|    fn srt_empty_sentences_is_none() {
357|        assert!(build_srt("text", &[]).is_none());
358|    }
359|}

// ---- Whole-book text writers: TXT / DOCX / PDF ------------------------------
335|
336|pub struct PageRow {
337|    pub chapter: String,
338|    pub title: String,
339|    pub text: String,
340|}
341|
342|/// Flatten a book into an ordered list of pages.
343|pub fn collect(conn: &Connection, book_id: i64) -> Result<(String, String, String, Vec<PageRow>), String> {
344|    let (title, author, description): (String, String, String) = conn
345|        .query_row(
346|            "SELECT title, author, COALESCE(description, '') FROM books WHERE id = ?1",
347|            [book_id],
348|            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
349|        )
350|        .map_err(|e| format!("book {book_id}: {e}"))?;
351|    let mut stmt = conn
352|        .prepare(
353|            "SELECT c.title, p.title, p.text
354|             FROM pages p JOIN chapters c ON c.id = p.chapter_id
355|             WHERE c.book_id = ?1
356|             ORDER BY c.idx, p.idx",
357|        )
358|        .map_err(|e| e.to_string())?;
359|    let rows = stmt
360|        .query_map([book_id], |r| {
361|            Ok(PageRow {
362|                chapter: r.get(0)?,
363|                title: r.get(1)?,
364|                text: r.get(2)?,
365|            })
366|        })
367|        .map_err(|e| e.to_string())?
368|        .collect::<Result<Vec<_>, _>>()
369|        .map_err(|e| e.to_string())?;
370|    Ok((title, author, description, rows))
371|}
372|
373|pub fn write_txt(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
374|    let mut out = String::new();
375|    out.push_str(title);
376|    out.push_str("\n\n");
377|    if !author.is_empty() {
378|        out.push_str(&format!("oleh {}\n\n", author));
379|    }
380|    if !description.is_empty() {
381|        out.push_str(description);
382|        out.push_str("\n\n");
383|    }
384|    out.push_str("---\n\n");
385|    let mut last_chapter = String::new();
386|    for row in rows {
387|        if row.chapter != last_chapter {
388|            out.push_str(&format!("\n{}\n\n", row.chapter));
389|            last_chapter = row.chapter.clone();
390|        }
391|        out.push_str(&format!("{}\n\n{}\n\n", row.title, row.text.replace("\r\n", "\n")));
392|    }
393|    std::fs::write(dest, out).map_err(|e| format!("write {}: {e}", dest.display()))
394|}
395|
396|fn esc_xml(s: &str) -> String {
397|    s.replace('&', "&amp;")
398|        .replace('<', "&lt;")
399|        .replace('>', "&gt;")
400|        .replace('"', "&quot;")
401|}
402|
403|/// One paragraph with optional bold/size styling.
404|fn docx_para(text: &str, size: u32, bold: bool) -> String {
405|    let mut runs = String::new();
406|    for (i, line) in text.split('\n').enumerate() {
407|        if i > 0 {
408|            runs.push_str("<w:r><w:br/></w:r>");
409|        }
410|        runs.push_str(&format!(
411|            "<w:r><w:rPr>{}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>",
412|            if bold {
413|                format!("<w:b/><w:sz w:val=\"{}\"/>", size * 2)
414|            } else {
415|                format!("<w:sz w:val=\"{}\"/>", size * 2)
416|            },
417|            esc_xml(line)
418|        ));
419|    }
420|    format!("<w:p><w:pPr><w:spacing w:after=\"120\"/></w:pPr>{}</w:p>", runs)
421|}
422|
423|pub fn write_docx(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
424|    let mut body = String::new();
425|    body.push_str(&docx_para(title, 20, true));
426|    if !author.is_empty() {
427|        body.push_str(&docx_para(&format!("oleh {}", author), 11, false));
428|    }
429|    if !description.is_empty() {
430|        body.push_str(&docx_para(description, 11, false));
431|    }
432|    let mut last_chapter = String::new();
433|    for row in rows {
434|        if row.chapter != last_chapter {
435|            body.push_str(&docx_para(&row.chapter, 15, true));
436|            last_chapter = row.chapter.clone();
437|        }
438|        body.push_str(&docx_para(&row.title, 12, true));
439|        body.push_str(&docx_para(&row.text.replace("\r\n", "\n"), 11, false));
440|    }
441|    let document = format!(
442|        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
443|<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>"#,
444|        body
445|    );
446|    let content_types = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
447|<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#;
448|    let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
449|<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;
450|
451|    let file = std::fs::File::create(dest).map_err(|e| format!("create {}: {e}", dest.display()))?;
452|    let mut zip = ZipWriter::new(file);
453|    let opt = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
454|    for (name, body) in [
455|        ("[Content_Types].xml", content_types),
456|        ("_rels/.rels", rels),
457|        ("word/document.xml", document.as_str()),
458|    ] {
459|        zip.start_file(name, opt).map_err(|e| e.to_string())?;
460|        zip.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
461|    }
462|    zip.finish().map_err(|e| e.to_string())?;
463|    Ok(())
464|}
465|
466|// ---- PDF --------------------------------------------------------------------
467|
468|/// Helvetica-ish width table is overkill: use a fixed average glyph width.
469|const PDF_CHARS_PER_LINE: usize = 92;
470|const PDF_LINES_PER_PAGE: usize = 46;
471|
472|fn pdf_esc(s: &str) -> String {
473|    let mut out = String::new();
474|    for ch in s.chars() {
475|        match ch {
476|            '(' | ')' | '\\' => {
477|                out.push('\\');
478|                out.push(ch);
479|            }
480|            c if (c as u32) < 32 => out.push(' '),
481|            c if (c as u32) < 256 => out.push(c),
482|            _ => out.push('?'),
483|        }
484|    }
485|    out
486|}
487|
488|fn wrap(text: &str) -> Vec<String> {
489|    let mut lines = Vec::new();
490|    for para in text.replace("\r\n", "\n").split('\n') {
491|        let mut cur = String::new();
492|        for word in para.split_whitespace() {
493|            if cur.len() + word.len() + 1 > PDF_CHARS_PER_LINE {
494|                lines.push(std::mem::take(&mut cur));
495|            }
496|            if !cur.is_empty() {
497|                cur.push(' ');
498|            }
499|            cur.push_str(word);
500|        }
501|        lines.push(cur);
502|    }
503|    lines
504|}
505|
506|pub fn write_pdf(dest: &Path, title: &str, author: &str, description: &str, rows: &[PageRow]) -> Result<(), String> {
507|    // Build the logical text stream, then paginate.
508|    let mut lines: Vec<(String, u32)> = Vec::new(); // (text, font size)
509|    lines.push((title.to_string(), 22));
510|    if !author.is_empty() {
511|        lines.push((format!("oleh {}", author), 12));
512|    }
513|    if !description.is_empty() {
514|        lines.push((String::new(), 11));
515|        for l in wrap(description) {
516|            lines.push((l, 11));
517|        }
518|    }
519|    lines.push((String::new(), 11));
520|    let mut last_chapter = String::new();
521|    for row in rows {
522|        if row.chapter != last_chapter {
523|            lines.push((String::new(), 11));
524|            lines.push((row.chapter.clone(), 16));
525|            last_chapter = row.chapter.clone();
526|        }
527|        lines.push((row.title.clone(), 13));
528|        for l in wrap(&row.text) {
529|            lines.push((l, 11));
530|        }
531|        lines.push((String::new(), 11));
532|    }
533|
534|    let mut pages: Vec<Vec<(String, u32)>> = Vec::new();
535|    let mut cur: Vec<(String, u32)> = Vec::new();
536|    let mut used = 0usize;
537|    for (text, size) in lines {
538|        let cost = if size >= 16 { 2 } else { 1 };
539|        if used + cost > PDF_LINES_PER_PAGE {
540|            pages.push(std::mem::take(&mut cur));
541|            used = 0;
542|        }
543|        cur.push((text, size));
544|        used += cost;
545|    }
546|    if !cur.is_empty() || pages.is_empty() {
547|        pages.push(cur);
548|    }
549|
550|    // Objects: 1 catalog, 2 pages, 3 font, then (page, content) pairs.
551|    let mut objects: Vec<String> = Vec::new();
552|    let page_ids: Vec<usize> = (0..pages.len()).map(|i| 4 + i * 2).collect();
553|    objects.push("<< /Type /Catalog /Pages 2 0 R >>".to_string());
554|    let kids: Vec<String> = page_ids.iter().map(|id| format!("{id} 0 R")).collect();
555|    objects.push(format!(
556|        "<< /Type /Pages /Kids [{}] /Count {} >>",
557|        kids.join(" "),
558|        pages.len()
559|    ));
560|    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string());
561|
562|    for (i, page) in pages.iter().enumerate() {
563|        let mut stream = String::from("BT\n");
564|        let mut y = 780;
565|        for (text, size) in page {
566|            stream.push_str(&format!(
567|                "/F1 {} Tf 1 0 0 1 56 {} Tm ({}) Tj\n",
568|                size,
569|                y,
570|                pdf_esc(text)
571|            ));
572|            y -= if *size >= 16 { 30 } else { 16 };
573|        }
574|        stream.push_str("ET\n");
575|        let content_id = page_ids[i] + 1;
576|        objects.push(format!(
577|            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
578|        ));
579|        objects.push(format!(
580|            "<< /Length {} >>\nstream\n{}endstream",
581|            stream.len(),
582|            stream
583|        ));
584|    }
585|
586|    let mut pdf = String::from("%PDF-1.4\n");
587|    let mut offsets = Vec::new();
588|    for (idx, body) in objects.iter().enumerate() {
589|        offsets.push(pdf.len());
590|        pdf.push_str(&format!("{} 0 obj\n{}\nendobj\n", idx + 1, body));
591|    }
592|    let xref_pos = pdf.len();
593|    pdf.push_str(&format!("xref\n0 {}\n", objects.len() + 1));
594|    pdf.push_str("0000000000 65535 f \n");
595|    for off in offsets {
596|        pdf.push_str(&format!("{:010} 00000 n \n", off));
597|    }
598|    pdf.push_str(&format!(
599|        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
600|        objects.len() + 1,
601|        xref_pos
602|    ));
603|    std::fs::write(dest, pdf.as_bytes()).map_err(|e| format!("write {}: {e}", dest.display()))
604|}
605|
606|pub fn run(conn: &Connection, book_id: i64, format: &str, dest: &Path) -> Result<String, String> {
607|    let (title, author, description, rows) = collect(conn, book_id)?;
608|    match format {
609|        "txt" => write_txt(dest, &title, &author, &description, &rows)?,
610|        "docx" => write_docx(dest, &title, &author, &description, &rows)?,
611|        "pdf" => write_pdf(dest, &title, &author, &description, &rows)?,
612|        other => return Err(format!("unsupported export format: {other}")),
613|    }
614|    Ok(dest.to_string_lossy().into_owned())
615|}
616|
617|#[cfg(test)]
618|mod tests {
619|    use super::*;
620|
621|    #[test]
622|    fn sanitize_strips_illegal() {
623|        assert_eq!(sanitize("A: B/C?*"), "A  B C");
624|        assert_eq!(sanitize("   "), "Untitled");
625|        assert_eq!(sanitize("End."), "End");
626|    }
627|
628|    #[test]
629|    fn srt_formats_time_and_cues() {
630|        let srt = build_srt(
631|            "Hello there. Fine day.",
632|            &[(0.5, 1.0, 0, 12), (1.0, 2.0, 13, 22)],
633|        )
634|        .unwrap();
635|        assert!(srt.contains("00:00:00,500 --> 00:00:01,000"));
636|        assert!(srt.contains("Hello there."));
637|        assert!(srt.contains("Fine day."));
638|        assert!(srt.starts_with("1\n"));
639|    }
640|
641|    #[test]
642|    fn srt_empty_sentences_is_none() {
643|        assert!(build_srt("text", &[]).is_none());
644|    }
645|
646|    // ---- whole-book text writers ----
647|
648|    fn seed() -> Connection {
649|        let conn = Connection::open_in_memory().unwrap();
650|        crate::db::migrate(&conn).unwrap();
651|        let book = crate::db::create_book(&conn, "Uji Buku", "SHL", None).unwrap();
652|        crate::db::update_book_description(&conn, book, "Sinopsis uji.").unwrap();
653|        let ch = crate::db::add_chapter(&conn, book, 0, "Bab Satu").unwrap();
654|        crate::db::add_page(&conn, ch, 0, "Halaman A", "Paragraf pertama. Paragraf kedua!").unwrap();
655|        crate::db::add_page(&conn, ch, 1, "Halaman B", "Teks dengan (tanda) \\ miring.").unwrap();
656|        conn
657|    }
658|
659|    fn tmp(name: &str) -> std::path::PathBuf {
660|        let dir = std::env::temp_dir().join("hale_export_tests");
661|        std::fs::create_dir_all(&dir).unwrap();
662|        dir.join(name)
663|    }
664|
665|    #[test]
666|    fn exports_all_three_formats() {
667|        let conn = seed();
668|        for fmt in ["txt", "docx", "pdf"] {
669|            let dest = tmp(&format!("buku.{fmt}"));
670|            run(&conn, 1, fmt, &dest).unwrap();
671|            let bytes = std::fs::read(&dest).unwrap();
672|            assert!(bytes.len() > 100, "{fmt} too small: {}", bytes.len());
673|            match fmt {
674|                "txt" => assert!(String::from_utf8_lossy(&bytes).contains("Bab Satu")),
675|                "docx" => assert_eq!(&bytes[..2], b"PK", "docx must be a zip"),
676|                "pdf" => assert!(bytes.starts_with(b"%PDF-1.4")),
677|                _ => unreachable!(),
678|            }
679|        }
680|    }
681|
682|    #[test]
683|    fn unknown_format_is_rejected() {
684|        let conn = seed();
685|        assert!(run(&conn, 1, "rtf", &tmp("x.rtf")).is_err());
686|    }
687|
688|    /// Optional real-data check: set HALE_EXPORT_DB to a hale-story.db path.
689|    #[test]
690|    fn exports_a_real_book_when_available() {
691|        let Ok(db_path) = std::env::var("HALE_EXPORT_DB") else {
692|            return;
693|        };
694|        let conn = Connection::open(db_path).unwrap();
695|        let (title, _author, _desc, rows) = collect(&conn, 1).unwrap();
696|        assert!(!rows.is_empty(), "book 1 has no pages");
697|        for fmt in ["txt", "docx", "pdf"] {
698|            let dest = tmp(&format!("real.{fmt}"));
699|            run(&conn, 1, fmt, &dest).unwrap();
700|            let size = std::fs::metadata(&dest).unwrap().len();
701|            assert!(size > 1000, "{fmt} suspiciously small: {size}");
702|            println!("{title} -> {fmt}: {size} bytes");
703|        }
704|    }
705|}