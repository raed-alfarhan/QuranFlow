/**
 * Word-level recitation check against a speech recogniser's transcript.
 *
 * The recogniser (Quran-tuned Whisper, see asr.ts) writes Arabic words without
 * reliable vowel marks, and it may spell a word in imla'i or in Uthmani
 * orthography. Words are therefore compared on their consonant skeleton, with
 * the spelling-only differences between the two orthographies made cheap
 * (long-vowel letters, hamza seats, taa marbuta), so that a spelling
 * difference is never reported as a recitation mistake.
 *
 * Mistakes it detects: a missing word, an extra word, a different word, and a
 * word with a different letter. Vowel (haraka) mistakes need the phoneme
 * engine (TajweedFormer); see align.ts.
 *
 * A mismatch becomes a mistake only when the recogniser is confident. When the
 * per-word score is low, or the difference is small and could be the
 * recogniser's own error, the word is reported as uncertain, never as wrong.
 */
import type { AnalysisResult, ExtraWord, WordResult } from './align';

export interface HeardWord {
  text: string;
  /** 0..1 recogniser confidence for this word; null when not available */
  conf: number | null;
  /** the word with an unsure letter replaced by the recogniser's runner-up */
  variants?: string[];
  /** probability of each character of `text` (letter-level confidence), when the recogniser gives it */
  pc?: number[];
  /** heard much quieter than the reciter's voice: another voice, or something said under the breath */
  quiet?: boolean;
}

export interface ExpectedWord {
  /** Uthmani word exactly as in the mushaf */
  text: string;
  /** its graphemes as displayed (for highlighting a letter) */
  graphemes?: string[];
}

/** Letters whose presence or absence is often only a matter of spelling. */
const WEAK = new Set(['ا', 'و', 'ي', 'ى', 'ه']);

/**
 * Letters close in sound, which the recogniser mistakes for one another far more often than a reciter
 * does (ع/غ, ح/خ, …). Each pair is listed once, as two letters.
 */
const CONFUSABLE = new Set(
  ['عغ', 'عء', 'حخ', 'حه', 'خغ', 'قك', 'قغ', 'سص', 'سث', 'زذ', 'ذظ', 'زظ', 'ضظ', 'دض', 'تط', 'ثذ'].flatMap((p) => [p, p[1] + p[0]]),
);

/**
 * What the recogniser writes for a ض recited in its original way (from the side of the tongue, close to
 * ظ in sound): it was trained on the ḍād common today and has no letter for the other. Any of these
 * heard where the mushaf has ض is that ض. One way only: a ض heard for another letter is still judged.
 */
const DAD_HEARD_AS = new Set(['ظ', 'ذ', 'ز', 'د', 'ط', 'ل']);
/** Whether the letter `h` that was heard is the expected letter `e`. */
const sameLetter = (e: string, h: string) => e === h || (e === 'ض' && DAD_HEARD_AS.has(h));

/** Consonant skeleton used for comparison. Never used for display. */
export function skeleton(word: string): string {
  let s = skeletons.get(word);
  if (s === undefined) {
    if (skeletons.size > 20_000) skeletons.clear();
    skeletons.set(word, (s = makeSkeleton(word)));
  }
  return s;
}
// The same words are compared again at every live reading, several times a second: kept once worked out.
const skeletons = new Map<string, string>();

function makeSkeleton(word: string): string {
  return (
    word
      // Uthmani silent letters marked with U+06DF (small high rounded zero) are not pronounced
      .replace(/.\u06DF/g, '')
      // dagger alef and small waw/yaa are pronounced long vowels: write them out
      .replace(/\u0670/g, 'ا')
      .replace(/\u06E5/g, 'و')
      .replace(/\u06E6/g, 'ي')
      .replace(/[\u0671\u0622\u0623\u0625\u0672\u0673]/g, 'ا')
      .replace(/[\u0649\u06CC]/g, 'ي')
      .replace(/\u0629/g, 'ه')
      .replace(/[\u0624\u0626\u0621]/g, 'ء')
      .replace(/[\u0610-\u061A\u064B-\u065F\u06D6-\u06ED\u08D3-\u08FF\u0640]/g, '')
      .replace(/[^\u0621-\u064A]/g, '')
  );
}

/**
 * Weighted edit distance between two skeletons: the expected one, then the heard one (see DAD_HEARD_AS).
 * Weak-letter and hamza differences cost 0.25; any other letter costs 1. With `soft` (pairing heard
 * words with expected ones, not judging them) a letter close in sound costs 0.5, so the word still
 * pairs with the one it was meant to be.
 */
export function wordDistance(a: string, b: string, soft = false): { cost: number; strong: number } {
  const n = a.length;
  const m = b.length;
  const ind = (c: string) => (WEAK.has(c) || c === 'ء' ? 0.25 : 1);
  const sub = (x: string, y: string) => (sameLetter(x, y) ? 0 : (WEAK.has(x) || x === 'ء') && (WEAK.has(y) || y === 'ء') ? 0.25 : soft && CONFUSABLE.has(x + y) ? 0.5 : 1);
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) d[i][0] = d[i - 1][0] + ind(a[i - 1]);
  for (let j = 1; j <= m; j++) d[0][j] = d[0][j - 1] + ind(b[j - 1]);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      d[i][j] = Math.min(d[i - 1][j - 1] + sub(a[i - 1], b[j - 1]), d[i - 1][j] + ind(a[i - 1]), d[i][j - 1] + ind(b[j - 1]));
  const cost = d[n][m];
  return { cost, strong: Math.floor(cost + 1e-9) };
}

/** 0 = identical, 1 = unrelated. */
function dissimilarity(a: string, b: string, soft = false): number {
  if (a === b) return 0;
  const { cost } = wordDistance(a, b, soft);
  return Math.min(1, cost / Math.max(a.length, b.length, 1));
}

/** Whether a heard word is (roughly, within `tol`) the expected word. Used to find where a reciter restarted. */
export function sameWord(expected: string, heard: string, tol = 0.34): boolean {
  const e = skeleton(expected);
  const h = skeleton(heard);
  return e.length > 0 && h.length > 0 && dissimilarity(e, h) <= tol;
}

/** Whether most letters of the two words are the same, in the same order. */
export function mostLettersMatch(expected: string, heard: string): boolean {
  const e = skeleton(expected);
  const h = skeleton(heard);
  // longest common subsequence
  let row = new Array<number>(h.length + 1).fill(0);
  for (const c of e) {
    const next = [0];
    for (let j = 1; j <= h.length; j++) next.push(sameLetter(c, h[j - 1]) ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]));
    row = next;
  }
  return (2 * row[h.length]) / Math.max(1, e.length + h.length) > 0.5;
}

export interface WordAlignOptions {
  minConfidence: number;
  partial: boolean;
}

/** m: expected e (and e2) matched with heard h (and h2); d: expected missing; i: heard extra. */
type Op = { t: 'm'; e: number; e2?: number; h: number; h2?: number } | { t: 'd'; e: number } | { t: 'i'; h: number };

const MATCH = 0.12;

/** Soft dissimilarities already worked out: expected word → heard word → value (kept between readings). */
const pairs = new Map<string, Map<string, number>>();
let pairCount = 0;
function pairsOf(expected: string): Map<string, number> {
  let row = pairs.get(expected);
  if (!row) pairs.set(expected, (row = new Map()));
  return row;
}
function softDissimilarity(row: Map<string, number>, expected: string, heard: string): number {
  let v = row.get(heard);
  if (v === undefined) { v = dissimilarity(expected, heard, true); row.set(heard, v); pairCount++; }
  return v;
}

/**
 * Global alignment of expected words with heard words, free at the end of the
 * expected text (the reciter may not have reached it yet). Besides 1:1 pairs it
 * allows 1:2 and 2:1 pairs whose joined spelling matches, because the Uthmani
 * script joins some words that imla'i writes apart (يَٰٓأَيُّهَا / يا أيها) and
 * vice versa.
 */
function alignWords(exp: string[], heard: string[]): Op[] {
  const n = exp.length;
  const m = heard.length;
  const DEL = 1;
  const INS = 1;
  const pair = (x: number) => (x <= MATCH ? 0 : x < 0.5 ? 0.6 + x : 1.5); // unrelated pair costs more than delete+insert
  // Reciters go in order: only cells near the diagonal can be on the best path.
  const W = 80 + Math.max(0, m - n);
  if (pairCount > 200_000) { pairs.clear(); pairCount = 0; }
  /** each heard word joined to the one before it */
  const joined = heard.map((h, j) => (j > 0 ? heard[j - 1] + h : ''));
  const D: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const B: Uint8Array[] = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  D[0][0] = 0;
  for (let i = 1; i <= Math.min(n, W); i++) { D[i][0] = D[i - 1][0] + DEL; B[i][0] = 1; }
  for (let j = 1; j <= Math.min(m, W); j++) { D[0][j] = D[0][j - 1] + INS; B[0][j] = 2; }
  for (let i = 1; i <= Math.min(n, m + W); i++) {
    const e = exp[i - 1];
    const row = pairsOf(e);
    const e2 = i >= 2 ? exp[i - 2] + e : '';
    const row2 = i >= 2 ? pairsOf(e2) : row;
    for (let j = Math.max(1, i - W); j <= Math.min(m, i + W); j++) {
      let best = D[i - 1][j - 1] + pair(softDissimilarity(row, e, heard[j - 1]));
      let op = 0;
      const dl = D[i - 1][j] + DEL;
      if (dl < best) { best = dl; op = 1; }
      const in_ = D[i][j - 1] + INS;
      if (in_ < best) { best = in_; op = 2; }
      // joins are only taken when they match exactly enough: never a way to hide mistakes
      if (j >= 2 && D[i - 1][j - 2] + 0.05 < best && softDissimilarity(row, e, joined[j - 1]) <= MATCH) { best = D[i - 1][j - 2] + 0.05; op = 3; }
      if (i >= 2 && D[i - 2][j - 1] + 0.05 < best && softDissimilarity(row2, e2, heard[j - 1]) <= MATCH) { best = D[i - 2][j - 1] + 0.05; op = 4; }
      D[i][j] = best;
      B[i][j] = op;
    }
  }
  let end = n;
  for (let i = 0; i <= n; i++) if (D[i][m] < D[end][m]) end = i;
  const ops: Op[] = [];
  let i = end;
  let j = m;
  while (i > 0 || j > 0) {
    const b = i === 0 ? 2 : j === 0 ? 1 : B[i][j];
    if (b === 0) { i--; j--; ops.push({ t: 'm', e: i, h: j }); }
    else if (b === 1) ops.push({ t: 'd', e: --i });
    else if (b === 2) ops.push({ t: 'i', h: --j });
    else if (b === 3) { i--; j -= 2; ops.push({ t: 'm', e: i, h: j, h2: j + 1 }); }
    else { i -= 2; j--; ops.push({ t: 'm', e: i, e2: i + 1, h: j }); }
  }
  return ops.reverse();
}

/** Grapheme index of the first differing letter, for highlighting. */
function firstDiff(expected: ExpectedWord, heard: string): number {
  const e = skeleton(expected.text);
  const h = skeleton(heard);
  let k = 0;
  while (k < e.length && k < h.length && e[k] === h[k]) k++;
  const graphemes = expected.graphemes ?? [...expected.text.matchAll(/[\u0621-\u064A\u0671](?:[^\u0621-\u064A\u0671])*/g)].map((m) => m[0]);
  // walk graphemes, counting the skeleton letters each one contributes
  let count = 0;
  for (let g = 0; g < graphemes.length; g++) {
    count += skeleton(graphemes[g]).length;
    if (count > k) return g;
  }
  return Math.max(0, graphemes.length - 1);
}

// ------------------------------------------------------------- letter-level comparison

const SK_MAP: Record<string, string> = {
  '\u0670': 'ا', '\u06E5': 'و', '\u06E6': 'ي', '\u0671': 'ا', '\u0622': 'ا', '\u0623': 'ا', '\u0625': 'ا', '\u0672': 'ا', '\u0673': 'ا',
  '\u0649': 'ي', '\u06CC': 'ي', '\u0629': 'ه', '\u0624': 'ء', '\u0626': 'ء', '\u0621': 'ء',
};

/** skeleton() with, for each of its letters, the index of the character it came from. */
export function skeletonMap(word: string): { sk: string; at: number[] } {
  let sk = '';
  const at: number[] = [];
  for (let i = 0; i < word.length; i++) {
    if (word[i + 1] === '\u06DF') { i++; continue; } // silent letter
    const c = SK_MAP[word[i]] ?? word[i];
    if (c >= '\u0621' && c <= '\u064A' && c !== '\u0640') { sk += c; at.push(i); }
  }
  return { sk, at };
}

/** One letter of the expected word that was heard differently (spelling-only differences excluded). */
export interface LetterDiff {
  /** grapheme index in the expected word */
  g: number;
  expected?: string;
  heard?: string;
  /** the recogniser's confidence in what it heard there; null when it gives none */
  conf: number | null;
}

/**
 * Every letter that differs between the expected word and the heard one, each with the recogniser's
 * own confidence in the letter it heard (the probability of the token that wrote it). Long-vowel,
 * hamza-seat and taa-marbuta differences are spelling, not recitation, and are left out.
 */
export function letterDiffs(expected: ExpectedWord, heard: HeardWord): LetterDiff[] {
  const e = skeletonMap(expected.text);
  const h = skeletonMap(heard.text);
  const a = e.sk, b = h.sk;
  const n = a.length, m = b.length;
  const weak = (c: string) => WEAK.has(c) || c === 'ء';
  const ind = (c: string) => (weak(c) ? 0.25 : 1);
  const sub = (x: string, y: string) => (sameLetter(x, y) ? 0 : weak(x) && weak(y) ? 0.25 : 1);
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) d[i][0] = d[i - 1][0] + ind(a[i - 1]);
  for (let j = 1; j <= m; j++) d[0][j] = d[0][j - 1] + ind(b[j - 1]);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j - 1] + sub(a[i - 1], b[j - 1]), d[i - 1][j] + ind(a[i - 1]), d[i][j - 1] + ind(b[j - 1]));
  // expected skeleton letter → grapheme
  const graphemes = expected.graphemes ?? [...expected.text.matchAll(/[\u0621-\u064A\u0671](?:[^\u0621-\u064A\u0671])*/g)].map((x) => x[0]);
  const gOf: number[] = [];
  graphemes.forEach((g, gi) => { for (let k = skeleton(g).length; k > 0; k--) gOf.push(gi); });
  const gAt = (i: number) => gOf[Math.min(Math.max(0, i), gOf.length - 1)] ?? 0;
  const pcAt = (j: number) => (heard.pc ? heard.pc[h.at[j]] ?? null : heard.conf);
  const out: LetterDiff[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + sub(a[i - 1], b[j - 1])) {
      if (sub(a[i - 1], b[j - 1]) === 1) out.push({ g: gAt(i - 1), expected: a[i - 1], heard: b[j - 1], conf: pcAt(j - 1) });
      i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + ind(a[i - 1])) {
      // a letter not heard: as sure as the letters heard around the gap
      if (!weak(a[i - 1])) {
        const around = [pcAt(j - 1), pcAt(j)].filter((x): x is number => x != null);
        out.push({ g: gAt(i - 1), expected: a[i - 1], conf: around.length ? Math.min(...around) : heard.conf });
      }
      i--;
    } else {
      if (!weak(b[j - 1])) out.push({ g: gAt(i), heard: b[j - 1], conf: pcAt(j - 1) });
      j--;
    }
  }
  return out.reverse();
}

// ------------------------------------------------------------- vowel (tajweed) hint

type Vowel = 'a' | 'i' | 'u' | null;
interface Unit { c: string; v: Vowel; sh: boolean; g: number }

const VOWEL_OF: Record<string, Vowel> = {
  '\u064E': 'a', '\u0618': 'a', '\u064B': 'a', '\u08F0': 'a',
  '\u0650': 'i', '\u061A': 'i', '\u064D': 'i', '\u08F2': 'i',
  '\u064F': 'u', '\u0619': 'u', '\u064C': 'u', '\u08F1': 'u',
};
// base letters, plus the dagger alef and small waw / yaa that are pronounced as long vowels
const isLetter = (ch: string) => /[\u0621-\u064A\u0671-\u0673]/.test(ch) || ch === '\u0670' || ch === '\u06E5' || ch === '\u06E6';

/** Skeleton letters of a word with the short vowel and shadda written on each (g = grapheme). */
function units(graphemes: string[]): Unit[] {
  const out: Unit[] = [];
  graphemes.forEach((gr, g) => {
    const chars = [...gr];
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      if (!isLetter(ch)) {
        const last = out[out.length - 1];
        if (last && last.g === g) {
          if (VOWEL_OF[ch] !== undefined) last.v = VOWEL_OF[ch];
          else if (ch === '\u0651') last.sh = true;
        }
        continue;
      }
      if (chars[k + 1] === '\u06DF') continue; // silent letter
      const c = skeleton(ch);
      if (c) out.push({ c, v: null, sh: false, g });
    }
  });
  return out;
}

const graphemesOf = (text: string) => [...text.matchAll(/[\u0621-\u064A\u0671-\u0673](?:[^\u0621-\u064A\u0671-\u0673])*/g)].map((m) => m[0]);

/**
 * Grapheme index (in the expected word) of a vowel or shadda that the recogniser wrote differently,
 * or null. Only strong letters present in both words are compared, never the last letter (its vowel
 * depends on pausing) and never a mark that one side leaves unwritten.
 */
export function vowelDiff(expected: ExpectedWord, heard: string): { g: number; kind: 'haraka' | 'shadda' } | null {
  const e = units(expected.graphemes ?? graphemesOf(expected.text));
  const h = units(graphemesOf(heard));
  if (e.length < 2 || h.length < 2) return null;
  // LCS alignment of the letters
  const n = e.length, m = h.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = e[i].c === h[j].c ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (e[i].c === h[j].c) {
      const a = e[i], b = h[j];
      const strong = !WEAK.has(a.c) && a.c !== 'ء';
      if (strong && i < n - 1 && j < m - 1) {
        if (a.v && b.v && a.v !== b.v) return { g: a.g, kind: 'haraka' };
        if (i > 0 && j > 0 && a.v && b.v && a.sh !== b.sh) return { g: a.g, kind: 'shadda' };
      }
      i++; j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++;
    else j++;
  }
  return null;
}

/** Confidence a single different letter needs: 15 points above the setting (85 % at the default 70 %). */
const letterSure = (min: number) => Math.min(0.95, min + 0.15);

/** a letter heard in place of one close to it in sound */
const isConfusable = (d: LetterDiff) => !!d.expected && !!d.heard && CONFUSABLE.has(d.expected + d.heard);
/** Confidence such a letter needs before it is a mistake: the recogniser must be all but certain. */
const CONFUSABLE_SURE = 0.97;

/**
 * Whether a word's differing letters are a sure mistake. Each letter is judged on the recogniser's own
 * confidence in it: a letter close in sound to the expected one needs CONFUSABLE_SURE; any other needs
 * letterSure, or only the setting when two or more such letters differ (one could be a slip, two hardly).
 */
function lettersSure(diffs: LetterDiff[], fallback: number | null, minConfidence: number): boolean {
  if (!diffs.length) return false;
  const plain = diffs.filter((d) => !isConfusable(d)).length;
  return diffs.every((d) => {
    const c = d.conf ?? fallback;
    if (c == null || c < minConfidence) return false;
    if (isConfusable(d)) return c >= Math.max(CONFUSABLE_SURE, letterSure(minConfidence));
    return plain >= 2 || c >= letterSure(minConfidence);
  });
}

/** Confidence the recogniser needs before a vowel difference is shown as a hint. */
const VOWEL_HINT_CONF = 0.9;

export function analyzeWords(expected: ExpectedWord[], heard: HeardWord[], opts: WordAlignOptions): AnalysisResult {
  const exp = expected.map((w) => skeleton(w.text));
  const hs = heard.map((w) => skeleton(w.text)).map((s, i) => ({ s, i })).filter((x) => x.s.length > 0);
  const ops = alignWords(exp, hs.map((x) => x.s));
  const confident = (c: number | null) => c != null && c >= opts.minConfidence;

  const words: WordResult[] = expected.map(() => ({ status: 'pending', errors: [], heard: '' }));
  const extras: ExtraWord[] = [];
  let reached = -1;
  let lastE = -1;
  for (const op of ops) {
    if (op.t === 'i') {
      const hw = heard[hs[op.h].i];
      extras.push({ after: lastE, heard: hw.text, uncertain: !confident(hw.conf) || !!hw.quiet });
      continue;
    }
    if (op.t === 'd') {
      lastE = op.e;
      reached = Math.max(reached, op.e);
      words[op.e].status = 'missing';
      words[op.e].errors.push({ kind: 'missing', g: 0, uncertain: false });
      continue;
    }
    const eIdx = op.e2 === undefined ? [op.e] : [op.e, op.e2];
    const hIdx = op.h2 === undefined ? [op.h] : [op.h, op.h2];
    lastE = eIdx[eIdx.length - 1];
    reached = Math.max(reached, lastE);
    const hws = hIdx.map((k) => heard[hs[k].i]);
    const heardText = hws.map((h) => h.text).join(' ');
    const heardSk = hIdx.map((k) => hs[k].s).join('');
    const expSk = eIdx.map((k) => exp[k]).join('');
    const conf = hws.reduce<number | null>((c, h) => (c == null || h.conf == null ? null : Math.min(c, h.conf)), 1);
    const x = dissimilarity(expSk, heardSk);
    const variantOk = hIdx.length === 1 && (hws[0].variants?.some((v) => dissimilarity(expSk, skeleton(v)) <= MATCH) ?? false);
    for (const k of eIdx) {
      const w = words[k];
      w.heard = heardText;
      w.h = hs[op.h].i;
      // exact, or the recogniser was unsure and its runner-up is the mushaf word: not a mistake
      if (x <= MATCH || variantOk) {
        w.status = 'correct';
        // right letters, but a vowel was written differently: a yellow hint, never a mistake
        if (x <= MATCH && eIdx.length === 1 && hIdx.length === 1 && (conf ?? 0) >= Math.max(opts.minConfidence, VOWEL_HINT_CONF)) {
          const v = vowelDiff(expected[k], heardText);
          if (v) { w.status = 'warning'; w.errors.push({ kind: v.kind, g: v.g, uncertain: false }); }
        }
        continue;
      }
      const { strong } = wordDistance(expSk, heardSk);
      const single = eIdx.length === 1 && hIdx.length === 1;
      const diffs = single ? letterDiffs(expected[k], hws[0]) : [];
      // a short word with only letters close in sound changed (عن / غن) is judged letter by letter too
      const onlyConfusable = diffs.length > 0 && diffs.every(isConfusable);
      if ((x >= 0.5 && !onlyConfusable) || !single) {
        // a different word: judged on the whole word
        const sure = confident(conf) && (strong >= 2 || (conf ?? 0) >= letterSure(opts.minConfidence));
        w.errors.push({ kind: x < 0.5 ? 'letter' : 'substituted', g: firstDiff(expected[k], heardText), uncertain: !sure });
        w.status = !sure ? 'uncertain' : x < 0.5 ? 'error' : 'substituted';
        continue;
      }
      // Letter level: every differing letter, each judged on the recogniser's confidence in that very
      // letter (not on the word's weakest token); see lettersSure.
      const confs = diffs.map((dd) => dd.conf).filter((c): c is number => c != null);
      const lc = confs.length === diffs.length && confs.length ? Math.min(...confs) : conf;
      const sure = lettersSure(diffs, conf, opts.minConfidence);
      const seen = new Set<number>();
      for (const dd of diffs.length ? diffs : [{ g: firstDiff(expected[k], heardText), conf: lc } as LetterDiff]) {
        if (seen.has(dd.g)) continue;
        seen.add(dd.g);
        w.errors.push({ kind: 'letter', g: dd.g, expected: dd.expected, heard: dd.heard, uncertain: !sure });
      }
      w.status = sure ? 'error' : 'uncertain';
    }
  }

  // A missing run at the very end means "not reached yet", not "skipped".
  for (let k = reached; k >= 0 && words[k].status === 'missing'; k--) {
    words[k] = { status: 'pending', errors: [], heard: '' };
    reached = k - 1;
  }
  // Words after `reached` stay pending, in the final result too: the session
  // records how far the reciter got, and the result screen says so.

  const checked = words.slice(0, reached + 1).filter((w) => w.status !== 'pending' && w.status !== 'uncertain').length;
  const mistakes = words.filter((w) => w.status === 'error' || w.status === 'missing' || w.status === 'substituted').length + extras.filter((e) => !e.uncertain).length;
  const uncertain = words.filter((w) => w.status === 'uncertain').length;
  const warnings = words.filter((w) => w.status === 'warning').length;
  // a tajweed hint is still a correctly memorised word
  const correct = words.filter((w) => w.status === 'correct' || w.status === 'warning').length;
  return {
    words,
    extras,
    reached,
    stats: { checked, mistakes, uncertain, warnings, accuracy: checked ? Math.round((correct / Math.max(checked, correct + mistakes)) * 100) : 0 },
  };
}
