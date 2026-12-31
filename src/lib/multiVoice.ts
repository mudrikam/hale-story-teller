// Multi-voice generation: turns a page text with @voice{...} markers into ONE
// audio file plus a single unified karaoke timeline.
//
// Flow: parse -> one TTS request per voice segment -> decode WAVs -> concat
// PCM (same engine, same sample rate) -> offset word/sentence timings by the
// cumulative audio duration and the cumulative stripped-char position -> one
// savePageAudio + one saveNarration. The player never knows there were pieces.
//
// Unknown voice ids were already reported by parseVoiceScript (banner); here
// they read with the narrator voice (settings.voice) and are surfaced again
// through the progress callback so the user sees the fallback happened.

import { api, type Word } from "./api"
import { primeNarration, type SentenceUnit } from "./store"
import { parseVoiceScript, type VoiceSegment } from "./voiceScript"

interface Wav {
  bytes: Uint8Array
  /** PCM data byte range inside the RIFF file. */
  dataOffset: number
  dataSize: number
  sampleRate: number
  bitsPerSample: number
  channels: number
}

function parseWav(bytes: Uint8Array): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 44 || String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF") {
    throw new Error("tts engine returned an invalid WAV (missing RIFF header)")
  }
  let pos = 12
  let format: { sampleRate: number; bits: number; channels: number } | null = null
  let data: { offset: number; size: number } | null = null
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.slice(pos, pos + 4))
    const size = view.getUint32(pos + 4, true)
    if (id === "fmt ") {
      format = {
        channels: view.getUint16(pos + 10, true),
        sampleRate: view.getUint32(pos + 12, true),
        bits: view.getUint16(pos + 22, true),
      }
    } else if (id === "data") {
      data = { offset: pos + 8, size: Math.min(size, bytes.length - pos - 8) }
    }
    pos += 8 + size + (size % 2)
  }
  if (!format || !data) throw new Error("tts engine returned an invalid WAV (missing fmt/data chunk)")
  return { bytes, dataOffset: data.offset, dataSize: data.size, ...format, bitsPerSample: format.bits }
}

function encodeWav(pcm: Uint8Array, sampleRate: number, channels: number, bitsPerSample: number): Uint8Array {
  const header = new Uint8Array(44)
  const view = new DataView(header.buffer)
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  write(0, "RIFF")
  view.setUint32(4, 36 + pcm.length, true)
  write(8, "WAVE")
  write(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, (sampleRate * channels * bitsPerSample) / 8, true) // byte rate
  view.setUint16(32, (channels * bitsPerSample) / 8, true) // block align
  view.setUint16(34, bitsPerSample, true)
  write(36, "data")
  view.setUint32(40, pcm.length, true)
  const out = new Uint8Array(44 + pcm.length)
  out.set(header, 0)
  out.set(pcm, 44)
  return out
}

function toB64(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

function toBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

export interface MultiVoiceProgress {
  label: string
}

/** Synthesize a voice-scripted page into ONE wav + ONE narration timeline.
 *  Unknown voice ids in the text read with `narratorVoice` (fallback is
 *  reported through onProgress - never silent). */
export async function synthesizeMultiVoicePage(
  bookId: number,
  pageId: number,
  text: string,
  narratorVoice: string,
  speed: number,
  knownVoices: Set<string>,
  onProgress?: (p: MultiVoiceProgress) => void,
): Promise<Word[]> {
  const { segments, unknownVoices } = parseVoiceScript(text, knownVoices)

  const wavs: Wav[] = []
  const rawTimings: { wavIndex: number; words: number[][]; sentences: number[][] }[] = []
  const segRefs: VoiceSegment[] = []
  let totalSamples = 0
  let sampleRate = 0
  let channels = 1
  let bits = 16

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    // Whitespace-only spans carry no audio but DO advance the char offset -
    // they keep the segment texts concatenating to the exact stripped text.
    // The engine sanitizes leading whitespace itself and returns offsets
    // relative to the TRIMMED text (verified by probe), so we send the trimmed
    // text and correct the absolute offsets by the trimmed prefix length.
    const raw = seg.text
    const spoken = raw.trim()
    const leadingWs = raw.length - raw.trimStart().length
    if (!spoken) {
      segRefs.push(seg)
      rawTimings.push({ wavIndex: -1, words: [], sentences: [] })
      continue
    }
    const voice = seg.voice ?? narratorVoice
    const usedFallback = seg.voice !== null && unknownVoices.includes(seg.voice)
    onProgress?.({
      label: `Generating ${i + 1}/${segments.length}${usedFallback ? ` (unknown voice ${seg.voice} - narrator used)` : seg.voice ? ` - ${seg.voice}` : ""}`,
    })
    const res = await api.ttsGenerate(spoken, voice, speed)
    const wav = parseWav(toBytes(res.wav_b64))
    if (sampleRate === 0) {
      sampleRate = wav.sampleRate
      channels = wav.channels
      bits = wav.bitsPerSample
    } else if (wav.sampleRate !== sampleRate || wav.channels !== channels || wav.bitsPerSample !== bits) {
      throw new Error(
        `voice ${voice} produced mismatched audio format (${wav.sampleRate}Hz/${wav.bitsPerSample}bit vs ${sampleRate}Hz/${bits}bit) - mixing engines on one page is not supported yet`,
      )
    }
    wavs.push(wav)
    segRefs.push(seg)
    rawTimings.push({
      wavIndex: wavs.length - 1,
      words: res.words.map((w) => [w[0], w[1], w[2] + leadingWs, w[3] + leadingWs]),
      sentences: res.sentences.map((s) => [s[0], s[1], s[2] + leadingWs, s[3] + leadingWs]),
    })
    totalSamples += Math.round(wav.dataSize / ((wav.bitsPerSample / 8) * wav.channels))
  }

  // Concat PCM payloads into one continuous buffer.
  const totalPcm = wavs.reduce((n, w) => n + w.dataSize, 0)
  const pcm = new Uint8Array(totalPcm)
  let fill = 0
  for (const w of wavs) {
    pcm.set(w.bytes.subarray(w.dataOffset, w.dataOffset + w.dataSize), fill)
    fill += w.dataSize
  }
  const merged = encodeWav(pcm, sampleRate, channels, bits)
  await api.savePageAudio(bookId, pageId, toB64(merged))

  // Offset timings: each segment starts where the previous one ended (audio
  // time) and where its stripped text begins in the full stripped text (chars).
  const words: Word[] = []
  const sentences: SentenceUnit[] = []
  let audioOffset = 0
  let charOffset = 0
  for (let i = 0; i < rawTimings.length; i++) {
    const raw = rawTimings[i]
    const seg = segRefs[i]
    if (raw.wavIndex >= 0) {
      const w0 = wavs[raw.wavIndex]
      const segDuration = w0.dataSize / ((bits / 8) * channels) / sampleRate
      for (const w of raw.words) {
        words.push({
          id: 0,
          page_id: pageId,
          idx: words.length,
          text: "",
          start: audioOffset + w[0],
          end: audioOffset + w[1],
          char_start: charOffset + w[2],
          char_end: charOffset + w[3],
        })
      }
      for (const s of raw.sentences) {
        sentences.push({
          idx: sentences.length,
          start: audioOffset + s[0],
          end: audioOffset + s[1],
          char_start: charOffset + s[2],
          char_end: charOffset + s[3],
        })
      }
      audioOffset += segDuration
    }
    charOffset += seg.text.length
  }

  await api.saveNarration(
    pageId,
    words.map((w) => ["", w.start, w.end, w.char_start, w.char_end] as [string, number, number, number, number]),
    sentences.map((s) => [s.start, s.end, s.char_start, s.char_end] as [number, number, number, number]),
  )
  primeNarration(pageId, words, sentences)
  return words
}
