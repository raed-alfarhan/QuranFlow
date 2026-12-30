/// <reference lib="webworker" />
/**
 * On-device Quran speech recognition (Web Worker, so the UI never blocks).
 *
 * Model: Tarteel AI's whisper-base-ar-quran (Apache-2.0), fine-tuned on Quran recitation,
 * as an ONNX export, 8-bit quantised (~100 MB, downloaded once, cached by the browser /
 * WebView, then offline). Inference runs on ONNX Runtime WebAssembly bundled with the app.
 *
 * Besides the text it reports, for every token, the probability the model gave its choice
 * and its runner-up, recorded during greedy decoding (no extra pass), per word and per letter.
 * The comparison step uses these to avoid reporting the model's own misreadings as the
 * reciter's mistakes.
 */
import { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, env } from '@huggingface/transformers';
import { decode, encoderInput, features, lastTokens, wordsFromSteps } from './asrDecode';
import { toBase64 } from './base64';
import { arabicTokens, patchEncoder, restrictVocab } from './modelPatch';
import { ASR_MODEL, type AsrRequest, type AsrResponse, type AsrWord, type NativeModelInfo } from './asrProtocol';

env.allowLocalModels = false;
env.useBrowserCache = true;
const ortWasm = env.backends.onnx.wasm;
if (ortWasm) {
  // The ONNX Runtime glue is bundled inside transformers.js; its WebAssembly binary ships with the
  // app as a local asset (Vite emits it from this URL) so nothing is fetched from a CDN.
  ortWasm.wasmPaths = { wasm: new URL('../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href };
  ortWasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
}

type Loaded = { model: WhisperForConditionalGeneration; processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>; tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>> };
let loading: Promise<Loaded> | null = null;

const post = (m: AsrResponse) => (self as unknown as Worker).postMessage(m);

/** download progress of every file, reported together */
const files = new Map<string, { loaded: number; total: number }>();
function progress(file: string, loaded: number, total: number) {
  files.set(file, { loaded, total });
  let l = 0;
  let t = 0;
  for (const f of files.values()) { l += f.loaded; t += f.total; }
  post({ type: 'progress', loaded: l, total: Math.max(t, ASR_MODEL.bytes) });
}
const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
  if (p.status === 'progress' && p.file) progress(p.file, p.loaded ?? 0, p.total ?? 0);
};

function load(): Promise<Loaded> {
  loading ??= (async () => {
    const opts = { revision: ASR_MODEL.revision, progress_callback };
    const [model, processor, tokenizer] = await Promise.all([
      WhisperForConditionalGeneration.from_pretrained(ASR_MODEL.id, { ...opts, device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } }),
      AutoProcessor.from_pretrained(ASR_MODEL.id, opts),
      AutoTokenizer.from_pretrained(ASR_MODEL.id, opts),
    ]);
    await lightenModel(model as WhisperForConditionalGeneration, tokenizer);
    return { model: model as WhisperForConditionalGeneration, processor, tokenizer };
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Seconds of silence after the audio the shortened encoder is given (see asrDecode encoderInput). */
const PAD_SECONDS = 2;

/**
 * Reopens the model's two halves lighter (modelPatch.ts), from the same downloaded files (the browser
 * cache), changed in memory: the encoder takes only the phrase instead of always 30 s, and the decoder
 * scores only the Arabic tokens instead of all 51 865 of every language. Together several times less
 * work per phrase, which is what makes a phone keep up. Each half that cannot be changed stays as it was.
 */
async function lightenModel(model: WhisperForConditionalGeneration, tokenizer: Loaded['tokenizer']) {
  type Session = { release?: () => Promise<void> };
  type SessionClass = { create(bytes: Uint8Array, o: object): Promise<Session> };
  const sessions = (model as unknown as { sessions: Record<string, Session> }).sessions;
  const cache = await caches.open(env.cacheKey ?? 'transformers-cache').catch(() => null);
  const reopen = async (key: string, file: string, change: (bytes: Uint8Array) => Uint8Array) => {
    const old = sessions[key];
    if (!old) throw new Error('no session ' + key);
    const url = `https://huggingface.co/${ASR_MODEL.id}/resolve/${ASR_MODEL.revision}/onnx/${file}`;
    const res = (await cache?.match(url).catch(() => undefined)) ?? (await fetch(url));
    if (!res.ok) throw new Error(file + ': ' + res.status);
    const bytes = change(new Uint8Array(await res.arrayBuffer()));
    const Session = (Object.getPrototypeOf(old) as { constructor: SessionClass }).constructor;
    sessions[key] = await Session.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    await old.release?.().catch(() => {});
  };
  try {
    await reopen(sessions.model ? 'model' : 'encoder_model', 'encoder_model_quantized.onnx', patchEncoder);
    encoderInput.padSeconds = PAD_SECONDS;
  } catch (e) {
    console.warn('short encoder unavailable, using 30 s', e);
  }
  try {
    const eos = (model.generation_config as unknown as { eos_token_id: number }).eos_token_id;
    const vocab = (tokenizer as unknown as { get_vocab(): Map<string, number> | Record<string, number> }).get_vocab();
    const ids = [...arabicTokens(vocab, eos), eos];
    if (ids.length < 100) throw new Error('vocabulary: ' + ids.length + ' Arabic tokens');
    await reopen('decoder_model_merged', 'decoder_model_merged_quantized.onnx', (b) => restrictVocab(b, ids));
    encoderInput.vocab = Int32Array.from(ids);
  } catch (e) {
    console.warn('decoder keeps its whole vocabulary', e);
  }
}

// --- The native engine's path (app.sanad.quran.asr): the model runs outside the WebView, on several
// cores; this worker only prepares its files and does the parts around it, with the same code as above.

type Text = Pick<Loaded, 'processor' | 'tokenizer'>;
let text: Promise<Text> | null = null;
function loadText(): Promise<Text> {
  text ??= (async () => {
    const opts = { revision: ASR_MODEL.revision, progress_callback };
    const [processor, tokenizer] = await Promise.all([AutoProcessor.from_pretrained(ASR_MODEL.id, opts), AutoTokenizer.from_pretrained(ASR_MODEL.id, opts)]);
    return { processor, tokenizer };
  })().catch((e) => {
    text = null;
    throw e;
  });
  return text;
}

/** A model file from the download cache (shared with the web engine), downloading it the first time. */
async function modelFile(file: string): Promise<Uint8Array> {
  const url = `https://huggingface.co/${ASR_MODEL.id}/resolve/${ASR_MODEL.revision}/onnx/${file}`;
  const cache = await caches.open(env.cacheKey ?? 'transformers-cache').catch(() => null);
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer());
    progress(file, bytes.length, bytes.length);
    return bytes;
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(file + ': ' + res.status);
  const total = Number(res.headers.get('content-length')) || 0;
  const parts: Uint8Array[] = [];
  let got = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    progress(file, got, Math.max(total, got));
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  await cache?.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(got) } })).catch(() => {});
  return bytes;
}

const vocabOf = (tokenizer: Text['tokenizer']) => (tokenizer as unknown as { get_vocab(): Map<string, number> | Record<string, number> }).get_vocab();
/** the end-of-text token */
const eosOf = (vocab: Map<string, number> | Record<string, number>) => (vocab instanceof Map ? vocab.get('<|endoftext|>') : vocab['<|endoftext|>']) ?? 50257;
const decodeOne = (tokenizer: Text['tokenizer'], id: number) => (tokenizer as unknown as { decode(ids: number[], o: object): string }).decode([id], { skip_special_tokens: true });

/** The native engine's inputs: its token tables, and (files) the two lightened model files. */
async function prepare(id: number, withFiles: boolean) {
  const { tokenizer } = await loadText();
  const vocab = vocabOf(tokenizer);
  const eos = eosOf(vocab);
  const ids = [...arabicTokens(vocab, eos), eos];
  if (ids.length < 100) throw new Error('vocabulary: ' + ids.length + ' Arabic tokens');
  const info: NativeModelInfo = {
    vocab: ids,
    wordStarts: ids.filter((t) => t !== eos && /^\s/.test(decodeOne(tokenizer, t))),
    eos,
    prompt: [50258, 50272, 50359, 50363],
    suppressFirst: [220, eos],
  };
  if (!withFiles) return post({ type: 'prepared', id, info });
  const encoder = patchEncoder(await modelFile('encoder_model_quantized.onnx'));
  const decoder = restrictVocab(await modelFile('decoder_model_merged_quantized.onnx'), ids);
  // own buffers of exactly these bytes, handed over without a copy
  const own = (b: Uint8Array) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice()).buffer as ArrayBuffer;
  const e = own(encoder);
  const d = own(decoder);
  ;(self as unknown as Worker).postMessage({ type: 'prepared', id, info, encoder: e, decoder: d } satisfies AsrResponse, [e, d]);
}

let warmed = false;

async function transcribe(audio: Float32Array, draft?: number[]): Promise<AsrWord[]> {
  const { model, processor, tokenizer } = await load();
  return decode(model, processor, tokenizer, audio, draft);
}

self.onmessage = async (ev: MessageEvent<AsrRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') {
      await load();
      // One short pass so the first real segment does not pay for WebAssembly warm-up.
      if (!warmed) { warmed = true; await transcribe(new Float32Array(16000)).catch(() => {}); }
      post({ type: 'ready' });
    } else if (msg.type === 'prepare') {
      await prepare(msg.id, msg.files);
    } else if (msg.type === 'features') {
      const { processor } = await loadText();
      const f = await features(processor as never, msg.audio, PAD_SECONDS);
      const data = f.data as Float32Array;
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      post({ type: 'features', id: msg.id, base64: toBase64(bytes), frames: f.dims[2], secs: msg.audio.length / 16000 });
    } else if (msg.type === 'words') {
      const { tokenizer } = await loadText();
      const steps = msg.tokens.map((top, i) => ({ top, p: msg.p[i], alt: msg.alt[i] }));
      post({ type: 'words', id: msg.id, words: wordsFromSteps(tokenizer as never, steps, eosOf(vocabOf(tokenizer)), msg.secs) });
    } else if (msg.type === 'transcribe') {
      const t0 = performance.now();
      const words = await transcribe(msg.audio, msg.draft);
      post({ type: 'result', id: msg.id, words, tokens: lastTokens, ms: Math.round(performance.now() - t0), threads: ortWasm?.numThreads ?? 1 });
    }
  } catch (e) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: String((e as Error)?.message ?? e) });
  }
};
