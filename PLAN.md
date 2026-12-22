# PLAN - Hale Story Teller (v6, produk - WebGPU engine)

Audiobook + story manager. Produk mandiri: Tauri 2 (Rust) + React + TS + Vite + Tailwind + shadcn/ui (vanilla) + SQLite (rusqlite) + mesin TTS Kokoro ONNX via WebGPU (kokoro-js, TANPA Python).

## Prinsip produk (mengikat)

1. **Tanpa hardcoded path.** Semua path diturunkan dari `data_root` pilihan pengguna atau resource aplikasi. Gate `grep` path mesin = wajib kosong.
2. **Fail-fast total.** Prasyarat hilang = error keras yang menyebut apa yang hilang + cara memperbaiki. Tanpa fallback senyap/mock/retry diam.
3. **First-run = kerangka kosong siap pakai.** Setup Wizard: pilih folder data - unduh model ONNX (~310MB, sekali) - pilih voice (`af_heart` default). Setelah itu library kosong siap buat/generate/play.
4. **Deliverable.** Repo = produk. Tanpa salinan dari proyek eksperimen lain.
5. UI **100% English**, style **bawaan shadcn** (vanilla, tanpa override tema kustom), **mode terang + gelap** (toggle, persist), Lucide, kontrol rounded-full, tanpa emoji.
6. **Versi selalu terbaru.** Semua dependency (tauri, react, vite, tailwind, shadcn, kokoro-js, rusqlite) dipasang versi stable terbaru SAAT EKSEKUSI - angka versi di plan bukan pin; jika API kokoro-js terbaru berubah, G1 gate menyesuaikan implementasinya.

## Kontrak ide (dari kamu)

```
Buku (judul, penulis, gambar cover)
 └─ Bab (judul)
     └─ Halaman (judul + isi teks)     <- unit paste, unit audio, unit highlight
```

- Sidebar = menu (Home, Search, Settings) + **rak pohon buku**: Buku - Bab - Halaman (collapsible, klik halaman = buka Reader; tombol + per level untuk tambah cepat).
- Cover buku: pilih gambar - disalin ke folder data - tampil di kartu + Reader.
- Semua data di SATU folder pilihanmu (folder picker saat first-run). Nol data di AppData.
- Semua pengaturan persist di SQLite: voice (24, default `af_heart`), speed, data_root, progress, cover.
- Play: halaman berjalan - selesai - otomatis lanjut halaman berikutnya - highlight kata mengikuti suara - pause/seek/resume.
- Cari: FTS5 - frasa - bab/halaman + snippet - klik untuk lompat.
- Ringan: mesin ~350MB total (bukan 2.5GB), tanpa Python, tanpa server, inferensi WebGPU di webview.

## Kenapa v6 lebih kecil dari v4 (keputusan arsitektur)

v4 (dibatalkan): jalur Python = `torch` CUDA 2.3GB + kokoro + model 327MB = ~2.5GB. v6: jalur web = model **ONNX** (~310MB fp32) diinferensi **WebGPU** langsung di WebView2 - PyTorch, Python, venv, HTTP server semuanya hilang. Kualitas suara sama (bobot model sama, voice `af_heart` termasuk). GPU RTX 4070 SUPER tetap yang bekerja.

## Fondasi teknis terverifikasi (fakta)

- Word timestamps: jalur Python punya (MToken) tapi sudah tidak dipakai. **G1 VERDICT (kokoro-js 1.2.1, terverifikasi Node): generate() = RawAudio (audio Float32Array + sampling_rate) TANPA word/phoneme timestamps; stream() juga tanpa timings.** Keputusan final: highlight **per kalimat** - sintesis per kalimat, offset absolut dari durasi masing-masing (presisi, bukan estimasi). Tabel `words` menyimpan baris per kalimat.
- Voice: 54 voice Kokoro v1.0 tersedia di jalur ONNX termasuk `af_heart`; voice file kecil (~1-4MB per voice).
- Fonemisasi English: `kokoro-js` mem-bundle misaki JS + espeak-ng WASM (tanpa install terpisah).
- Model: `kokoro-v1_0.onnx` ~310MB (fp32) - **kualitas penuh, satu-satunya varian di produk**; tanpa varian quantized/int8.
- WebView2 (basis Edge) mendukung WebGPU di Windows - **tetap diverifikasi runtime (GATE G1)**: `if (!navigator.gpu) fail`.
- Pitfall: WAV besar (buku 1 jam ~170MB) - v1 terima; MP3 = follow-up.
- Skill implementer: `tauri-desktop-development`, `cve-desktop-architecture-v5`, `anti-slop-kyu`, `tts-generation`.
- Tools: cargo 1.95.0, node v24.14.0.

## Arsitektur

Tauri 2 (Rust) = SQLite (rusqlite, bundled) via typed commands, file manager (audio/cover/data_root), dialog, asset protocol. Frontend = Library, Buku, Reader (justify serif + karaoke), Cari, Settings, Setup Wizard + **synthesis worker** (`src/lib/tts/worker.ts`: Web Worker yang memuat kokoro-js + model ONNX, menerima `{text, voice, speed}`, mengembalikan `{audioBlob, duration, words[]}` via postMessage/transferable).

Struktur data (SATU folder pilihan pengguna):
```
<data_root>\
  hale-story.db
  audio\<bookId>\<pageId>.wav
  covers\<bookId>.<ext>
  engine\
    kokoro-v1_0.onnx      (~310MB, diunduh Setup Wizard sekali)
    voices\<voice>.bin    (af_heart dll)
```

- Tanpa Python. Tanpa server HTTP. Tanpa proses anak. Synthesis = fungsi JS di webview (worker terpisah agar UI tak freeze).
- Word map: jika G1 lolos - per kata dari phoneme timestamps; jika tidak - per kalimat (offset dari durasi per kalimat, dihitung worker saat sintesis per segmen).
- Fail-fast: `navigator.gpu` tidak ada, model file tidak ada, WebGPU device request gagal - semua error keras dengan pesan jelas; tidak ada fallback CPU senyap.

## Skema DB

```sql
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  cover_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, title TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, title TEXT NOT NULL DEFAULT 'Page',
  text TEXT NOT NULL,
  audio_path TEXT, duration REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft');

CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, text TEXT NOT NULL,
  start REAL NOT NULL, end REAL NOT NULL,
  char_start INTEGER NOT NULL, char_end INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_words_page ON words(page_id, idx);
CREATE INDEX IF NOT EXISTS idx_pages_chapter ON pages(chapter_id, idx);

CREATE TABLE IF NOT EXISTS progress (
  chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL, position REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  title, text, content='pages', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2');

CREATE TRIGGER pages_ai AFTER INSERT ON pages BEGIN
  INSERT INTO pages_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;
CREATE TRIGGER pages_ad AFTER DELETE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
END;
CREATE TRIGGER pages_au AFTER UPDATE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
  INSERT INTO pages_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

## Urutan pengerjaan (TODO - berurutan, TDD, commit per item hijau)

> Eksekusi boleh swarm (multi-subagent): Fase 1 serial (T1-T2 fondasi), Fase 2 paralel 3 lane di `git worktree` terpisah (T3-T5 Rust DB / T6-T7 server / T7 G1 probe), G1 diputuskan dulu, Fase 3 paralel (T14-T16 UI / T17-T18), Fase 5 serial (E2E + release). Merge berurutan, parent verifikasi `cargo test` + `npm run build` + commit tiap fase.

- [ ] T0. Preflight: cargo/node, WebView2 runtime ada.
- [ ] T1. Scaffold Tauri 2 react-ts; `npm install`; `git init` + commit `chore: scaffold`.
- [ ] T2. Tailwind v4 + shadcn init + components (`button card input textarea dialog select slider scroll-area sidebar`) + ThemeProvider terang/gelap (class strategy, default `system`, persist ke settings `theme`, toggle di topbar); `npm run build` exit 0. Commit `feat: tailwind + shadcn + theme`.
- [ ] T3. Sanity gate: `grep -rn "Z:\\\\" src src-tauri 2>/dev/null` - KOSONG. Commit `test: no hardcoded paths`.
- [ ] T4. DB: `src-tauri/migrations/001_init.sql` + `src-tauri/src/db.rs`. Test-first `migration_creates_all_tables` (books, chapters, pages, words, progress, pages_fts, settings). `cargo test` merah - hijau. Commit `feat(db): schema + fts5`.
- [ ] T5. Models + CRUD commands (books/chapters/pages + settings). Test-first unit rusqlite. Commit `feat(commands): crud`.
- [ ] T6. Rust file layer: `set_data_root(path)` (buat `engine\`, `audio\`, `covers\`), `set_cover(book_id, src)`, `save_page_audio(page_id, bytes) -> path`, `get_progress`/`save_progress`. Test-first dengan tempdir. Commit `feat: file layer`.
- [ ] T7. **GATE G1 - kelayakan WebGPU + timestamps** (halaman `/probe`, dihapus setelah lolos):
  1. `navigator.gpu` ada di webview?
  2. `npm i kokoro-js` - `KokoroTTS.create()` dengan model dari file lokal (unduh sekali ke `data_root\engine\`) - generate 1 kalimat voice `af_heart` - audio terdengar.
  3. Periksa hasil: apakah ada word/phoneme timestamps di output? (baca API kokoro-js versi terpasang; catat temuan di plan).
  Hasil G1 menentukan: highlight per kata (ts ada) atau per kalimat (ts tidak ada). **Commit `test: g1 webgpu probe` + catatan hasil di PLAN.md.**
- [ ] T8. Setup Wizard: pilih `data_root` (folder picker) - unduh model ONNX + voice `af_heart` (progress event) - verifikasi file - simpan settings (voice, speed 1.0, data_root). Fail-fast semua langkah (error = stderr/HTTP mentah). Commit `feat: setup wizard`.
- [ ] T9. Synthesis worker: `src/lib/tts/worker.ts` - muat kokoro-js + model di worker (UI tak freeze), `synthesize(text, voice, speed) -> {audioBlob, duration, wordMap}`. Commit `feat(tts): webgpu worker`.
- [ ] T10. IPC Rust: CRUD + `save_page_audio(page_id, bytes) -> path` + `search_pages(query)` (FTS5 snippet) + `save/get_progress` + `get_words`/`save_words`. `src/lib/api.ts` typed. `npm run build` exit 0. Commit `feat(ipc): typed api`.
- [ ] T11. Shell: shadcn `Sidebar` collapsible = menu (Home, Search, Settings - Lucide) + **rak pohon buku**: daftar Buku - Bab - Halaman (expand/collapse, klik halaman = buka Reader di posisi tersimpan, tombol `Plus` per level untuk tambah cepat, klik kanan/`MoreHorizontal` untuk rename/hapus) + topbar dengan toggle tema. State tree dibagikan ke konten (klik halaman di rak = Reader terbuka). Commit `feat(ui): sidebar shelf`.
- [ ] T12. Home: grid kartu buku dengan cover (fallback inisial), dialog "New Book" (title/author/pick cover), delete + confirm. Persist dicek restart. Commit `feat(ui): home`.
- [ ] T13. Buku view: header (cover + judul + ganti cover), daftar bab, "New Chapter", klik - Reader. Commit `feat(ui): buku view`.
- [ ] T14. Reader + karaoke + **player bar sticky bawah**: teks justify serif Georgia; kata aktif `bg-primary` (per kata jika G1, per kalimat jika tidak) + **autoscroll** (kata aktif selalu `scrollIntoView({block:'center', behavior:'smooth'})`); **player bar**: jika `status != ready` bar berisi tombol "Generate" besar; jika ready - Play/Pause + seek slider + waktu + tombol `ChevronLeft`/`ChevronRight` pindah halaman + tombol `Copy` (salin teks halaman ke clipboard); **pindah kanan ke halaman kosong/tidak ada - otomatis buat halaman kosong** (`add_page`, judul auto "Page N") jadi alurnya cuma paste cerita; autosave 2s; resume; selesai audio halaman - lanjut halaman berikutnya. Verifikasi manual: highlight sinkron + autoscroll mengikuti + next membuat halaman kosong. Commit `feat(ui): reader`.
- [ ] T15. Editor halaman: tambah/edit (judul + textarea), reorder, "New Page" cepat; halaman kosong hasil auto-create langsung siap paste. Commit `feat(ui): editor halaman`.
- [ ] T16. Generate flow: "Generate" per halaman + "Generate Chapter" (antrean berurutan), status pill `rounded-full` (draft abu / generating amber / ready hijau / error merah), error mentah di Dialog. Verifikasi: halaman 700 char < 3 detik (WebGPU hangat). Commit `feat(ui): generate`.
- [ ] T17. Settings: Voice (`Select`, 54 voice, default af_heart), Speed 0.5-2.0, tombol "Open data folder", lokasi model (info + ganti = unduh ulang peringatan). Commit `feat(ui): settings`.
- [ ] T18. Search page: FTS5 - frasa - bab/halaman/snippet - klik - Reader. Commit `feat(ui): search`.
- [ ] T19. E2E gate: buku "Test" (cover) - bab - halaman sample story - generate - play highlight - cari - restart - resume. Cek fisik: `<data_root>\hale-story.db`, `audio\1\1.wav`, `covers\1.png`. Commit `test(e2e): full flow`.
- [ ] T20. `npm run tauri build` memakai **ikon bawaan Tauri** (ganti nanti kapan pun via `npx tauri icon <png>`) - installer jalan. Commit `chore: release`.

## Detail kunci (copas untuk implementer)

### G1 - probe (T7)
```ts
if (!("gpu" in navigator)) throw new Error("WebGPU tidak tersedia di WebView2");
const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("WebGPU adapter gagal");
import { KokoroTTS } from "kokoro-js";
// model dari file lokal data_root\engine\kokoro-v1_0.onnx (unduh manual sekali untuk gate)
// catat: API timestamps yang tersedia di versi terpasang
```

### Setup wizard - unduh model (T8)
```ts
// sumber: https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/onnx/kokoro-v1_0.onnx
// tujuan: <data_root>\engine\kokoro-v1_0.onnx (progress per chunk, resume HTTP Range)
// voices: <data_root>\engine\voices\af_heart.bin (dst saat voice dipilih)
```

### Synthesis worker (T9)
```ts
// worker.ts: menerima {text, voice, speed, modelPath}
// KokoroTTS.generate({ text, voice, speed }) -> audio float32 + (jika ada) timestamps
// kirim kembali: { pcm: Float32Array (transferable), duration, words }
```

### Highlight inti (T14)
```ts
function activeWord(words: Word[], t: number): number {
  let lo = 0, hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t < words[mid].start) hi = mid;
    else if (t >= words[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}
// span aktif: "bg-primary text-primary-foreground rounded-sm" (mengikuti tema terang/gelap)
```

### Asset protocol (`src-tauri/tauri.conf.json`)
```json
"app": { "security": {
  "assetProtocol": { "enable": true,
    "scope": ["$DATA_ROOT/audio/**", "$DATA_ROOT/covers/**"] },
  "csp": null } }
```

## Validasi
- G1 gate (WebGPU + timestamps) - hasil tercatat di plan sebelum lanjut T8.
- `cargo test` (db, crud, file layer) merah-hijau per tugas.
- `npm run build` tiap tugas UI; manual gate T12/T14/T16/T19.
- T19 E2E: artefak fisik di bawah data_root; highlight sinkron; resume jalan.

## Risiko & tradeoff
- **G1 belum terbukti** (timestamps di kokoro-js + WebGPU di WebView2): risiko nomor satu; gate di awal, sebelum UI dibangun. Fallback jujur: highlight per kalimat.
- WebGPU di WebView2: didukung Edge modern; jika device request gagal - fail-fast dengan pesan (GPU RTX 4070 SUPER mendukung).
- Model fp32 310MB diunduh sekali; opsi int8 ~90MB (kualitas sedikit turun) - bisa jadi pilihan Settings nanti.
- Kokoro-js quality: bobot sama dengan Python (ONNX export resmi); fonemisasi English via misaki-js - parity diasumsikan, dibuktikan saat G1 (dengar sample).
- WAV besar (buku 1 jam ~170MB); MP3 = follow-up (encoder wasm/ffmpeg), skema tak berubah.
- Audio worker - Rust - file: ArrayBuffer transferable, tanpa duplikasi base64 (kelebihan v6 vs v4).
- Ganti data_root tidak memindahkan data - peringatan di UI.
- Z:\Build = area eksperimenmu; installer rilis tidak terikat folder ini.

## Keputusan (final - diputuskan, bukan pertanyaan)
1. **1 paste = 1 halaman. Tidak ada pemecahan** - otomatis maupun tombol split. Cerita panjang tetap SATU halaman: Kokoro memecah internal saat sintesis (tanpa batas), generate linear (novel 7.5 menit audio = ~10 detik di GPU), highlight tetap per kata di seluruh halaman, UI tetap responsif karena synthesis di worker.
2. Ikon app: **ikon bawaan Tauri dulu**; ganti kapan pun via `npx tauri icon <png>`.
3. **Kualitas penuh, tanpa kompromi**: wizard memakai model fp32 (~310MB). Tidak ada varian low-quality (int8/quantized) di produk - tidak ditawarkan, tidak diimplementasikan.

## Definisi selesai (MVP)
Wizard - pilih folder - model ~310MB terunduh - paste story jadi halaman - generate (WebGPU, tanpa Python) - play dengan highlight kata + autoscroll - player bar bawah (generate-or-player) - prev/next halaman dengan auto-buat halaman kosong - tombol copy - cari frasa - resume - cover - semua persist - installer jalan. Produk mandiri, nol hardcoded path, fail-fast.
