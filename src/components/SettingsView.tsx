import { useEffect, useMemo, useState } from "react"
import { Copy, Cpu, FolderOpen, Image as ImageIcon, LoaderCircle, Play, Plus, RotateCcw, Search, Trash2 } from "lucide-react"
import { openPath } from "@tauri-apps/plugin-opener"
import { open } from "@tauri-apps/plugin-dialog"
import { convertFileSrc } from "@tauri-apps/api/core"
import { api, type AppConfig } from "@/lib/api"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ErrorDialog, LibrarySwitchDialog, type SwitchDialogState } from "@/components/dialogs"
import { Hint } from "@/components/inline"
import { ModelsSection } from "@/components/ModelsSection"
import { useLibrary } from "@/lib/store"
import { useTheme, type Theme } from "@/lib/theme"
import { HIGHLIGHT_MODES, PAPER_GRAIN_URI, PAPER_PRESETS_DARK, PAPER_PRESETS_LIGHT, READER_FONTS, THEME_COLOR_PRESETS, VOICES, DEFAULT_SETTINGS, highlightCss } from "@/lib/story"
import { sampleForVoice } from "@/lib/voiceSamples"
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
  const { settings, setSetting, dataRoot, engineRoot, switchLibrary, refresh, modelReady } = useLibrary()
  const { theme, setTheme, resolvedTheme } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const [libs, setLibs] = useState<AppConfig | null>(null)
  const [switchState, setSwitchState] = useState<SwitchDialogState | null>(null)
  const [engineRootInfo, setEngineRootInfo] = useState<string | null>(null)
  const [mcpInfo, setMcpInfo] = useState<{
    running: boolean
    port: number
    url: string
    db_path: string
    data_root: string
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [copiedSkills, setCopiedSkills] = useState<Record<string, boolean>>({})
  const [skills, setSkills] = useState<{ id: string; title: string; description: string; text: string }[]>([])
  const [voiceCatalog, setVoiceCatalog] = useState<
    Record<string, { age: string; character: string; usable_as_character_audio: boolean; grade: string }>
  >({})
  const [purgeReport, setPurgeReport] = useState<{
    dry_run: boolean
    orphan_files: number
    orphan_dirs: number
    removed_files: number
    removed_dirs: number
    bytes: number
  } | null>(null)
  const [purging, setPurging] = useState(false)
  const [mcpPort, setMcpPort] = useState("8765")
  const [tab, setTab] = useState<TabId>("models")
  const [voiceQuery, setVoiceQuery] = useState("")
  const [testingVoice, setTestingVoice] = useState(false)

  // Generate a short self-introduction sample with the current voice + speed
  // and play it immediately (blob URL - nothing touches the library pages).
  const testVoice = () => {
    if (testingVoice) return
    setTestingVoice(true)
    api
      .ttsGenerate(sampleForVoice(settings.voice), settings.voice, settings.speed)
      .then(async (res) => {
        const bytes = Uint8Array.from(atob(res.wav_b64), (c) => c.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }))
        const audio = new Audio(url)
        audio.onended = () => URL.revokeObjectURL(url)
        await audio.play()
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setTestingVoice(false))
  }

  const filteredVoices = useMemo(
    () =>
      VOICES.filter(
        (v) => !voiceQuery || v.toLowerCase().includes(voiceQuery.trim().toLowerCase()),
      ),
    [voiceQuery],
  )

  useEffect(() => {
    api
      .getMcpInfo()
      .then(setMcpInfo)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
    api.getAppConfig().then(setLibs).catch(() => {})
    api.getSkills().then(setSkills).catch(() => {})
    api
      .getVoiceCatalog()
      .then((catalog) => setVoiceCatalog(Object.fromEntries(catalog.map((v) => [v.id, v]))))
      .catch(() => {})
  }, [refresh])

  // The prompt pasted into an AI agent: instructions for DISCOVERING and
  // INSTALLING the app's skills into that agent - not the rules themselves.
  // The MCP URL is baked in so the agent can connect without asking.
  const agentPrompt = [
    "I am working with the Hale Story Teller app, and it exposes its authoring",
    "skills over MCP. Install its skills into yourself before doing any story",
    "work for me:",
    "",
    "1. Connect to the Hale Story Teller MCP server:",
    mcpInfo?.running
      ? `- URL: ${mcpInfo.url} (HTTP, JSON-RPC 2.0 at the /mcp endpoint; initialize a session first, then call tools).`
      : "- The app is not running its MCP server right now - ask me to start it in the app's Settings > Integrations, then retry.",
    "   If your MCP client uses a config file, register it as a remote HTTP",
    "   server with that URL; if you have no MCP support at all, call the",
    "   JSON-RPC endpoint directly over HTTP: POST {\"jsonrpc\":\"2.0\",\"id\":1,",
    "   \"method\":\"initialize\",...} then \"tools/call\".",
    '2. Call the MCP tool "list_skills" to see the available skills',
    '   (currently "voice-script" and "novel-craft").',
    '3. Fetch each skill with "get_skill" and install/persist it in your own',
    "   skill system so it loads automatically on every story task, not just",
    "   this session. If your runtime has no skill store, keep the full text",
    "   in your persistent memory and follow it on every story task.",
    "4. After installing, confirm to me which skills you installed.",
    "",
    "Do story work only after the skills are installed.",
  ].join("\n")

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

  // Bottom-right alignment for a section reset (inside the card it resets).
  const ResetRow = ({ onReset }: { onReset: () => void }) => (
    <div className="flex justify-end">
      <ResetButton onReset={onReset} />
    </div>
  )

  // Per-page header data: title + description + reset scope of the active tab.
  const pageHeader: Record<
    TabId,
    { title: string; description: string; reset?: () => void }
  > = {
    models: {
      title: "Models",
      description: "Narration settings and the installed engine.",
      reset: () =>
        resetTab({
          voice: DEFAULT_SETTINGS.voice,
          speed: String(DEFAULT_SETTINGS.speed),
        }),
    },
    reading: {
      title: "Reading",
      description: "How story pages look while you read and write.",
      reset: () =>
        resetTab({
          readerFontSize: String(DEFAULT_SETTINGS.readerFontSize),
          readerFontFamily: DEFAULT_SETTINGS.readerFontFamily,
          readerLineHeight: String(DEFAULT_SETTINGS.readerLineHeight),
          readerLetterSpacing: String(DEFAULT_SETTINGS.readerLetterSpacing),
          readerHighlight: DEFAULT_SETTINGS.readerHighlight,
        }),
    },
    appearance: {
      title: "Appearance",
      description: "Choose how the app looks on this device.",
      reset: () => {
        setTheme("system")
        resetTab({ themeColor: "", pageBgLight: "", pageBgDark: "" })
      },
    },
    data: {
      title: "Data",
      description: "Where your library, audio and the TTS model live.",
    },
    integrations: {
      title: "Integrations",
      description: "MCP server access for external AI agents.",
    },
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-8">
        {/* Per-page header: replaces the old global "Settings" title. Reset lives
            at the bottom-right of the section it resets. */}
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">{pageHeader[tab].title}</h2>
            <p className="text-xs text-muted-foreground">{pageHeader[tab].description}</p>
          </div>
        </div>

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
              <Card>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium">Voice</div>
                    <div className="text-xs text-muted-foreground">Narrator voice model</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select
                      value={settings.voice}
                      onValueChange={(v) => run(() => setSetting("voice", v))}
                      onOpenChange={(open) => {
                        if (!open) setVoiceQuery("")
                      }}
                    >
                      <SelectTrigger className="w-44 rounded-full">
                        <SelectValue placeholder="Select voice" />
                      </SelectTrigger>
                      <SelectContent className="max-w-[320px]">
                        <div className="sticky top-0 z-10 bg-popover p-1 pb-2">
                          <Input
                            autoFocus
                            value={voiceQuery}
                            onChange={(e) => setVoiceQuery(e.target.value)}
                            onKeyDown={(e) => e.stopPropagation()}
                            placeholder="Search voice"
                            className="h-8 rounded-full border-border bg-background pl-8 text-xs"
                          />
                          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        </div>
                        {filteredVoices.length === 0 && (
                          <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                            No voice matches
                          </div>
                        )}
                        {filteredVoices.map((v) => {
                          const meta = voiceCatalog[v]
                          return (
                            <SelectItem key={v} value={v}>
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate font-mono text-xs">{v}</span>
                                {meta && (
                                  <span className="truncate text-[10px] leading-tight text-muted-foreground">
                                    {meta.age} · {meta.character} · grade {meta.grade}
                                    {!meta.usable_as_character_audio && " · narration only (whisper-like)"}
                                  </span>
                                )}
                              </span>
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                    <Hint label="Generate a short sample and play it">
                      <Button
                        variant="outline"
                        size="icon"
                        className="rounded-full"
                        disabled={testingVoice || !modelReady}
                        onClick={testVoice}
                      >
                        {testingVoice ? <LoaderCircle className="animate-spin" /> : <Play />}
                      </Button>
                    </Hint>
                  </div>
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
            <ResetRow
              onReset={() =>
                resetTab({
                  voice: DEFAULT_SETTINGS.voice,
                  speed: String(DEFAULT_SETTINGS.speed),
                })
              }
            />
            <ModelsSection />
            </>
          )}

          {tab === "reading" && (
            <>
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
            <ResetRow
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

                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Pattern image</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {settings.pagePatternPath
                        ? settings.pagePatternPath.split(/[\\/]/).pop()
                        : "Optional image drawn over the reading paper"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      onClick={() =>
                        run(async () => {
                          const picked = await open({
                            filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
                          })
                          if (typeof picked === "string") {
                            await setSetting("pagePatternPath", picked)
                          }
                        })
                      }
                    >
                      <ImageIcon /> Choose
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      disabled={!settings.pagePatternPath}
                      onClick={() => run(() => setSetting("pagePatternPath", ""))}
                    >
                      <RotateCcw /> Reset
                    </Button>
                  </div>
                </div>

                {settings.pagePatternPath && (
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium">Pattern size</div>
                      <div className="text-xs text-muted-foreground">
                        Tile size of the pattern ({settings.pagePatternSize} px)
                      </div>
                    </div>
                    <div className="flex w-56 items-center gap-3">
                      <Slider
                        min={40}
                        max={400}
                        step={10}
                        value={[settings.pagePatternSize]}
                        onValueChange={([v]) => run(() => setSetting("pagePatternSize", String(v)))}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium">Paper grain</div>
                    <div className="text-xs text-muted-foreground">
                      Book-texture noise over the reading page ({settings.pageGrain}%)
                    </div>
                  </div>
                  <div className="flex w-56 items-center gap-3">
                    <Slider
                      min={0}
                      max={100}
                      step={5}
                      value={[settings.pageGrain]}
                      onValueChange={([v]) => run(() => setSetting("pageGrain", String(v)))}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium">Highlight opacity</div>
                    <div className="text-xs text-muted-foreground">
                      Karaoke highlight strength ({settings.highlightOpacity}%)
                    </div>
                  </div>
                  <div className="flex w-56 items-center gap-3">
                    <Slider
                      min={5}
                      max={100}
                      step={5}
                      value={[settings.highlightOpacity]}
                      onValueChange={([v]) => run(() => setSetting("highlightOpacity", String(v)))}
                    />
                  </div>
                </div>

                {/* Live preview: paper color + pattern + grain + highlight at the
                    current values, so the user never flips to a page to verify. */}
                <div className="rounded-lg border p-4">
                  <div className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                    Preview
                  </div>
                  <div
                    className="relative overflow-hidden rounded-md"
                    style={{
                      backgroundColor:
                        (resolvedTheme === "dark" ? settings.pageBgDark : settings.pageBgLight) || undefined,
                      ...(settings.pagePatternPath
                        ? {
                            backgroundImage: `url("${convertFileSrc(settings.pagePatternPath)}")`,
                            backgroundRepeat: "repeat",
                            backgroundSize: `${settings.pagePatternSize}px auto`,
                          }
                        : {}),
                    }}
                  >
                    {settings.pageGrain > 0 && (
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0"
                        style={{
                          backgroundImage: PAPER_GRAIN_URI,
                          opacity: (settings.pageGrain / 100) * 0.55,
                          mixBlendMode: "multiply",
                        }}
                      />
                    )}
                    <p
                      className="relative p-4 text-justify text-foreground/90"
                      style={{
                        fontFamily: READER_FONTS[settings.readerFontFamily]?.stack,
                        fontSize: settings.readerFontSize,
                        lineHeight: settings.readerLineHeight,
                        letterSpacing: `${settings.readerLetterSpacing}px`,
                      }}
                    >
                      The lighthouse keeper had not seen a ship in{" "}
                      <span
                        className="rounded px-0.5"
                        style={{
                          background: highlightCss(
                            settings.themeColor,
                            resolvedTheme === "dark",
                            settings.highlightOpacity,
                          ),
                        }}
                      >
                        forty days
                      </span>
                      . He counted them the way other men count money, and found that the dark was
                      winning.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <ResetRow
              onReset={() => {
                setTheme("system")
                resetTab({
                  themeColor: "",
                  pageBgLight: "",
                  pageBgDark: "",
                  pagePatternPath: "",
                  pagePatternSize: "120",
                  pageGrain: "0",
                  highlightOpacity: "45",
                })
              }}
            />
            </>
          )}

          {tab === "data" && (
            <>
              <Card>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">Engine folder</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {engineRootInfo ?? engineRoot ?? "Not configured"}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        onClick={() =>
                          run(async () => {
                            const picked = await open({
                              directory: true,
                              multiple: false,
                              title: "Choose engine folder",
                            })
                            if (typeof picked === "string") {
                              await api.setEngineRoot(picked)
                              setEngineRootInfo(picked)
                            }
                          })
                        }
                      >
                        <Cpu /> Change
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0 rounded-full"
                        disabled={!engineRoot}
                        onClick={() => run(() => openPath(engineRoot as string))}
                      >
                        <FolderOpen /> Open
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="text-sm font-medium">Libraries</div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      onClick={() =>
                        run(async () => {
                          const picked = await open({
                            directory: true,
                            multiple: false,
                            title: "Choose library folder (new or existing)",
                          })
                          if (typeof picked === "string") {
                            await api.addLibrary(picked)
                            setLibs(await api.getAppConfig())
                          }
                        })
                      }
                    >
                      <Plus /> Add library
                    </Button>
                  </div>
                  {(libs?.libraries ?? []).map((lib: AppConfig["libraries"][number]) => {
                    const active =
                      lib.id === libs?.activeLibraryId || lib.path === dataRoot
                    return (
                      <div
                        key={lib.id}
                        className="flex items-center justify-between gap-4 rounded-lg border p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{lib.name}</span>
                            {active && (
                              <span className="rounded-full border border-transparent bg-primary px-2 py-0.5 text-[10px] uppercase tracking-wide text-primary-foreground">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">{lib.path}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {!active && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="rounded-full"
                                onClick={() => {
                                  setSwitchState({ phase: "switching", name: lib.name, path: lib.path, mcp: null })
                                  run(async () => {
                                    await switchLibrary(lib.id)
                                    setSwitchState((s) => (s ? { ...s, phase: "reloading" } : s))
                                    const info = await api.getMcpInfo()
                                    setSwitchState({
                                      phase: "done",
                                      name: lib.name,
                                      path: lib.path,
                                      mcp: info.running ? `restarted on port ${info.port}` : null,
                                    })
                                  })
                                }}
                              >
                                Activate
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="rounded-full text-muted-foreground"
                                title="Remove from list (files are NOT deleted)"
                                onClick={() =>
                                  run(async () => {
                                    await api.removeLibrary(lib.id)
                                    setLibs(await api.getAppConfig())
                                  })
                                }
                              >
                                <Trash2 />
                              </Button>
                            </>
                          )}
                          {active && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="rounded-full"
                              onClick={() => run(() => openPath(lib.path))}
                            >
                              <FolderOpen /> Open
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  <p className="text-xs text-muted-foreground">
                    Removing a library from this list never deletes its files - add the folder back
                    any time to load it again.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">Active data folder</div>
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
                  <div className="flex items-center justify-between gap-4 border-t pt-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium">Purge orphan files</div>
                      <div className="text-xs text-muted-foreground">
                        Removes audio, cover, and portrait files left on disk by deleted books,
                        chapters, and pages. Runs a scan first - nothing is deleted until you confirm.
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {purgeReport && (
                        <span className="text-xs text-muted-foreground">
                          {purgeReport.dry_run
                            ? `${purgeReport.orphan_files} file(s) in ${purgeReport.orphan_dirs} folder(s) - ${(purgeReport.bytes / 1048576).toFixed(1)} MB`
                            : `Deleted ${purgeReport.removed_files} file(s) / ${purgeReport.removed_dirs} folder(s) - ${(purgeReport.bytes / 1048576).toFixed(1)} MB freed`}
                        </span>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={!dataRoot || purging}
                        onClick={() =>
                          run(async () => {
                            setPurging(true)
                            try {
                              const confirm = purgeReport?.dry_run === true
                              const report = await api.purgeOrphans(confirm)
                              setPurgeReport(report)
                            } finally {
                              setPurging(false)
                            }
                          })
                        }
                      >
                        {purging ? (
                          <LoaderCircle className="animate-spin" />
                        ) : (
                          <Trash2 />
                        )}
                        {purgeReport?.dry_run
                          ? `Delete ${purgeReport.orphan_files} orphan file(s)`
                          : purgeReport && !purgeReport.dry_run
                            ? "Rescan"
                            : "Scan orphans"}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </>
          )}

          <LibrarySwitchDialog
            state={switchState}
            onDone={() => {
              setSwitchState(null)
              api.getAppConfig().then(setLibs).catch(() => {})
            }}
          />

          {tab === "integrations" && (
            <Card>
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
                <div className="flex items-center justify-between gap-4 border-t pt-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Authoring skills</div>
                    <div className="text-xs text-muted-foreground">
                      The guides an AI agent must load before writing voice-marked stories - shown
                      below, copyable individually, or send the agent prompt and it fetches everything
                      from MCP itself.
                    </div>
                  </div>
                  <div className="shrink-0">
                    <Button
                      size="sm"
                      className="rounded-full"
                      onClick={() => {
                        navigator.clipboard.writeText(agentPrompt).then(
                          () => setCopiedPrompt(true),
                          () => setError("Clipboard access failed"),
                        )
                        setTimeout(() => setCopiedPrompt(false), 1500)
                      }}
                    >
                      <Copy /> {copiedPrompt ? "Copied" : "Copy agent prompt"}
                    </Button>
                  </div>
                </div>
                {skills.map((skill) => (
                  <div key={skill.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{skill.title}</div>
                        <div className="text-xs text-muted-foreground">{skill.description}</div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0 rounded-full"
                        onClick={() => {
                          navigator.clipboard.writeText(skill.text).then(
                            () => setCopiedSkills((s) => ({ ...s, [skill.id]: true })),
                            () => setError("Clipboard access failed"),
                          )
                          setTimeout(() => setCopiedSkills((s) => ({ ...s, [skill.id]: false })), 1500)
                        }}
                      >
                        <Copy /> {copiedSkills[skill.id] ? "Copied" : "Copy skill"}
                      </Button>
                    </div>
                    <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
                      {skill.text}
                    </pre>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
