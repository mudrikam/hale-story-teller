import { useEffect, useState } from "react"
import { Cpu, Download, Image as ImageIcon, RefreshCw, Trash2, Volume2 } from "lucide-react"
import { listen } from "@tauri-apps/api/event"
import { api, type ModelCard, type ModelProgress } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ConfirmDialog, ErrorDialog } from "@/components/dialogs"
import { cn } from "@/lib/utils"

const KIND_ICONS: Record<string, typeof Cpu> = {
  runtime: Cpu,
  tts: Volume2,
  image: ImageIcon,
}

function fmtBytes(n: number): string {
  if (n <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let v = n
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return `${v.toFixed(v >= 100 || u === 0 ? 0 : 1)} ${units[u]}`
}

export function ModelsSection() {
  const [cards, setCards] = useState<ModelCard[]>([])
  const [progress, setProgress] = useState<Record<string, ModelProgress>>({})
  const [error, setError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ModelCard | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  let alive = true

  // Card list only. modelReady is kept honest by the STORE's hale-model-status
  // listener - a chained refresh() here landed AFTER unmount and collided with
  // the next view's mount (the settings-exit hang).
  const reload = () =>
    api
      .modelCardsList()
      .then((cs) => {
        if (alive) setCards(cs)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      })

  useEffect(() => {
    alive = true
    reload()
    let unlisten: (() => void) | undefined
    listen<ModelProgress>("hale-model-status", (e) => {
      const p = e.payload
      if (!alive) return
      setProgress((prev) => ({ ...prev, [p.slug]: p }))
      if (p.stage === "done" || p.stage === "error") reload()
    })
      .then((u) => {
        unlisten = u
      })
      .catch(() => {})
    return () => {
      alive = false
      unlisten?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const busy = (c: ModelCard) => {
    if (c.status === "installing") return true
    const p = progress[c.slug]
    // Any live install event counts - stages are step names (install-torch, ...), not "installing".
    return !!p && p.stage !== "done" && p.stage !== "error"
  }

  const act = (fn: () => Promise<unknown>) =>
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))

  const CardIcon = (c: ModelCard) => KIND_ICONS[c.kind] ?? Cpu

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Engines and models are installed into the data folder. Install once, repair or remove any
        time - the app stays usable without them.
      </p>
      {cards.map((c) => {
        const Icon = CardIcon(c)
        const prog = progress[c.slug]
        const running = busy(c)
        const ready = c.status === "ready"
        const failed = c.status === "error"
        return (
          <Card key={c.slug}>
            <CardContent className="flex items-start gap-4 py-4">
              <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-md border border-border/60 bg-muted/40 text-muted-foreground">
                {c.icon_url && ready ? (
                  <img
                    src={c.icon_url}
                    alt=""
                    className="size-full object-cover"
                    draggable={false}
                    onError={(e) => {
                      ;(e.currentTarget as HTMLImageElement).style.display = "none"
                    }}
                  />
                ) : (
                  <Icon className="size-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{c.title}</span>
                  <span
                    className={cn(
                      "rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide",
                      ready && "border-transparent bg-primary text-primary-foreground",
                      failed && "border-destructive/40 text-destructive",
                    )}
                  >
                    {running
                      ? `Installing ${prog?.pct ?? 0}%`
                      : ready
                        ? "Ready"
                        : failed
                          ? "Error"
                          : "Not installed"}
                  </span>
                  {running && prog?.detail && (
                    <span className="truncate text-[10px] text-muted-foreground">{prog.detail}</span>
                  )}
                  <span className="text-[10px] text-muted-foreground">v{c.version || "1.0.0"}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{c.subtitle}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {[c.size_estimate, `on disk: ${c.disk_estimate}`, c.license, c.vram_note]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {c.error && <p className="mt-1 text-[11px] text-destructive">{c.error}</p>}
                {running && prog && (
                  <div className="mt-2">
                    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${prog.pct}%` }}
                      />
                    </div>
                    <div className="mt-1 truncate text-[11px] text-muted-foreground">
                      {prog.stage}: {prog.detail}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {!ready && !running && (
                  <Button size="sm" className="rounded-full" onClick={() => act(() => api.modelInstall(c.slug))}>
                    <Download /> Install
                  </Button>
                )}
                {(ready || failed) && !running && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    onClick={() => act(() => api.modelReinstall(c.slug))}
                  >
                    <RefreshCw /> {failed ? "Repair (reinstall)" : "Reinstall"}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive hover:text-destructive"
                  disabled={running || c.status !== "ready"}
                  onClick={() => {
                    setDeleteTarget(c)
                    setConfirmOpen(true)
                  }}
                >
                  <Trash2 /> Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        )
      })}
      <ConfirmDialog
        title={`Delete ${deleteTarget?.title ?? ""}`}
        description={
          deleteTarget
            ? `Removes ${deleteTarget.disk_estimate || "the model files"} from the data folder (${fmtBytes(
                deleteTarget.size_bytes,
              )} measured). You can reinstall later.`
            : ""
        }
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        requireCheck
        checkLabel="I understand this deletes the model files."
        onConfirm={() => {
          if (deleteTarget) act(() => api.modelDelete(deleteTarget.slug))
        }}
      />
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
