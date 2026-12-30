/**
 * Strict live recitation check: recitation may not run past a mistake.
 *
 * The reciter recites; every new reading of the current attempt is aligned with the mushaf from
 * where the attempt started. At the first confirmed mistake (a wrong, changed, skipped or added
 * word, never an uncertain one) the check stops there: the words before it are kept, the mistake
 * is shown, and the reciter must recite that ayah again. Whatever they said after the mistake is
 * dropped (the caller discards that audio), and a new attempt is accepted only once it is a
 * repetition of the same ayah: from its first word, or from any word up to the mistake. Once the
 * ayah has been recited right to its end the next words open again.
 *
 * With `tolerant` the ayah is judged as a whole instead (see `tolerate`): one recited roughly right is
 * accepted, its unclear words only marked, and the reciter is stopped only where the recitation really
 * went wrong.
 *
 * Pure logic (no audio, no timers), so it is unit-tested on its own.
 */
import type { AnalysisResult, ExtraWord, WordResult } from './align';
import { analyzeWords, mostLettersMatch, sameWord, skeleton, wordDistance, type ExpectedWord, type HeardWord } from './wordAlign';

const BAD = new Set<WordResult['status']>(['error', 'missing', 'substituted']);
const OK = (w: WordResult | undefined) => !!w && (w.status === 'correct' || w.status === 'warning' || w.status === 'uncertain');
/** Heard words that must follow an ayah's start before what came before it is settled: more than a phrase holds. */
const SETTLED_AFTER = 24;
const PENDING: WordResult = { status: 'pending', errors: [], heard: '' };

export interface Mistake {
  /** expected-word index of the mistake (for an added word: the word it came before) */
  at: number;
  word?: WordResult;
  /** an added word */
  extra?: string;
}

export interface StrictView {
  result: AnalysisResult;
  /** the ayah (expected-word range) that must be recited again, and where the mistake is */
  correcting: { from: number; to: number; at: number } | null;
  /** words that were recited wrong and have since been recited right */
  fixed: number[];
  /** the whole range has been recited, with every mistake corrected */
  complete: boolean;
  mistakes: number;
}

export class StrictChecker {
  private readonly n: number;
  private readonly first: number[];
  private readonly last: number[];
  private committed: WordResult[];
  private base = 0;
  private correcting: StrictView['correcting'] = null;
  /** where the current attempt started (heard index, expected index), once known for good */
  private anchor: { h: number; e: number } | null = null;
  private live: { start: number; r: AnalysisResult; open: boolean } | null = null;
  private log: Mistake[] = [];
  /** first mistake on each word, kept for the session record */
  private wrong = new Map<number, WordResult>();
  private shownExtras: ExtraWord[] = [];
  private readonly expected: ExpectedWord[];
  private readonly minConfidence: number;
  private readonly tolerant: boolean;

  /** ayahOf: an ayah id for every expected word (words of one ayah are contiguous) */
  constructor(expected: ExpectedWord[], ayahOf: ReadonlyArray<string | number>, opts: { minConfidence: number; tolerant?: boolean }) {
    this.expected = expected;
    this.minConfidence = opts.minConfidence;
    this.tolerant = opts.tolerant ?? false;
    this.n = expected.length;
    this.committed = expected.map(() => PENDING);
    this.first = new Array<number>(this.n);
    this.last = new Array<number>(this.n);
    for (let i = 0; i < this.n; i++) this.first[i] = i > 0 && ayahOf[i] === ayahOf[i - 1] ? this.first[i - 1] : i;
    for (let i = this.n - 1; i >= 0; i--) this.last[i] = i < this.n - 1 && ayahOf[i] === ayahOf[i + 1] ? this.last[i + 1] : i;
  }

  /** Expected words still compared at every reading (the ones before them are final). */
  get unsettled(): number {
    return this.live ? this.live.r.reached + 1 : 0;
  }

  get mistakes(): readonly Mistake[] {
    return this.log;
  }

  /**
   * Check the current attempt. `heard`: every word heard since the attempt started; `open`: its last
   * word comes from a phrase still being recited (it may be cut off). Returns true when a new mistake
   * was confirmed: the caller then starts a new attempt (drops what was heard and the audio so far).
   */
  update(heard: HeardWord[], open: boolean): boolean {
    let h0 = 0;
    let start = this.base;
    if (this.anchor) ({ h: h0, e: start } = this.anchor);
    else if (this.correcting) {
      const a = this.findRestart(heard);
      if (!a) { this.live = null; return false; }
      ({ h: h0, e: start } = a);
    }
    const exp = this.expected.slice(start);
    let r = analyzeWords(exp, heard.slice(h0), { minConfidence: this.minConfidence, partial: true });
    let judgedTo = r.reached;

    // the first confirmed mistake: a bad word that is not the (possibly cut-off) last word heard…
    let at = -1;
    let word: WordResult | undefined;
    let extra: ExtraWord | undefined;
    if (this.tolerant) ({ r, at, word, extra, judgedTo } = this.tolerate(start, r, open));
    else {
      for (let k = 0; k <= r.reached; k++) {
        if (!BAD.has(r.words[k].status)) continue;
        if (k < r.reached || !open) { at = k; word = r.words[k]; }
        break;
      }
      // …or a word added inside an ayah (see countedExtras)
      const x = this.countedExtras(start, r, open)[0];
      if (x && (at < 0 || x.after + 1 < at)) { at = x.after + 1; word = undefined; extra = x; }
    }

    if (at >= 0) {
      const p = start + at;
      for (let k = 0; k < at; k++) this.committed[start + k] = r.words[k];
      if (word) {
        this.committed[p] = word;
        if (!this.wrong.has(p)) this.wrong.set(p, word);
      }
      this.shownExtras = extra ? [{ ...extra, after: start + extra.after }] : [];
      this.log.push({ at: p, word, extra: extra?.heard });
      this.correcting = { from: this.first[p], to: this.last[p], at: p };
      this.base = this.first[p];
      this.anchor = null;
      this.live = null;
      return true;
    }

    this.live = { start, r, open };
    // the ayah has been recited right to its end: it is corrected, the next words are open
    if (this.correcting && start + r.reached >= this.correcting.to) {
      const end = this.correcting.to - start;
      let ok = end <= judgedTo;
      for (let k = 0; k <= end; k++) if (!OK(r.words[k])) ok = false;
      if (ok && !(open && end === r.reached)) {
        for (let k = 0; k <= end; k++) this.committed[start + k] = r.words[k];
        this.anchor = { h: h0, e: start };
        this.correcting = null;
        this.shownExtras = [];
      }
    }
    if (!this.correcting) this.settle(start, h0, r, heard.length);
    return false;
  }

  /**
   * Ayahs well behind the reciter are final: the comparison starts again from the latest ayah that is
   * (its first words heard right, and more than a phrase heard since). So a reading costs the same
   * however long the recitation gets, and the check keeps up with the reciter.
   */
  private settle(start: number, h0: number, r: AnalysisResult, heardCount: number) {
    for (let k = r.reached - 2; k > 0; k--) {
      const e = start + k;
      const h = r.words[k].h;
      if (this.first[e] !== e || h === undefined || heardCount - h0 - h < SETTLED_AFTER) continue;
      // sure of the place: the words around it are right, and nothing was added, skipped or said again near
      // it (after a phrase is repeated, which of the two readings is the ayah's is not settled)
      if (![k - 1, k, k + 1, k + 2].every((x) => r.words[x].status === 'correct')) continue;
      let plain = true;
      for (let x = Math.max(0, k - 6); x <= Math.min(r.reached, k + 8); x++) if (r.words[x].h !== h + x - k) plain = false;
      if (!plain) continue;
      for (let x = 0; x < k; x++) this.committed[start + x] = r.words[x];
      this.anchor = { h: h0 + h, e };
      return;
    }
  }

  /**
   * The tolerant judgement. A word that differs but is still recognisably the expected one (a letter or
   * so) is never a mistake. A word clearly missing, replaced or added is let pass on its own, as the
   * recogniser drops or misreads a word said indistinctly; the reciter is stopped only
   * - where two such words come together (a phrase skipped or replaced, another ayah), or
   * - when an ayah has more of them than `allowed`.
   * What is let pass is returned as 'uncertain': marked for the reciter to look at, never counted.
   * While the phrase is still being recited, only what lies before a word heard right is judged: until
   * then the last words may simply not be heard fully yet.
   */
  private tolerate(start: number, r: AnalysisResult, open: boolean): { r: AnalysisResult; at: number; word?: WordResult; extra?: ExtraWord; judgedTo: number } {
    let judgedTo = r.reached;
    if (open) do judgedTo--; while (judgedTo >= 0 && !OK(r.words[judgedTo]));
    const added = this.countedExtras(start, r, open);
    const words = [...r.words];
    const out = { ...r, words, extras: [] };
    let count = 0; // clear differences in this ayah
    let run = 0; // …and in a row
    let runAt = 0;
    let prevHard = false;
    // (one further than reached: wrong words at the end are heard as added after the last right one)
    for (let k = 0; k <= Math.min(r.reached + 1, r.words.length - 1); k++) {
      const e = start + k;
      if (this.first[e] === e) { count = 0; run = 0; prevHard = false; }
      const w = r.words[k];
      const hard = BAD.has(w.status) && !this.resembles(start, r, k);
      let gap = added.filter((x) => x.after === k - 1);
      // one word next to a wrong one is that same word, heard as two
      if (gap.length === 1 && (hard || prevHard)) gap = [];
      const here = gap.length + (hard ? 1 : 0);
      if (here && !run) runAt = k;
      count += here;
      run += here;
      if (here && (k <= judgedTo || !open) && (run >= 2 || count > this.allowed(e))) {
        const at = run >= 2 ? runAt : k;
        const bad = r.words[at];
        const word = BAD.has(bad.status) && !this.resembles(start, r, at) ? bad : undefined;
        return { r: out, at, word, extra: word ? undefined : added.find((x) => x.after === at - 1), judgedTo };
      }
      if (!hard) run = 0;
      prevHard = hard;
      if (BAD.has(w.status)) words[k] = { ...w, status: 'uncertain', errors: w.errors.map((x) => ({ ...x, uncertain: true })) };
    }
    return { r: out, at: -1, judgedTo };
  }

  /** Clear differences let pass in the ayah of word `e`: about one word in four, three at most. */
  private allowed(e: number): number {
    return Math.min(3, Math.floor((this.last[e] - this.first[e] + 2) / 4));
  }

  /** A word heard differently that is still the expected one, less clearly said. */
  private resembles(start: number, r: AnalysisResult, k: number): boolean {
    const w = r.words[k];
    if (w.status === 'error') return true;
    if (w.status !== 'substituted') return false;
    const text = this.expected[start + k].text;
    if (wordDistance(skeleton(text), skeleton(w.heard)).strong <= 1) return true;
    // between two words recited right, most of its letters being right is enough
    return OK(r.words[k - 1]) && OK(r.words[k + 1]) && mostLettersMatch(text, w.heard);
  }

  /**
   * The added words that count as mistakes. Only a word added inside an ayah can be one: what is said
   * between ayahs is not part of the recitation (آمين after al-Fatiha, a du'a or tasbih at an ayah of
   * mercy or punishment, the isti'adha, a response such as بلى…). Inside an ayah these never count:
   * - a word the recogniser was unsure of, or heard much quieter than the reciter (another voice in
   *   the room, a du'a said under the breath) — see HeardWord.quiet;
   * - a run of added words that opens like a du'a, tasbih or response (DUA_OPENERS);
   * - a repetition of the words around it (going back to re-read a phrase);
   * - a word still being recited (the last one heard while the phrase is open).
   * Positions are relative to `start`.
   */
  private countedExtras(start: number, r: AnalysisResult, open: boolean): ExtraWord[] {
    const out: ExtraWord[] = [];
    let dua = -2; // `after` of a run of added words that opened like a du'a
    let prevAfter = -2;
    for (const x of r.extras) {
      const first = x.after !== prevAfter;
      prevAfter = x.after;
      if (first && isDuaOpener(x.heard)) dua = x.after;
      if (dua === x.after) continue;
      if (x.uncertain || x.after < 0) continue; // before the first word: a lead-in
      const e = start + x.after;
      if (e >= this.n - 1 || this.last[e] === e) continue; // after the range, or between two ayahs
      if (open && x.after >= r.reached) continue;
      if (this.isRepeat(start, x)) continue;
      out.push(x);
    }
    return out;
  }

  /** An added word that only repeats one of the words around it (going back to re-read a phrase). */
  private isRepeat(start: number, x: ExtraWord): boolean {
    for (let e = Math.max(0, start + x.after - 5); e <= Math.min(this.n - 1, start + x.after + 5); e++) if (sameWord(this.expected[e].text, x.heard, 0.12)) return true;
    return false;
  }

  /**
   * Where a new attempt restarts the ayah under correction: the first heard word that is a word of
   * that ayah, from its start up to the mistake, confirmed by the word heard after it. Words heard
   * before it (the reciter still going on, a lead-in) are ignored.
   */
  private findRestart(heard: HeardWord[]): { h: number; e: number } | null {
    const c = this.correcting!;
    const is = (e: number, h: number, tol = 0.2) => {
      if (h >= heard.length) return 0;
      const w = heard[h];
      if (sameWord(this.expected[e].text, w.text, tol) || w.variants?.some((v) => sameWord(this.expected[e].text, v, tol))) return 1;
      if (h + 1 < heard.length && sameWord(this.expected[e].text, w.text + heard[h + 1].text, 0.12)) return 2;
      return 0;
    };
    for (let h = 0; h < heard.length; h++)
      for (let e = c.from; e <= c.at; e++) {
        const used = is(e, h);
        if (!used) continue;
        const next = h + used;
        // confirmed by the next word; a word taken on its own (the ayah's first word with nothing
        // heard after it yet, or the ayah's last word) must match closely
        if (next < heard.length && e < c.to) { if (is(e + 1, next)) return { h, e }; continue; }
        if ((next < heard.length || e === c.from) && is(e, h, 0.12)) return { h, e };
      }
    return null;
  }

  view(): StrictView {
    const words = [...this.committed];
    let reached = -1;
    for (let i = this.n - 1; i >= 0; i--) if (words[i].status !== 'pending') { reached = i; break; }
    const extras: ExtraWord[] = this.correcting ? [...this.shownExtras] : [];
    const live = this.live;
    if (live) {
      const { start, r, open } = live;
      for (let k = 0; k <= r.reached; k++) {
        const w = r.words[k];
        // a bad last word still being recited is not shown as a mistake before it is confirmed
        words[start + k] = open && k === r.reached && BAD.has(w.status) ? { ...w, status: 'uncertain' } : w;
      }
      reached = Math.max(reached, start + r.reached);
      for (const x of this.countedExtras(start, r, open)) extras.push({ ...x, after: start + x.after });
    }
    const fixed = [...this.wrong.keys()].filter((i) => OK(words[i]));
    const complete = !this.correcting && reached === this.n - 1 && OK(words[this.n - 1]) && !(live?.open && live.start + live.r.reached === this.n - 1);
    return { result: { words, extras, reached, stats: stats(words, reached, this.wrong, this.log.length) }, correcting: this.correcting, fixed, complete, mistakes: this.log.length };
  }

  /** The session's outcome: every word that was ever wrong keeps its mistake. */
  final(): AnalysisResult {
    const v = this.view().result;
    const words = v.words.map((w, i) => this.wrong.get(i) ?? w);
    const extras: ExtraWord[] = this.log.filter((m) => m.extra).map((m) => ({ after: m.at - 1, heard: m.extra!, uncertain: false }));
    return { words, extras, reached: v.reached, stats: stats(words, v.reached, this.wrong, this.log.length) };
  }
}

function stats(words: WordResult[], reached: number, wrong: Map<number, WordResult>, mistakes: number): AnalysisResult['stats'] {
  let checked = 0, uncertain = 0, warnings = 0, bad = 0;
  for (let i = 0; i <= reached; i++) {
    const s = words[i].status;
    if (s === 'pending') continue;
    if (s === 'uncertain' && !wrong.has(i)) { uncertain++; continue; }
    checked++;
    if (s === 'warning') warnings++;
    if (wrong.has(i) || BAD.has(s)) bad++;
  }
  return { checked, mistakes, uncertain, warnings, accuracy: checked ? Math.round(((checked - bad) / checked) * 100) : 0 };
}

/**
 * First words of what reciters say around the recitation without it being part of it: آمين, a du'a
 * (اللهم…, ربِّ اغفر…), tasbih (سبحان…), seeking refuge (أعوذ / نعوذ…), istighfar, «صدق الله العظيم», and
 * the responses بلى / لا بشيء…. Compared on the consonant skeleton.
 */
const DUA_OPENERS = ['آمين', 'امين', 'اللهم', 'سبحان', 'سبحانك', 'سبحانه', 'أعوذ', 'نعوذ', 'أستغفر', 'استغفر', 'صدق', 'بلى', 'بشيء', 'الحمدلله'];
const isDuaOpener = (heard: string) => DUA_OPENERS.some((w) => sameWord(w, heard, 0.12));
