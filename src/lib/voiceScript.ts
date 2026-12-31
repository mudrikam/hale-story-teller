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
//   - DIALOGUE IS ALWAYS QUOTED: a voice span is trimmed; if it does not
//     already start and end with quotes, straight quotes are added. The
//     normalized text is what the reader displays, what the TTS engine reads,
//     and what exports contain - one normalization, no drift.
//   - page.text keeps the markers (single source of truth). Karaoke char
//     offsets are computed against the STRIPPED text, so generate/render/
//     export all go through this module.
//
// Unknown or misspelled voice ids NEVER silently fall back: parseVoiceScript
// reports them in `unknownVoices` - the reader shows a live banner and the
// generate flow falls back to the narrator WITH a toast.

export interface VoiceSegment {
  /** Voice id for this span; null = narrator (settings.voice). */
  voice: string | null
  /** Visible spoken text (normalized: trimmed, always quoted for dialogue). */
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

const QUOTES = ['"', "\u201C", "\u201D"]

/** Dialogue is always quoted: keep existing quotes, add them otherwise. */
function normalizeDialogue(raw: string): string {
  const t = raw.trim()
  if (t.length >= 2 && QUOTES.includes(t[0]) && QUOTES.includes(t[t.length - 1])) {
    return t
  }
  return `"${t}"`
}

/** Normalize line shorthand and inline markers into ordered spans.
 *  Every span is kept (including whitespace-only narration spans) so the
 *  concatenation of all span texts equals the stripped text exactly - that is
 *  what keeps karaoke char offsets aligned. knownVoices only feeds the
 *  unknownVoices report; markers are parsed regardless. */
function parseAll(text: string, knownVoices?: Set<string>): { segments: VoiceSegment[]; unknownVoices: string[] } {
  const normalized = text
    .split("\n")
    .map((line) => {
      const m = line.match(LINE_RE)
      return m ? `@${m[1]}{${m[2]}}` : line
    })
    .join("\n")
  const segments: VoiceSegment[] = []
  const unknownVoices: string[] = []
  let last = 0
  for (const m of normalized.matchAll(INLINE_RE)) {
    const id = m[1]
    if (knownVoices && !knownVoices.has(id) && !unknownVoices.includes(id)) unknownVoices.push(id)
    segments.push({ voice: null, text: normalized.slice(last, m.index ?? 0) })
    segments.push({ voice: id, text: normalizeDialogue(unescape(m[2])) })
    last = (m.index ?? 0) + m[0].length
  }
  segments.push({ voice: null, text: normalized.slice(last) })
  return { segments, unknownVoices }
}

/** Parse page text into ordered voice segments.
 *  knownVoices: the app's valid ids. Markers with ids outside that set still
 *  produce their segment (text order preserved, read as narrator) but their
 *  ids land in `unknownVoices` - callers surface that list as a banner/toast. */
export function parseVoiceScript(text: string, knownVoices: Set<string>): ParseResult {
  return parseAll(text, knownVoices)
}

/** Visible text with markers removed; dialogue spans stay normalized+quoted. */
export function stripVoiceScript(text: string): string {
  return parseAll(text)
    .segments.map((s) => s.text)
    .join("")
}

/** True when the text contains at least one voice marker. */
export function hasVoiceScript(text: string): boolean {
  return /@[a-z0-9_-]+\{|^@[a-z0-9_-]+:/m.test(text)
}
