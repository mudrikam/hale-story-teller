// Shared UI constants and small helpers. No mock data: everything comes from the IPC API.
export const VOICES = [
  "af_heart",
  "af_alloy",
  "af_aoede",
  "af_bella",
  "af_jessica",
  "af_kore",
  "af_nicole",
  "af_nova",
  "af_river",
  "af_sarah",
  "af_sky",
  "am_adam",
  "am_echo",
  "am_eric",
  "am_fenrir",
  "am_liam",
  "am_michael",
  "am_onyx",
  "am_puck",
  "am_santa",
  "bf_alice",
  "bf_emma",
  "bf_isabella",
  "bf_lily",
  "bm_daniel",
  "bm_fable",
  "bm_george",
  "bm_lewis",
] as const;

export const DEFAULT_SETTINGS = {
  voice: "af_heart",
  speed: 1,
  readerFontSize: 17.5,
  readerFontFamily: "georgia",
  readerLineHeight: 1.9,
  readerLetterSpacing: 0,
  readerHighlight: "word",
  themeColor: "",
  pageBgLight: "",
  pageBgDark: "",
  pagePatternPath: "",
  pagePatternSize: 120,
  pageGrain: 0,
  highlightOpacity: 45,
};

/** Karaoke highlight granularity options. */
export const HIGHLIGHT_MODES = ["word", "sentence"] as const;

/** Global theme accent swatches - empty string resets to the shadcn default. */
export const THEME_COLOR_PRESETS = ["", "#7c3aed", "#2563eb", "#059669", "#e11d48", "#d97706", "#ec4899"];

/** Reader paper swatches per theme - empty string resets to the theme default. */
export const PAPER_PRESETS_LIGHT = ["", "#ffffff", "#faf6ef", "#f4f1ea", "#eef2f0", "#f7f7f8"];
export const PAPER_PRESETS_DARK = ["", "#0f0f10", "#15181d", "#161616", "#101613", "#14121a"];

/** hex -> rgba string with the given alpha (accepts #rgb and #rrggbb). */
export function hexAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Karaoke highlight CSS color: the global theme color at the user's opacity,
 * falling back to the theme-default pastels. Dark reads thinner at equal %. */
export function highlightCss(themeColor: string, dark: boolean, opacityPct: number): string {
  const alpha = Math.min(100, Math.max(5, opacityPct)) / 100 / (dark ? 1.4 : 1);
  return hexAlpha(themeColor || (dark ? "#fde047" : "#fef08a"), alpha);
}

/** SVG fractal-noise tile used as the paper grain overlay. */
export const PAPER_GRAIN_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E\")";

/** Reading typefaces available in Settings (system stacks only - offline-first). */
export const READER_FONTS: Record<string, { label: string; group: "Serif" | "Sans"; stack: string }> = {
  georgia: { label: "Georgia", group: "Serif", stack: "Georgia, 'Times New Roman', serif" },
  cambria: { label: "Cambria", group: "Serif", stack: "Cambria, Constantia, Georgia, serif" },
  palatino: { label: "Palatino", group: "Serif", stack: "'Palatino Linotype', 'Book Antiqua', Palatino, serif" },
  garamond: { label: "Garamond", group: "Serif", stack: "Garamond, 'EB Garamond', Georgia, serif" },
  times: { label: "Times New Roman", group: "Serif", stack: "'Times New Roman', Times, serif" },
  sitka: { label: "Sitka Text", group: "Serif", stack: "'Sitka Text', Sitka, Georgia, serif" },
  segoe: { label: "Segoe UI", group: "Sans", stack: "'Segoe UI', system-ui, sans-serif" },
  verdana: { label: "Verdana", group: "Sans", stack: "Verdana, Tahoma, sans-serif" },
  candara: { label: "Candara", group: "Sans", stack: "Candara, Corbel, sans-serif" },
  corbel: { label: "Corbel", group: "Sans", stack: "Corbel, Candara, sans-serif" },
};

export function fmtTime(s: number): string {
  s = Math.max(0, Math.floor(s));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** Binary search the unit playing at time t (seconds); -1 when none. */
export function activeUnit(units: { start: number; end: number }[], t: number): number {
  let lo = 0;
  let hi = units.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t < units[mid].start) hi = mid;
    else if (t >= units[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}
