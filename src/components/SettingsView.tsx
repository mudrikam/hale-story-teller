import { useEffect, useState } from "react"
import { Copy, FolderOpen } from "lucide-react"
import { openPath } from "@tauri-apps/plugin-opener"
import { api } from "@/lib/api"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import { useTheme, type Theme } from "@/lib/theme"
import { HIGHLIGHT_MODES, READER_FONTS, VOICES } from "@/lib/story"

const THEMES: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
]

export function SettingsView() {
  const { settings, setSetting, dataRoot, modelReady, refresh } = useLibrary()
  const { theme, setTheme } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const [mcpInfo, setMcpInfo] = useState<{
    exe_path: string
    exe_found: boolean
    db_path: string
    data_root: string
    config: Record<string, unknown>
  } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    api
      .getMcpInfo()
      .then(setMcpInfo)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [refresh])

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl p-8">
        <h2 className="mb-4 text-xl font-semibold">Settings</h2>
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Narration</CardTitle>
              <CardDescription>Voice and pacing used when generating audio.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Voice</div>
                  <div className="text-xs text-muted-foreground">Narrator voice model</div>
                </div>
                <Select
                  value={settings.voice}
                  onValueChange={(v) => run(() => setSetting("voice", v))}
                >
                  <SelectTrigger className="w-44 rounded-full">
                    <SelectValue placeholder="Select voice" />
                  </SelectTrigger>
                  <SelectContent>
                    {VOICES.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Speed</div>
                  <div className="text-xs text-muted-foreground">Generation and playback rate</div>
                </div>
                <div className="flex w-56 items-center gap-3">
                  <Slider
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={[settings.speed]}
                    onValueChange={([v]) => run(() => setSetting("speed", String(v)))}
                  />
                  <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                    {settings.speed.toFixed(2)}x
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Reading</CardTitle>
              <CardDescription>How story pages look while you read and write.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Typeface</div>
                  <div className="text-xs text-muted-foreground">Reading font family</div>
                </div>
                <Select
                  value={settings.readerFontFamily}
                  onValueChange={(v) => run(() => setSetting("readerFontFamily", v))}
                >
                  <SelectTrigger className="w-44 rounded-full">
                    <SelectValue placeholder="Select font" />
                  </SelectTrigger>
                  <SelectContent>
                    {(["Serif", "Sans"] as const).map((group) => (
                      <SelectGroup key={group}>
                        <SelectLabel>{group}</SelectLabel>
                        {Object.entries(READER_FONTS)
                          .filter(([, f]) => f.group === group)
                          .map(([key, f]) => (
                            <SelectItem key={key} value={key}>
                              {f.label}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Text size</div>
                  <div className="text-xs text-muted-foreground">
                    {settings.readerFontSize.toFixed(1)} px
                  </div>
                </div>
                <div className="flex w-56 items-center gap-3">
                  <Slider
                    min={14}
                    max={24}
                    step={0.5}
                    value={[settings.readerFontSize]}
                    onValueChange={([v]) => run(() => setSetting("readerFontSize", String(v)))}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Highlight</div>
                  <div className="text-xs text-muted-foreground">Karaoke highlight granularity</div>
                </div>
                <Select
                  value={settings.readerHighlight}
                  onValueChange={(v) => run(() => setSetting("readerHighlight", v))}
                >
                  <SelectTrigger className="w-36 rounded-full">
                    <SelectValue placeholder="Highlight" />
                  </SelectTrigger>
                  <SelectContent>
                    {HIGHLIGHT_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m === "word" ? "Per word" : "Per sentence"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Line height</div>
                  <div className="text-xs text-muted-foreground">
                    {settings.readerLineHeight.toFixed(2)}x
                  </div>
                </div>
                <div className="flex w-56 items-center gap-3">
                  <Slider
                    min={1.4}
                    max={2.6}
                    step={0.05}
                    value={[settings.readerLineHeight]}
                    onValueChange={([v]) => run(() => setSetting("readerLineHeight", String(v)))}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Letter spacing</div>
                  <div className="text-xs text-muted-foreground">
                    {settings.readerLetterSpacing.toFixed(2)} px
                  </div>
                </div>
                <div className="flex w-56 items-center gap-3">
                  <Slider
                    min={-0.5}
                    max={2}
                    step={0.05}
                    value={[settings.readerLetterSpacing]}
                    onValueChange={([v]) => run(() => setSetting("readerLetterSpacing", String(v)))}
                  />
                </div>
              </div>
              <div className="rounded-lg border p-4">
                <div className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                  Preview
                </div>
                <p
                  className="text-justify text-foreground/90"
                  style={{
                    fontFamily: READER_FONTS[settings.readerFontFamily]?.stack,
                    fontSize: settings.readerFontSize,
                    lineHeight: settings.readerLineHeight,
                    letterSpacing: `${settings.readerLetterSpacing}px`,
                  }}
                >
                  The lighthouse keeper had not seen a ship in forty days. He counted them the way
                  other men count money, and found that the dark was winning.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Appearance</CardTitle>
              <CardDescription>Choose how the app looks on this device.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Theme</div>
                  <div className="text-xs text-muted-foreground">
                    Light, dark, or follow the system
                  </div>
                </div>
                <Select value={theme} onValueChange={(t) => setTheme(t as Theme)}>
                  <SelectTrigger className="w-36 rounded-full">
                    <SelectValue placeholder="Select theme" />
                  </SelectTrigger>
                  <SelectContent>
                    {THEMES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Data</CardTitle>
              <CardDescription>Where your library, audio and the TTS model live.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Data folder</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {dataRoot ?? "Not configured"}
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 rounded-full"
                  disabled={!dataRoot}
                  onClick={() => run(() => openPath(dataRoot as string))}
                >
                  <FolderOpen /> Open data folder
                </Button>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">Kokoro model</div>
                  <div className="text-xs text-muted-foreground">
                    {modelReady ? "Downloaded and ready (WebGPU)" : "Not downloaded yet"}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>MCP Server</CardTitle>
              <CardDescription>
                Let AI agents (Hermes, Claude, etc.) manage this library: books, chapters, pages, characters.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Status</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {mcpInfo
                      ? mcpInfo.exe_found
                        ? "Ready - binary found"
                        : "Binary not built yet (cargo build --release in mcp-server/)"
                      : "Loading..."}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">{mcpInfo?.exe_path}</div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 rounded-full"
                  onClick={() => {
                    if (!mcpInfo) return
                    const json = JSON.stringify(mcpInfo.config, null, 2)
                    navigator.clipboard.writeText(json).then(
                      () => setCopied(true),
                      () => setError("Clipboard access failed"),
                    )
                    setTimeout(() => setCopied(false), 1500)
                  }}
                >
                  <Copy /> {copied ? "Copied" : "Copy config"}
                </Button>
              </div>
              {mcpInfo && (
                <pre className="max-h-40 overflow-auto rounded-md bg-muted/50 p-3 text-xs leading-relaxed">
                  {JSON.stringify(mcpInfo.config, null, 2)}
                </pre>
              )}
              <div className="text-xs text-muted-foreground">
                Paste the config into your MCP client (e.g. Hermes profile settings - add a plain MCP
                server with this command). The agent gets {25} tools to read and write the library.
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
