// Global audio player: ONE <audio> element owned by the app shell, never
// unmounted by view navigation. Playback continues across Home/Book/Search/
// Settings; the reader registers karaoke hooks (rAF sampling + onEnded).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react"
import { api } from "./api"
import { useLibrary } from "./store"
import { Hint } from "@/components/inline"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"

export interface PlayerPage {
  bookId: number
  pageId: number
  chapterId: number
  title: string
  bookTitle: string
  /** Narration readiness of the loaded page (bar switches Generate/Regenerate). */
  ready: boolean
  audioPath: string | null
}

/** Generation controls the READER registers into the shared bar (it owns the logic). */
export interface GenState {
  generating: boolean
  progress: string
  modelReady: boolean
  mode: "generate" | "regenerate" | "cta"
  /** Generate disabled (empty page) - bar shows the hint instead of the action. */
  disabled?: boolean
  hint?: string
  run: () => void
}

interface PlayerCtx {
  page: PlayerPage | null
  playing: boolean
  duration: number
  volume: number
  muted: boolean
  /** Point the global element at a page's audio; same path = no reload. */
  load: (page: PlayerPage, opts?: { autoplay?: boolean; at?: number }) => void
  /** Sync page metadata (title/ready/audioPath) without touching the element. */
  setPageInfo: (page: PlayerPage) => void
  toggle: () => void
  play: () => void
  pause: () => void
  seek: (t: number) => void
  setVolume: (v: number) => void
  setMuted: (m: boolean) => void
  /** The real <audio> element - sampled per frame by the reader (no re-render). */
  el: () => HTMLAudioElement | null
  /** Register end-of-audio + error handlers (reader auto-advance / missing file). */
  onEnded: (fn: (() => void) | null) => void
  onError: (fn: ((msg: string) => void) | null) => void
  /** Generation state published by the reader for the shared bar. */
  gen: GenState | null
  setGen: (g: GenState | null) => void
  /** Player bar minimized into the sidebar as a compact now-playing widget. */
  minimized: boolean
  setMinimized: (b: boolean) => void
}

const Ctx = createContext<PlayerCtx | null>(null)

// eslint-disable-next-line react-refresh/only-export-components
export function usePlayer(): PlayerCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error("usePlayer outside PlayerProvider")
  return c
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const loadedPath = useRef("")
  const [page, setPage] = useState<PlayerPage | null>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(1)
  const [muted, setMutedState] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const pendingPlay = useRef(false)
  const pendingAt = useRef(0)
  const onEndedRef = useRef<(() => void) | null>(null)
  const onErrorRef = useRef<((msg: string) => void) | null>(null)

  // Apply volume/muted imperatively (media props are not reactive in React).
  useEffect(() => {
    const a = audioRef.current
    if (a) {
      a.volume = volume
      a.muted = muted
    }
  }, [volume, muted])

  // Persist listening position every 2s while playing, regardless of the open view.
  useEffect(() => {
    if (!playing || !page) return
    const iv = setInterval(() => {
      const t = audioRef.current?.currentTime
      if (t != null) api.saveProgress(page.chapterId, page.pageId, t).catch(() => {})
    }, 2000)
    return () => clearInterval(iv)
  }, [playing, page])

  const load = useCallback(
    (p: PlayerPage, opts?: { autoplay?: boolean; at?: number }) => {
      const a = audioRef.current
      if (!a) return
      setPage(p)
      if (!p.audioPath) return
      if (loadedPath.current === p.audioPath) {
        // Same file: just resume position / play state.
        if (opts?.at != null && opts.at > 0) {
          a.currentTime = opts.at
        }
        if (opts?.autoplay) {
          a.play().catch(() => {})
        }
        return
      }
      loadedPath.current = p.audioPath
      pendingPlay.current = !!opts?.autoplay
      pendingAt.current = opts?.at ?? 0
      a.src = convertFileSrc(p.audioPath)
      a.load()
    },
    [],
  )

  const setPageInfo = useCallback((p: PlayerPage) => {
    setPage((prev) =>
      prev && prev.pageId === p.pageId && prev.title === p.title && prev.ready === p.ready ? prev : p,
    )
  }, [])

  const play = useCallback(() => {
    const a = audioRef.current
    if (!a) return
    a.play().catch(() => {
      // play() can reject when the element is mid-seek or empty. Recover once:
      // reload the current source, then retry; anything else surfaces as an error.
      if (loadedPath.current) {
        a.src = convertFileSrc(loadedPath.current)
        a.load()
        a.play().catch((err) => onErrorRef.current?.(err instanceof Error ? err.message : String(err)))
      } else {
        onErrorRef.current?.("Audio element is not loaded - reopen the page to restore playback")
      }
    })
  }, [])
  const pause = useCallback(() => audioRef.current?.pause(), [])
  const toggle = useCallback(() => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) a.play().catch(() => {})
    else a.pause()
  }, [])
  const seek = useCallback((t: number) => {
    const a = audioRef.current
    if (a) a.currentTime = t
  }, [])

  const el = useCallback(() => audioRef.current, [])
  const onEnded = useCallback((fn: (() => void) | null) => {
    onEndedRef.current = fn
  }, [])
  const onError = useCallback((fn: ((msg: string) => void) | null) => {
    onErrorRef.current = fn
  }, [])

  const [gen, setGen] = useState<GenState | null>(null)

  // Stable context identity: consumers (reader, bar) only re-render when the
  // values they actually use change, not on every provider render.
  const ctx = useMemo<PlayerCtx>(
    () => ({
      page,
      playing,
      duration,
      volume,
      muted,
      load,
      setPageInfo,
      toggle,
      play,
      pause,
      seek,
      setVolume: setVolumeState,
      setMuted: setMutedState,
      el,
      onEnded,
      onError,
      gen,
      setGen,
      minimized,
      setMinimized,
    }),
    [page, playing, duration, volume, muted, load, setPageInfo, toggle, play, pause, seek, el, onEnded, onError, gen, minimized],
  )

  return (
    <Ctx.Provider value={ctx}>
      {children}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget
          setDuration(el.duration || 0)
          if (pendingAt.current > 0) {
            el.currentTime = pendingAt.current
            pendingAt.current = 0
          }
          if (pendingPlay.current) {
            pendingPlay.current = false
            el.play().catch(() => {})
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          onEndedRef.current?.()
        }}
        onError={() => {
          const el = audioRef.current
          onErrorRef.current?.(`Audio file not found: ${el?.src ?? "(unknown)"}`)
        }}
      />
    </Ctx.Provider>
  )
}

/** THE player bar: one instance, mounted once in the shell, rendered for every
 * view (reader included) - it never unmounts, so navigation never flickers.
 * Generate/Regenerate/CTA states are published by the reader via player.setGen. */
export function PlayerBar({
  navigate,
}: {
  navigate: (v: { name: "reader"; bookId: number; chapterId: number; pageId: number } | { name: "settings" }) => void
}) {
  const player = usePlayer()
  const { books, chapters, pages } = useLibrary()
  const [now, setNow] = useState(0)
  const [scrub, setScrub] = useState<number | null>(null)
  const nowRef = useRef(0)
  const scrubRef = useRef<number | null>(null)
  const appliedSeek = useRef(0)
  scrubRef.current = scrub

  // Realtime sampling, throttled: the bar's progress needs ~4 updates/s, not 60.
  // The reader's karaoke loop keeps its own 60fps sampling of the same element.
  useEffect(() => {
    let raf = 0
    let last = -1
    const tick = () => {
      const t = player.el()?.currentTime ?? 0
      if (scrubRef.current == null) {
        const q = Math.round(t * 4) // 4 Hz quantized
        if (q !== last) {
          last = q
          nowRef.current = t
          setNow(t)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [player])

  const page = player.page
  const book = books.find((b) => b.id === page?.bookId)
  // Flat page list for prev/next: memoized, never rebuilt per frame.
  const flat = useMemo(() => {
    if (!book) return []
    return chapters
      .filter((c) => c.book_id === book.id)
      .sort((a, b) => a.idx - b.idx)
      .flatMap((c) =>
        pages
          .filter((p) => p.chapter_id === c.id)
          .sort((a, b) => a.idx - b.idx)
          .map((p) => ({ chapterId: c.id, pageId: p.id })),
      )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id, chapters, pages])
  if (!page) return null
  const idx = flat.findIndex((f: { chapterId: number; pageId: number }) => f.pageId === page.pageId)
  const prev = idx > 0 ? flat[idx - 1] : null
  const next = idx >= 0 && idx < flat.length - 1 ? flat[idx + 1] : null
  const duration = player.duration
  const gen = player.gen
  // Minimized: the sidebar shows the now-playing widget instead of this bar.
  if (player.minimized) return null

  return (
    <div className="flex shrink-0 items-center gap-3 border-t bg-card px-6 py-3">
      {gen?.mode === "cta" ? (
        <>
          <Hint label="Narration needs the TTS engine - install it in Settings">
            <Button
              size="lg"
              className="h-10 gap-2 rounded-full px-6"
              onClick={() => navigate({ name: "settings" })}
            >
              <Zap /> Set up TTS engine
            </Button>
          </Hint>
          {gen?.generating && gen.progress && (
            <span className="truncate text-xs text-muted-foreground">{gen.progress}</span>
          )}
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            0:00 / 0:00
          </span>
        </>
      ) : gen?.mode === "generate" ? (
        <>
          {/* Draft page: the proper Generate bar (old design) instead of a lone
              icon in the playback row - clicking a disabled zap icon read as
              "Generate is broken". */}
          <Hint label="Back to page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() =>
                navigate({
                  name: "reader",
                  bookId: page.bookId,
                  chapterId: page.chapterId,
                  pageId: page.pageId,
                })
              }
            >
              <BookOpen />
            </Button>
          </Hint>
          <Hint label={gen.hint ?? "Generate audio"}>
            <Button
              size="lg"
              className="h-10 gap-2 rounded-full px-6"
              disabled={gen.generating || gen.disabled}
              onClick={gen.run}
            >
              {gen.generating ? <LoaderCircle className="animate-spin" /> : <Zap />} Generate
            </Button>
          </Hint>
          {gen.generating && gen.progress && (
            <span className="truncate text-xs text-muted-foreground">{gen.progress}</span>
          )}
          {gen.disabled && gen.hint && !gen.generating && (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{gen.hint}</span>
          )}
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            0:00 / 0:00
          </span>
        </>
      ) : (
        <>
          <Hint label="Back to page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() =>
                navigate({
                  name: "reader",
                  bookId: page.bookId,
                  chapterId: page.chapterId,
                  pageId: page.pageId,
                })
              }
            >
              <BookOpen />
            </Button>
          </Hint>
          <Hint label="Previous page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              disabled={!prev}
              onClick={() => prev && navigate({ name: "reader", bookId: page.bookId, chapterId: prev.chapterId, pageId: prev.pageId })}
            >
              <ChevronLeft />
            </Button>
          </Hint>
          <Hint label="Skip to start">
            <Button variant="ghost" size="icon" className="rounded-full" onClick={() => player.seek(0)}>
              <SkipBack />
            </Button>
          </Hint>
          <Hint label={player.playing ? "Pause" : "Play"}>
            <Button size="icon" className="size-10 rounded-full" onClick={player.toggle}>
              {player.playing ? <Pause /> : <Play />}
            </Button>
          </Hint>
          <Hint label="Next page">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              disabled={!next}
              onClick={() => next && navigate({ name: "reader", bookId: page.bookId, chapterId: next.chapterId, pageId: next.pageId })}
            >
              <ChevronRight />
            </Button>
          </Hint>
          <Slider
            className="flex-1"
            min={0}
            max={Math.max(duration, 0.1)}
            step={0.1}
            value={[Math.min(scrub ?? now, duration)]}
            onValueChange={([v]) => {
              // Live scrub: thumb + word highlight follow the drag. The media
              // seek is throttled to >=0.25s moves - hundreds of rapid
              // currentTime writes pile the pipeline and kill playback.
              nowRef.current = v
              setNow(v)
              setScrub(v)
              if (Math.abs(v - appliedSeek.current) >= 0.25) {
                appliedSeek.current = v
                player.seek(v)
              }
            }}
            onValueCommit={([v]) => {
              appliedSeek.current = v
              player.seek(v)
              nowRef.current = v
              setNow(v)
              setScrub(null)
            }}
          />
          <span className="min-w-20 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
            {Math.floor(now / 60)}:{String(Math.floor(now % 60)).padStart(2, "0")} /{" "}
            {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, "0")}
          </span>
          <Hint label={player.muted ? "Unmute" : "Mute"}>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() => player.setMuted(!player.muted)}
            >
              {player.muted ? <VolumeX /> : <Volume2 />}
            </Button>
          </Hint>
          <div className="w-20 shrink-0">
            <Slider
              min={0}
              max={1}
              step={0.05}
              value={[player.muted ? 0 : player.volume]}
              onValueChange={([v]) => {
                player.setMuted(false)
                player.setVolume(v)
              }}
            />
          </div>
          {gen && (
            <Hint label="Regenerate audio">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                disabled={gen.generating || gen.disabled}
                title={gen.hint}
                onClick={gen.run}
              >
                {gen.generating ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              </Button>
            </Hint>
          )}
          {gen?.generating && gen.progress && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{gen.progress}</span>
          )}
          {gen?.disabled && gen.hint && !gen.generating && (
            <span className="shrink-0 text-xs text-muted-foreground">{gen.hint}</span>
          )}
          <Hint label="Minimize player to sidebar">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() => player.setMinimized(true)}
            >
              <ChevronsDown />
            </Button>
          </Hint>
        </>
      )}
    </div>
  )
}
