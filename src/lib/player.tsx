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
import { Pause, Play } from "lucide-react"
import { api } from "./api"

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

/** Compact bar shown under every non-reader view while a page is loaded. */
export function MiniPlayerBar({
  navigate,
}: {
  navigate: (v: { name: "reader"; bookId: number; chapterId: number; pageId: number }) => void
}) {
  const player = usePlayer()
  const [now, setNow] = useState(0)
  const page = player.page

  // 4 Hz sampling is plenty for a progress strip (keeps re-renders local to this bar).
  useEffect(() => {
    if (!player.playing) return
    const iv = setInterval(() => setNow(player.el()?.currentTime ?? 0), 250)
    return () => clearInterval(iv)
  }, [player.playing, player])

  if (!page) return null
  const pct = player.duration > 0 ? Math.min(100, (now / player.duration) * 100) : 0
  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-t bg-card px-4">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-full text-left"
        onClick={() =>
          navigate({ name: "reader", bookId: page.bookId, chapterId: page.chapterId, pageId: page.pageId })
        }
        title="Open page"
      >
        <span className="size-2 shrink-0 rounded-full bg-primary" />
        <span className="min-w-0 flex-1 truncate text-xs">
          <span className="font-medium">{page.title}</span>
          <span className="text-muted-foreground"> - {page.bookTitle}</span>
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
          {Math.floor(now / 60)}:{String(Math.floor(now % 60)).padStart(2, "0")} /{" "}
          {Math.floor(player.duration / 60)}:{String(Math.floor(player.duration % 60)).padStart(2, "0")}
        </span>
      </button>
      <div className="h-1 w-24 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <button
        type="button"
        className="grid size-8 shrink-0 place-items-center rounded-full border border-border hover:bg-accent"
        onClick={player.toggle}
        title={player.playing ? "Pause" : "Play"}
      >
        {player.playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
      </button>
    </div>
  )
}
