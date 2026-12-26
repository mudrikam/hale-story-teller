import { useEffect, useState } from "react"
import { CheckCircle2, FolderOpen, PackageCheck } from "lucide-react"
import { listen } from "@tauri-apps/api/event"
import { open } from "@tauri-apps/plugin-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { api } from "@/lib/api"
import { useLibrary } from "@/lib/store"

interface TtsProvisionEvent {
  stage: string
  detail: string
  pct: number
}

const STAGE_LABEL: Record<string, string> = {
  "download-python": "Downloading Python runtime",
  "pip-bootstrap": "Preparing package installer",
  "install-torch": "Downloading torch (GPU) - one time",
  "install-engine": "Installing the Kokoro engine",
  done: "Engine installed",
  error: "Install failed",
}

export function SetupWizard({ bootError }: { bootError: string | null }) {
  const { completeSetup, modelReady, dataRoot } = useLibrary()
  const [provision, setProvision] = useState<TtsProvisionEvent | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)

  useEffect(() => {
    let unlisten: (() => void) | null = null
    listen<TtsProvisionEvent>("hale-tts-status", (e) => setProvision(e.payload))
      .then((fn) => {
        unlisten = fn
      })
      .catch((err: unknown) => setError(String(err)))
    return () => {
      unlisten?.()
    }
  }, [])

  // When the engine finishes installing, boot the library.
  useEffect(() => {
    if (!provision || provision.stage !== "done") return
    ;(async () => {
      try {
        await completeSetup(root ?? dataRoot ?? (await api.getDataRoot()))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [provision, root, dataRoot, completeSetup])

  const startInstall = () => {
    setError(null)
    api
      .ttsProvision()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const skipInstall = () => {
    setError(null)
    completeSetup(root ?? dataRoot ?? "")
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const pickFolder = async () => {
    setError(null)
    const picked = await open({ directory: true, multiple: false, title: "Choose data folder" })
    if (!picked) return
    try {
      setWorking(true)
      await api.initDataRoot(picked)
      setRoot(picked)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setWorking(false)
    }
  }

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
                Books, audio and the engine cache all live here. Nothing is written anywhere else.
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
              {modelReady ? <CheckCircle2 className="size-5" /> : <PackageCheck className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Install the TTS engine</div>
              <div className="mb-2 text-xs text-muted-foreground">
                The Python Kokoro engine, installed into your data folder. Large download (~3 GB),
                one time. Runs fully offline afterwards.
              </div>
              {modelReady ? (
                <div className="text-xs font-medium text-green-600 dark:text-green-400">
                  Engine is ready.
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    className="rounded-full"
                    disabled={working || !(root || dataRoot)}
                    onClick={startInstall}
                  >
                    <PackageCheck /> Install TTS engine
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    disabled={working || !(root || dataRoot)}
                    onClick={skipInstall}
                  >
                    Skip for now
                  </Button>
                </div>
              )}
              {provision && !modelReady && (
                <div className="mt-2 space-y-1">
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${Math.max(4, provision.pct)}%` }}
                    />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {STAGE_LABEL[provision.stage] ?? provision.stage}
                    {provision.detail ? `: ${provision.detail}` : ""}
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
