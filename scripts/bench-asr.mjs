// node scripts/bench-asr.mjs
// Runs the app's own recogniser code (src/features/tasmee/engine/asrDecode.ts: same model, revision and
// quantisation) on the reference recitations, against transformers.js generate() that the app used
// before: the text must be the same, and the time per phrase is printed.
// Downloads the model (~106 MB) into scripts/.cache/hf the first time. Needs Node 23.6+ (runs .ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, env } from '@huggingface/transformers';
import * as asr from '../src/features/tasmee/engine/asrDecode.ts';
const { decode, features, timing } = asr;

const root = join(import.meta.dirname, '..');
env.cacheDir = join(root, 'scripts/.cache/hf');
const ID = 'aaqibhabib/whisper-base-ar-quran-onnx';
const revision = 'fbf6820f87babc9ead58282a52c48c3577b50b77';

function wav(path) {
  const b = readFileSync(path);
  let o = 12;
  while (b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const n = b.readUInt32LE(o + 4) / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(o + 8 + i * 2) / 32768;
  return out;
}

const model = await WhisperForConditionalGeneration.from_pretrained(ID, { revision, dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } });
const processor = await AutoProcessor.from_pretrained(ID, { revision });
const tokenizer = await AutoTokenizer.from_pretrained(ID, { revision });

const best = async (fn) => { await fn(); let ms = Infinity, r; for (let i = 0; i < 3; i++) { const t = performance.now(); r = await fn(); ms = Math.min(ms, performance.now() - t); } return { r, ms: Math.round(ms) }; };
let failed = false;
for (const [file, secs] of [['mulk-1-2.wav', 2], ['mulk-1-2.wav', 4], ['mulk-1-2.wav', 12], ['kursi-skip.wav', 15]]) {
  const audio = wav(join(root, 'scripts/.cache/asr', file)).slice(0, 16000 * secs);
  // the shortened feature computation must give the full one's values
  const full = (await processor(audio)).input_features.data, fast = (await features(processor, audio)).data;
  let diff = 0;
  for (let i = 0; i < full.length; i++) diff = Math.max(diff, Math.abs(full[i] - fast[i]));
  if (diff > 1e-3) failed = true;
  console.log(`  features: largest difference ${diff.toExponential(1)}${diff > 1e-3 ? '  TOO LARGE' : ''}`);
  const now = await best(() => decode(model, processor, tokenizer, audio));
  const old = await best(async () => {
    const { input_features } = await processor(audio);
    const out = await model.generate({ inputs: input_features, max_new_tokens: 440 });
    return tokenizer.decode(out.tolist()[0].map(Number), { skip_special_tokens: true }).trim();
  });
  const text = now.r.map((w) => w.text).join(' ');
  const same = text === old.r;
  if (!same) failed = true;
  console.log(`${file} ${secs}s  app ${now.ms} ms  generate() ${old.ms} ms  ${same ? 'same text' : 'DIFFERENT TEXT'}`);
  if (!same) console.log('  app:      ', text, '\n  generate: ', old.r);
  console.log('  app stages (ms):', Object.entries(timing).map(([k, v]) => `${k} ${Math.round(v)}`).join(', '));
  console.log('  words:', now.r.map((w) => `${w.text}(${Math.round(w.conf * 100)})`).join(' '));
}

// a live re-read: the phrase read at 8 s, then again at 12 s starting from the first reading
for (const [file, a, z] of [['mulk-1-2.wav', 8, 12], ['kursi-skip.wav', 10, 15]]) {
  const all = wav(join(root, 'scripts/.cache/asr', file));
  await decode(model, processor, tokenizer, all.slice(0, 16000 * a));
  const draft = [...asr.lastTokens];
  const fresh = await best(() => decode(model, processor, tokenizer, all.slice(0, 16000 * z)));
  const freshDec = Math.round(timing.decoder);
  const fast = await best(() => decode(model, processor, tokenizer, all.slice(0, 16000 * z), draft));
  const same = fast.r.map((w) => w.text).join(' ') === fresh.r.map((w) => w.text).join(' ');
  if (!same) failed = true;
  console.log(`re-read ${file} ${a}→${z}s  decoder: from scratch ${freshDec} ms, from the draft ${Math.round(timing.decoder)} ms (${timing.draft} of ${draft.length} draft tokens kept)  ${same ? 'same text' : 'DIFFERENT TEXT'}`);
}
process.exit(failed ? 1 : 0);
