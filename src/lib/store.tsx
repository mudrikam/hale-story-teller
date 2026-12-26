// Real data layer: React context over the Tauri IPC api (replaces the old mock store).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  type Book,
  type Chapter,
  type Page,
  type SearchHit,
  type Settings,
  type Word,
} from "./api";
import { DEFAULT_SETTINGS } from "./story";

export type BootStatus = "loading" | "unconfigured" | "ready" | "error";

interface LibraryContextValue {
  status: BootStatus;
  bootError: string | null;
  modelReady: boolean;
  dataRoot: string | null;
  engineRoot: string | null;
  books: Book[];
  chapters: Chapter[];
  pages: Page[];
  settings: Settings;
  refresh: () => Promise<void>;
  completeSetup: (engineRoot: string, dataRoot: string) => Promise<void>;
  switchLibrary: (id: string) => Promise<void>;
  createBook: (title: string, author: string) => Promise<Book>;
  deleteBook: (id: number) => Promise<void>;
  addChapter: (bookId: number, title: string) => Promise<Chapter>;
  updateBookTitle: (id: number, title: string) => Promise<void>;
  updateBookDescription: (id: number, description: string) => Promise<void>;
  updateChapterTitle: (id: number, title: string) => Promise<void>;
  deleteChapter: (id: number) => Promise<void>;
  addPage: (chapterId: number, title?: string, text?: string) => Promise<Page>;
  deletePage: (id: number) => Promise<void>;
  updatePageText: (id: number, text: string) => Promise<void>;
  updatePageTitle: (id: number, title: string) => Promise<void>;
  setCover: (bookId: number, srcPath: string) => Promise<void>;
  setChapterCover: (chapterId: number, srcPath: string) => Promise<void>;
  setSetting: (key: string, value: string) => Promise<void>;
  getWords: (pageId: number) => Promise<Word[]>;
  getSentences: (pageId: number) => Promise<SentenceUnit[]>;
  searchPages: (query: string) => Promise<SearchHit[]>;
}

export interface SentenceUnit {
  idx: number;
  start: number;
  end: number;
  char_start: number;
  char_end: number;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

// Sentence units are immutable per page render, so cache them per session.
const wordsCache = new Map<number, Word[]>();
const sentencesCache = new Map<number, SentenceUnit[]>();

/** Seed the session caches right after generation (the reader already has the data). */
export function primeNarration(pageId: number, words: Word[], sentences: SentenceUnit[]) {
  wordsCache.set(pageId, words);
  sentencesCache.set(pageId, sentences);
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<BootStatus>("loading");
  const [bootError, setBootError] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [dataRoot, setDataRoot] = useState<string | null>(null);
  const [engineRoot, setEngineRoot] = useState<string | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pages, setPages] = useState<Page[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const mounted = useRef(true);

  const reload = useCallback(async () => {
    const bookList = await api.listBooks();
    const chapterLists = await Promise.all(bookList.map((b) => api.listChapters(b.id)));
    const chapterList = chapterLists.flat();
    const pageLists = await Promise.all(chapterList.map((c) => api.listPages(c.id)));
    if (!mounted.current) return { books: bookList, chapters: chapterList, pages: pageLists.flat() };
    setBooks(bookList);
    setChapters(chapterList);
    setPages(pageLists.flat());
    return { books: bookList, chapters: chapterList, pages: pageLists.flat() };
  }, []);

  const loadSettings = useCallback(async () => {
    const rows = await api.getSettings();
    const map = new Map(rows);
    const next: Settings = {
      voice: map.get("voice") ?? DEFAULT_SETTINGS.voice,
      speed: Number(map.get("speed") ?? DEFAULT_SETTINGS.speed) || DEFAULT_SETTINGS.speed,
      readerFontSize:
        Number(map.get("readerFontSize") ?? DEFAULT_SETTINGS.readerFontSize) ||
        DEFAULT_SETTINGS.readerFontSize,
      readerFontFamily: map.get("readerFontFamily") ?? DEFAULT_SETTINGS.readerFontFamily,
      readerLineHeight:
        Number(map.get("readerLineHeight") ?? DEFAULT_SETTINGS.readerLineHeight) ||
        DEFAULT_SETTINGS.readerLineHeight,
      readerLetterSpacing:
        Number(map.get("readerLetterSpacing") ?? DEFAULT_SETTINGS.readerLetterSpacing) || 0,
      readerHighlight: map.get("readerHighlight") ?? DEFAULT_SETTINGS.readerHighlight,
      themeColor: map.get("themeColor") ?? DEFAULT_SETTINGS.themeColor,
      pageBgLight: map.get("pageBgLight") ?? DEFAULT_SETTINGS.pageBgLight,
      pageBgDark: map.get("pageBgDark") ?? DEFAULT_SETTINGS.pageBgDark,
      pagePatternPath: map.get("pagePatternPath") ?? DEFAULT_SETTINGS.pagePatternPath,
      pagePatternSize:
        Number(map.get("pagePatternSize") ?? DEFAULT_SETTINGS.pagePatternSize) ||
        DEFAULT_SETTINGS.pagePatternSize,
      pageGrain: Number(map.get("pageGrain") ?? DEFAULT_SETTINGS.pageGrain) || 0,
      highlightOpacity:
        Number(map.get("highlightOpacity") ?? DEFAULT_SETTINGS.highlightOpacity) ||
        DEFAULT_SETTINGS.highlightOpacity,
    };
    setSettings(next);
    return next;
  }, []);

  const boot = useCallback(async (silent = false) => {
    if (!silent) setStatus("loading");
    try {
      const config = await api.getAppConfig();
      // Both folders are user-defined: the wizard runs until BOTH are set.
      if (!config.engineRoot || !config.dataRoot) {
        if (!mounted.current) return;
        setEngineRoot(config.engineRoot);
        setDataRoot(config.dataRoot);
        setBootError(
          !config.engineRoot && !config.dataRoot
            ? "No engine or data folder configured yet."
            : !config.engineRoot
              ? "No engine folder configured yet."
              : "No data folder configured yet.",
        );
        setStatus("unconfigured");
        return;
      }
      const status = await api.ttsStatus();
      const ready = status.ready;
      if (!mounted.current) return;
      setDataRoot(config.dataRoot);
      setEngineRoot(config.engineRoot);
      setModelReady(ready);
      await Promise.all([reload(), loadSettings()]);
      setStatus("ready");
    } catch (err) {
      if (!mounted.current) return;
      // Fail-fast: no data root configured (or IPC dead) -> setup wizard shows the reason.
      setBootError(err instanceof Error ? err.message : String(err));
      setStatus("unconfigured");
    }
  }, [loadSettings, reload]);

  useEffect(() => {
    mounted.current = true;
    boot();
    // Realtime sync: external writers (MCP server inside this app) emit this event
    // after any write; the store reloads so the UI always shows fresh data.
    let last = 0;
    const unlisten = listen("hale-library-changed", () => {
      const now = Date.now();
      if (now - last < 400) return; // debounce bursts
      last = now;
      if (mounted.current) reload();
    });
    // Model installs finish while the app is open - keep modelReady honest so
    // draft pages show Generate instead of a stale "Set up TTS engine" CTA.
    const unlistenModel = listen<{ stage: string }>("hale-model-status", async (e) => {
      if (e.payload.stage !== "done" && e.payload.stage !== "error") return;
      try {
        const s = await api.ttsStatus();
        if (mounted.current) setModelReady(s.ready);
      } catch {
        // ignore - next refresh catches up
      }
    });
    return () => {
      mounted.current = false;
      unlisten.then((f) => f()).catch(() => {});
      unlistenModel.then((f) => f()).catch(() => {});
    };
  }, [boot, reload]);

  const completeSetup = useCallback(
    async (engineRoot: string, dataRoot: string) => {
      await api.completeSetup(engineRoot, dataRoot);
      // Re-boot through the same path as app startup: config, DB, engine status.
      await boot();
    },
    [boot],
  );

  const refresh = useCallback(async () => {
    await Promise.all([reload(), loadSettings()]);
    // Engine installs can complete while the app is open - keep modelReady honest.
    const s = await api.ttsStatus();
    if (mounted.current) setModelReady(s.ready);
  }, [loadSettings, reload]);

  const createBook = useCallback(
    async (title: string, author: string) => {
      const id = await api.createBook(title, author);
      const { books: fresh } = await reload();
      const book = fresh.find((b) => b.id === id);
      if (!book) throw new Error(`create_book: book ${id} missing after refresh`);
      return book;
    },
    [reload],
  );

  const deleteBook = useCallback(
    async (id: number) => {
      await api.deleteBook(id);
      await reload();
    },
    [reload],
  );

  const addChapter = useCallback(
    async (bookId: number, title: string) => {
      const id = await api.addChapter(bookId, title);
      const { chapters: fresh } = await reload();
      const chapter = fresh.find((c) => c.id === id);
      if (!chapter) throw new Error(`add_chapter: chapter ${id} missing after refresh`);
      return chapter;
    },
    [reload],
  );

  const updateBookTitle = useCallback(async (id: number, title: string) => {
    await api.updateBookTitle(id, title);
    setBooks((prev) => prev.map((b) => (b.id === id ? { ...b, title } : b)));
  }, []);

  const updateBookDescription = useCallback(async (id: number, description: string) => {
    await api.updateBookDescription(id, description);
    setBooks((prev) => prev.map((b) => (b.id === id ? { ...b, description } : b)));
  }, []);

  const updateChapterTitle = useCallback(async (id: number, title: string) => {
    await api.updateChapterTitle(id, title);
    setChapters((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
  }, []);

  const deleteChapter = useCallback(
    async (id: number) => {
      await api.deleteChapter(id);
      await reload();
    },
    [reload],
  );

  const addPage = useCallback(
    async (chapterId: number, title?: string, text = "") => {
      const count = pages.filter((p) => p.chapter_id === chapterId).length;
      const id = await api.addPage(chapterId, title ?? `Page ${count + 1}`, text);
      const { pages: fresh } = await reload();
      const page = fresh.find((p) => p.id === id);
      if (!page) throw new Error(`add_page: page ${id} missing after refresh`);
      return page;
    },
    [pages, reload],
  );

  const deletePage = useCallback(
    async (id: number) => {
      await api.deletePage(id);
      wordsCache.delete(id);
      sentencesCache.delete(id);
      await reload();
    },
    [reload],
  );

  const updatePageText = useCallback(async (id: number, text: string) => {
    await api.updatePageText(id, text);
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, text } : p)));
  }, []);

  const updatePageTitle = useCallback(async (id: number, title: string) => {
    await api.updatePageTitle(id, title);
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, title } : p)));
  }, []);

  const setCover = useCallback(
    async (bookId: number, srcPath: string) => {
      await api.setCover(bookId, srcPath);
      await reload();
    },
    [reload],
  );

  const setChapterCover = useCallback(
    async (chapterId: number, srcPath: string) => {
      await api.setChapterCover(chapterId, srcPath);
      await reload();
    },
    [reload],
  );

  const setSetting = useCallback(
    async (key: string, value: string) => {
      await api.setSetting(key, value);
      await loadSettings();
    },
    [loadSettings],
  );

  // Switch the active library: Rust rebinds DB+MCP, the store re-boots SILENTLY
  // (no global loading screen - the activation modal stays on screen).
  const switchLibrary = useCallback(
    async (id: string) => {
      await api.switchLibrary(id);
      // words/sentences caches belong to the OLD library - drop them.
      wordsCache.clear();
      sentencesCache.clear();
      await boot(true);
    },
    [boot],
  );

  const getWords = useCallback(async (pageId: number) => {
    const cached = wordsCache.get(pageId);
    if (cached) return cached;
    const words = await api.getWords(pageId);
    wordsCache.set(pageId, words);
    return words;
  }, []);

  const getSentences = useCallback(async (pageId: number) => {
    const cached = sentencesCache.get(pageId);
    if (cached) return cached;
    const sentences = await api.getSentences(pageId);
    sentencesCache.set(pageId, sentences);
    return sentences;
  }, []);

  const searchPages = useCallback((query: string) => api.searchPages(query), []);

  return (
    <LibraryContext.Provider
      value={useMemo(
        () => ({
          status,
          bootError,
          modelReady,
          dataRoot,
          engineRoot,
          books,
          chapters,
          pages,
          settings,
          refresh,
          completeSetup,
          switchLibrary,
          createBook,
          deleteBook,
          addChapter,
          updateBookTitle,
          updateBookDescription,
          updateChapterTitle,
          deleteChapter,
          addPage,
          deletePage,
          updatePageText,
          updatePageTitle,
          setCover,
          setChapterCover,
          setSetting,
          getWords,
          getSentences,
          searchPages,
        }),
        [
          status,
          bootError,
          modelReady,
          dataRoot,
          engineRoot,
          books,
          chapters,
          pages,
          settings,
          refresh,
          completeSetup,
          switchLibrary,
          createBook,
          deleteBook,
          addChapter,
          updateBookTitle,
          updateBookDescription,
          updateChapterTitle,
          deleteChapter,
          addPage,
          deletePage,
          updatePageText,
          updatePageTitle,
          setCover,
          setChapterCover,
          setSetting,
          getWords,
          getSentences,
          searchPages,
        ],
      )}
    >
      {children}
    </LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used within LibraryProvider");
  return ctx;
}
