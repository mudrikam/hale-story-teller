// Pure sentence splitting for TTS synthesis units. No dependencies.
// Deliberate simplification (ponytail): no abbreviation table ("Mr.", "Dr." split as
// sentence ends) - add a small exception list when English prose with titles matters.

const TERMINATORS = new Set(['.', '!', '?']);
const CLOSERS = new Set(['"', '\u201D', '\u2019', ')', ']']);

/** A chunk is "empty" for TTS if it has nothing speakable (no letter or digit). */
function speakable(s: string): boolean {
  return /[\p{L}\p{N}]/u.test(s);
}

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (!TERMINATORS.has(c)) {
      i++;
      continue;
    }
    // "..." stays inside the sentence: consume the dot run, no split.
    if (c === '.') {
      let j = i;
      while (text[j] === '.') j++;
      if (j - i >= 2) {
        i = j;
        continue;
      }
    }
    // Sentence ends at this terminator; trailing "!?" runs and closing quotes/brackets stay attached.
    let end = i + 1;
    while (end < text.length && (TERMINATORS.has(text[end]) || CLOSERS.has(text[end]))) end++;
    const sentence = text.slice(start, end).trim();
    if (speakable(sentence)) out.push(sentence);
    start = end;
    i = end;
  }
  const tail = text.slice(start).trim();
  if (speakable(tail)) out.push(tail);
  return out;
}

export interface SentenceOffset {
  text: string;
  char_start: number;
  char_end: number;
}

/** Sequential find of each sentence in the source text; sentences not found are skipped. */
export function sentenceOffsets(text: string, sentences: string[]): SentenceOffset[] {
  const out: SentenceOffset[] = [];
  let cursor = 0;
  for (const s of sentences) {
    const idx = text.indexOf(s, cursor);
    if (idx === -1) continue;
    out.push({ text: s, char_start: idx, char_end: idx + s.length });
    cursor = idx + s.length;
  }
  return out;
}
