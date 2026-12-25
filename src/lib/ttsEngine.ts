// TTS engine orchestration: Hale generates audio through the resident Python
// KPipeline server (provisioned into <data_root>/engine/tts, spoken to over HTTP
// on 127.0.0.1:8815). Audio is one continuous WAV per page and word timings are
// the engine's real token timestamps - no interpolation anywhere.
import { api, type Word } from "./api";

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
  await api.setSetting(`words:${pageId}`, JSON.stringify(words));
  return words;
}
