// TTS engine orchestration: Hale generates audio through the resident Python
// KPipeline server (provisioned into <data_root>/engine/tts, spoken to over HTTP
// on 127.0.0.1:8815). The engine returns one continuous WAV plus REAL word and
// sentence timings; both are persisted to their tables in one save_narration call.
import { api, type Word } from "./api";
import { primeNarration, type SentenceUnit } from "./store";

/** No-op kept for existing call sites - the engine is an external process now. */
export function resetTts(): void {}

export async function synthesizeAndSavePage(
  bookId: number,
  pageId: number,
  text: string,
  _dataRoot: string,
  voice: string,
  speed: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Word[]> {
  onProgress?.(1, 1);
  const res = await api.ttsGenerate(text, voice, speed);
  await api.savePageAudio(bookId, pageId, res.wav_b64);
  await api.saveNarration(
    pageId,
    res.words.map((w) => ["", w[0], w[1], w[2], w[3]] as [string, number, number, number, number]),
    res.sentences.map((s) => [s[0], s[1], s[2], s[3]] as [number, number, number, number]),
  );
  const words: Word[] = res.words.map((w, i) => ({
    id: 0,
    page_id: pageId,
    idx: i,
    text: "",
    start: w[0],
    end: w[1],
    char_start: w[2],
    char_end: w[3],
  }));
  const sentences: SentenceUnit[] = res.sentences.map((s, i) => ({
    idx: i,
    start: s[0],
    end: s[1],
    char_start: s[2],
    char_end: s[3],
  }));
  primeNarration(pageId, words, sentences);
  return words;
}
