import { useEffect, useState } from "react"
import { CheckCircle2, Download, FolderOpen, LoaderCircle } from "lucide-react"
import { listen } from "@tauri-apps/api/event"
import { open } from "@tauri-apps/plugin-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { api } from "@/lib/api"
import { MODEL_URL } from "@/lib/story"
import { useLibrary } from "@/lib/store"

interface DownloadProgress {
  name: string
  downloaded: number
  total: number | null
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${n} B`
}

export function SetupWizard({ bootError }: { bootError: string | null }) {
  const { completeSetup, modelReady, dataRoot } = useLibrary()
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)

  useEffect(() => {
    let unlisten: (() => void) | null = null
    listen<DownloadProgress>("model-download", (e) => setProgress(e.payload))
      .then((fn) => {
        unlisten = fn
      })
      .catch((err: unknown) => setError(String(err)))
    return () => {
      unlisten?.()
    }
  }, [])

  const pickFolder = async () => {
    setError(null)
    const picked = await open({ directory: true, multiple: false, title: "Choose data folder" })
    if (!picked) return
    try {
      setWorking(true)
      await api.initDataRoot(picked)
      setRoot(picked)
      const exists = await api.modelExists()
      if (exists) {
        await completeSetup(picked)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  const download = async () => {
    setError(null)
    try {
      setWorking(true)
      await api.downloadModel(MODEL_URL)
      await completeSetup(root ?? dataRoot ?? (await api.getDataRoot()))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

  const pct =
    progress && progress.total ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100)) : null

  return (
    <div className="grid min-h-svh place-items-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-lg">Welcome to Hale Story Teller</CardTitle>
          <CardDescription>Two one-time steps and your library is ready.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-start gap-3">
            <span
              className={
                root || dataRoot
                  ? "mt-0.5 text-green-600 dark:text-green-400"
                  : "mt-0.5 text-muted-foreground"
              }
            >
              {root || dataRoot ? <CheckCircle2 className="size-5" /> : <FolderOpen className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Choose your data folder</div>
              <div className="mb-2 text-xs text-muted-foreground">
                Books, audio and the voice model all live here. Nothing is written anywhere else.
              </div>
              {(root || dataRoot) && (
                <div className="mb-2 truncate text-xs text-muted-foreground">{root ?? dataRoot}</div>
              )}
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={working}
                onClick={() => {
                  pickFolder().catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : String(err)),
                  )
                }}
              >
                <FolderOpen /> {root || dataRoot ? "Change folder" : "Choose folder"}
              </Button>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span
              className={
                modelReady
                  ? "mt-0.5 text-green-600 dark:text-green-400"
                  : "mt-0.5 text-muted-foreground"
              }
            >
              {modelReady ? <CheckCircle2 className="size-5" /> : <Download className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Download the Kokoro voice model</div>
              <div className="mb-2 text-xs text-muted-foreground">
                About 310 MB, one time. Runs fully offline afterwards.
              </div>
              {modelReady ? (
                <div className="text-xs font-medium text-green-600 dark:text-green-400">
                  Model is ready.
                </div>
              ) : (
                <Button
                  size="sm"
                  className="rounded-full"
                  disabled={working || (!root && !dataRoot)}
                  onClick={() => {
                    download().catch((err: unknown) =>
                      setError(err instanceof Error ? err.message : String(err)),
                    )
                  }}
                >
                  {working ? <LoaderCircle className="animate-spin" /> : <Download />} Download
                </Button>
              )}
              {progress && !modelReady && (
                <div className="mt-2 space-y-1">
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: pct != null ? `${pct}%` : "35%" }}
                    />
                  </div>
                  <div className="text-xs tabular-nums text-muted-foreground">
                    {progress.name}: {fmtBytes(progress.downloaded)}
                    {progress.total ? ` / ${fmtBytes(progress.total)}` : ""}
                  </div>
                </div>
              )}
            </div>
          </div>

          {bootError && (
            <pre className="max-h-32 overflow-auto rounded-md bg-muted p-3 text-xs break-words whitespace-pre-wrap">
              {bootError}
            </pre>
          )}
          {error && (
            <pre className="max-h-32 overflow-auto rounded-md bg-muted p-3 text-xs break-words whitespace-pre-wrap text-destructive">
              {error}
            </pre>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
