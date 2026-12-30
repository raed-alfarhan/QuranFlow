import type { ExpectedPhoneme, Phoneme, RangeModel } from './phonemize';

/** A phoneme recognised by the acoustic model, already mapped to the canonical inventory. */
export interface HeardPhoneme {
  ph: Phoneme;
  /** 0..1, or null when the model reports no confidence */
  conf: number | null;
  startMs?: number;
  endMs?: number;
  /** model's word bar precedes this phoneme */
  wordStart?: boolean;
}

export type ErrorKind = 'letter' | 'haraka' | 'sukun' | 'shadda' | 'madd' | 'missing' | 'extra' | 'substituted';

export interface LetterError {
  kind: ErrorKind;
  /** grapheme index in the word (for highlighting) */
  g: number;
  expected?: Phoneme;
  heard?: Phoneme;
  uncertain: boolean;
  atMs?: number;
}

/**
 * 'warning': the words and letters were right, only a vowel / sukun / shadda / madd (tajweed)
 * looked different. Shown in yellow as a hint, never counted as a memorisation mistake.
 */
export type WordStatus = 'pending' | 'correct' | 'error' | 'warning' | 'uncertain' | 'missing' | 'substituted';

/** Error kinds about pronunciation (tajweed), not about the memorised words and letters. */
export const TAJWEED_KINDS: ReadonlySet<ErrorKind> = new Set<ErrorKind>(['haraka', 'sukun', 'shadda', 'madd']);
export const isTajweed = (k: ErrorKind | string) => TAJWEED_KINDS.has(k as ErrorKind);

export interface WordResult {
  status: WordStatus;
  errors: LetterError[];
  /** what was heard for this word, rendered in Arabic script */
  heard: string;
  /** words engine: index of the (first) heard word it was paired with */
  h?: number;
}

export interface ExtraWord {
  /** index of the expected word it follows (-1 = before the first) */
  after: number;
  heard: string;
  uncertain: boolean;
}

export interface AnalysisResult {
  words: WordResult[];
  extras: ExtraWord[];
  /** index of the last expected word reached so far */
  reached: number;
  /** warnings: words whose only difference is a vowel / tajweed one (not mistakes) */
  stats: { checked: number; mistakes: number; uncertain: number; accuracy: number; warnings?: number };
}

export interface AlignOptions {
  /** minimum confidence for a deviation to count as a mistake */
  minConfidence: number;
  /** recitation still running (affects only how results are presented) */
  partial: boolean;
}

const VOWELS = new Set(['a', 'i', 'u']);
const LONGS = new Set(['aa', 'ii', 'uu']);
const kindOf = (ph: Phoneme): 'C' | 'V' | 'L' => (VOWELS.has(ph) ? 'V' : LONGS.has(ph) ? 'L' : 'C');
const sameBase = (a: Phoneme, b: Phoneme) => a[0] === b[0] && (VOWELS.has(a) || LONGS.has(a)) && (VOWELS.has(b) || LONGS.has(b));

interface FlatExpected extends ExpectedPhoneme {
  word: number;
}

function matches(e: FlatExpected, h: HeardPhoneme) {
  return e.ph === h.ph || (e.alts?.includes(h.ph) ?? false);
}

function subCost(e: FlatExpected, h: HeardPhoneme): number {
  if (matches(e, h)) return 0;
  const hk = kindOf(h.ph);
  if (e.kind === 'C' && hk === 'C') return 1;
  if (e.kind !== 'C' && hk !== 'C') return sameBase(e.ph, h.ph) ? 0.45 : 0.7;
  return 1.6; // consonant <-> vowel: strongly discouraged
}
const delCost = (e: FlatExpected) => (e.optional ? 0 : e.kind === 'C' ? 1 : 0.8);
const insCost = (h: HeardPhoneme) => (kindOf(h.ph) === 'C' ? 1 : 0.8);

type Op = { t: 'm' | 's'; e: number; h: number } | { t: 'd'; e: number } | { t: 'i'; h: number };

/**
 * Global alignment (Needleman–Wunsch) of expected vs heard phonemes.
 * In partial mode, unconsumed expected phonemes at the end cost nothing.
 */
export function alignPhonemes(exp: FlatExpected[], heard: HeardPhoneme[], partial: boolean): Op[] {
  const n = exp.length, m = heard.length;
  const W = m + 1;
  const dp = new Float64Array((n + 1) * W);
  const bt = new Uint8Array((n + 1) * W); // 1 diag, 2 up (deletion), 3 left (insertion)
  for (let j = 1; j <= m; j++) { dp[j] = dp[j - 1] + insCost(heard[j - 1]); bt[j] = 3; }
  for (let i = 1; i <= n; i++) {
    const e = exp[i - 1];
    const dc = delCost(e);
    dp[i * W] = dp[(i - 1) * W] + dc;
    bt[i * W] = 2;
    for (let j = 1; j <= m; j++) {
      const h = heard[j - 1];
      let best = dp[(i - 1) * W + j - 1] + subCost(e, h), b = 1;
      const up = dp[(i - 1) * W + j] + dc;
      if (up < best) { best = up; b = 2; }
      const left = dp[i * W + j - 1] + insCost(h);
      if (left < best) { best = left; b = 3; }
      dp[i * W + j] = best;
      bt[i * W + j] = b;
    }
  }
  // End point: in partial mode the reciter may not have reached the end yet.
  let i = n;
  if (partial) {
    let best = dp[n * W + m];
    for (let k = n - 1; k >= 0; k--) {
      if (dp[k * W + m] <= best) { best = dp[k * W + m]; i = k; }
    }
  }
  let j = m;
  const ops: Op[] = [];
  for (let k = n; k > i; k--) ops.push({ t: 'd', e: k - 1 }); // marked unreached below
  while (i > 0 || j > 0) {
    const b = i > 0 && j > 0 ? bt[i * W + j] : i > 0 ? 2 : 3;
    if (b === 1) { ops.push({ t: matches(exp[i - 1], heard[j - 1]) ? 'm' : 's', e: i - 1, h: j - 1 }); i--; j--; }
    else if (b === 2) { ops.push({ t: 'd', e: i - 1 }); i--; }
    else { ops.push({ t: 'i', h: j - 1 }); j--; }
  }
  return ops.reverse();
}

const MARK: Record<string, string> = { a: '\u064E', i: '\u0650', u: '\u064F', aa: '\u064Eا', ii: '\u0650ي', uu: '\u064Fو' };

/** Render heard phonemes as readable Arabic (consonants with harakat; sukun where no vowel follows). */
export function phonemesToArabic(phs: Phoneme[]): string {
  let s = '';
  phs.forEach((p, idx) => {
    if (MARK[p]) s += MARK[p];
    else {
      s += p;
      const next = phs[idx + 1];
      if (!next || kindOf(next) === 'C') s += '\u06E1';
    }
  });
  return s;
}

/**
 * Compare a recitation with the reference model.
 */
export function analyze(model: RangeModel, heard: HeardPhoneme[], opts: AlignOptions): AnalysisResult {
  const flat: FlatExpected[] = [];
  model.words.forEach((w, wi) => w.phonemes.forEach((p) => flat.push({ ...p, word: wi })));
  // Free end in both modes: only what was actually recited is graded.
  const ops = alignPhonemes(flat, heard, true);

  const confident = (c: number | null | undefined) => c != null && c >= opts.minConfidence;

  // Last expected phoneme that was actually aligned to audio.
  let lastReachedE = -1;
  for (const op of ops) if (op.t === 'm' || op.t === 's') lastReachedE = Math.max(lastReachedE, op.e);
  const reachedWord = lastReachedE >= 0 ? flat[lastReachedE].word : -1;

  const words: WordResult[] = model.words.map(() => ({ status: 'pending', errors: [], heard: '' }));
  const heardPerWord: Phoneme[][] = model.words.map(() => []);
  const extras: ExtraWord[] = [];

  // Neighbouring heard confidence, used to judge deletions.
  const heardIdxBefore: number[] = [];
  let lastH = -1;
  for (const op of ops) { if (op.t !== 'd') lastH = op.h; heardIdxBefore.push(lastH); }

  let insRun: { h: number[]; afterE: number } | null = null;
  const flushInsertions = () => {
    if (!insRun) return;
    const run = insRun;
    insRun = null;
    const hs = run.h.map((x) => heard[x]);
    const afterWord = run.afterE >= 0 ? flat[run.afterE].word : -1;
    const isWholeWord = hs.length >= 3 && hs[0].wordStart;
    if (isWholeWord) {
      extras.push({ after: afterWord, heard: phonemesToArabic(hs.map((x) => x.ph)), uncertain: !hs.every((x) => confident(x.conf)) });
      return;
    }
    // Short insertions belong to the preceding word (or the next if at the start).
    const target = run.afterE >= 0 ? flat[run.afterE] : flat[0];
    if (!target) return;
    for (const h of hs) {
      heardPerWord[target.word].push(h.ph);
      const prev = run.afterE >= 0 ? flat[run.afterE] : null;
      let kind: ErrorKind = 'letter';
      if (kindOf(h.ph) !== 'C' && prev?.role === 'sukun-follows') kind = 'sukun';
      else if (kindOf(h.ph) === 'C' && prev && prev.ph === h.ph && prev.kind === 'C') kind = 'shadda';
      else if (kindOf(h.ph) !== 'C') kind = 'haraka';
      words[target.word].errors.push({ kind, g: target.g, heard: h.ph, uncertain: !confident(h.conf), atMs: h.startMs });
    }
  };

  ops.forEach((op, k) => {
    if (op.t === 'i') {
      if (!insRun) {
        // find the expected phoneme just before this insertion
        let afterE = -1;
        for (let q = k - 1; q >= 0; q--) { const o = ops[q]; if (o.t !== 'i') { afterE = o.e; break; } }
        insRun = { h: [], afterE };
      }
      insRun.h.push(op.h);
      return;
    }
    flushInsertions();
    const e = flat[op.e];
    const wr = words[e.word];
    if (op.t === 'm') { heardPerWord[e.word].push(heard[op.h].ph); return; }
    if (op.t === 's') {
      const h = heard[op.h];
      heardPerWord[e.word].push(h.ph);
      const hk = kindOf(h.ph);
      let kind: ErrorKind;
      if (e.kind === 'C' || hk === 'C') kind = 'letter';
      else if (e.kind === 'L' || hk === 'L') kind = sameBase(e.ph, h.ph) ? 'madd' : 'haraka';
      else kind = 'haraka';
      wr.errors.push({ kind, g: e.g, expected: e.ph, heard: h.ph, uncertain: !confident(h.conf), atMs: h.startMs });
      return;
    }
    // deletion
    if (e.optional || op.e > lastReachedE) return; // optional, or not reached yet
    const before = heardIdxBefore[k];
    let after = -1;
    for (let q = k + 1; q < ops.length; q++) { const o = ops[q]; if (o.t !== 'd') { after = o.h; break; } }
    const neighbourConf = Math.min(before >= 0 ? heard[before].conf ?? 0 : 1, after >= 0 ? heard[after].conf ?? 0 : 1);
    // Either half of a doubled consonant missing = shadda not applied.
    const geminate = e.role === 'shadda' || (e.kind === 'C' && flat[op.e + 1]?.role === 'shadda' && flat[op.e + 1].g === e.g);
    const kind: ErrorKind = geminate ? 'shadda' : e.kind === 'L' ? 'madd' : e.kind === 'V' ? 'haraka' : 'letter';
    wr.errors.push({ kind, g: e.g, expected: e.ph, uncertain: !confident(neighbourConf) });
  });
  flushInsertions();

  // Word-level verdicts. Only words and letters decide whether the memorisation is right;
  // a vowel / sukun / shadda / madd difference alone makes the word a (yellow) warning.
  let checked = 0, mistakes = 0, uncertain = 0, warnings = 0;
  model.words.forEach((w, wi) => {
    const wr = words[wi];
    wr.heard = phonemesToArabic(heardPerWord[wi]);
    if (w.silent) { wr.status = wi <= reachedWord ? 'correct' : 'pending'; return; }
    if (wi > reachedWord) { wr.status = 'pending'; wr.errors = []; return; }
    checked++;
    const required = w.phonemes.filter((p) => !p.optional).length || 1;
    const real = wr.errors.filter((x) => !x.uncertain);
    const realLetters = real.filter((x) => !isTajweed(x.kind));
    const deletions = wr.errors.filter((x) => x.expected && !x.heard);
    if (heardPerWord[wi].length === 0 && deletions.length >= required) {
      wr.status = real.length ? 'missing' : 'uncertain';
      wr.errors = [{ kind: 'missing', g: 0, uncertain: real.length === 0 }];
    } else if (real.length / required > 0.6 && real.length >= 3 && realLetters.length >= 2) {
      wr.status = 'substituted';
      wr.errors = [{ kind: 'substituted', g: 0, uncertain: false }, ...wr.errors];
    } else if (realLetters.length) wr.status = 'error';
    else if (real.length) wr.status = 'warning';
    else if (wr.errors.some((x) => !isTajweed(x.kind))) wr.status = 'uncertain';
    else wr.status = 'correct'; // only unsure vowel differences: nothing worth reporting
    if (wr.status === 'uncertain') uncertain++;
    else if (wr.status === 'warning') warnings++;
    else if (wr.status !== 'correct') mistakes++;
  });
  const realExtras = extras.filter((x) => !x.uncertain).length;
  mistakes += realExtras;
  const judged = checked - uncertain;
  return {
    words,
    extras,
    reached: reachedWord,
    stats: { checked, mistakes, uncertain, warnings, accuracy: judged > 0 ? Math.max(0, Math.round(((judged - (mistakes - realExtras)) / judged) * 100)) : 0 },
  };
}
