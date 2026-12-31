// Voice script markup - foundation for per-character dialogue voices.
//
// Spec (v1, chosen for safety):
//   [[voice-id:"spoken text"]]
//   - voice-id: [a-z0-9_-]+ - must match an existing voice id (story.ts VOICES
//     or a character's voice column); no spaces, no quotes, no brackets.
//   - closing delimiter is "]] - a double quote inside the dialogue is legal
//     unless immediately followed by ]].
//   - Text OUTSIDE markers = narrator voice (settings.voice).
//   - page.text keeps the markers (single source of truth). The reader renders
//     the stripped text and karaoke char offsets are computed against the
//     STRIPPED text, so generate/render/export all go through this module.
//   - Unknown voice ids are preserved by the parser - the caller decides to
//     fail fast or fall back to the narrator. No silent guessing.

export interface VoiceSegment {
  /** Voice id for this segment; null = narrator (settings.voice). */
  voice: string | null
  /** Visible spoken text (marker and escapes already removed). */
  text: string
}

const VOICE_SCRIPT_RE = /\[\[([a-z0-9_-]+):"((?:[^"\\]|\\.)*)"\]\]/g

/** Parse page text into ordered voice segments (narrator segments have voice null). */
export function parseVoiceScript(text: string): VoiceSegment[] {
  const out: VoiceSegment[] = []
  let last = 0
  for (const m of text.matchAll(VOICE_SCRIPT_RE)) {
    const before = text.slice(last, m.index ?? 0)
    if (before.trim()) out.push({ voice: null, text: before })
    out.push({ voice: m[1], text: m[2].replace(/\\(["\\])/g, "$1") })
    last = (m.index ?? 0) + m[0].length
  }
  const tail = text.slice(last)
  if (tail.trim()) out.push({ voice: null, text: tail })
  return out
}

/** Visible text with every voice marker removed (reader render / exports). */
export function stripVoiceScript(text: string): string {
  return text.replace(VOICE_SCRIPT_RE, (_m, _voice, spoken) =>
    String(spoken).replace(/\\(["\\])/g, "$1"),
  )
}

/** True when the text contains at least one voice marker. */
export function hasVoiceScript(text: string): boolean {
  return /\[\[[a-z0-9_-]+:"/.test(text)
}
