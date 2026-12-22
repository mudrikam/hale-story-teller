import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Copy, LoaderCircle, Pause, Play, Zap } from "lucide-react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import { activeUnit, fmtTime } from "@/lib/story"
import { synthesizeAndSavePage } from "@/lib/ttsEngine"
import { api, type Word } from "@/lib/api"
import type { View } from "@/lib/nav"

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
    addPage,
    updatePageText,
    getWords,
    refresh,
  } = useLibrary()
  const book = books.find((b) => b.id === view.bookId)
  const chapter = chapters.find((c) => c.id === view.chapterId)
  const page = pages.find((p) => p.id === view.pageId)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const resumePos = useRef(0)
  const goNextRef = useRef<() => void>(() => {})
  const [words, setWords] = useState<Word[]>([])
  const [time, setTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const [draft, setDraft] = useState(page?.text ?? "")
  const draftDirty = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const ready = page?.status === "ready" && !!page.audio_path
  const duration = audioDuration || (words.length ? words[words.length - 1].end : 0) || page?.duration || 0

  // Missing node (deleted while open) -> leave the reader.
  useEffect(() => {
    if (!book || !chapter || !page) navigate({ name: "home" })
  }, [book, chapter, page, navigate])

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

  const active = useMemo(() => activeUnit(words, time), [words, time])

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
  goNextRef.current = goNext

  const generate = async () => {
    if (!book || !chapter || !page || !dataRoot) return
    const text = !ready && draftDirty.current ? draft : page.text
    try {
      if (!text.trim()) {
        throw new Error("Page text is empty. Paste a story before generating.")
      }
      setGenerating(true)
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
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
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

  const status = generating ? "generating" : page.status

  // Karaoke segments: sentence spans plus the plain text between them.
  const segments: { key: number; text: string; unit: number }[] = []
  if (ready && words.length) {
    let cursor = 0
    words.forEach((w, i) => {
      if (w.char_start < 0 || w.char_start < cursor) return
      if (w.char_start > cursor) {
        segments.push({ key: segments.length, text: page.text.slice(cursor, w.char_start), unit: -1 })
      }
      segments.push({
        key: segments.length,
        text: page.text.slice(w.char_start, w.char_end),
        unit: i,
      })
      cursor = w.char_end
    })
    if (cursor < page.text.length) {
      segments.push({ key: segments.length, text: page.text.slice(cursor), unit: -1 })
    }
  }

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b px-6 py-3">
        <BookCover
          title={book.title}
          coverPath={book.cover_path}
          seed={book.id}
          className="size-10 rounded-md text-sm"
        />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{book.title}</div>
          <div className="truncate text-xs text-muted-foreground">
            {chapter.title} · {page.title}
          </div>
        </div>
        <span
          className={cn(
            "ml-2 shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium",
            status === "ready" && "bg-green-600 text-white",
            status === "generating" && "bg-amber-500 text-white",
            status === "draft" && "bg-muted text-muted-foreground",
            status === "error" && "bg-destructive text-white",
          )}
        >
          {status}
        </span>
      </div>

      {ready ? (
        <div className="flex-1 overflow-y-auto px-6 py-8 sm:px-14">
          <p
            className="mx-auto max-w-3xl text-justify text-[17px] leading-[1.85]"
            style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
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
                    seg.unit === active && "bg-primary text-primary-foreground",
                  )}
                >
                  {seg.text}
                </span>
              ),
            )}
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-6 py-8">
          <div className="mx-auto max-w-3xl">
            <p className="mb-3 text-center font-serif text-sm italic text-muted-foreground">
              This page is empty. Paste your story here, then generate.
            </p>
            <Textarea
              placeholder="Paste your story here..."
              value={draft}
              onChange={(e) => {
                draftDirty.current = true
                setDraft(e.target.value)
              }}
              className="min-h-72 font-serif text-[15px] leading-relaxed"
            />
          </div>
        </div>
      )}

      {/* Player bar (sticky bottom): generate-or-player. */}
      <div className="flex shrink-0 items-center gap-3 border-t bg-card px-5 py-3">
        {ready ? (
          <>
            <Button
              variant="outline"
              size="icon"
              title="Previous page"
              className="rounded-full"
              disabled={!prev}
              onClick={goPrev}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="icon"
              title={playing ? "Pause" : "Play"}
              className="size-11 rounded-full"
              onClick={togglePlay}
            >
              {playing ? <Pause /> : <Play />}
            </Button>
            <Button
              variant="outline"
              size="icon"
              title="Next page"
              className="rounded-full"
              onClick={goNext}
            >
              <ChevronRight />
            </Button>
            <span className="w-36 shrink-0 truncate text-xs text-muted-foreground">
              {book.title} · {page.title}
            </span>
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
            <Button
              variant="outline"
              size="icon"
              title="Copy page text"
              className="rounded-full"
              onClick={copy}
            >
              <Copy />
            </Button>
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
                goNextRef.current()
              }}
              onError={() =>
                setError(`Audio failed to load: ${page.audio_path ?? "(missing audio path)"}`)
              }
            />
          </>
        ) : (
          <>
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
            <span className="truncate text-xs text-muted-foreground">
              {book.title} · {page.title} ({status})
            </span>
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
    </div>
  )
}
