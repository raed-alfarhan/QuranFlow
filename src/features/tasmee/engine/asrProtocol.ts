/** Messages between the app and asr.worker.ts, and the pinned model. */

export const ASR_MODEL = {
  /** ONNX export of tarteel-ai/whisper-base-ar-quran (Apache-2.0) */
  id: 'aaqibhabib/whisper-base-ar-quran-onnx',
  /** pinned commit: the model never changes under the app */
  revision: 'fbf6820f87babc9ead58282a52c48c3577b50b77',
  /** approximate download size (8-bit encoder + decoder + tokenizer) */
  bytes: 106_000_000,
  mb: 106,
} as const;

export interface AsrWord {
  /** the word as the model wrote it (imla'i spelling, vowelled) */
  text: string;
  /** lowest token probability in the word, 0..1 */
  conf: number;
  /** the same word with one unsure letter replaced by the model's runner-up */
  variants: string[];
  /** probability of each character of `text` (that of the token it belongs to), for letter-level checks */
  pc?: number[];
}

/** What the native engine (app.sanad.quran.asr) is loaded with besides the two model files. */
export interface NativeModelInfo {
  /** logit k of the lightened decoder is token vocab[k] */
  vocab: number[];
  /** tokens whose text starts a new word */
  wordStarts: number[];
  eos: number;
  prompt: number[];
  suppressFirst: number[];
}

/**
 * draft: the tokens of an earlier reading of the same phrase (it is read again as it grows).
 * prepare / features / words: the native engine's path, where the worker only does the parts around
 * the model (download, lightening the files, audio features, tokens to words).
 */
export type AsrRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: number; audio: Float32Array; draft?: number[] }
  | { type: 'prepare'; id: number; files: boolean }
  | { type: 'features'; id: number; audio: Float32Array }
  | { type: 'words'; id: number; tokens: number[]; p: number[]; alt: number[]; secs: number };

export type AsrResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'result'; id: number; words: AsrWord[]; tokens: number[]; ms: number; threads: number }
  | { type: 'prepared'; id: number; info: NativeModelInfo; encoder?: ArrayBuffer; decoder?: ArrayBuffer }
  | { type: 'features'; id: number; base64: string; frames: number; secs: number }
  | { type: 'words'; id: number; words: AsrWord[] }
  | { type: 'error'; id?: number; message: string };
