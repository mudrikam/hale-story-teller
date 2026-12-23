// Sentence-level synthesis: kokoro-js generate() returns RawAudio without timestamps,
// so we synthesize one sentence at a time and derive absolute offsets from the
// cumulative pcm length of each chunk (G1 VERDICT, PLAN.md).
import type { GenerateOptions, KokoroTTS } from 'kokoro-js';
import { sentenceOffsets, splitSentences } from './sentences.ts';

export interface SynthUnit {
  text: string;
  /** seconds, cumulative from per-sentence pcm lengths */
  start: number;
  end: number;
  /** char offsets into the page text; -1 when the sentence was not found (skipped by sentenceOffsets) */
  char_start: number;
  char_end: number;
}

export interface SynthPageResult {
  pcm: Float32Array;
  /** seconds */
  duration: number;
  units: SynthUnit[];
}

export async function synthesizePage(
  tts: KokoroTTS,
  text: string,
  voice: string,
  speed: number,
  onProgress?: (done: number, total: number) => void,
): Promise<SynthPageResult> {
  if (!text.trim()) throw new Error('synthesizePage: empty text');
  const sentences = splitSentences(text);
  if (sentences.length === 0) throw new Error('synthesizePage: no speakable sentences in text');
  const offsets = sentenceOffsets(text, sentences);

  // Serial synthesis measures FASTEST here (warm bench: 191.8s audio in 13.9s on an
  // RTX 4070 SUPER): concurrent generate() calls contend on the shared WebGPU device
  // and only queue, so concurrency 2/3 measured SLOWER (17.5s / 16.9s). Keep serial
  // unless onnxruntime-web gains real device-level batching.
  const chunks: Float32Array[] = [];
  const units: SynthUnit[] = [];
  let total = 0;
  let sampleRate = 24000;
  let oi = 0;
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    const raw = await tts
      .generate(sentence, { voice: voice as GenerateOptions['voice'], speed })
      .catch((err: unknown) => {
        throw new Error(
          `synthesizePage: sentence ${i} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    onProgress?.(i + 1, sentences.length);
    if (raw.audio.length === 0) throw new Error(`synthesizePage: sentence ${i} produced empty audio`);
    sampleRate = raw.sampling_rate;
    const start = total / sampleRate;
    total += raw.audio.length;
    chunks.push(raw.audio);
    // offsets follow the same sentence order; a not-found sentence leaves the queue in place
    const off = oi < offsets.length && offsets[oi].text === sentence ? offsets[oi++] : undefined;
    units.push({
      text: sentence,
      start,
      end: total / sampleRate,
      char_start: off?.char_start ?? -1,
      char_end: off?.char_end ?? -1,
    });
  }
  const pcm = new Float32Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    pcm.set(chunk, pos);
    pos += chunk.length;
  }
  return { pcm, duration: total / sampleRate, units };
}
