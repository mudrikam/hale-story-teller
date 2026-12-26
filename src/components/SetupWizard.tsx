import { useEffect, useState } from "react"
import { CheckCircle2, Cpu, FolderOpen, PackageCheck } from "lucide-react"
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
  const { completeSetup, modelReady, dataRoot, engineRoot } = useLibrary()
  const [provision, setProvision] = useState<TtsProvisionEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [engine, setEngine] = useState<string | null>(engineRoot)
  const [root, setRoot] = useState<string | null>(dataRoot)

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

  const enginePath = engine ?? engineRoot
  const dataPath = root ?? dataRoot
  const foldersReady = !!enginePath && !!dataPath

  // When the engine finishes installing, boot the library.
  useEffect(() => {
    if (!provision || provision.stage !== "done") return
    ;(async () => {
      if (!foldersReady) return
      try {
        await completeSetup(enginePath as string, dataPath as string)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [provision, foldersReady, enginePath, dataPath, completeSetup])

  const startInstall = () => {
    setError(null)
    api
      .ttsProvision()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const skipInstall = () => {
    setError(null)
    if (!foldersReady) {
      setError("Choose both folders first.")
      return
    }
    completeSetup(enginePath as string, dataPath as string)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const pickFolder = async (kind: "engine" | "data") => {
    setError(null)
    const picked = await open({
      directory: true,
      multiple: false,
      title: kind === "engine" ? "Choose engine folder" : "Choose data folder",
    })
    if (!picked) return
    if (kind === "engine") setEngine(picked)
    else setRoot(picked)
  }

  return (
    <div className="grid min-h-svh place-items-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-lg">Welcome to Hale Story Teller</CardTitle>
          <CardDescription>Choose two folders and your library is ready.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-start gap-3">
            <span
              className={
                enginePath ? "mt-0.5 text-green-600 dark:text-green-400" : "mt-0.5 text-muted-foreground"
              }
            >
              {enginePath ? <CheckCircle2 className="size-5" /> : <Cpu className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">1. Engine folder</div>
              <div className="mb-2 text-xs text-muted-foreground">
                Where the TTS engine (Python + models) is installed. Survives library switches and app
                reinstalls - data is never written into your libraries from here.
              </div>
              {enginePath && (
                <div className="mb-2 truncate text-xs text-muted-foreground">{enginePath}</div>
              )}
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={!foldersReady}
                onClick={() => {
                  pickFolder("engine").catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : String(err)),
                  )
                }}
              >
                <FolderOpen /> {enginePath ? "Change folder" : "Choose folder"}
              </Button>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span
              className={
                dataPath ? "mt-0.5 text-green-600 dark:text-green-400" : "mt-0.5 text-muted-foreground"
              }
            >
              {dataPath ? <CheckCircle2 className="size-5" /> : <FolderOpen className="size-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">2. Data folder</div>
              <div className="mb-2 text-xs text-muted-foreground">
                Where this library lives: books, audio and covers. Pick a new folder or an existing
                library folder - it is loaded as-is, nothing is deleted.
              </div>
              {dataPath && (
                <div className="mb-2 truncate text-xs text-muted-foreground">{dataPath}</div>
              )}
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={!foldersReady}
                onClick={() => {
                  pickFolder("data").catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : String(err)),
                  )
                }}
              >
                <FolderOpen /> {dataPath ? "Change folder" : "Choose folder"}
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
              <div className="text-sm font-medium">3. Install the TTS engine</div>
              <div className="mb-2 text-xs text-muted-foreground">
                The Python Kokoro engine into your engine folder. Large download (~3 GB), one time.
                Runs fully offline afterwards.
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
                    disabled={!foldersReady}
                    onClick={startInstall}
                  >
                    <PackageCheck /> Install TTS engine
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    disabled={!foldersReady}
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
