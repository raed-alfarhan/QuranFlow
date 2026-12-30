import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { StrictChecker } from './strict';
import type { HeardWord } from './wordAlign';
import type { PageData } from '../../../quran/types';

/** Al-Fatiha 1:1–1:4 exactly as the app uses it: 4 + 4 + 2 + 3 words. */
const page = JSON.parse(readFileSync('public/quran/pages/001.json', 'utf8')) as PageData;
const fatiha = page.lines.flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => !w.e && ['1:1', '1:2', '1:3', '1:4'].includes(w.k));
const expected = fatiha.map((w) => ({ text: w.t }));
const ayahOf = fatiha.map((w) => Number(w.k.split(':')[1]));

const words = (s: string, conf = 0.99): HeardWord[] => s.split(' ').map((t) => ({ text: t, conf }));
const AYAH1 = 'بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ';
const AYAH2 = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ';
const AYAH3 = 'الرَّحْمَنِ الرَّحِيمِ';
const AYAH4 = 'مَالِكِ يَوْمِ الدِّينِ';
const make = () => new StrictChecker(expected, ayahOf, { minConfidence: 0.7 });
const st = (c: StrictChecker) => c.view().result.words.map((w) => w.status);

describe('strict live check', () => {
  it('a correct recitation goes straight through and completes', () => {
    const c = make();
    expect(c.update(words(`${AYAH1} ${AYAH2} ${AYAH3} ${AYAH4}`), false)).toBe(false);
    const v = c.view();
    expect(v.complete).toBe(true);
    expect(v.mistakes).toBe(0);
    expect(st(c).every((s) => s === 'correct')).toBe(true);
  });

  it('a lead-in (isti\'adha) before the first word is not a mistake', () => {
    const c = make();
    expect(c.update(words(`أَعُوذُ بِاللَّهِ مِنَ الشَّيْطَانِ الرَّجِيمِ ${AYAH1}`), false)).toBe(false);
    expect(c.view().result.reached).toBe(3);
  });

  it('stops at a wrong word: earlier words kept, the ayah must be recited again', () => {
    const c = make();
    expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ الرَّحْمَنِ`), true)).toBe(true);
    const v = c.view();
    expect(v.correcting).toEqual({ from: 4, to: 7, at: 7 });
    expect(st(c).slice(0, 7).every((s) => s === 'correct')).toBe(true);
    expect(st(c)[7]).toBe('substituted');
    expect(st(c).slice(8).every((s) => s === 'pending')).toBe(true);
  });

  it('a wrong last word still being recited is not a mistake yet', () => {
    const c = make();
    expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ`), true)).toBe(false);
    expect(st(c)[7]).not.toBe('substituted');
    // the phrase ends: now it is confirmed
    expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ`), false)).toBe(true);
  });

  it('ignores the reciter going on after a mistake, and accepts a repetition of the ayah', () => {
    const c = make();
    c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ ${AYAH3}`), false);
    // new attempt: they carried on with the next ayahs instead of repeating
    expect(c.update(words(`${AYAH3} ${AYAH4}`), false)).toBe(false);
    expect(c.view().result.reached).toBe(7);
    expect(c.view().correcting).not.toBeNull();
    // new attempt: the ayah again, correctly, then onwards
    expect(c.update(words(`${AYAH2} ${AYAH3}`), false)).toBe(false);
    const v = c.view();
    expect(v.correcting).toBeNull();
    expect(v.fixed).toEqual([7]);
    expect(v.result.reached).toBe(9);
    expect(c.update(words(`${AYAH2} ${AYAH3} ${AYAH4}`), false)).toBe(false);
    expect(c.view().complete).toBe(true);
    // the session record keeps the mistake
    const f = c.final();
    expect(f.words[7].status).toBe('substituted');
    expect(f.stats.mistakes).toBe(1);
  });

  it('accepts a restart from the mistaken word itself', () => {
    const c = make();
    c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ ${AYAH3}`), false);
    expect(c.update(words(`رَبِّ الْعَالَمِينَ ${AYAH3}`), false)).toBe(false);
    expect(c.view().correcting).toBeNull();
    expect(c.view().result.reached).toBe(9);
  });

  it('a skipped word is a mistake', () => {
    const c = make();
    expect(c.update(words(`بِسْمِ اللَّهِ الرَّحِيمِ الْحَمْدُ`), true)).toBe(true);
    expect(c.view().correcting?.at).toBe(2);
    expect(st(c)[2]).toBe('missing');
  });

  it('a mistake in the repetition stops again', () => {
    const c = make();
    c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ`), false);
    expect(c.update(words(`الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ`), false)).toBe(true);
    expect(c.view().mistakes).toBe(2);
    expect(c.view().correcting?.at).toBe(7);
  });

  it('an unsure reading never stops the reciter', () => {
    const c = make();
    expect(c.update([...words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ`), { text: 'النَّاسِ', conf: 0.3 }, ...words(AYAH3)], false)).toBe(false);
    expect(c.view().result.reached).toBe(9);
  });

  it('repeating the last words is not an added word', () => {
    const c = make();
    expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ رَبِّ الْعَالَمِينَ ${AYAH3}`), false)).toBe(false);
    expect(c.view().result.reached).toBe(9);
  });

  describe('added words', () => {
    it('what is said between ayahs is not a mistake (آمين, a du\'a, صدق الله العظيم)', () => {
      const c = make();
      expect(c.update(words(`${AYAH1} ${AYAH2} اللَّهُمَّ ارْحَمْنَا ${AYAH3} آمِينَ ${AYAH4} صَدَقَ اللَّهُ الْعَظِيمُ`), false)).toBe(false);
      expect(c.view().complete).toBe(true);
      expect(c.view().result.extras).toEqual([]);
    });

    it('a word added inside an ayah is a mistake', () => {
      const c = make();
      expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ الْكَرِيمِ رَبِّ الْعَالَمِينَ`), false)).toBe(true);
      expect(c.view().correcting).toEqual({ from: 4, to: 7, at: 6 });
      expect(c.final().extras[0].heard).toBe('الْكَرِيمِ');
    });

    it('a du\'a or tasbih inside an ayah is not a mistake', () => {
      const c = make();
      expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ سُبْحَانَهُ وَتَعَالَى رَبِّ الْعَالَمِينَ ${AYAH3}`), false)).toBe(false);
      expect(c.view().result.reached).toBe(9);
    });

    it('a quiet word (another voice, under the breath) is not a mistake', () => {
      const c = make();
      const heard = [...words(`${AYAH1} الْحَمْدُ لِلَّهِ`), { text: 'الْكَرِيمِ', conf: 0.99, quiet: true }, ...words(`رَبِّ الْعَالَمِينَ ${AYAH3}`)];
      expect(c.update(heard, false)).toBe(false);
      expect(c.view().result.reached).toBe(9);
    });
  });
});

describe('tolerant check: the ayah as a whole', () => {
  const tol = () => new StrictChecker(expected, ayahOf, { minConfidence: 0.7, tolerant: true });

  it('one unclear word does not stop the reciter, and is only marked', () => {
    for (const ayah of ['الْحَمْدُ لِلَّهِ رَبِّ النَّاسِ', 'الْحَمْدُ رَبِّ الْعَالَمِينَ', 'الْحَمْدُ لِلَّهِ رَكِّ الْعَالَمِينَ', 'الْحَمْدُ لِلَّهِ الْكَرِيمِ رَبِّ الْعَالَمِينَ']) {
      const c = tol();
      expect(c.update(words(`${AYAH1} ${ayah} ${AYAH3} ${AYAH4}`), false)).toBe(false);
      const v = c.view();
      expect(v.complete).toBe(true);
      expect(v.result.extras).toEqual([]);
      expect(st(c).filter((s) => s !== 'correct' && s !== 'uncertain')).toEqual([]);
      expect(c.final().stats).toMatchObject({ mistakes: 0, accuracy: 100 });
    }
  });

  it('letters misheard in several words do not stop the reciter', () => {
    const c = tol();
    expect(c.update(words(`بِسْمِ اللَّهِ الرَّحْمَكِ الرَّكِيمِ ${AYAH2}`), false)).toBe(false);
    expect(st(c).slice(0, 4)).toEqual(['correct', 'correct', 'uncertain', 'uncertain']);
  });

  it('a wrong word between two right ones, most of its letters right, is let pass even in a very short ayah', () => {
    const short = (heard: string) => new StrictChecker(['قَالَ', 'يَعۡلَمُونَ', 'رَبِّ', 'قَدۡ', 'جَآءَ', 'ٱلۡحَقُّ'].map((text) => ({ text })), [1, 2, 3, 4, 4, 4], { minConfidence: 0.7, tolerant: true }).update(words(heard), false);
    expect(short('قَالَ يَتَكَلَّمُونَ رَبِّ')).toBe(false); // ي ل م و ن
    expect(short('قَالَ تَشْكُرُونَ رَبِّ')).toBe(true); // another word
    expect(short('قَالَ يَتَكَلَّمُونَ كَتَبَ جَاءَ الْحَقُّ')).toBe(true); // not between right words
  });

  it('two wrong words together stop, at the first of them', () => {
    const c = tol();
    expect(c.update(words(`${AYAH1} الْحَمْدُ لِلَّهِ مَلِكِ النَّاسِ ${AYAH3}`), false)).toBe(true);
    expect(c.view().correcting).toEqual({ from: 4, to: 7, at: 6 });
    // the ayah again, roughly right: accepted
    expect(c.update(words(`الْحَمْدُ لِلَّهِ رَبِّ الْعَالَكِينَ ${AYAH3}`), false)).toBe(false);
    expect(c.view().correcting).toBeNull();
    expect(c.view().result.reached).toBe(9);
  });

  it('a skipped ayah, and skipped words, stop', () => {
    const c = tol();
    expect(c.update(words(`${AYAH1} ${AYAH2} ${AYAH4}`), false)).toBe(true);
    expect(c.view().correcting?.at).toBe(8);
    const d = tol();
    expect(d.update(words(`بِسْمِ الرَّحِيمِ ${AYAH2}`), false)).toBe(true);
    expect(d.view().correcting?.at).toBe(1);
  });

  it('two separate wrong words are too many for a short ayah', () => {
    const c = tol();
    expect(c.update(words(`${AYAH1} الشُّكْرُ لِلَّهِ مَلِكِ الْعَالَمِينَ ${AYAH3}`), false)).toBe(true);
    expect(c.view().correcting?.at).toBe(6);
  });

  it('while the phrase is still being recited, its last words are not judged', () => {
    const c = tol();
    const heard = words(`${AYAH1} الْحَمْدُ لِلَّهِ كِتَابِ النَّاسِ`);
    expect(c.update(heard, true)).toBe(false);
    expect(st(c).some((s) => s === 'substituted' || s === 'missing')).toBe(false);
    expect(c.update(heard, false)).toBe(true);
  });
});

describe('a long recitation', () => {
  const pages = [2, 3, 4, 5, 6, 7].flatMap((p) => (JSON.parse(readFileSync(`public/quran/pages/00${p}.json`, 'utf8')) as PageData).lines).flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => !w.e);
  const heard = pages.map((w) => ({ text: w.t, conf: 0.99 }));

  it('keeps every earlier word, and still finds a skipped ayah far in', () => {
    const c = new StrictChecker(pages.map((w) => ({ text: w.t })), pages.map((w) => w.k), { minConfidence: 0.7, tolerant: true });
    const at = pages.findIndex((w) => w.k === '2:26');
    const to = pages.findIndex((w) => w.k === '2:27');
    const said = [...heard.slice(0, at), ...heard.slice(to)];
    let n = 0;
    while (n < at) { n = Math.min(at, n + 3); expect(c.update(said.slice(0, n), true)).toBe(false); }
    expect(st(c).slice(0, at - 1).every((s) => s === 'correct')).toBe(true);
    let stopped = false;
    while (!stopped && n < at + 60) { n += 3; stopped = c.update(said.slice(0, n), false); }
    expect(stopped).toBe(true);
    expect(c.view().correcting).toMatchObject({ from: at, to: to - 1 });
  });

  it('a reading costs the same however long the recitation is', () => {
    const c = new StrictChecker(pages.map((w) => ({ text: w.t })), pages.map((w) => w.k), { minConfidence: 0.7, tolerant: true });
    for (let n = 3; n < heard.length; n += 3) c.update(heard.slice(0, n), true);
    // what is still compared: the unsettled end, not the whole recitation
    expect(c.unsettled).toBeLessThan(150);
    expect(heard.length).toBeGreaterThan(500);
  });
});
