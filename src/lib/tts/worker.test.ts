// Node built-in test runner: `node --test src/lib/tts/worker.test.ts`
// Live synthesis test only runs with HST_LIVE=1 (downloads kokoro fp32, ~310MB).
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { KokoroTTS } from 'kokoro-js';
import { sentenceOffsets, splitSentences } from './sentences.ts';
import { synthesizePage } from './worker.ts';

const TEXT =
  'The keeper lit the lamp at dusk. "Are you not afraid of the dark?" asked the boy. ' +
  '"Not tonight," she said... the storm rolled in! What was that sound?';

test('splitSentences: mixed narration and quoted dialogue', () => {
  assert.deepEqual(splitSentences(TEXT), [
    'The keeper lit the lamp at dusk.',
    '"Are you not afraid of the dark?"',
    'asked the boy.',
    '"Not tonight," she said... the storm rolled in!',
    'What was that sound?',
  ]);
});

test('splitSentences: ellipsis does not split', () => {
  assert.deepEqual(splitSentences('Wait... then it happened.'), ['Wait... then it happened.']);
});

test('splitSentences: empty and punctuation-only chunks dropped', () => {
  assert.deepEqual(splitSentences('One. . Two.'), ['One.', 'Two.']);
  assert.deepEqual(splitSentences('   '), []);
});

test('sentenceOffsets: slice equals sentence', () => {
  const sentences = splitSentences(TEXT);
  const offsets = sentenceOffsets(TEXT, sentences);
  assert.equal(offsets.length, sentences.length);
  assert.deepEqual(
    offsets.map((o) => TEXT.slice(o.char_start, o.char_end)),
    sentences,
  );
});

test('sentenceOffsets: skips sentences not found', () => {
  const offsets = sentenceOffsets('Hello world.', ['Hello world.', 'MISSING.', 'Hello world.']);
  assert.equal(offsets.length, 1);
});

test('synthesizePage: empty text fails fast', async () => {
  const tts = { generate: async () => ({ audio: new Float32Array(0), sampling_rate: 24000 }) } as unknown as KokoroTTS;
  await assert.rejects(synthesizePage(tts, '   ', 'af_heart', 1), /empty text/);
});

test('synthesizePage: failed sentence throws with its index', async () => {
  const tts = {
    generate: async (text: string) => {
      if (text.includes('boom')) throw new Error('kaboom');
      return { audio: new Float32Array(24000), sampling_rate: 24000 };
    },
  } as unknown as KokoroTTS;
  await assert.rejects(
    synthesizePage(tts, 'Hello there. boom went the drum. The end.', 'af_heart', 1),
    /sentence 1 failed/,
  );
});

test('synthesizePage: cumulative offsets from per-sentence pcm', async () => {
  const tts = {
    generate: async (text: string) => ({
      audio: new Float32Array(text.length * 100),
      sampling_rate: 24000,
    }),
  } as unknown as KokoroTTS;
  const page = 'One two. Three four!';
  const r = await synthesizePage(tts, page, 'af_heart', 1);
  assert.equal(r.units.length, 2);
  assert.equal(r.units[0].start, 0);
  assert.equal(r.units[1].start, r.units[0].end);
  assert.equal(r.pcm.length, 1900);
  assert.ok(Math.abs(r.duration - 1900 / 24000) < 1e-12);
  assert.equal(page.slice(r.units[0].char_start, r.units[0].char_end), 'One two.');
  assert.equal(page.slice(r.units[1].char_start, r.units[1].char_end), 'Three four!');
});

test('synthesizePage: live kokoro-js fp32, units sorted', { skip: process.env.HST_LIVE !== '1' && 'set HST_LIVE=1' }, async () => {
  const { KokoroTTS } = await import('kokoro-js');
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32' });
  const page = 'The keeper lit the lamp at dusk. "Are you not afraid of the dark?" asked the boy.';
  const r = await synthesizePage(tts, page, 'af_heart', 1);
  assert.ok(r.duration > 0);
  assert.ok(r.pcm.length > 0);
  assert.ok(r.units.length >= 2);
  for (let i = 1; i < r.units.length; i++) {
    assert.ok(r.units[i].start >= r.units[i - 1].end - 1e-9, 'units sorted by start');
    assert.ok(r.units[i].end > r.units[i].start, 'unit has positive duration');
  }
  const offsets = sentenceOffsets(page, r.units.map((u) => u.text));
  assert.equal(offsets.length, r.units.length);
});
