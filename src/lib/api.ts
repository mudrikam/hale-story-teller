// Typed wrappers for the Tauri IPC contract. Command names are exact; argument
// keys are camelCase per the Tauri 2 default (Rust params are snake_case).
import { invoke } from "@tauri-apps/api/core";

export interface Book {
  id: number;
  title: string;
  author: string;
  cover_path: string | null;
  description: string;
  created_at: string;
}

export interface Chapter {
  id: number;
  book_id: number;
  idx: number;
  title: string;
  cover_path: string | null;
}

export interface Character {
  id: number;
  book_id: number;
  idx: number;
  name: string;
  role: string;
  description: string;
  age: string;
  appearance: string;
  voice: string;
  notes: string;
  portrait_path: string | null;
}

export interface Page {
  id: number;
  chapter_id: number;
  idx: number;
  title: string;
  text: string;
  audio_path: string | null;
  duration: number;
  status: string; // "draft" | "ready" (DB); "generating"/"error" are frontend-only
}

/** One sentence unit: absolute audio offsets in seconds + char offsets into the page text. */
export interface Word {
  id?: number;
  page_id?: number;
  idx: number;
  text: string;
  start: number;
  end: number;
  char_start: number;
  char_end: number;
}

export interface Progress {
  chapter_id: number;
  page_id: number;
  position: number;
  updated_at: string;
}

export interface SearchHit {
  book_id: number;
  chapter_id: number;
  page_id: number;
  book_title: string;
  chapter_title: string;
  page_title: string;
  snippet: string;
}

export interface LibraryEntry {
  id: string;
  name: string;
  path: string;
  last_opened_at: number;
}

export interface AppConfig {
  engineRoot: string | null;
  libraries: LibraryEntry[];
  activeLibraryId: string | null;
  dataRoot: string | null;
}

export interface Settings {
  voice: string;
  speed: number;
  readerFontSize: number;
  readerFontFamily: string;
  readerLineHeight: number;
  readerLetterSpacing: number;
  readerHighlight: string;
  /** Global theme accent color (hex) - empty string = shadcn default. Drives
   * --primary app-wide and the karaoke highlight (translucent in dark theme). */
  themeColor: string;
  /** Reader page paper background per theme (hex) - empty string = theme default. */
  pageBgLight: string;
  pageBgDark: string;
  /** Optional pattern image (absolute path) TILED over the reading paper. */
  pagePatternPath: string;
  /** Pattern tile size in px (one axis; height auto). */
  pagePatternSize: number;
  /** Grain overlay amount 0-100 (simulates book paper texture). */
  pageGrain: number;
  /** Karaoke highlight opacity 5-100 for the custom theme color. */
  highlightOpacity: number;
}

export interface ModelCard {
  slug: string;
  title: string;
  subtitle: string;
  kind: string; // runtime | tts | image
  version: string;
  size_estimate: string;
  disk_estimate: string;
  license: string;
  vram_note: string;
  source_url: string;
  icon_url: string;
  runtime_slug: string | null;
  disk_paths: string[];
  install_spec: unknown;
  uninstall_spec: unknown;
  status: string; // not_installed | installing | ready | error
  installed_version: string;
  size_bytes: number;
  error: string;
}

export interface ModelProgress {
  slug: string;
  stage: string;
  detail: string;
  pct: number;
}

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

export const api = {
  completeSetup: (engineRoot: string, dataRoot: string) =>
    call<void>("complete_setup", { engineRoot, dataRoot }),
  getAppConfig: () => call<AppConfig>("get_app_config"),
  setEngineRoot: (path: string) => call<void>("set_engine_root", { path }),
  addLibrary: (path: string) => call<string>("add_library", { path }),
  switchLibrary: (id: string) => call<void>("switch_library", { id }),
  removeLibrary: (id: string) => call<void>("remove_library", { id }),
  getDataRoot: () => call<string>("get_data_root"),
  createBook: (title: string, author: string) => call<number>("create_book", { title, author }),
  listBooks: () => call<Book[]>("list_books"),
  deleteBook: (id: number) => call<void>("delete_book", { id }),
  addChapter: (bookId: number, title: string) => call<number>("add_chapter", { bookId, title }),
  listChapters: (bookId: number) => call<Chapter[]>("list_chapters", { bookId }),
  deleteChapter: (id: number) => call<void>("delete_chapter", { id }),
  updateBookTitle: (id: number, title: string) => call<void>("update_book_title", { id, title }),
  updateBookDescription: (id: number, description: string) =>
    call<void>("update_book_description", { id, description }),
  updateChapterTitle: (id: number, title: string) => call<void>("update_chapter_title", { id, title }),
  addPage: (chapterId: number, title: string, text: string) =>
    call<number>("add_page", { chapterId, title, text }),
  listPages: (chapterId: number) => call<Page[]>("list_pages", { chapterId }),
  updatePageText: (id: number, text: string) => call<void>("update_page_text", { id, text }),
  resetPageAudio: (id: number) => call<void>("reset_page_audio", { id }),
  updatePageTitle: (id: number, title: string) => call<void>("update_page_title", { id, title }),
  deletePage: (id: number) => call<void>("delete_page", { id }),
  getWords: (pageId: number) => call<Word[]>("get_words", { pageId }),
  saveNarration: (
    pageId: number,
    words: [string, number, number, number, number][],
    sentences: [number, number, number, number][],
  ) => call<void>("save_narration", { pageId, words, sentences }),
  getSentences: (pageId: number) =>
    call<{ idx: number; start: number; end: number; char_start: number; char_end: number }[]>("get_sentences", { pageId }),
  savePageAudio: (bookId: number, pageId: number, bytesBase64: string) =>
    call<string>("save_page_audio", { bookId, pageId, bytesBase64 }),
  setCover: (bookId: number, srcPath: string) => call<string>("set_cover", { bookId, srcPath }),
  setChapterCover: (chapterId: number, srcPath: string) =>
    call<string>("set_chapter_cover", { chapterId, srcPath }),
  createCharacter: (bookId: number, character: Omit<Character, "id" | "book_id" | "idx" | "portrait_path">) =>
    call<number>("create_character", { bookId, character }),
  listCharacters: (bookId: number) => call<Character[]>("list_characters", { bookId }),
  updateCharacter: (character: Character) => call<void>("update_character", { character }),
  deleteCharacter: (id: number) => call<void>("delete_character", { id }),
  setCharacterPortrait: (characterId: number, srcPath: string) =>
    call<string>("set_character_portrait", { characterId, srcPath }),
  getMcpInfo: () =>
    call<{ running: boolean; port: number; url: string; db_path: string; data_root: string }>("mcp_info"),
  exportPageZip: (pageId: number, path: string) => call<string>("export_page_zip", { pageId, path }),
  exportChapterZip: (chapterId: number, path: string) => call<string>("export_chapter_zip", { chapterId, path }),
  exportBookZip: (bookId: number, path: string) => call<string>("export_book_zip", { bookId, path }),
  exportBook: (bookId: number, format: string, dest: string) =>
    call<string>("export_book", { bookId, format, dest }),
  getVoiceGuide: () => call<string>("voice_guide"),
  getSkills: () =>
    call<{ id: string; title: string; description: string; text: string }[]>("skills_all"),
  getVoiceCatalog: () =>
    call<
      {
        id: string
        gender: string
        accent: string
        character: string
        age: string
        grade: string
        usable_as_character_audio: boolean
      }[]
    >("voice_catalog"),
  purgeOrphans: (confirm: boolean) =>
    call<{
      dry_run: boolean
      orphan_files: number
      orphan_dirs: number
      removed_files: number
      removed_dirs: number
      bytes: number
    }>("purge_orphans", { confirm }),
  setPrompt: (entityKind: string, entityId: number, field: string, value: string) =>
    call<void>("set_prompt", { entityKind, entityId, field, value }),
  getPrompts: (entityKind: string, entityId: number) =>
    call<Record<string, string>>("get_prompts", { entityKind, entityId }),
  modelCardsList: () => call<ModelCard[]>("model_cards_list"),
  modelInstall: (slug: string) => call<void>("model_install", { slug }),
  modelDelete: (slug: string) => call<void>("model_delete", { slug }),
  modelReinstall: (slug: string) => call<void>("model_reinstall", { slug }),
  mcpStart: (port: number) => call<void>("mcp_start", { port }),
  mcpStop: () => call<void>("mcp_stop"),
  ttsStatus: () =>
    call<{ ready: boolean; provisioning: boolean; server_up: boolean; url: string }>("tts_status"),
  ttsProvision: () => call<void>("tts_provision"),
  ttsGenerate: (text: string, voice: string, speed: number) =>
    call<{ wav_b64: string; sample_rate: number; duration: number; words: number[][]; sentences: number[][] }>("tts_generate", {
      text,
      voice,
      speed,
    }),
  searchPages: (query: string) => call<SearchHit[]>("search_pages", { query }),
  saveProgress: (chapterId: number, pageId: number, position: number) =>
    call<void>("save_progress", { chapterId, pageId, position }),
  getProgress: (chapterId: number) => call<Progress | null>("get_progress", { chapterId }),
  getSettings: () => call<[string, string][]>("get_settings"),
  setSetting: (key: string, value: string) => call<void>("set_setting", { key, value }),
};
