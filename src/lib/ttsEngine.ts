// Kokoro engine singleton + page generation flow.
//
// Model loading: transformers.js local layout `<data_root>/engine/hexgrad/Kokoro-82M/`
// (onnx/model.onnx + config/tokenizer json), which download_model()/model_exists() write
// and check. So from_pretrained uses the repo id "hexgrad/Kokoro-82M" resolved against
// env.localModelPath - the API forces a repo id; loading itself stays fully local.
//
// IMPORTANT: kokoro-js re-exports `env` as a wasmPaths-only proxy, NOT the transformers
// env (kokoro-js/dist/kokoro.js: `Q={set wasmPaths...}`; the real env object `n` is
// module-private). Mutating the kokoro-js export is a silent no-op. Importing the env
// from "@huggingface/transformers" directly works because Vite dedupes that bare
// specifier to the same module instance kokoro-js's dist imports.
import { KokoroTTS } from "kokoro-js";
import { env } from "@huggingface/transformers";
import { api, type Word } from "./api";
import { synthesizePage } from "./tts/worker";

let ttsPromise: Promise<KokoroTTS> | null = null;

// Voice bins: kokoro-js has no env hook for voices - in the browser it fetches from the
// Hugging Face CDN directly. Redirect those fetches to the local engine copy and fall
// back to the CDN when the file is not there yet (first run for a non-default voice).
const VOICE_URL_RE =
  /^https:\/\/huggingface\.co\/onnx-community\/Kokoro-82M-v1\.0-ONNX\/resolve\/main\/voices\/(.+)$/;
declare global {
  interface Window {
    __haleVoicePatched?: boolean;
  }
}
if (typeof window !== "undefined" && !window.__haleVoicePatched) {
  window.__haleVoicePatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const match = url?.match(VOICE_URL_RE);
    if (!match) return orig(input, init);
    return orig(`http://hale-engine.localhost/voices/${match[1]}`, init).then(
      (res) => (res.ok ? res : orig(input, init)),
      () => orig(input, init),
    );
  };
}

/** Drop the cached engine (e.g. after a fresh data_root or model download). */
export function resetTts(): void {
  ttsPromise = null;
}

export function getTts(dataRoot: string): Promise<KokoroTTS> {
  if (!ttsPromise) ttsPromise = createTts(dataRoot);
  return ttsPromise;
}

async function createTts(_dataRoot: string): Promise<KokoroTTS> {
  if (!("gpu" in navigator)) {
    throw new Error("WebGPU is not available in this WebView. Kokoro inference requires WebGPU.");
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new Error("WebGPU adapter request failed. Check that GPU acceleration is enabled.");
  }
  // transformers.js env at runtime; its bundled .d.ts is narrow, so widen the type here.
  const tEnv = env as unknown as {
    allowLocalModels: boolean;
    allowRemoteModels: boolean;
    localModelPath: string;
  };
  tEnv.allowLocalModels = true;
  // Fail-fast: a missing engine file must surface as a local-path error, never a
  // silent Hugging Face download (browser fetch() cannot read Z:/ paths anyway).
  tEnv.allowRemoteModels = false;
  // Rust serves <data_root>/engine over the hale-engine protocol (see src-tauri/src/lib.rs).
  tEnv.localModelPath = "http://hale-engine.localhost";
  // onnxruntime wasm binaries ship with the engine copy too (offline-first).
  (env.backends.onnx.wasm as { wasmPaths: string }).wasmPaths =
    "http://hale-engine.localhost/ort/";
  return KokoroTTS.from_pretrained("hexgrad/Kokoro-82M", { dtype: "fp32", device: "webgpu" });
}

/** Encode Float32 pcm as a 16-bit mono WAV blob. */
export function encodeWav(pcm: Float32Array, sampleRate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const ws = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  ws(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  ws(8, "WAVE");
  ws(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ws(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/**
 * Synthesize a page with the worker, save the WAV through the IPC layer and persist
 * the sentence units. The IPC contract has no save_words command, so units are stored
 * via set_setting under "words:<pageId>"; readers fall back to that when get_words
 * returns nothing (ponytail: switch to a real save_words command when the Rust lane
 * registers one - get_words already takes priority).
 */
export async function synthesizeAndSavePage(
  bookId: number,
  pageId: number,
  text: string,
  dataRoot: string,
  voice: string,
  speed: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Word[]> {
  const tts = await getTts(dataRoot);
  const res = await synthesizePage(tts, text, voice, speed, onProgress);
  const sampleRate = res.duration > 0 ? Math.round(res.pcm.length / res.duration) : 24000;
  const bytesBase64 = toBase64(encodeWav(res.pcm, sampleRate));
  await api.savePageAudio(bookId, pageId, bytesBase64);
  const words: Word[] = res.units.map((u, i) => ({
    idx: i,
    text: u.text,
    start: u.start,
    end: u.end,
    char_start: u.char_start,
    char_end: u.char_end,
  }));
  await api.setSetting(`words:${pageId}`, JSON.stringify(words));
  return words;
}
