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
};

/** Reading typefaces available in Settings (system stacks only - offline-first). */
export const READER_FONTS: Record<string, { label: string; stack: string }> = {
  georgia: { label: "Serif", stack: "Georgia, 'Times New Roman', serif" },
  cambria: { label: "Modern", stack: "Cambria, Constantia, Georgia, serif" },
  system: { label: "Clean", stack: "ui-sans-serif, system-ui, 'Segoe UI', sans-serif" },
};

export const MODEL_URL =
  "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model.onnx";

export const COVER_GRADIENTS = [
  "linear-gradient(135deg,#3b4a6b,#141a2e)",
  "linear-gradient(135deg,#4e6e58,#16211a)",
  "linear-gradient(135deg,#7c5a3e,#2a1c12)",
  "linear-gradient(135deg,#6b3b5c,#231320)",
  "linear-gradient(135deg,#3b6b6a,#122223)",
  "linear-gradient(135deg,#5c3b3b,#211313)",
];

export function initials(title: string): string {
  const parts = title.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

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
