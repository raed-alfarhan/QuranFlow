/**
 * App side of the on-device Quran speech recogniser.
 *
 * In the Android app the model runs natively on several cores (app.sanad.quran.asr, the SanadAsr
 * plugin): the WebView runs WebAssembly on a single core, which a phone cannot keep up with. The
 * worker (asr.worker.ts) still does the parts around the model with the same code: the download, the
 * lightened model files (written once into the app's folder), the audio features and the words. Anywhere
 * else, or if the native engine fails, the whole model runs in the worker as before.
 * One worker for the whole app; requests are queued and run one at a time.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { ASR_MODEL, type AsrRequest, type AsrResponse, type AsrWord, type NativeModelInfo } from './asrProtocol';
import { toBase64 } from './base64';

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let nextId = 1;
export interface Transcript { words: AsrWord[]; tokens: number[] }
type Reply = Extract<AsrResponse, { id: number }>;
const pending = new Map<number, { resolve: (m: Reply) => void; reject: (e: Error) => void }>();
/** The last analysis: how long it took (ms) and on how many processor cores. */
export const asrStats = { ms: 0, threads: 1 };
let progressListener: ((pct: number) => void) | null = null;
let loadReject: ((e: Error) => void) | null = null;
/** where the model runs once loaded */
let mode: 'native' | 'wasm' = 'wasm';

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<AsrResponse>) => {
    const m = ev.data;
    if (m.type === 'progress') progressListener?.(m.total > 0 ? Math.min(100, Math.round((m.loaded / m.total) * 100)) : 0);
    else if (m.type === 'error') {
      const err = new Error(m.message);
      if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)!.reject(err); pending.delete(m.id); }
      else loadReject?.(err);
    } else if ('id' in m) {
      pending.get(m.id)?.resolve(m);
      pending.delete(m.id);
    }
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || 'recogniser crashed');
    loadReject?.(err);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker?.terminate();
    worker = null;
    ready = null;
  };
  return worker;
}

const send = (m: AsrRequest, transfer: Transferable[] = []) => getWorker().postMessage(m, transfer);

/** One request to the worker and its reply. */
function request<T extends Reply['type']>(m: AsrRequest & { id: number }, transfer: Transferable[] = []): Promise<Extract<Reply, { type: T }>> {
  return new Promise((resolve, reject) => {
    pending.set(m.id, { resolve: resolve as (r: Reply) => void, reject });
    send(m, transfer);
  });
}

/** Whether the recogniser can run here at all. */
export function asrSupported(): boolean {
  return typeof WebAssembly === 'object' && typeof Worker === 'function' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext === 'function';
}

const fileUrl = (f: string) => `https://huggingface.co/${ASR_MODEL.id}/resolve/${ASR_MODEL.revision}/${f}`;

/** True when the model files are already on the device (works offline). */
export async function asrModelCached(): Promise<boolean> {
  if (!('caches' in self)) return false;
  try {
    const cache = await caches.open('transformers-cache');
    const hits = await Promise.all(['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx', 'tokenizer.json'].map((f) => cache.match(fileUrl(f))));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

/** Download (first time) and load the model. */
export function loadAsr(onProgress?: (pct: number) => void): Promise<void> {
  progressListener = onProgress ?? null;
  ready ??= (async () => {
    if (nativeWanted()) {
      try {
        await loadNative();
        mode = 'native';
        return;
      } catch (e) {
        console.warn('native recogniser unavailable, running it in the WebView', e);
      }
    }
    await loadWasm();
    mode = 'wasm';
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

function loadWasm(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    loadReject = reject;
    const w = getWorker();
    const onReady = (ev: MessageEvent<AsrResponse>) => {
      if (ev.data.type === 'ready') { w.removeEventListener('message', onReady); loadReject = null; resolve(); }
    };
    w.addEventListener('message', onReady);
    send({ type: 'load' });
  });
}

/**
 * Transcribe 16 kHz mono audio (at most ~28 s). The buffer is transferred to the worker. draft: the
 * tokens of an earlier reading of the same phrase, so only its new part is decoded (same result).
 */
export async function transcribe(audio: Float32Array, draft?: number[]): Promise<Transcript> {
  await loadAsr(progressListener ?? undefined);
  if (mode === 'native') {
    try {
      return await nativeTranscribe(audio, draft);
    } catch (e) {
      // the native engine failed: the rest of the session runs in the WebView
      console.warn('native recogniser failed, running it in the WebView', e);
      mode = 'wasm';
      ready = loadWasm().catch((err) => { ready = null; throw err; });
      await ready;
    }
  }
  const id = nextId++;
  const t0 = performance.now();
  const r = await request<'result'>({ type: 'transcribe', id, audio, draft }, [audio.buffer]);
  asrStats.ms = r.ms || Math.round(performance.now() - t0);
  asrStats.threads = r.threads;
  return { words: r.words, tokens: r.tokens };
}

// --- The native engine (Android) ---

interface SanadAsrPlugin {
  /** encoder, decoder: paths inside the app's files folder */
  load(o: { encoder: string; decoder: string } & NativeModelInfo): Promise<{ threads: number }>;
  /** features: base64 of float32 log-mel [80, frames] */
  decode(o: { features: string; frames: number; secs: number; draft: number[] }): Promise<{ tokens: number[]; p: number[]; alt: number[]; ms: number; threads: number }>;
  unload(): Promise<void>;
}
const SanadAsr = registerPlugin<SanadAsrPlugin>('SanadAsr');
const nativeWanted = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SanadAsr');

/**
 * Where the lightened model files are kept. The suffix is the version of the lightening (modelPatch.ts):
 * change it whenever that changes, so the files are written again.
 */
const DIR = `asr/${ASR_MODEL.revision.slice(0, 12)}-1`;
const ENC = `${DIR}/encoder.onnx`;
const DEC = `${DIR}/decoder.onnx`;
/** written last: the files are complete */
const DONE = `${DIR}/done`;

async function loadNative() {
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
  const data = Directory.Data;
  const have = await Filesystem.stat({ path: DONE, directory: data }).then(() => true, () => false);
  const prepared = await request<'prepared'>({ type: 'prepare', id: nextId++, files: !have });
  if (!have) {
    // earlier versions' files go first, so the space is there
    await Filesystem.readdir({ path: 'asr', directory: data })
      .then(({ files }) => Promise.all(files.filter((f) => `asr/${f.name}` !== DIR).map((f) => Filesystem.rmdir({ path: `asr/${f.name}`, directory: data, recursive: true }))))
      .catch(() => {});
    await writeFile(ENC, prepared.encoder!);
    await writeFile(DEC, prepared.decoder!);
    await Filesystem.writeFile({ path: DONE, directory: data, data: String(Date.now()), encoding: Encoding.UTF8 });
  }
  try {
    const r = await SanadAsr.load({ encoder: ENC, decoder: DEC, ...prepared.info });
    asrStats.threads = r.threads;
  } catch (e) {
    // files that cannot be opened are written again next time
    await Filesystem.rmdir({ path: DIR, directory: data, recursive: true }).catch(() => {});
    throw e;
  }
  // One short pass so the first real phrase does not pay for the warm-up.
  await nativeTranscribe(new Float32Array(16000)).catch(() => {});
}

/** A large file written through the bridge (text only) in pieces. */
async function writeFile(path: string, buf: ArrayBuffer) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const bytes = new Uint8Array(buf);
  const PIECE = 3 << 19; // 1.5 MB, a multiple of 3: each piece is base64 on its own
  for (let i = 0; i < bytes.length; i += PIECE) {
    const data = toBase64(bytes.subarray(i, i + PIECE));
    if (i === 0) await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true });
    else await Filesystem.appendFile({ path, data, directory: Directory.Data });
  }
}

async function nativeTranscribe(audio: Float32Array, draft?: number[]): Promise<Transcript> {
  const t0 = performance.now();
  // a copy goes to the worker: the audio is still needed if this fails and the WebView takes over
  const copy = audio.slice();
  const f = await request<'features'>({ type: 'features', id: nextId++, audio: copy }, [copy.buffer]);
  const r = await SanadAsr.decode({ features: f.base64, frames: f.frames, secs: f.secs, draft: draft ?? [] });
  const { words } = await request<'words'>({ type: 'words', id: nextId++, tokens: r.tokens, p: r.p, alt: r.alt, secs: f.secs });
  asrStats.ms = Math.round(performance.now() - t0);
  asrStats.threads = r.threads;
  return { words, tokens: r.tokens };
}
