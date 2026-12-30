/**
 * One interface over the two listening engines:
 *  - 'phoneme': Quran Lab TajweedFormer in the native app (letters AND vowels), when installed;
 *  - 'words':   on-device Quran Whisper in the WebView (words and letters), everywhere else.
 * Both return the same AnalysisResult, so the session and result screens do not care which ran.
 */
import { analyze, type AnalysisResult } from './align';
import type { RangeModel } from './phonemize';
import { engineStatus, prepareEngine, startSession } from './recognizer';
import { asrModelCached, asrSupported, loadAsr, transcribe } from './asr';
import { ASR_MODEL, type AsrWord } from './asrProtocol';
import type { ExpectedWord, HeardWord } from './wordAlign';
import { FRAME, MicCapture, SR } from './mic';
import { StrictChecker } from './strict';

export type EngineKind = 'phoneme' | 'words';

export interface EngineInfo {
  kind: EngineKind;
  state: 'ready' | 'needs_download' | 'unavailable';
  mb: number;
  /** what this engine checks, for the UI */
  checks: 'letters_vowels' | 'words_letters';
}

export async function pickEngine(): Promise<EngineInfo> {
  const native = await engineStatus();
  if (native.state !== 'unavailable') return { kind: 'phoneme', state: native.state, mb: native.modelMb ?? 57, checks: 'letters_vowels' };
  if (!asrSupported()) return { kind: 'words', state: 'unavailable', mb: ASR_MODEL.mb, checks: 'words_letters' };
  return { kind: 'words', state: (await asrModelCached()) ? 'ready' : 'needs_download', mb: ASR_MODEL.mb, checks: 'words_letters' };
}

export function prepare(kind: EngineKind, onProgress: (pct: number) => void): Promise<void> {
  return kind === 'phoneme' ? prepareEngine(onProgress) : loadAsr(onProgress);
}

/** Load an already-downloaded engine into memory in the background, so starting is instant. */
export function warmUp(kind: EngineKind): void {
  if (kind === 'words') void loadAsr().catch(() => {});
}

export interface Listening {
  /** stop the microphone at once and return the final analysis (and the take, for playback) */
  finish(): Promise<{ result: AnalysisResult; audio?: Blob }>;
  cancel(): Promise<void>;
}

/** Live state besides the word colours (model word indexes). */
export interface LiveInfo {
  /** a mistake was made: the ayah [from, to] must be recited again; `at` is the mistake */
  correcting: { from: number; to: number; at: number } | null;
  /** words recited wrong and since recited right */
  fixed: number[];
  mistakes: number;
}

export interface ListenOptions {
  minConfidence: number;
  /** judge the ayah as a whole: one recited roughly right is accepted (strict.ts; words engine) */
  tolerant?: boolean;
  onLive: (r: AnalysisResult, info?: LiveInfo) => void;
  /** a mistake was confirmed (the words engine stops there until the ayah is recited again) */
  onMistake?: () => void;
  /** the whole range has been recited (every mistake corrected), or the engine ended the take */
  onAutoEnd: () => void;
  onError: (message: string) => void;
  onLevel?: (rms: number) => void;
  /** after a mistake, the microphone is ignored this long (the alert is playing) */
  alertMs?: number;
}

export async function listen(kind: EngineKind, model: RangeModel, range: { surah: number; from: number; to: number }, o: ListenOptions): Promise<Listening> {
  if (kind === 'phoneme') {
    const s = await startSession(
      range,
      (heard) => o.onLive(analyze(model, heard, { minConfidence: o.minConfidence, partial: true })),
      (ev) => {
        if (ev.type === 'ended') o.onAutoEnd();
        if (ev.type === 'error') o.onError(ev.message);
      },
    );
    return {
      async finish() {
        const heard = await s.finish();
        return { result: analyze(model, heard, { minConfidence: o.minConfidence, partial: false }) };
      },
      cancel: () => s.cancel(),
    };
  }
  const l = new WordListener(model, o);
  await l.start();
  return l;
}

// ---------------------------------------------------------------- words engine

const F = (ms: number) => Math.round((ms / 1000) * SR / FRAME); // milliseconds → frames

// Timing: a word must be judged well within a second of being said. Phrases are closed at short
// pauses and the phrase still being recited is re-read whenever the recogniser is free, so the
// delay is about one recogniser pass.
const TICK_MS = 80;
const PAUSE = F(200); // a pause this long ends a phrase: transcribe it now
const LONG_PAUSE = F(400); // a hesitation: transcribe even a single word
const MIN_VOICE = F(700); // voice a phrase needs before a short pause may end it
const MIN_VOICE_BUSY = F(2500); // same, while the recogniser is behind (merges phrases)
const SEG_MAX = 6 * SR; // hard cut, at the best short pause: keeps every pass short (the encoder's cost grows with it)
const PARTIAL_VOICE = F(350); // live re-read of the phrase still being recited…
const PARTIAL_EVERY = Math.round(0.25 * SR); // …once this much new audio has come in
const DONE_SILENCE_MS = 1200; // the whole range is recited and the reciter stopped
const KEEP_AUDIO = 10 * 60 * SR; // audio kept for playback (the take itself has no limit)
const FINISH_WAIT_MS = 2500; // on stop, wait at most this long for the last phrase
const MIN_LEVEL = 0.01; // absolute floor of the voice threshold (RMS)
const PAD_BEFORE = F(200); // audio kept before the first voiced frame of a segment
const PAD_AFTER = F(250); // and after the last (soft word endings, qalqala, ghunna)
const GATE = 0.12; // gain applied to the noise between words
const QUIET = 0.4; // a phrase this much quieter than the reciter's voice (≈ −8 dB) is not theirs to judge
const LEVEL_AFTER = F(3000); // voice heard before the reciter's level is known

/**
 * Records until stopped. Each phrase is sent to the recogniser as soon as the reciter pauses, and
 * the phrase still being recited is re-read live, so words are judged as they are said. The check
 * is strict, word by word or on the ayah as a whole (see strict.ts): at a confirmed mistake the alert sounds, everything heard after the
 * mistake (and the audio up to the end of the alert) is dropped, and only a repetition of that
 * ayah is accepted before the recitation may go on.
 */
class WordListener implements Listening {
  private mic = new MicCapture();
  private expected: ExpectedWord[];
  /** expected index → model.words index (silent marks such as ۞ are not compared) */
  private index: number[];
  private checker: StrictChecker;
  // voice activity, one flag per 20 ms frame
  private voiced: number[] = [];
  private noise = 0.003;
  private lastVoiceFrame = -1;
  private silRun = 0;
  /** the reciter's voice level: slow average of the voiced frames' energy */
  private level = 0;
  private levelFrames = 0;
  /** frames before this are not listened to (the alert after a mistake) */
  private ignoreUntil = 0;
  // segments of the current attempt
  private epoch = 0;
  private segStart = 0; // sample where the open segment starts
  private segVoice = 0; // voiced frames in the open segment
  private finals: HeardWord[][] = [];
  private queue: Promise<void> = Promise.resolve();
  private finalsPending = 0;
  private partial: { start: number; end: number; words: HeardWord[]; tokens: number[] } | null = null;
  private partialBusy = false;
  private lastPartialAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private ended = false;
  private complete = false;
  /** what the page shows now */
  private shown = '';

  private model: RangeModel;
  private o: ListenOptions;

  constructor(model: RangeModel, o: ListenOptions) {
    this.model = model;
    this.o = o;
    this.index = model.words.map((w, i) => (w.silent ? -1 : i)).filter((i) => i >= 0);
    this.expected = this.index.map((i) => ({ text: model.words[i].text, graphemes: model.words[i].graphemes.map((g) => model.words[i].text.slice(g.start, g.end)) }));
    this.checker = new StrictChecker(this.expected, this.index.map((i) => model.words[i].key), { minConfidence: o.minConfidence, tolerant: o.tolerant });
  }

  async start() {
    // The mic starts at once (nothing said is lost) while the model finishes loading.
    const loading = loadAsr();
    loading.catch(() => {});
    this.mic.onLevel = this.o.onLevel;
    await this.mic.start();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    void loading.catch((e) => this.o.onError(String((e as Error)?.message ?? e)));
  }

  /** Classify the frames that arrived since the last tick. */
  private scan() {
    const E = this.mic.energies;
    const from = this.voiced.length;
    if (E.length - from <= 0) return;
    // Noise floor: falls at once to the quietest 5 % of the last 5 s (the gaps between words),
    // rises gradually (a fan or traffic), so continuous recitation cannot lift it to the voice.
    const recent = E.slice(-250).sort((a, b) => a - b);
    const p5 = recent[Math.floor(recent.length * 0.05)];
    this.noise = p5 < this.noise ? p5 : 0.94 * this.noise + 0.06 * p5;
    const thr = Math.max(MIN_LEVEL, this.noise * 3.5);
    for (let f = from; f < E.length; f++) {
      const v = f >= this.ignoreUntil && E[f] > thr ? 1 : 0;
      this.voiced.push(v);
      if (v) {
        this.level = this.levelFrames === 0 ? E[f] : 0.998 * this.level + 0.002 * E[f];
        this.levelFrames++;
        this.segVoice++;
        this.lastVoiceFrame = f;
        this.silRun = 0;
      } else this.silRun++;
    }
  }

  private tick() {
    if (this.closed) return;
    this.scan();
    const frames = this.voiced.length;
    const now = frames * FRAME;
    const pending = now - this.segStart;

    // End of a phrase: transcribe it while the reciter continues.
    const minVoice = this.finalsPending >= 2 ? MIN_VOICE_BUSY : MIN_VOICE;
    if (this.segVoice > 0 && ((this.silRun >= PAUSE && this.segVoice >= minVoice) || (this.silRun >= LONG_PAUSE && this.segVoice >= F(250)))) {
      this.closeSegment((frames - this.silRun + PAD_AFTER) * FRAME);
    } else if (pending >= SEG_MAX) {
      const cut = this.findPause(this.segStart + 2 * SR, now);
      this.closeSegment(cut ?? now, cut == null);
    } else if (!this.partialBusy && this.finalsPending === 0 && this.segVoice >= PARTIAL_VOICE && now - this.lastPartialAt >= PARTIAL_EVERY && this.silRun < PAUSE) {
      this.runPartial(now);
    }
    // a long take: release audio that is no longer needed
    this.mic.trim(Math.min(this.segStart, this.mic.samples - KEEP_AUDIO));

    // The only automatic stop: the whole range has been recited, every mistake corrected.
    if (this.ended) return;
    const silentMs = ((frames - 1 - this.lastVoiceFrame) * FRAME * 1000) / SR;
    if (this.complete && this.finalsPending === 0 && this.segVoice === 0 && silentMs > DONE_SILENCE_MS) {
      this.ended = true;
      this.o.onAutoEnd();
    }
  }

  /** Sample index in the middle of the latest ≥ 160 ms pause in [from, to), or null. */
  private findPause(from: number, to: number): number | null {
    const f0 = Math.ceil(from / FRAME);
    const f1 = Math.min(this.voiced.length, Math.floor(to / FRAME));
    let run = 0;
    let best: number | null = null;
    for (let f = f0; f < f1; f++) {
      if (!this.voiced[f]) {
        run++;
        if (run >= 8) best = (f - Math.floor(run / 2)) * FRAME;
      } else run = 0;
    }
    return best;
  }

  /**
   * The audio of [from, to) ready for the recogniser: trimmed to the voice (with margins) and
   * with the noise between words turned down. null when there is no voice in it.
   */
  private prepared(from: number, to: number): { audio: Float32Array; lastVoice: number; quiet: boolean } | null {
    const f0 = Math.floor(from / FRAME);
    const f1 = Math.min(this.voiced.length, Math.ceil(to / FRAME));
    let first = -1, last = -1, n = 0;
    for (let f = f0; f < f1; f++) if (this.voiced[f]) { if (first < 0) first = f; last = f; n++; }
    if (n < F(200)) return null; // a click, a breath: nothing the model could read
    // how loud the phrase is (median of its voiced frames) against the reciter's usual voice
    const E = this.mic.energies;
    const lv: number[] = [];
    for (let f = first; f <= last; f++) if (this.voiced[f]) lv.push(E[f]);
    lv.sort((x, y) => x - y);
    const quiet = this.levelFrames >= LEVEL_AFTER && lv[Math.floor(lv.length / 2)] < QUIET * this.level;
    const a = Math.max(f0, first - PAD_BEFORE);
    const b = Math.min(f1, last + 1 + PAD_AFTER);
    const audio = this.mic.slice(a * FRAME, b * FRAME);
    // soft noise gate: full level within 120 ms of voice, GATE elsewhere, ramped per frame
    const near = (f: number) => {
      for (let k = Math.max(f0, f - 6); k <= Math.min(f1 - 1, f + 6); k++) if (this.voiced[k]) return true;
      return false;
    };
    let prev = near(a) ? 1 : GATE;
    for (let f = a; f < b; f++) {
      const g = near(f) ? 1 : GATE;
      if (g === 1 && prev === 1) { prev = g; continue; }
      const off = (f - a) * FRAME;
      for (let s = 0; s < FRAME && off + s < audio.length; s++) audio[off + s] *= prev + ((g - prev) * s) / FRAME;
      prev = g;
    }
    return { audio, lastVoice: (last + 1) * FRAME, quiet };
  }

  /** forced: cut without a pause (mid-word), so the words at the cut are not trusted */
  private closeSegment(cut: number, forced = false) {
    const from = this.segStart;
    const partial = this.partial;
    const cutIn = this.forcedCut;
    this.forcedCut = forced;
    this.segStart = cut;
    this.segVoice = 0;
    this.partial = null;
    this.lastPartialAt = cut;
    const p = this.prepared(from, cut);
    if (!p) return;
    const slot = this.finals.length;
    const epoch = this.epoch;
    // A live re-read that already covered all of this phrase's voice is its final reading.
    if (partial && partial.start === from && partial.end >= p.lastVoice && !forced) {
      this.finals.push(partial.words);
      this.emit();
      return;
    }
    this.finals.push([]);
    this.finalsPending++;
    // the live reading of this phrase so far: only what came after it is decoded
    const draft = partial && partial.start === from ? partial.tokens : undefined;
    this.queue = this.queue
      .then(async () => {
        if (epoch !== this.epoch) return; // the attempt it belonged to ended at a mistake
        const words = toHeard((await transcribe(p.audio, draft)).words, cutIn, forced, p.quiet);
        if (epoch !== this.epoch) return;
        this.finals[slot] = words;
        this.emit();
      })
      .catch((e) => this.o.onError(String((e as Error).message ?? e)))
      .finally(() => { this.finalsPending--; });
  }

  /** the open segment started at a forced cut */
  private forcedCut = false;

  private runPartial(now: number) {
    const start = this.segStart;
    const epoch = this.epoch;
    const p = this.prepared(start, now);
    if (!p) return;
    this.partialBusy = true;
    this.lastPartialAt = now;
    const cutIn = this.forcedCut;
    const draft = this.partial && this.partial.start === start ? this.partial.tokens : undefined;
    void transcribe(p.audio, draft)
      .then((t) => {
        if (epoch === this.epoch && start === this.segStart && !this.closed) { this.partial = { start, end: now, words: toHeard(t.words, cutIn, false, p.quiet), tokens: t.tokens }; this.emit(); }
      })
      .catch(() => {})
      .finally(() => { this.partialBusy = false; });
  }

  private heard(): HeardWord[] {
    const all = this.finals.flat();
    if (this.partial && this.partial.start === this.segStart) all.push(...this.partial.words);
    return all;
  }

  /** A mistake: drop this attempt, and everything said up to the end of the alert. */
  private newAttempt() {
    this.epoch++;
    this.finals = [];
    this.partial = null;
    this.forcedCut = false;
    this.ignoreUntil = Math.ceil(this.mic.samples / FRAME) + F((this.o.alertMs ?? 0) + 120);
    this.segStart = this.ignoreUntil * FRAME;
    this.segVoice = 0;
    this.lastPartialAt = this.segStart;
  }

  private emit(open = !!(this.partial && this.partial.start === this.segStart)) {
    if (this.closed) return;
    if (this.checker.update(this.heard(), open)) {
      this.newAttempt();
      this.o.onMistake?.();
    }
    const v = this.checker.view();
    this.complete = v.complete;
    // most live re-readings change nothing on the page: it is drawn again only when something did
    const shown = [v.result.words.map((w) => w.status + w.heard), v.result.extras.map((x) => x.after + x.heard), v.correcting?.at, v.fixed, v.mistakes].join('|');
    if (shown === this.shown) return;
    this.shown = shown;
    this.o.onLive(this.toModel(v.result), {
      correcting: v.correcting && { from: this.index[v.correcting.from], to: this.index[v.correcting.to], at: this.index[v.correcting.at] },
      fixed: v.fixed.map((i) => this.index[i]),
      mistakes: v.mistakes,
    });
  }

  /** map back onto every word of the range (silent marks count as reached once passed) */
  private toModel(r: AnalysisResult): AnalysisResult {
    const words: AnalysisResult['words'] = this.model.words.map(() => ({ status: 'pending', errors: [], heard: '' }));
    this.index.forEach((mi, ei) => { words[mi] = r.words[ei]; });
    const reached = r.reached >= 0 ? this.index[r.reached] : -1;
    this.model.words.forEach((w, i) => { if (w.silent && i < reached) words[i] = { status: 'correct', errors: [], heard: '' }; });
    return { ...r, words, reached, extras: r.extras.map((x) => ({ ...x, after: x.after >= 0 ? this.index[x.after] : -1 })) };
  }

  async finish() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ended = true;
    await this.mic.stop(); // stops at once; keeps the last few milliseconds still in the capture buffer
    this.scan();
    this.closeSegment(this.voiced.length * FRAME);
    // the last phrase is still checked, but stopping never waits long
    await Promise.race([this.queue, new Promise((r) => setTimeout(r, FINISH_WAIT_MS))]);
    if (this.finalsPending === 0) this.emit(false);
    this.closed = true;
    return { result: this.toModel(this.checker.final()), audio: this.mic.samples > 0 ? this.mic.toWav() : undefined };
  }

  async cancel() {
    this.closed = true;
    this.epoch++;
    if (this.timer) clearInterval(this.timer);
    await this.mic.stop();
  }
}

/**
 * The first and last word of a phrase are the ones the recogniser hears only in part when a cut
 * lands close to them, so they need more evidence: their confidence is capped below the level a
 * one-letter difference needs (a whole different word is still reported). At a cut made without a
 * pause (mid-word) the word is not trusted at all: it can only be uncertain.
 */
const EDGE_CONF = 0.8;
const CUT_CONF = 0.4;

function toHeard(words: AsrWord[], cutBefore: boolean, cutAfter: boolean, quiet = false): HeardWord[] {
  return words.map((w, i) => {
    let cap = 1;
    if (i === 0) cap = cutBefore ? CUT_CONF : EDGE_CONF;
    if (i === words.length - 1) cap = Math.min(cap, cutAfter ? CUT_CONF : EDGE_CONF);
    return { text: w.text, conf: Math.min(w.conf, cap), variants: w.variants, pc: w.pc?.map((c) => Math.min(c, cap)), quiet: quiet || undefined };
  });
}
