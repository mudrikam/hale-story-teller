import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, ClipboardPaste, Copy, LoaderCircle, Pause, Play, Plus, RefreshCw, SkipBack, Tag, Trash2, Volume2, VolumeX, Zap } from "lucide-react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { Hint, InlineRename } from "@/components/inline"
import { ErrorDialog } from "@/components/dialogs"
import { PromptDialog } from "@/components/PromptDialog"
import { useLibrary } from "@/lib/store"
import { activeUnit, fmtTime, READER_FONTS } from "@/lib/story"
import type { SentenceUnit } from "@/lib/store"
import { synthesizeAndSavePage } from "@/lib/ttsEngine"
import { api, type Word } from "@/lib/api"
import type { View } from "@/lib/nav"

/** Cross-navigation intent (ReaderView remounts per page via key={view.pageId}). */
let pendingAuto: "play" | "gen" | null = null

export function ReaderView({
  view,
  navigate,
}: {
  view: Extract<View, { name: "reader" }>
  navigate: (v: View) => void
}) {
  const {
    books,
    chapters,
    pages,
    settings,
    dataRoot,
    modelReady,
    addPage,
    updatePageText,
    updatePageTitle,
    getWords,
    getSentences,
    refresh,
  } = useLibrary()
  const book = books.find((b) => b.id === view.bookId)
  const chapter = chapters.find((c) => c.id === view.chapterId)
  const page = pages.find((p) => p.id === view.pageId)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const resumePos = useRef(0)
  const goNextRef = useRef<() => void>(() => {})
  const autoAdvanceRef = useRef<() => void>(() => {})
  const [words, setWords] = useState<Word[]>([])
  const [time, setTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [genProgress, setGenProgress] = useState("")
  /** Audio file on disk vanished (status ready but load failed) -> fall back to Generate. */
  const [audioMissing, setAudioMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const [draft, setDraft] = useState(page?.text ?? "")
  const [editing, setEditing] = useState(false)
  /** Play the audio as soon as generation finishes (manual and auto flows). */
  const [wantPlay, setWantPlay] = useState(false)
  const draftDirty = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const genTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const [promptOpen, setPromptOpen] = useState(false)

  const ready = page?.status === "ready" && !!page.audio_path && !audioMissing
  const duration = audioDuration || (words.length ? words[words.length - 1].end : 0) || page?.duration || 0

  // Missing node (deleted while open) -> leave the reader.
  useEffect(() => {
    if (!book || !chapter || !page) navigate({ name: "home" })
  }, [book, chapter, page, navigate])

  // Reset edit state when switching pages.
  useEffect(() => {
    setEditing(false)
    setAudioMissing(false)
  }, [page?.id])

  // Realtime sync: when an external writer (MCP agent) rewrites the page text,
  // mirror the new text into the draft unless the user is editing it themselves.
  // After a Clear, an incoming rewrite is always shown (the page is intentionally empty).
  useEffect(() => {
    if (!page || editing) return
    if (draftDirty.current && draft !== "") return
    setDraft((prev) => (prev === page.text ? prev : page.text))
  }, [page, editing, draft])

  // Consume cross-navigation intent on mount: play a generated page, or
  // auto-generate a draft page with text (then auto-play via wantPlay).
  useEffect(() => {
    if (pendingAuto === "play") {
      pendingAuto = null
      setWantPlay(true)
    } else if (pendingAuto === "gen") {
      pendingAuto = null
      if (ready) setWantPlay(true)
      else if (page && page.text.trim()) generate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Start playback as soon as audio is ready and playback was requested.
  useEffect(() => {
    if (!ready || !wantPlay) return
    setWantPlay(false)
    audioRef.current?.play().catch((err: unknown) => setError(String(err)))
  }, [ready, wantPlay])

  // Apply player volume to the audio element (media props are not reactive in React).
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume
      audioRef.current.muted = muted
    }
  }, [volume, muted, ready])

  // Smooth karaoke tracking: `timeupdate` fires only ~4x/s (short words get skipped),
  // so while playing we sample currentTime every animation frame instead.
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      const a = audioRef.current
      if (a) setTime(a.currentTime)
      positionOverlayRef.current()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  const readerFontStack = READER_FONTS[settings.readerFontFamily]?.stack ?? READER_FONTS.georgia.stack

  const pasteFromClipboard = () => {
    if (!page) return
    navigator.clipboard
      .readText()
      .then((text) => {
        if (!text.trim()) return
        draftDirty.current = true
        setDraft(text)
        updatePageText(page.id, text).catch((err: unknown) =>
          setError(err instanceof Error ? err.message : String(err)),
        )
      })
      .catch((err: unknown) =>
        setError(
          `Clipboard access failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
  }

  const clearPage = () => {
    if (!page) return
    draftDirty.current = true
    setDraft("")
    setEditing(false)
    // Clear = fresh page: wipe text AND the old narration (audio, words, status).
    // Without this the page stays "ready" and Regenerate hits stale audio state.
    updatePageText(page.id, "")
      .then(() => api.resetPageAudio(page.id))
      .then(() => refresh())
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      )
  }

  // Load karaoke units for the current page.
  useEffect(() => {
    if (!page || !ready) return
    let live = true
    getWords(page.id)
      .then((w) => {
        if (live) setWords(w)
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [page, ready, getWords])

  // Resume: chapter-level progress applies when it points at this page.
  useEffect(() => {
    if (!chapter || !page || !ready) return
    let live = true
    api
      .getProgress(chapter.id)
      .then((progress) => {
        if (live && progress && progress.page_id === page.id) {
          resumePos.current = progress.position
          if (audioRef.current) audioRef.current.currentTime = progress.position
          setTime(progress.position)
        }
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [chapter, page, ready])

  // Autosave text edits (2s debounce) while in draft mode.
  useEffect(() => {
    if (!page || ready) return
    const t = setTimeout(() => {
      if (!draftDirty.current) return
      draftDirty.current = false
      updatePageText(page.id, draft).catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      )
    }, 2000)
    return () => clearTimeout(t)
  }, [draft, page, ready, updatePageText])

  // Autosave playback position every 2s while playing.
  useEffect(() => {
    if (!chapter || !page || !playing) return
    const iv = setInterval(() => {
      const t = audioRef.current?.currentTime
      if (t != null) api.saveProgress(chapter.id, page.id, t).catch(() => {})
    }, 2000)
    return () => clearInterval(iv)
  }, [chapter, page, playing])

  // Save position once more when leaving the reader.
  useEffect(() => {
    return () => {
      const t = audioRef.current?.currentTime
      if (chapter && page && t != null) {
        api.saveProgress(chapter.id, page.id, t).catch(() => {})
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.pageId])

  // Highlight granularity: the engine returns REAL per-word timestamps plus
  // pre-grouped sentence units (computed server-side from the same timings).
  // Word mode maps words directly; sentence mode maps the engine's sentence units.
  const [sentences, setSentences] = useState<SentenceUnit[]>([])
  useEffect(() => {
    if (!page || !ready) return
    let live = true
    getSentences(page.id)
      .then((s) => {
        if (live) setSentences(s)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [page, ready, getSentences])

  const displayUnits = useMemo(() => {
    if (!page) return []
    const unit = (u: { start: number; end: number; char_start: number; char_end: number }) => ({
      start: u.start,
      end: u.end,
      charStart: u.char_start,
      charEnd: u.char_end,
    })
    if (settings.readerHighlight === "word") return words.map(unit)
    if (sentences.length) return sentences.map(unit)
    // Fallback when sentence units are absent (older generations): group words here.
    const out: { start: number; end: number; charStart: number; charEnd: number }[] = []
    let group: Word[] = []
    const flush = () => {
      if (!group.length) return
      const first = group[0]
      const last = group[group.length - 1]
      out.push({
        start: first.start,
        end: last.end,
        charStart: first.char_start,
        charEnd: last.char_end,
      })
      group = []
    }
    for (let i = 0; i < words.length; i++) {
      const w = words[i]
      group.push(w)
      const upto = i + 1 < words.length ? words[i + 1].char_start : page.text.length
      if (/[.!?]/.test(page.text.slice(w.char_end, upto))) flush()
    }
    flush()
    return out
  }, [page, words, sentences, settings.readerHighlight])

  const active = useMemo(() => activeUnit(displayUnits, time), [displayUnits, time])

  // Sliding highlight (word mode): one overlay element glides behind the active
  // word, sized to its measured rect - never blinking off between words.
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const activeRef = useRef(-1)
  activeRef.current = active
  const positionOverlay = useCallback(() => {
    if (settings.readerHighlight !== "word" || activeRef.current < 0) return
    const el = document.getElementById(`sent-${activeRef.current}`)
    const ov = overlayRef.current
    if (!el || !ov) return
    ov.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`
    ov.style.width = `${el.offsetWidth}px`
    ov.style.height = `${el.offsetHeight}px`
    ov.style.opacity = "1"
  }, [settings.readerHighlight])
  const positionOverlayRef = useRef(positionOverlay)
  positionOverlayRef.current = positionOverlay

  // Reposition on seek / page change / mode change; the rAF loop covers playback.
  useEffect(() => {
    positionOverlayRef.current()
  }, [active, ready])

  // Autoscroll active sentence to center while playing.
  useEffect(() => {
    if (!playing || active < 0) return
    document
      .getElementById(`sent-${active}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [active, playing])

  // Flat page list for prev/next navigation.
  const flat = useMemo(() => {
    if (!book) return [] as { chapterId: number; pageId: number }[]
    return chapters
      .filter((c) => c.book_id === book.id)
      .sort((a, b) => a.idx - b.idx)
      .flatMap((c) =>
        pages
          .filter((p) => p.chapter_id === c.id)
          .sort((a, b) => a.idx - b.idx)
          .map((p) => ({ chapterId: c.id, pageId: p.id })),
      )
  }, [book, chapters, pages])
  const idx = flat.findIndex((f) => f.pageId === view.pageId)
  const prev = idx > 0 ? flat[idx - 1] : null
  const next = idx >= 0 && idx < flat.length - 1 ? flat[idx + 1] : null

  const goPrev = () => {
    if (!prev || !book) return
    navigate({ name: "reader", bookId: book.id, chapterId: prev.chapterId, pageId: prev.pageId })
  }

  // Right past the last page: auto-create an empty page in this chapter.
  const goNext = () => {
    if (!book || !chapter) return
    if (next) {
      navigate({ name: "reader", bookId: book.id, chapterId: next.chapterId, pageId: next.pageId })
      return
    }
    const count = pages.filter((p) => p.chapter_id === chapter.id).length
    addPage(chapter.id, `Page ${count + 1}`)
      .then((created) =>
        navigate({
          name: "reader",
          bookId: book.id,
          chapterId: chapter.id,
          pageId: created.id,
        }),
      )
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  // End-of-playback auto-advance: next page ready -> play it; next page draft
  // with text -> auto-generate (then auto-play); empty/absent -> stay. The old
  // auto-create of a blank page when narration finished is gone.
  const autoAdvance = () => {
    if (!book || !next) return
    const nextPage = pages.find((p) => p.id === next.pageId)
    if (!nextPage) return
    if (nextPage.status === "ready" && nextPage.audio_path) pendingAuto = "play"
    else if (nextPage.text.trim()) pendingAuto = "gen"
    else return
    navigate({ name: "reader", bookId: book.id, chapterId: next.chapterId, pageId: next.pageId })
  }

  // Explicit New page: inserts after the CURRENT page and opens it (draft ready to paste).
  const addPageAfterCurrent = () => {
    if (!book || !chapter) return
    const chapterPageList = pages
      .filter((p) => p.chapter_id === chapter.id)
      .sort((a, b) => a.idx - b.idx)
    const title = `Page ${chapterPageList.length + 1}`
    addPage(chapter.id, title)
      .then((created) =>
        navigate({
          name: "reader",
          bookId: book.id,
          chapterId: chapter.id,
          pageId: created.id,
        }),
      )
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }
  goNextRef.current = goNext
  autoAdvanceRef.current = autoAdvance

  const generate = async (autoPlay = true) => {
    if (!book || !chapter || !page || !dataRoot) return
    const text = !ready && draftDirty.current ? draft : page.text
    // Regenerate keeps the listening position (no auto-play, no jump back to 0).
    const resumeAt = autoPlay ? 0 : audioRef.current?.currentTime ?? 0
    try {
      if (!text.trim()) {
        throw new Error("Page text is empty. Paste a story before generating.")
      }
      setGenerating(true)
      setGenProgress("Synthesizing... 0s")
      if (autoPlay) setWantPlay(true)
      if (genTimer.current) clearInterval(genTimer.current)
      const started = Date.now()
      genTimer.current = setInterval(
        () => setGenProgress(`Synthesizing... ${Math.floor((Date.now() - started) / 1000)}s`),
        1000,
      )
      if (draftDirty.current) {
        await updatePageText(page.id, text)
        draftDirty.current = false
      }
      const units = await synthesizeAndSavePage(
        book.id,
        page.id,
        text,
        dataRoot,
        settings.voice,
        settings.speed,
      )
      setWords(units)
      setAudioMissing(false)
      await refresh()
      // Regenerate: restore the listening position on the fresh file, paused.
      const audioEl = audioRef.current
      if (!autoPlay && resumeAt > 0 && audioEl) {
        audioEl.pause()
        audioEl.currentTime = resumeAt
      }
    } catch (err) {
      setWantPlay(false)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (genTimer.current) {
        clearInterval(genTimer.current)
        genTimer.current = null
      }
      setGenerating(false)
    }
  }

  const copy = () => {
    if (!page) return
    navigator.clipboard?.writeText(page.text)
    setToast("Copied to clipboard")
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(""), 1400)
  }

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) audio.play().catch((err: unknown) => setError(String(err)))
    else audio.pause()
  }

  const seek = (t: number) => {
    const audio = audioRef.current
    setTime(t)
    if (audio) audio.currentTime = t
  }

  if (!book || !chapter || !page) return null

  // Karaoke segments: highlight spans plus the plain text between them.
  const segments: { key: number; text: string; unit: number }[] = []
  if (ready && displayUnits.length) {
    let cursor = 0
    displayUnits.forEach((w, i) => {
      if (w.charStart < 0 || w.charStart < cursor) return
      if (w.charStart > cursor) {
        segments.push({ key: segments.length, text: page.text.slice(cursor, w.charStart), unit: -1 })
      }
      segments.push({
        key: segments.length,
        text: page.text.slice(w.charStart, w.charEnd),
        unit: i,
      })
      cursor = w.charEnd
    })
    if (cursor < page.text.length) {
      segments.push({ key: segments.length, text: page.text.slice(cursor), unit: -1 })
    }
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b px-6 py-3">
        {chapter.cover_path ? (
          <img
            src={convertFileSrc(chapter.cover_path)}
            alt=""
            className="size-10 shrink-0 rounded-md object-cover"
            draggable={false}
          />
        ) : (
          <BookCover
            title={book.title}
            coverPath={book.cover_path}
            seed={book.id}
            className="size-10 rounded-md text-sm"
          />
        )}
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{book.title}</div>
          <div className="truncate text-xs text-muted-foreground">
            {chapter.title} - <InlineRename value={page.title} onCommit={(t) => updatePageTitle(page.id, t).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))} />
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Hint label="Previous page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              disabled={!prev}
              onClick={goPrev}
            >
              <ChevronLeft />
            </Button>
          </Hint>
          <Select
            value={String(view.pageId)}
            onValueChange={(v) => {
              const target = flat.find((f) => f.pageId === Number(v))
              if (target)
                navigate({
                  name: "reader",
                  bookId: view.bookId,
                  chapterId: target.chapterId,
                  pageId: target.pageId,
                })
            }}
          >
            <SelectTrigger className="h-9 w-[130px] rounded-full px-3 text-xs" aria-label="Select page">
              <SelectValue placeholder="Page" />
            </SelectTrigger>
            <SelectContent>
              {chapters
                .filter((c) => c.book_id === book.id)
                .sort((a, b) => a.idx - b.idx)
                .map((c) => {
                  const chapterPageList = pages
                    .filter((p) => p.chapter_id === c.id)
                    .sort((a, b) => a.idx - b.idx)
                  if (chapterPageList.length === 0) return null
                  return (
                    <SelectGroup key={c.id}>
                      <SelectLabel>{c.title}</SelectLabel>
                      {chapterPageList.map((p) => (
                        <SelectItem key={p.id} value={String(p.id)}>
                          {p.title}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )
                })}
            </SelectContent>
          </Select>
          <Hint label={next ? "Next page" : "New page"}>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={goNext}
            >
              <ChevronRight />
            </Button>
          </Hint>
          <Hint label="New page after this one">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={addPageAfterCurrent}
            >
              <Plus />
            </Button>
          </Hint>
          <Hint label="Page illustration prompt">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() => setPromptOpen(true)}
            >
              <Tag />
            </Button>
          </Hint>
          <div className="mx-1 h-5 w-px shrink-0 bg-border" />
          <Hint label="Paste from clipboard">
            <Button variant="ghost" size="icon" className="rounded-full" onClick={pasteFromClipboard}>
              <ClipboardPaste />
            </Button>
          </Hint>
          <Hint label="Clear page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full text-destructive hover:text-destructive"
              onClick={clearPage}
            >
              <Trash2 />
            </Button>
          </Hint>
        </div>
      </div>

      {ready ? (
        <div className="relative flex-1 overflow-y-auto px-6 py-10 sm:px-14">
          <div className="relative isolate mx-auto max-w-[680px]">
            {settings.readerHighlight === "word" && (
              <div
                ref={overlayRef}
                aria-hidden
                className="pointer-events-none absolute z-[-1] rounded bg-yellow-200 opacity-0 dark:bg-yellow-300/25"
                style={{ transition: "transform 110ms ease-out, width 110ms ease-out, height 110ms ease-out, opacity 150ms ease-out" }}
              />
            )}
            <p
              className="whitespace-pre-wrap text-justify text-foreground/90"
              style={{
                fontFamily: readerFontStack,
                fontSize: settings.readerFontSize,
                lineHeight: settings.readerLineHeight,
              letterSpacing: `${settings.readerLetterSpacing}px`,
            }}
          >
            {segments.map((seg) =>
              seg.unit < 0 ? (
                <Fragment key={seg.key}>{seg.text}</Fragment>
              ) : (
                <span
                  key={seg.key}
                  id={`sent-${seg.unit}`}
                  className={cn(
                    "rounded px-0.5 transition-colors",
                    // Word mode draws its highlight as a sliding overlay; the
                    // span keeps only its padding. Sentence mode keeps span colors.
                    settings.readerHighlight !== "word" &&
                      seg.unit === active &&
                      "bg-yellow-200 text-foreground dark:bg-yellow-300/25 dark:text-foreground",
                  )}
                >
                  {seg.text}
                </span>
              ),
            )}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-6 py-10">
          <div className="mx-auto max-w-[680px]">
            {!draft.trim() && !editing ? (
              <div className="mt-20 text-center">
                <p className="font-serif text-base italic text-muted-foreground/80">
                  This page is empty. Paste your story or start writing.
                </p>
                <div className="mt-6 flex items-center justify-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    onClick={pasteFromClipboard}
                  >
                    <ClipboardPaste /> Paste
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="rounded-full"
                    onClick={() => setEditing(true)}
                  >
                    Write
                  </Button>
                </div>
              </div>
            ) : editing ? (
              <Textarea
                autoFocus
                value={draft}
                onChange={(e) => {
                  draftDirty.current = true
                  setDraft(e.target.value)
                }}
                onBlur={() => setEditing(false)}
                placeholder="Start writing..."
                className="min-h-[55vh] resize-none border-0 bg-transparent p-0 font-serif shadow-none focus-visible:ring-0"
                style={{
                  fontFamily: readerFontStack,
                  fontSize: settings.readerFontSize,
                  lineHeight: settings.readerLineHeight,
                  letterSpacing: `${settings.readerLetterSpacing}px`,
                }}
              />
            ) : (
              <p
                className="cursor-text whitespace-pre-wrap text-justify text-foreground/90"
                title="Click to edit"
                onClick={() => setEditing(true)}
                style={{
                  fontFamily: readerFontStack,
                  fontSize: settings.readerFontSize,
                  lineHeight: settings.readerLineHeight,
                  letterSpacing: `${settings.readerLetterSpacing}px`,
                }}
              >
                {draft}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Player bar (sticky bottom): generate-or-player. */}
      <div className="flex shrink-0 items-center gap-3 border-t bg-card px-6 py-3">
        {ready ? (
          <>
            <Hint label="Previous page">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                disabled={!prev}
                onClick={goPrev}
              >
                <ChevronLeft />
              </Button>
            </Hint>
            <Hint label="Skip to start">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => seek(0)}
              >
                <SkipBack />
              </Button>
            </Hint>
            <Hint label={playing ? "Pause" : "Play"}>
              <Button
                size="icon"
                className="size-10 rounded-full"
                onClick={togglePlay}
              >
                {playing ? <Pause /> : <Play />}
              </Button>
            </Hint>
            <Hint label="Next page">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={goNext}
              >
                <ChevronRight />
              </Button>
            </Hint>
            <Slider
              className="flex-1"
              min={0}
              max={Math.max(duration, 0.1)}
              step={0.1}
              value={[Math.min(time, duration)]}
              onValueChange={([v]) => seek(v)}
            />
            <span className="min-w-20 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
              {fmtTime(time)} / {fmtTime(duration)}
            </span>
            {generating && genProgress && (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {genProgress}
              </span>
            )}
            <Hint label={muted ? "Unmute" : "Mute"}>
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => setMuted((m) => !m)}
              >
                {muted ? <VolumeX /> : <Volume2 />}
              </Button>
            </Hint>
            <div className="w-20 shrink-0">
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={[muted ? 0 : volume]}
                onValueChange={([v]) => {
                  setMuted(false)
                  setVolume(v)
                }}
              />
            </div>
            <Hint label="Copy page text">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={copy}
              >
                <Copy />
              </Button>
            </Hint>
            <Hint label="Regenerate audio">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                disabled={generating}
                onClick={() => {
                  generate(false).catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : String(err)),
                  )
                }}
              >
                {generating ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              </Button>
            </Hint>
            <audio
              ref={audioRef}
              src={convertFileSrc(page.audio_path as string)}
              preload="metadata"
              onLoadedMetadata={(e) => {
                const el = e.currentTarget
                setAudioDuration(el.duration || 0)
                if (resumePos.current > 0) {
                  el.currentTime = resumePos.current
                  setTime(resumePos.current)
                }
              }}
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false)
                autoAdvanceRef.current()
              }}
              onError={() => {
                // File gone from disk: treat the page as un-narrated (Generate bar returns).
                setAudioMissing(true)
                setError(`Audio file not found: ${page.audio_path ?? "(missing audio path)"}`)
              }}
            />
          </>
        ) : (
          <>
            {!modelReady ? (
              <Hint label="Narration needs the TTS engine - install it in Settings">
                <Button
                  size="lg"
                  className="h-10 gap-2 rounded-full px-6"
                  onClick={() => navigate({ name: "settings" })}
                >
                  <Zap /> Set up TTS engine
                </Button>
              </Hint>
            ) : (
              <Button
                size="lg"
                className="h-10 gap-2 rounded-full px-6"
                disabled={generating}
                onClick={() => {
                  generate().catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : String(err)),
                  )
                }}
              >
                {generating ? <LoaderCircle className="animate-spin" /> : <Zap />} Generate
              </Button>
            )}
            {generating && genProgress && (
              <span className="truncate text-xs text-muted-foreground">{genProgress}</span>
            )}
            <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
              0:00 / 0:00
            </span>
          </>
        )}
      </div>

      <div
        className={cn(
          "pointer-events-none fixed bottom-20 right-6 rounded-full bg-primary px-4 py-1.5 text-xs text-primary-foreground transition-opacity",
          toast ? "opacity-100" : "opacity-0",
        )}
      >
        {toast}
      </div>

      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      {page && (
        <PromptDialog
          open={promptOpen}
          onOpenChange={setPromptOpen}
          entityKind="page"
          entityId={page.id}
          title="Page prompt"
          description="Scene description for illustration. The book art style and chapter setting are added automatically when composing."
          fields={[
            { key: "scene", label: "Scene", placeholder: "Rinka kneels in tall grass, a yellow dog asleep nearby" },
            { key: "mood", label: "Mood", placeholder: "calm, wistful, golden hour" },
            { key: "characters", label: "Characters in scene", placeholder: "Rinka, The Dog" },
            { key: "camera", label: "Camera / framing", placeholder: "wide shot, low angle" },
          ]}
        />
      )}
    </div>
  )
}
