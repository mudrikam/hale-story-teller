import { useEffect, useState } from "react"
import { Copy, FolderOpen, RotateCcw } from "lucide-react"
import { openPath } from "@tauri-apps/plugin-opener"
import { api } from "@/lib/api"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ErrorDialog } from "@/components/dialogs"
import { ModelsSection } from "@/components/ModelsSection"
import { useLibrary } from "@/lib/store"
import { useTheme, type Theme } from "@/lib/theme"
import { HIGHLIGHT_MODES, PAPER_PRESETS_DARK, PAPER_PRESETS_LIGHT, READER_FONTS, THEME_COLOR_PRESETS, VOICES, DEFAULT_SETTINGS } from "@/lib/story"
import { cn } from "@/lib/utils"

const THEMES: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Follow system" },
]

const TABS = [
  { id: "models", label: "Models" },
  { id: "reading", label: "Reading" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Data" },
  { id: "integrations", label: "Integrations" },
] as const

type TabId = (typeof TABS)[number]["id"]

export function SettingsView() {
  const { settings, setSetting, dataRoot, modelReady, refresh } = useLibrary()
  const { theme, setTheme } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState("")
  const [mcpInfo, setMcpInfo] = useState<{
    running: boolean
    port: number
    url: string
    db_path: string
    data_root: string
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const [mcpPort, setMcpPort] = useState("8765")
  const [tab, setTab] = useState<TabId>("models")

  useEffect(() => {
    import("@tauri-apps/api/app")
      .then((m) => m.getVersion())
      .then(setVersion)
      .catch(() => {})
    api
      .getMcpInfo()
      .then(setMcpInfo)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [refresh])

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  // Reset EVERY setting of the open tab back to its shipped default. The user
  // should never hunt for individual defaults across rows.
  const resetTab = (values: Partial<Record<string, string>>) =>
    run(async () => {
      await Promise.all(Object.entries(values).map(([k, v]) => setSetting(k, v as string)))
    })

  const ResetButton = ({ onReset }: { onReset: () => void }) => (
    <Button variant="outline" size="sm" className="rounded-full" onClick={onReset}>
      <RotateCcw /> Reset to default
    </Button>
  )

  // Per-page header: the tab's own title + its Reset on the right.
  const PageHeader = ({
    title,
    description,
    onReset,
  }: {
    title: string
    description?: string
    onReset: () => void
  }) => (
    <div className="mb-4 flex items-center justify-between gap-4">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <ResetButton onReset={onReset} />
    </div>
  )

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-8">
        <h2 className="text-xl font-semibold">Settings</h2>
        <p className="mb-5 text-xs text-muted-foreground">
          Hale Story Teller{version ? ` v${version}` : ""}
        </p>

        {/* Tab bar: pill buttons, full width section switching */}
        <div className="mb-6 flex flex-wrap items-center gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded-full border border-border px-4 py-1.5 text-sm",
                tab === t.id
                  ? "border-transparent bg-primary text-primary-foreground"
                  : "hover:bg-accent",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          {tab === "models" && (
            <>
              <PageHeader
                title="Models"
                description="Narration settings and the installed engine."
                onReset={() =>
                  resetTab({
                    voice: DEFAULT_SETTINGS.voice,
                    speed: String(DEFAULT_SETTINGS.speed),
                  })
                }
              />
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
            <ModelsSection />
            </>
          )}

          {tab === "reading" && (
            <>
              <PageHeader
                title="Reading"
                description="How story pages look while you read and write."
                onReset={() =>
                  resetTab({
                    readerFontSize: String(DEFAULT_SETTINGS.readerFontSize),
                    readerFontFamily: DEFAULT_SETTINGS.readerFontFamily,
                    readerLineHeight: String(DEFAULT_SETTINGS.readerLineHeight),
                    readerLetterSpacing: String(DEFAULT_SETTINGS.readerLetterSpacing),
                    readerHighlight: DEFAULT_SETTINGS.readerHighlight,
                  })
                }
              />
              <Card>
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
              <ResetButton
                onReset={() =>
                  resetTab({
                    readerFontSize: String(DEFAULT_SETTINGS.readerFontSize),
                    readerFontFamily: DEFAULT_SETTINGS.readerFontFamily,
                    readerLineHeight: String(DEFAULT_SETTINGS.readerLineHeight),
                    readerLetterSpacing: String(DEFAULT_SETTINGS.readerLetterSpacing),
                    readerHighlight: DEFAULT_SETTINGS.readerHighlight,
                  })
                }
              />
            </>
          )}

          {tab === "appearance" && (
            <>
              <PageHeader
                title="Appearance"
                description="Choose how the app looks on this device."
                onReset={() => {
                  setTheme("system")
                  resetTab({ themeColor: "", pageBgLight: "", pageBgDark: "" })
                }}
              />
              <Card>
              <CardContent className="space-y-6">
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

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium">Theme color</div>
                    <div className="text-xs text-muted-foreground">
                      Global accent - buttons, active states and the karaoke highlight
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {THEME_COLOR_PRESETS.map((c) => (
                      <button
                        key={c || "default"}
                        type="button"
                        title={c ? c : "Default"}
                        onClick={() => run(() => setSetting("themeColor", c))}
                        className={cn(
                          "size-6 rounded-full border border-border",
                          settings.themeColor === c && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                        )}
                        style={{ background: c || "var(--muted)" }}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label="Custom theme color"
                      className="hst-color-input size-6 cursor-pointer border border-border"
                      value={settings.themeColor || "#7c3aed"}
                      onChange={(e) => run(() => setSetting("themeColor", e.target.value))}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      disabled={!settings.themeColor}
                      onClick={() => run(() => setSetting("themeColor", ""))}
                    >
                      <RotateCcw /> Reset
                    </Button>
                  </div>
                </div>

                {(
                  [
                    { key: "pageBgLight", label: "Page background (Light theme)", presets: PAPER_PRESETS_LIGHT },
                    { key: "pageBgDark", label: "Page background (Dark theme)", presets: PAPER_PRESETS_DARK },
                  ] as const
                ).map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">{row.label}</div>
                      <div className="text-xs text-muted-foreground">Reading page paper color</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {row.presets.map((c) => (
                        <button
                          key={c || "default"}
                          type="button"
                          title={c ? c : "Default"}
                          onClick={() => run(() => setSetting(row.key, c))}
                          className={cn(
                            "size-6 rounded-full border border-border",
                            settings[row.key] === c && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                          )}
                          style={{ background: c || "var(--muted)" }}
                        />
                      ))}
                      <input
                        type="color"
                        aria-label={`Custom ${row.label}`}
                        className="hst-color-input size-6 cursor-pointer border border-border"
                        value={settings[row.key] || (row.key === "pageBgLight" ? "#ffffff" : "#0f0f10")}
                        onChange={(e) => run(() => setSetting(row.key, e.target.value))}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={!settings[row.key]}
                        onClick={() => run(() => setSetting(row.key, ""))}
                      >
                        <RotateCcw /> Reset
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
            <ResetButton
              onReset={() => {
                setTheme("system")
                resetTab({ themeColor: "", pageBgLight: "", pageBgDark: "" })
              }}
            />
            </>
          )}

          {tab === "data" && (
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
                    <div className="text-sm font-medium">Kokoro-82M TTS engine</div>
                    <div className="text-xs text-muted-foreground">
                      {modelReady ? "Installed and ready (Python engine)" : "Not installed yet"}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {tab === "integrations" && (
            <Card>
              <CardHeader>
                <CardTitle>MCP Server</CardTitle>
                <CardDescription>
                  Runs inside the app while it is open. Any MCP client (Hermes, Claude, etc.) connects
                  to the URL below and gets full read/write access to this library.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Server</div>
                    <div className="text-xs text-muted-foreground">
                      {mcpInfo?.running ? `Running on port ${mcpInfo.port}` : "Stopped"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Input
                      className="w-20 text-center"
                      inputMode="numeric"
                      value={mcpPort}
                      onChange={(e) => setMcpPort(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                    {mcpInfo?.running ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        onClick={() =>
                          run(async () => {
                            await api.mcpStop()
                            await setSetting("mcp_enabled", "0")
                            setMcpInfo(await api.getMcpInfo())
                          })
                        }
                      >
                        Stop
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="rounded-full"
                        onClick={() =>
                          run(async () => {
                            const port = Number(mcpPort) || 8765
                            await api.mcpStart(port)
                            await setSetting("mcp_enabled", "1")
                            await setSetting("mcp_port", String(port))
                            setMcpInfo(await api.getMcpInfo())
                          })
                        }
                      >
                        Start
                      </Button>
                    )}
                  </div>
                </div>
                {mcpInfo?.running && (
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">URL for MCP clients</div>
                      <div className="truncate text-xs text-muted-foreground">{mcpInfo.url}</div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="shrink-0 rounded-full"
                      onClick={() => {
                        navigator.clipboard.writeText(mcpInfo.url).then(
                          () => setCopied(true),
                          () => setError("Clipboard access failed"),
                        )
                        setTimeout(() => setCopied(false), 1500)
                      }}
                    >
                      <Copy /> {copied ? "Copied" : "Copy URL"}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
