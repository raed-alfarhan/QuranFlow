/**
 * Speech → words with per-token confidence, for the Quran Whisper model. Shared by the app's recogniser
 * worker (asr.worker.ts) and the benchmark (scripts/bench-asr.mjs), so what is measured is what runs.
 */
import { Tensor, type WhisperForConditionalGeneration } from '@huggingface/transformers';
import type { AsrWord } from './asrProtocol';

type FeatureExtractor = {
  (audio: Float32Array, o?: { max_length?: number }): Promise<{ input_features: Tensor }>;
  config: { hop_length: number; n_fft: number; n_samples: number; nb_max_frames: number; feature_size: number };
};
type Processor = ((audio: Float32Array) => Promise<unknown>) & { feature_extractor?: FeatureExtractor };

/**
 * Whisper's log-mel features for 30 s, computed only over the audio. The feature extractor would compute
 * all 3000 frames even for a 2 s phrase; the frames after the audio are silence, whose value after its
 * normalisation is known (the features' maximum − 2, at least −1.5), so they are filled in. Same values as
 * the full computation (checked by scripts/bench-asr.mjs), several times faster for a short phrase.
 */
export async function features(processor: Processor, audio: Float32Array, padTo?: number): Promise<Tensor> {
  const fe = processor.feature_extractor;
  if (!fe?.config?.hop_length) return ((await processor(audio)) as { input_features: Tensor }).input_features;
  const { hop_length: hop, n_fft, n_samples, feature_size: M } = fe.config;
  // frames wanted: all 30 s, or (encoder opened up by modelPatch.ts) the audio and padTo seconds after it
  const T = padTo === undefined ? fe.config.nb_max_frames : Math.min(fe.config.nb_max_frames, 2 * Math.ceil((audio.length / 16000 + padTo) * 50));
  const len = Math.min(n_samples, Math.ceil((audio.length + n_fft) / hop) * hop);
  if (len >= n_samples) return (await fe(audio)).input_features;
  // (the extractor's frames are one per hop: the first T of them belong to the audio, the rest are silence)
  const short = (await fe(audio, { max_length: len })).input_features;
  const N = short.dims[2];
  const src = short.data as Float32Array;
  let max = -Infinity;
  for (let i = 0; i < src.length; i++) if (src[i] > max) max = src[i];
  const pad = Math.max(max - 2, -1.5);
  const out = new Float32Array(M * T).fill(pad);
  const K = Math.min(N, T);
  for (let m = 0; m < M; m++) out.set(src.subarray(m * N, m * N + K), m * T);
  return new Tensor('float32', out, [1, M, T]);
}
type Tokenizer = { decode(ids: number[], o: { skip_special_tokens: boolean }): string };

type OrtTensor = { data: Float32Array; dims: number[] };
type OrtSession = { inputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>> };

/** The ONNX Runtime tensor inside a transformers.js Tensor (what the sessions take). */
const ortOf = (t: Tensor) => (t as unknown as { ort_tensor: unknown }).ort_tensor;
const mk = (type: 'float32' | 'int64' | 'bool', data: Float32Array | BigInt64Array | boolean[], dims: number[]) => ortOf(new Tensor(type, data as never, dims));

/**
 * The decoder prompt the model starts every transcription with: start of transcript, Arabic,
 * transcribe, no timestamps. What generate() starts with for this (pinned) model; scripts/bench-asr.mjs
 * fails if that changes. Fixed rather than asked of generate(), which cannot run once the decoder's
 * output layer is cut (modelPatch.ts).
 */
const PROMPT = [50258, 50272, 50359, 50363];

/** Where the last transcription spent its time (ms), for the benchmark and the debug line. */
export const timing = { features: 0, encoder: 0, decoder: 0, tokens: 0, draft: 0 };

/**
 * Seconds of silence the encoder sees after the audio once it takes a short input (modelPatch.ts);
 * undefined while it still takes the full 30 s. Set by whoever opened the encoder.
 */
export const encoderInput: { padSeconds?: number; vocab?: Int32Array } = {};

const LOW = 0.9; // tokens below this get their runner-up recorded as a variant
const ENC_FRAME_S = 0.02; // one encoder position per 20 ms of audio
const ENC_MARGIN = 50; // positions kept after the audio (1 s): fewer made the model repeat itself

/**
 * Greedy decoding written out here instead of transformers.js generate(): the encoder runs once, the
 * decoder prompt goes in one pass, and the cross-attention sees only the encoder positions of the
 * audio (plus 1 s), not all 30 s. A phrase read again (live, while it is still being recited) starts
 * from its previous reading (draft), so only its new words are decoded. Checked on the reference
 * recitations (scripts/bench-asr.mjs): the same text as generate(). Each step also records the chosen token's probability and the
 * runner-up, which the comparison uses (per word and per letter).
 */
/** The tokens of the last transcription: pass them as the draft when the same phrase is read again. */
export let lastTokens: number[] = [];

export async function decode(model: WhisperForConditionalGeneration, processor: Processor, tokenizer: Tokenizer, audio: Float32Array, draft?: number[]): Promise<AsrWord[]> {
  const t0 = performance.now();
  const input_features = await features(processor, audio, encoderInput.padSeconds);
  timing.features = performance.now() - t0;
  const sessions = (model as unknown as { sessions: Record<string, OrtSession> }).sessions;
  const enc = sessions.model ?? sessions.encoder_model;
  const dec = sessions.decoder_model_merged;
  const cfg = model.config as unknown as { decoder_attention_heads: number; d_model: number };
  const gen = model.generation_config as unknown as { eos_token_id: number; begin_suppress_tokens?: number[] };
  const eos = gen.eos_token_id;
  const start = PROMPT;

  const t1 = performance.now();
  const encOut = await enc.run({ input_features: ortOf(input_features) });
  timing.encoder = performance.now() - t1;
  const t2 = performance.now();
  const full = (encOut.last_hidden_state ?? Object.values(encOut)[0]) as OrtTensor;
  const [, T, D] = full.dims;
  const n = Math.min(T, Math.ceil(audio.length / 16000 / ENC_FRAME_S) + ENC_MARGIN);
  const ehs = mk('float32', full.data.slice(0, n * D), [1, n, D]);

  const layers = dec.inputNames.filter((x) => /^past_key_values\.\d+\.decoder\.key$/.test(x)).length;
  const H = cfg.decoder_attention_heads;
  const empty = () => mk('float32', new Float32Array(0), [1, H, 0, cfg.d_model / H]);
  // Token budget from the audio length: even fast recitation needs under 20 tokens a second, so a runaway
  // (repeating) decode on noise stops early.
  const budget = Math.min(440, Math.max(24, Math.ceil((audio.length / 16000) * 20) + 16));
  const suppressFirst = new Set(gen.begin_suppress_tokens ?? [220, eos]);

  /** the chosen token at one position of the logits, its probability and the runner-up */
  // logit k is token ids[k] when the decoder's output layer was cut to the Arabic tokens (modelPatch.ts)
  const ids = encoderInput.vocab;
  const choose = (data: Float32Array, off: number, V: number, first: boolean) => {
    let top = -1, alt = -1, max = -Infinity, second = -Infinity;
    for (let k = 0; k < V; k++) {
      const v = ids ? ids[k] : k;
      // only text tokens and the end of text; nothing at all special at the start
      if (v > eos || (first && suppressFirst.has(v))) continue;
      const x = data[off + k];
      if (x > max) { second = max; alt = top; max = x; top = v; }
      else if (x > second) { second = x; alt = v; }
    }
    let sum = 0;
    for (let k = 0; k < V; k++) {
      const v = ids ? ids[k] : k;
      if (v <= eos && (!first || !suppressFirst.has(v))) sum += Math.exp(data[off + k] - max);
    }
    return { top, p: 1 / sum, alt: Math.exp(second - max) / sum > 0 ? alt : -1 };
  };
  const P = start.length;
  const steps: DecodeStep[] = [];

  // One pass over the prompt and the draft (the previous reading of this phrase): every draft token
  // that is also the model's own choice is taken as it is, so only what follows is decoded step by
  // step. The result is exactly what greedy decoding gives.
  const prefill = [...start, ...(draft ?? []).slice(0, budget)];
  let feeds: Record<string, unknown> = { input_ids: mk('int64', BigInt64Array.from(prefill.map(BigInt)), [1, prefill.length]), encoder_hidden_states: ehs, use_cache_branch: mk('bool', [false], [1]) };
  for (let l = 0; l < layers; l++) for (const k of ['decoder', 'encoder']) for (const kv of ['key', 'value']) feeds[`past_key_values.${l}.${k}.${kv}`] = empty();
  let out = await dec.run(feeds);
  const cross: Record<string, OrtTensor> = {};
  for (let l = 0; l < layers; l++) for (const kv of ['key', 'value']) cross[`${l}.${kv}`] = out[`present.${l}.encoder.${kv}`];
  const V = out.logits.dims[2];
  let next = choose(out.logits.data, (P - 1) * V, V, true);
  let kept = 0; // draft tokens accepted
  while (kept < prefill.length - P && next.top === prefill[P + kept]) {
    steps.push(next);
    kept++;
    next = choose(out.logits.data, (P - 1 + kept) * V, V, false);
  }
  timing.draft = kept;
  // the self-attention cache of the prompt and the accepted draft only
  let past: Record<string, unknown> = {};
  for (let l = 0; l < layers; l++)
    for (const kv of ['key', 'value']) {
      const t = out[`present.${l}.decoder.${kv}`];
      const [, h, len, d] = t.dims;
      const keep = P + kept;
      if (keep === len) { past[`${l}.${kv}`] = t; continue; }
      const data = new Float32Array(h * keep * d);
      for (let i = 0; i < h; i++) data.set(t.data.subarray(i * len * d, i * len * d + keep * d), i * keep * d);
      past[`${l}.${kv}`] = mk('float32', data, [1, h, keep, d]);
    }

  // A phrase cannot hold more words than its length allows (even fast reading stays under 3 a second):
  // decoding that runs past that is the model repeating itself, and stops.
  const secs = audio.length / 16000;
  // The model's loop is also caught as it starts (loopAt), so no time goes into words that are dropped.
  const maxWords = Math.ceil(secs * 3) + 2;
  const wordStarts: number[] = []; // step index where each word starts
  const wordTexts: string[] = [];
  const addPiece = (step: number, piece: string) => {
    if (!wordTexts.length || /^\s/.test(piece)) { wordStarts.push(step); wordTexts.push(''); }
    wordTexts[wordTexts.length - 1] += piece;
  };
  steps.forEach((st, i) => addPiece(i, tokenizer.decode([st.top], { skip_special_tokens: true })));
  while (next.top !== eos && next.top >= 0 && steps.length < budget) {
    const piece = tokenizer.decode([next.top], { skip_special_tokens: true });
    if (wordTexts.length && /^\s/.test(piece)) {
      // a word is complete: stop at too many words, or where the reading starts going round
      if (wordTexts.length >= maxWords) break;
      const cut = loopAt(wordTexts.map((w) => w.trim()), secs);
      if (cut >= 0) { steps.length = wordStarts[cut]; break; }
    }
    addPiece(steps.length, piece);
    steps.push(next);
    feeds = { input_ids: mk('int64', BigInt64Array.from([BigInt(next.top)]), [1, 1]), encoder_hidden_states: ehs, use_cache_branch: mk('bool', [true], [1]) };
    for (let l = 0; l < layers; l++)
      for (const kv of ['key', 'value']) {
        feeds[`past_key_values.${l}.decoder.${kv}`] = past[`${l}.${kv}`];
        feeds[`past_key_values.${l}.encoder.${kv}`] = cross[`${l}.${kv}`];
      }
    out = await dec.run(feeds);
    past = {};
    for (let l = 0; l < layers; l++) for (const kv of ['key', 'value']) past[`${l}.${kv}`] = out[`present.${l}.decoder.${kv}`];
    next = choose(out.logits.data, (out.logits.dims[1] - 1) * V, V, false);
  }
  lastTokens = steps.map((x) => x.top);

  timing.decoder = performance.now() - t2;
  timing.tokens = steps.length;

  return wordsFromSteps(tokenizer, steps, eos, secs);
}

/** One decoding step: the chosen token, its probability and the runner-up (−1: none). */
export interface DecodeStep { top: number; p: number; alt: number }

/**
 * Decoded tokens → words with their confidence, per-letter probabilities and spelling variants (the
 * runner-up of an unsure token), the model's loop dropped. Shared by both engines (here and the native
 * one, app.sanad.quran.asr), so they give the same words.
 */
export function wordsFromSteps(tokenizer: Tokenizer, steps: DecodeStep[], eos: number, secs: number): AsrWord[] {
  // a token whose text starts with a space starts a word
  const words: AsrWord[] = [];
  let cur: { parts: string[]; pc: number[]; conf: number; lows: { at: number; alt: string }[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const joined = cur.parts.join('');
    const text = joined.trim();
    if (text) {
      const lead = joined.length - joined.trimStart().length;
      const variants: string[] = [];
      for (const low of cur.lows.slice(0, 3)) {
        const parts = [...cur.parts];
        parts[low.at] = low.alt;
        variants.push(parts.join('').trim());
      }
      words.push({ text, conf: cur.conf, variants, pc: cur.pc.slice(lead, lead + text.length) });
    }
    cur = null;
  };
  for (const s of steps) {
    const piece = tokenizer.decode([s.top], { skip_special_tokens: true });
    if (!cur || /^\s/.test(piece)) { flush(); cur = { parts: [], pc: [], conf: 1, lows: [] }; }
    cur.parts.push(piece);
    for (let k = 0; k < piece.length; k++) cur.pc.push(s.p);
    cur.conf = Math.min(cur.conf, s.p);
    if (s.p < LOW && s.alt >= 0 && s.alt < eos) {
      const altPiece = tokenizer.decode([s.alt], { skip_special_tokens: true });
      // an alternative that starts a new word changes segmentation, not spelling: skip it
      if (altPiece && /^\s/.test(altPiece) === /^\s/.test(piece)) cur.lows.push({ at: cur.parts.length - 1, alt: altPiece });
    }
  }
  flush();
  return dropLoop(words, secs);
}

/**
 * The model's typical failure on a short phrase is a loop: it reads the phrase, then again from an
 * earlier word, and again. When there are more words than the phrase's length makes likely, the reading
 * is cut where a run of words first comes again straight after itself. (A reciter repeating himself is
 * slower than that, so real repetitions stay.)
 */
export function dropLoop<W extends { text: string }>(words: W[], secs: number): W[] {
  if (words.length <= secs * 2 + 1) return words;
  const t = words.map((w) => w.text);
  for (let j = 1; j < t.length; j++)
    for (let L = Math.min(j, t.length - j); L >= 1; L--) {
      let same = true;
      for (let k = 0; k < L && same; k++) same = t[j - L + k] === t[j + k];
      // a single repeated word counts only when it comes a third time
      if (same && (L >= 2 || (j + 1 < t.length && t[j + 1] === t[j]))) return words.slice(0, j);
    }
  return words;
}


/**
 * Where a reading still being decoded has started going round, as a word index, or −1: its last words
 * repeat the run just before them, and the run is three words or more (two when the reading already
 * has more words than its length makes likely), or it comes a third time (a single word included).
 * Cutting there keeps the first reading of the run. For the checker a repetition changes nothing, so
 * a reciter's own is not lost.
 */
export function loopAt(words: string[], secs: number): number {
  const n = words.length;
  const crowded = n > secs * 2 + 1;
  for (let L = 1; L * 2 <= n; L++) {
    let twice = true;
    for (let k = 0; k < L && twice; k++) twice = words[n - L + k] === words[n - 2 * L + k];
    if (!twice) continue;
    let thrice = L * 3 <= n;
    for (let k = 0; k < L && thrice; k++) thrice = words[n - 3 * L + k] === words[n - L + k];
    if (thrice) return n - 2 * L;
    if (L >= (crowded ? 2 : 3)) return n - L;
  }
  return -1;
}
