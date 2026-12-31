// Voice script markup - foundation for per-character dialogue voices.
//
// Spec (v2, inline, structure-agnostic):
//   Inline marker:  @voice-id{spoken text}
//   Line shorthand: @voice-id: rest of the line
//   - voice-id: [a-z0-9_-]+ and MUST exist in the app's voice list
//     (story.ts VOICES / a character's voice column).
//   - Inline marker closes at the first unescaped `}`; escape braces inside
//     the dialogue as `\{` or `\}`. Quotes, colons, dashes are free.
//   - Text OUTSIDE markers = narrator voice (settings.voice).
//   - page.text keeps the markers (single source of truth). The reader renders
//     the stripped text; karaoke char offsets are computed against the STRIPPED
//     text, so generate/render/export all go through this module.
//
// Unknown or misspelled voice ids NEVER silently fall back: parseVoiceScript
// reports them in `unknownVoices` - the reader shows a live banner and the
// generate flow falls back to the narrator WITH a toast. A narrator fallback
// without a visible warning is exactly the bug class this module prevents.

export interface VoiceSegment {
  /** Voice id for this span; null = narrator (settings.voice). */
  voice: string | null
  /** Visible spoken text (marker and escapes already removed). */
  text: string
}

export interface ParseResult {
  segments: VoiceSegment[]
  /** Voice ids referenced by markers that are not in the known set. */
  unknownVoices: string[]
}

const INLINE_RE = /@([a-z0-9_-]+)\{((?:[^{}\\]|\\.)*)\}/g
/** Line shorthand: the whole rest of the line is the span. */
const LINE_RE = /^@([a-z0-9_-]+):(.*)$/

const unescape = (s: string) => s.replace(/\\([{}])/g, "$1")

/** Normalize `@id: rest` line shorthand into inline `@id{rest}` markers. */
function normalizeShorthand(text: string, knownVoices: Set<string>): string {
  return text
    .split("\n")
    .map((line) => {
      const m = line.match(LINE_RE)
      return m && knownVoices.has(m[1]) ? `@${m[1]}{${m[2]}}` : line
    })
    .join("\n")
}

/** Parse page text into ordered voice segments.
 *  knownVoices: the app's valid ids (VOICES + character voices). Any marker
 *  with an id outside that set still produces its segment (text order is
 *  preserved) but its id lands in `unknownVoices` - callers surface that list
 *  as a banner/toast and read those segments with the narrator voice. */
export function parseVoiceScript(text: string, knownVoices: Set<string>): ParseResult {
  const normalized = normalizeShorthand(text, knownVoices)
  const segments: VoiceSegment[] = []
  const unknownVoices: string[] = []
  let last = 0
  for (const m of normalized.matchAll(INLINE_RE)) {
    const id = m[1]
    if (!knownVoices.has(id) && !unknownVoices.includes(id)) unknownVoices.push(id)
    // Keep EVERY span, including whitespace-only ones: the concatenation of
    // all segment texts must equal the stripped text exactly, or the karaoke
    // char offsets drift.
    segments.push({ voice: null, text: normalized.slice(last, m.index ?? 0) })
    segments.push({ voice: id, text: unescape(m[2]) })
    last = (m.index ?? 0) + m[0].length
  }
  segments.push({ voice: null, text: normalized.slice(last) })
  return { segments, unknownVoices }
}

/** Visible text with every voice marker removed (reader render / exports). */
export function stripVoiceScript(text: string): string {
  const normalized = text
    .split("\n")
    .map((line) => {
      const m = line.match(LINE_RE)
      return m ? `@${m[1]}{${m[2]}}` : line
    })
    .join("\n")
  return normalized.replace(INLINE_RE, (_m, _voice, spoken) => unescape(spoken))
}

/** True when the text contains at least one voice marker. */
export function hasVoiceScript(text: string): boolean {
  return /@[a-z0-9_-]+\{|^@[a-z0-9_-]+:/m.test(text)
}
