// Global audio player: ONE <audio> element owned by the app shell, never
// unmounted by view navigation. Playback continues across Home/Book/Search/
// Settings; the reader registers karaoke hooks (rAF sampling + onEnded).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  Volume2,
  VolumeX,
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
}

interface PlayerCtx {
  page: PlayerPage | null
  playing: boolean
  duration: number
  volume: number
  muted: boolean
  /** Point the global element at a page's audio; same path = no reload. */
  load: (page: PlayerPage, audioPath: string, opts?: { autoplay?: boolean; at?: number }) => void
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
    (p: PlayerPage, audioPath: string, opts?: { autoplay?: boolean; at?: number }) => {
      const a = audioRef.current
      if (!a) return
      setPage(p)
      if (loadedPath.current === audioPath) {
        // Same file: just resume position / play state.
        if (opts?.at != null && opts.at > 0) {
          a.currentTime = opts.at
        }
        if (opts?.autoplay) {
          a.play().catch(() => {})
        }
        return
      }
      loadedPath.current = audioPath
      pendingPlay.current = !!opts?.autoplay
      pendingAt.current = opts?.at ?? 0
      a.src = convertFileSrc(audioPath)
      a.load()
    },
    [],
  )

  const play = useCallback(() => {
    audioRef.current?.play().catch(() => {})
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

  const ctx: PlayerCtx = {
    page,
    playing,
    duration,
    volume,
    muted,
    load,
    toggle,
    play,
    pause,
    seek,
    setVolume: setVolumeState,
    setMuted: setMutedState,
    el: () => audioRef.current,
    onEnded: (fn) => {
      onEndedRef.current = fn
    },
    onError: (fn) => {
      onErrorRef.current = fn
    },
  }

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

/** Full player bar shown under every non-reader view - IDENTICAL to the reader's
 * bar (same layout, same controls), so navigating never changes the player. */
export function PlayerBarShell({
  navigate,
}: {
  navigate: (v: { name: "reader"; bookId: number; chapterId: number; pageId: number }) => void
}) {
  const player = usePlayer()
  const { books, chapters, pages } = useLibrary()
  const [now, setNow] = useState(0)

  // 4 Hz sampling is plenty for the progress strip (keeps re-renders local).
  useEffect(() => {
    if (!player.playing) return
    const iv = setInterval(() => setNow(player.el()?.currentTime ?? 0), 250)
    return () => clearInterval(iv)
  }, [player.playing, player])

  const page = player.page
  if (!page) return null
  const book = books.find((b) => b.id === page.bookId)
  const flat = book
    ? chapters
        .filter((c) => c.book_id === book.id)
        .sort((a, b) => a.idx - b.idx)
        .flatMap((c) =>
          pages
            .filter((p) => p.chapter_id === c.id)
            .sort((a, b) => a.idx - b.idx)
            .map((p) => ({ chapterId: c.id, pageId: p.id })),
        )
    : []
  const idx = flat.findIndex((f) => f.pageId === page.pageId)
  const prev = idx > 0 ? flat[idx - 1] : null
  const next = idx >= 0 && idx < flat.length - 1 ? flat[idx + 1] : null
  const duration = player.duration
  const pageId = page.pageId
  const pageBookId = page.bookId
  const goReader = () =>
    navigate({ name: "reader", bookId: pageBookId, chapterId: page.chapterId, pageId })
  const goPage = (t: { chapterId: number; pageId: number }) =>
    navigate({ name: "reader", bookId: pageBookId, chapterId: t.chapterId, pageId: t.pageId })

  return (
    <div className="flex shrink-0 items-center gap-3 border-t bg-card px-6 py-3">
      <Hint label="Back to page">
        <Button variant="ghost" size="icon" className="rounded-full" onClick={goReader}>
          <BookOpen />
        </Button>
      </Hint>
      <Hint label="Previous page">
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          disabled={!prev}
          onClick={() => prev && goPage(prev)}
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
          onClick={() => next && goPage(next)}
        >
          <ChevronRight />
        </Button>
      </Hint>
      <Slider
        className="flex-1"
        min={0}
        max={Math.max(duration, 0.1)}
        step={0.1}
        value={[Math.min(now, duration)]}
        onValueChange={([v]) => player.seek(v)}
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
    </div>
  )
}
