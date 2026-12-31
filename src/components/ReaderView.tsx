import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, Check, ChevronLeft, ChevronRight, ClipboardPaste, Copy, Pencil, Plus, Tag, Trash2 } from "lucide-react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { Hint, InlineRename } from "@/components/inline"
import { ErrorDialog } from "@/components/dialogs"
import { PromptDialog } from "@/components/PromptDialog"
import { usePlayer } from "@/lib/player"
import { useTheme } from "@/lib/theme"
import { useLibrary } from "@/lib/store"
import { activeUnit, highlightCss, PAPER_GRAIN_URI, READER_FONTS, VOICES } from "@/lib/story"
import { parseVoiceScript, stripVoiceScript, hasVoiceScript } from "@/lib/voiceScript"
import { synthesizeMultiVoicePage } from "@/lib/multiVoice"
import type { SentenceUnit } from "@/lib/store"
import { synthesizeAndSavePage } from "@/lib/ttsEngine"
import { api, type Word } from "@/lib/api"
import type { View } from "@/lib/nav"

/** Cross-navigation intent (ReaderView remounts per page via key={view.pageId}). */
let pendingAuto: "play" | "gen" | null = null

/** All valid voice ids for @voice{...} markers (character voices share this set). */
const KNOWN_VOICES = new Set<string>(VOICES)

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
  const player = usePlayer()
  const { resolvedTheme } = useTheme()
  const book = books.find((b) => b.id === view.bookId)
  const chapter = chapters.find((c) => c.id === view.chapterId)
  const page = pages.find((p) => p.id === view.pageId)

  const resumePos = useRef(0)
  /** The audio file the global player currently points at (dedupe reloads). */
  const loadedPathRef = useRef("")
  /** Where a Regenerate should resume on the fresh file (no auto-play). */
  const regenResumeRef = useRef(0)
  const goNextRef = useRef<() => void>(() => {})
  const autoAdvanceRef = useRef<() => void>(() => {})
  const [words, setWords] = useState<Word[]>([])
  /** Imperative playback clock: updated per frame by the rAF loop; `active`
   * state only advances when the active unit CHANGES (never per frame). */
  const timeRef = useRef(0)
  const [active, setActive] = useState(-1)
  const [generating, setGenerating] = useState(false)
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
  /** A text save is in flight: the realtime-sync effect must not revert the
   * draft to the stale page.text between the save call and its store update. */
  const savingRef = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const genTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const [promptOpen, setPromptOpen] = useState(false)

  const ready = page?.status === "ready" && !!page.audio_path && !audioMissing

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
    if (!page || editing || savingRef.current) return
    if (draftDirty.current && draft !== "") return
    setDraft((prev) => (prev === page.text ? prev : page.text))
  }, [page, editing, draft])

  // Cross-navigation intent: play a generated page, or auto-generate a draft.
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

  // The global player owns the audio element: when this page's audio file is
  // (re)loaded, point the player at it. wantPlay decides autoplay; the ref stores
  // where a regenerate should resume. Same path = no reload (playback continues).
  useEffect(() => {
    if (!ready || !page?.audio_path || !book || !chapter) return
    if (loadedPathRef.current === page.audio_path) return
    loadedPathRef.current = page.audio_path
    const autoplay = wantPlay
    setWantPlay(false)
    const at = autoplay ? 0 : regenResumeRef.current || resumePos.current
    regenResumeRef.current = 0
    player.load(
      {
        bookId: book.id,
        pageId: page.id,
        chapterId: chapter.id,
        title: page.title,
        bookTitle: book.title,
        ready: true,
        audioPath: page.audio_path,
      },
      { autoplay, at },
    )
  }, [page?.id, page?.audio_path, ready])

  // Smooth karaoke tracking, imperative: time lives in a ref; React state only
  // updates when the ACTIVE UNIT changes (~2-4x/s), never per frame - a per-frame
  // setState re-rendered the whole 1000+-span reading column 60x/s.
  useEffect(() => {
    if (!player.playing) return
    let raf = 0
    const tick = () => {
      const a = player.el()
      if (a) timeRef.current = a.currentTime
      syncActiveRef.current()
      positionOverlayRef.current()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [player.playing, player])

  // Bar seeks (also while paused) fire `seeked` on the element - resync here.
  useEffect(() => {
    const a = player.el()
    if (!a) return
    const onSeeked = () => {
      timeRef.current = a.currentTime
      syncActiveRef.current()
      positionOverlayRef.current()
    }
    a.addEventListener("seeked", onSeeked)
    return () => a.removeEventListener("seeked", onSeeked)
  }, [player])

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

  // Load karaoke units for the current page: words + sentences in ONE pass so
  // the heavy reading column renders ONCE per open, not once per fetch.
  const [sentences, setSentences] = useState<SentenceUnit[]>([])
  useEffect(() => {
    if (!page || !ready) return
    let live = true
    Promise.all([getWords(page.id), getSentences(page.id)])
      .then(([w, s]) => {
        if (!live) return
        setWords(w)
        setSentences(s)
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [page, ready, getWords, getSentences])

  // Resume: chapter-level progress applies when it points at this page.
  // GUARD: if the global player is already playing THIS file, never poke the
  // element - applying a stale saved position (up to 2s+ old) makes the audio
  // jump backwards and repeat words. Resume only applies to not-yet-loaded files.
  useEffect(() => {
    if (!chapter || !page || !ready || !book || !page.audio_path) return
    let live = true
    const audioPath = page.audio_path
    api
      .getProgress(chapter.id)
      .then((progress) => {
        if (!live || !progress || progress.page_id !== page.id) return
        resumePos.current = progress.position
        timeRef.current = progress.position
        syncActiveRef.current()
        positionOverlayRef.current()
        const a = player.el()
        if (!a) return
        const samePlaying = loadedPathRef.current === audioPath && player.playing
        if (samePlaying) return // playback is ahead of the saved position - leave it
        if (loadedPathRef.current !== audioPath) {
          // file not loaded yet: (re)load it at the saved position
          loadedPathRef.current = audioPath
          player.load(
            {
              bookId: book.id,
              pageId: page.id,
              chapterId: chapter.id,
              title: page.title,
              bookTitle: book.title,
              ready: true,
              audioPath,
            },
            { autoplay: false, at: progress.position },
          )
        } else {
          a.currentTime = progress.position
        }
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [chapter, page, ready])

  // Autosave text edits (2s debounce) - draft pages and EDITED ready pages.
  useEffect(() => {
    if (!page) return
    const t = setTimeout(() => {
      if (!draftDirty.current) return
      draftDirty.current = false
      updatePageText(page.id, draft).catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      )
    }, 2000)
    return () => clearTimeout(t)
  }, [draft, page, ready, updatePageText])

  // Playback position is saved every 2s by the global player while playing.

  // Highlight granularity: the engine returns REAL per-word timestamps plus
  // pre-grouped sentence units (computed server-side from the same timings).
  // Word mode maps words directly; sentence mode maps the engine's sentence units.
  // (words + sentences load together in the combined effect above)

  const displayUnits = useMemo(() => {
    if (!page) return []
    // Karaoke char offsets are computed against the STRIPPED text (the same
    // text the engine synthesized and the reader displays).
    const clean = stripVoiceScript(page.text)
    const unit = (u: { start: number; end: number; char_start: number; char_end: number }) => ({
      start: u.start,
      end: u.end,
      charStart: u.char_start,
      charEnd: u.char_end,
    })
    if (settings.readerHighlight === "word") {
      // No narration rows (lost/failed generation) -> still show the whole
      // text as one plain segment instead of a blank page.
      if (!words.length) {
        return [{ start: 0, end: 0, charStart: 0, charEnd: clean.length }]
      }
      return words.map(unit)
    }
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
      const upto = i + 1 < words.length ? words[i + 1].char_start : clean.length
      if (/[.!?]/.test(clean.slice(w.char_end, upto))) flush()
    }
    flush()
    return out
  }, [page, words, sentences, settings.readerHighlight])

  // Sliding highlight (word mode): one overlay element glides behind the active
  // word, sized to its measured rect - never blinking off between words.
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const activeRef = useRef(-1)
  activeRef.current = active
  /** Last line (offsetTop) the overlay sat on - crossing a line boundary must
   *  SNAP, not glide: a transform transition between two lines sweeps the
   *  highlight across the empty space right of the text column. */
  const overlayTopRef = useRef<number | null>(null)
  const positionOverlay = useCallback(() => {
    if (settings.readerHighlight !== "word" || activeRef.current < 0) return
    const el = document.getElementById(`sent-${activeRef.current}`)
    const ov = overlayRef.current
    if (!el || !ov) return
    const lineChanged =
      overlayTopRef.current !== null && Math.abs(el.offsetTop - overlayTopRef.current) > 2
    overlayTopRef.current = el.offsetTop
    if (lineChanged) {
      ov.style.transition = "opacity 150ms ease-out"
    } else {
      ov.style.transition =
        "transform 110ms ease-out, width 110ms ease-out, height 110ms ease-out, opacity 150ms ease-out"
    }
    ov.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`
    ov.style.width = `${el.offsetWidth}px`
    ov.style.height = `${el.offsetHeight}px`
    ov.style.opacity = "1"
  }, [settings.readerHighlight])
  const positionOverlayRef = useRef(positionOverlay)
  positionOverlayRef.current = positionOverlay

  // Advance the active unit ONLY when it changes: React re-renders ~2-4x/s
  // (per word/sentence) instead of 60x/s; the overlay glides imperatively.
  const syncActive = useCallback(() => {
    const idx = activeUnit(displayUnits, timeRef.current)
    if (idx !== activeRef.current) {
      activeRef.current = idx
      setActive(idx)
    }
  }, [displayUnits])
  const syncActiveRef = useRef(syncActive)
  syncActiveRef.current = syncActive

  // Reposition on seek / page change / mode change; the rAF loop covers playback.
  useEffect(() => {
    positionOverlayRef.current()
  }, [active, ready])

  // Register global-player hooks while the reader is open: auto-advance at the
  // end of audio, and the missing-file fallback (status ready but file gone).
  useEffect(() => {
    player.onEnded(() => autoAdvanceRef.current())
    player.onError((msg) => {
      setAudioMissing(true)
      setError(msg)
    })
    return () => {
      player.onEnded(null)
      player.onError(null)
    }
  }, [player])

  // Publish page metadata (title/ready) so the shared bar renders the truth.
  useEffect(() => {
    if (!page || !book || !chapter) return
    player.setPageInfo({
      bookId: book.id,
      pageId: page.id,
      chapterId: chapter.id,
      title: page.title,
      bookTitle: book.title,
      ready: ready && !audioMissing,
      audioPath: page.audio_path ?? null,
    })
  }, [page, book, chapter, ready, audioMissing, player])

  // Publish the generate controls: CTA (no engine), Generate (draft), Regenerate (ready).
  // Deduped: unchanged publications must not churn the provider ctx per keystroke.
  const lastGenPub = useRef("")
  const generateRef = useRef<(autoPlay?: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    if (!page || !book) return
    const hasText = (ready ? page.text : draft).trim().length > 0
    const mode: "generate" | "regenerate" | "cta" = !modelReady
      ? "cta"
      : ready && !audioMissing
        ? "regenerate"
        : "generate"
    const key = `${mode}|${generating}|${genProgress}|${mode === "generate" && !hasText}`
    if (key === lastGenPub.current) return
    lastGenPub.current = key
    if (mode === "cta") {
      player.setGen({ generating: false, progress: "", modelReady, mode, run: () => {} })
      return
    }
    player.setGen({
      generating,
      progress: genProgress,
      modelReady,
      mode,
      disabled: mode === "generate" && !hasText,
      hint: mode === "generate" && !hasText ? "Write some text first to narrate this page" : undefined,
      run: () => {
        // Read the LATEST generate through a ref - the dedupe above can skip
        // re-publishing, so a stale closure must never synthesize old text.
        generateRef.current(mode === "generate").catch((err: unknown) =>
          setError(err instanceof Error ? err.message : String(err)),
        )
      },
    })
    return () => {
      // The cleanup nulls the published state; a later re-run with the SAME key
      // must still re-publish, or the Regenerate button disappears forever.
      lastGenPub.current = ""
      player.setGen(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generating, genProgress, modelReady, ready, audioMissing, page?.id, draft, page?.text])

  // Autoscroll active sentence to center while playing.
  useEffect(() => {
    if (!player.playing || active < 0) return
    document
      .getElementById(`sent-${active}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [active, player.playing])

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
    // Regenerate keeps the listening position on the fresh file (no auto-play):
    // the load effect consumes regenResumeRef when the new audio_path lands.
    if (!autoPlay) {
      const a = player.el()
      regenResumeRef.current = a?.currentTime ?? 0
    }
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
      let units: Word[]
      if (hasVoiceScript(text)) {
        // Voice-scripted page: per-segment synthesis, one merged wav, one
        // unified karaoke timeline. Unknown ids read as narrator (the banner
        // already says so); genProgress shows per-segment progress.
        units = await synthesizeMultiVoicePage(
          book.id,
          page.id,
          text,
          settings.voice,
          settings.speed,
          KNOWN_VOICES,
          (p) => setGenProgress(`${p.label} - ${Math.floor((Date.now() - started) / 1000)}s`),
        )
      } else {
        units = await synthesizeAndSavePage(
          book.id,
          page.id,
          text,
          dataRoot,
          settings.voice,
          settings.speed,
        )
      }
      setWords(units)
      setAudioMissing(false)
      await refresh()
      // Position restore (regenerate) is handled by the player load effect via
      // regenResumeRef; no manual element pokes here.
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
  // Assign AFTER the definition: the gen publication's run closure reads this
  // ref, and it must point at the real function before the first call.
  generateRef.current = generate

  const copy = () => {
    if (!page) return
    navigator.clipboard?.writeText(page.text)
    setToast("Copied to clipboard")
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(""), 1400)
  }

  if (!book || !chapter || !page) return null

  // Voice script: the display/karaoke base is the STRIPPED text; markers only
  // live in page.text and the editor. Unknown ids surface as a banner.
  const displayText = stripVoiceScript(page.text)
  const { unknownVoices } = parseVoiceScript(page.text, KNOWN_VOICES)

  // Stale narration: stored karaoke timings were computed against an older
  // version of the text - the highlight WILL be misaligned until regenerated.
  // Whitespace after the last spoken word is normal; only non-whitespace
  // leftovers past the final timing count as stale.
  const lastCharEnd = words.length ? words[words.length - 1].char_end : 0
  const tailUnspoken = displayText.slice(lastCharEnd).replace(/\s/g, "")
  const staleNarration = ready && words.length > 0 && tailUnspoken.length > 2

  // Karaoke segments: highlight spans plus the plain text between them.
  const segments: { key: string; text: string; unit: number }[] = []
  if (ready && displayUnits.length) {
    let cursor = 0
    displayUnits.forEach((w, i) => {
      if (w.charStart < 0 || w.charStart < cursor) return
      if (w.charStart > cursor) {
        segments.push({ key: `n${segments.length}`, text: displayText.slice(cursor, w.charStart), unit: -1 })
      }
      segments.push({
        key: `u${i}`,
        text: displayText.slice(w.charStart, w.charEnd),
        unit: i,
      })
      cursor = w.charEnd
    })
    if (cursor < displayText.length) {
      segments.push({ key: `n${segments.length}`, text: displayText.slice(cursor), unit: -1 })
    }
  }

  // No timing rows yet, or a DRAFT page (never narrated): fall back to the
  // plain page text so both render paths share the same paragraph layout.
  if (!segments.length && displayText) {
    segments.push({ key: "n0", text: displayText, unit: -1 })
  }

  // Paragraph blocks: blank lines split the highlight segments into real <p>
  // blocks. Multi-line prose gets a first-line indent; single-line blocks and
  // dialogues stay unindented and keep their line breaks.
  // React keys are namespaced per kind ("u" = highlight unit, "n" = narrator
  // text span + part index) - numeric keys collided on word-heavy pages
  // (e.g. narrator key 1*100 vs word key 100).
  const paras: { key: number; segs: { key: string; text: string; unit: number }[]; indent: boolean }[] = []
  if (segments.length) {
    let cur: typeof segments = []
    const flush = () => {
      if (!cur.length) return
      const text = cur.map((s) => s.text).join("")
      const lines = text.split("\n").filter((l) => l.trim().length > 0)
      const isDialogue = /^\s*(?:["'“”«»]|[-]\s)/.test(text)
      const indent = lines.length > 1 && !isDialogue
      paras.push({ key: paras.length, segs: cur, indent })
      cur = []
    }
    for (const seg of segments) {
      if (seg.unit >= 0) {
        cur.push(seg)
        continue
      }
      const parts = seg.text.split(/\n\s*\n/)
      parts.forEach((part, i) => {
        if (i > 0) {
          flush()
          cur = []
        }
        if (part) cur.push({ ...seg, key: `${seg.key}-${i}`, text: part })
      })
    }
    flush()
  }

  // Karaoke highlight follows the GLOBAL theme color (not a separate setting):
  // rendered translucent per the user's opacity slider; without a theme color
  // the theme-default pastels apply.
  const hlVar = highlightCss(settings.themeColor, resolvedTheme === "dark", settings.highlightOpacity)
  const paper = resolvedTheme === "dark" ? settings.pageBgDark : settings.pageBgLight
  // Pattern image + book-grain overlay over the reading paper.
  const paperStyle = {
    ...(paper ? { backgroundColor: paper } : {}),
    ...(settings.pagePatternPath
      ? {
          backgroundImage: `url("${convertFileSrc(settings.pagePatternPath)}")`,
          backgroundRepeat: "repeat",
          backgroundSize: `${settings.pagePatternSize}px auto`,
        }
      : {}),
  } as React.CSSProperties
  const hlVarStyle = { "--hst-hl": hlVar } as React.CSSProperties

  return (
    <div className="relative flex h-full flex-col" style={hlVarStyle}>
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
          <Hint label="Copy page text">
            <Button variant="ghost" size="icon" className="rounded-full" onClick={copy}>
              <Copy />
            </Button>
          </Hint>
          {ready && !editing && (
            <Hint label="Edit page text (narration is kept; Regenerate realigns it)">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => {
                  if (!page) return
                  draftDirty.current = true
                  setDraft(page.text)
                  setEditing(true)
                }}
              >
                <Pencil />
              </Button>
            </Hint>
          )}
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

      {unknownVoices.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 bg-amber-500 px-6 py-2 text-xs font-medium text-black">
          <AlertTriangle className="size-3.5 shrink-0" />
          Unknown voice {unknownVoices.map((v) => `"@${v}"`).join(", ")} - those parts will read as the
          narrator voice. Fix the marker (e.g. @af_heart&#123;...&#125;).
        </div>
      )}

      {staleNarration && (
        <div className="flex shrink-0 items-center gap-2 bg-amber-500 px-6 py-2 text-xs font-medium text-black">
          <AlertTriangle className="size-3.5 shrink-0" />
          Text changed since this narration was generated - the highlight may be misaligned.
          Regenerate to realign it.
        </div>
      )}

      {ready && !editing && !!page?.text.trim() ? (
        <div className="relative flex-1 min-h-0">
          <div className="h-full overflow-y-auto px-6 py-10 sm:px-14" style={paperStyle}>
          <div className="relative isolate mx-auto max-w-[680px]">
            {settings.readerHighlight === "word" && (
              <div
                ref={overlayRef}
                aria-hidden
                className="pointer-events-none absolute z-[-1] rounded bg-[var(--hst-hl)] opacity-0"
                style={{ transition: "transform 110ms ease-out, width 110ms ease-out, height 110ms ease-out, opacity 150ms ease-out" }}
              />
            )}
            <div
              className="text-justify text-foreground/90"
              style={{
                fontFamily: readerFontStack,
                fontSize: settings.readerFontSize,
                lineHeight: settings.readerLineHeight,
              letterSpacing: `${settings.readerLetterSpacing}px`,
              }}
            >
              {paras.map((para) => (
                <p
                  key={para.key}
                  className="m-0 whitespace-pre-wrap indent-[1.4em] [&:not(:first-child)]:mt-[0.45em]"
                >
                  {para.segs.map((seg) =>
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
                            "bg-[var(--hst-hl)] text-foreground",
                        )}
                      >
                        {seg.text}
                      </span>
                    ),
                  )}
                </p>
              ))}
            </div>
          </div>
          </div>
          {settings.pageGrain > 0 && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-10"
              style={{
                backgroundImage: PAPER_GRAIN_URI,
                opacity: (settings.pageGrain / 100) * 0.55,
                mixBlendMode: "multiply",
              }}
            />
          )}
        </div>
      ) : (
        <div className="relative flex-1 min-h-0">
          <div className="h-full overflow-y-auto px-6 py-10" style={paperStyle}>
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
              <>
                <div className="mb-2 flex justify-end">
                  <Button
                    size="sm"
                    className="rounded-full"
                    // preventDefault: mousedown must not blur the textarea -
                    // blur unmounts this button before its click can fire.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setEditing(false)
                      // Save immediately - "done" must not wait for the 2s autosave.
                      if (page && draftDirty.current) {
                        draftDirty.current = false
                        savingRef.current = true
                        updatePageText(page.id, draft)
                          .catch((err: unknown) =>
                            setError(err instanceof Error ? err.message : String(err)),
                          )
                          .finally(() => {
                            savingRef.current = false
                          })
                      }
                    }}
                  >
                    <Check /> Done editing
                  </Button>
                </div>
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
              </>
            ) : (
              <div
                className="mx-auto max-w-[680px] text-justify text-foreground/90"
                title="Click to edit"
                onClick={() => setEditing(true)}
                style={{
                  fontFamily: readerFontStack,
                  fontSize: settings.readerFontSize,
                  lineHeight: settings.readerLineHeight,
                  letterSpacing: `${settings.readerLetterSpacing}px`,
                }}
              >
                {paras.map((para) => (
                  <p
                    key={para.key}
                    className="m-0 whitespace-pre-wrap indent-[1.4em] [&:not(:first-child)]:mt-[0.45em]"
                  >
                    {para.segs.map((seg) => (
                      <Fragment key={seg.key}>{seg.text}</Fragment>
                    ))}
                  </p>
                ))}
              </div>
            )}
          </div>
          {settings.pageGrain > 0 && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-10"
              style={{
                backgroundImage: PAPER_GRAIN_URI,
                opacity: (settings.pageGrain / 100) * 0.55,
                mixBlendMode: "multiply",
              }}
            />
          )}
        </div>
      )}

      {/* The player bar lives in the shell (never unmounts) - the reader only
          publishes its generate state to it. */}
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
