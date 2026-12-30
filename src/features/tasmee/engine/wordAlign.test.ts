import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeWords, letterDiffs, skeleton, skeletonMap, vowelDiff, type HeardWord } from './wordAlign';
import type { PageData } from '../../../quran/types';

/** KFGQPC words of one ayah, without the ayah-number token, exactly as the app uses them. */
function ayahWords(page: number, key: string): string[] {
  const p = JSON.parse(readFileSync(`public/quran/pages/${String(page).padStart(3, '0')}.json`, 'utf8')) as PageData;
  return p.lines.flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => w.k === key && !w.e).map((w) => w.t);
}

const sure = (text: string): HeardWord => ({ text, conf: 0.99 });
const words = (s: string, conf = 0.99): HeardWord[] => s.split(' ').map((t) => ({ text: t, conf }));
const opts = { minConfidence: 0.7, partial: false };
const statuses = (r: ReturnType<typeof analyzeWords>) => r.words.map((w) => w.status);

// What the model actually wrote for Al-Husary's (correct) recitation of 2:255, including its
// three misreadings, with the confidences and runner-ups it reported for them.
const KURSI_HEARD: HeardWord[] = [
  ...words('اللَّهُ لَا إِلَهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ لَهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ مَنْ ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلَّا بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلَا يُحِيطُونَ بِشَيْءٍ مِنْ عِلْمِهِ إِلَّا بِمَا شَاءَ وَسِعَ'),
  { text: 'قُرْسِيُّهُ', conf: 0.6, variants: ['فُرْسِيُّهُ'] },
  ...words('السَّمَاوَاتِ وَالْأَرْضَ وَلَا'),
  { text: 'يَأُولُهُ', conf: 0.05, variants: ['يَأُودُهُ'] },
  { text: 'حِفْرُهُمَا', conf: 0.78, variants: ['حِفْظُهُمَا'] },
  ...words('وَهُوَ الْعَلِيُّ الْعَظِيمُ'),
];

describe('skeleton', () => {
  it('ignores spelling differences between Uthmani and imla\'i', () => {
    expect(skeleton('ٱلصَّلَوٰةَ').length).toBeGreaterThan(0);
    expect(skeleton('ٱلسَّمَٰوَٰتِ')).toBe(skeleton('السَّمَاوَاتِ'));
    expect(skeleton('ٱلرَّحۡمَٰنِ')).toBe(skeleton('الرحمان'));
    expect(skeleton('بِهِۦ')).toBe(skeleton('بهي')); // U+06E6 small yaa
  });
});

describe('word-level recitation check', () => {
  const kursi = ayahWords(42, '2:255').map((text) => ({ text }));

  it('a correct recitation is never marked wrong, even where the model misread', () => {
    const r = analyzeWords(kursi, KURSI_HEARD, opts);
    expect(r.stats.mistakes).toBe(0);
    expect(r.extras).toEqual([]);
    expect(statuses(r).filter((s) => s !== 'correct' && s !== 'uncertain')).toEqual([]);
    expect(r.reached).toBe(kursi.length - 1);
    // the two words the model was unsure of but whose runner-up is the mushaf word are correct
    expect(statuses(r).filter((s) => s === 'uncertain').length).toBeLessThanOrEqual(1);
  });

  it('detects a skipped word', () => {
    const heard = KURSI_HEARD.filter((w) => w.text !== 'وَلَا نَوْمٌ'.split(' ')[1]);
    const r = analyzeWords(kursi, heard, opts);
    expect(r.words[kursi.findIndex((w) => skeleton(w.text) === skeleton('نوم'))].status).toBe('missing');
    expect(r.stats.mistakes).toBe(1);
  });

  it('detects a substituted word when the model is sure, but not when it is unsure', () => {
    const idx = KURSI_HEARD.findIndex((w) => w.text === 'خَلْفَهُمْ');
    const wrong = [...KURSI_HEARD];
    wrong[idx] = sure('أَمَامَهُمْ');
    const r = analyzeWords(kursi, wrong, opts);
    expect(r.stats.mistakes).toBe(1);
    expect(r.words.some((w) => w.status === 'substituted')).toBe(true);

    wrong[idx] = { text: 'أَمَامَهُمْ', conf: 0.3 };
    const r2 = analyzeWords(kursi, wrong, opts);
    expect(r2.stats.mistakes).toBe(0);
    expect(r2.stats.uncertain).toBe(2); // this word, and كُرۡسِيُّهُ which the model read with only 0.6 confidence
  });

  it('detects a changed letter when the model is very sure', () => {
    const idx = KURSI_HEARD.findIndex((w) => w.text === 'يَعْلَمُ');
    const wrong = [...KURSI_HEARD];
    wrong[idx] = sure('يَعْمَلُ'); // letters swapped
    const r = analyzeWords(kursi, wrong, opts);
    expect(r.stats.mistakes).toBe(1);
  });

  it('a correct recitation gives no vowel hints', () => {
    const r = analyzeWords(kursi, KURSI_HEARD, opts);
    expect(statuses(r).filter((s) => s === 'warning')).toEqual([]);
    expect(r.stats.warnings).toBe(0);
  });

  it('a different vowel on the right letters is a yellow warning, not a mistake', () => {
    const idx = KURSI_HEARD.findIndex((w) => w.text === 'يَعْلَمُ');
    const wrong = [...KURSI_HEARD];
    wrong[idx] = sure('يَعْلِمُ'); // ya'lamu → ya'limu
    const r = analyzeWords(kursi, wrong, opts);
    expect(r.stats.mistakes).toBe(0);
    expect(r.stats.warnings).toBe(1);
    const w = r.words.find((x) => x.status === 'warning')!;
    expect(w.errors[0].kind).toBe('haraka');
    // not when the recogniser is only moderately sure
    wrong[idx] = { text: 'يَعْلِمُ', conf: 0.75 };
    expect(analyzeWords(kursi, wrong, opts).stats.warnings).toBe(0);
  });

  it('the case ending (last letter) is never a vowel hint: it depends on pausing', () => {
    expect(vowelDiff({ text: 'ٱلۡعَظِيمُ' }, 'الْعَظِيمْ')).toBeNull();
    expect(vowelDiff({ text: 'ٱلۡعَظِيمُ' }, 'الْعُظِيمُ')).toMatchObject({ kind: 'haraka' });
  });

  it('detects an added word', () => {
    const idx = KURSI_HEARD.findIndex((w) => w.text === 'الْقَيُّومُ');
    const heard = [...KURSI_HEARD.slice(0, idx + 1), sure('الْعَظِيمُ'), ...KURSI_HEARD.slice(idx + 1)];
    const r = analyzeWords(kursi, heard, opts);
    expect(r.extras.length).toBe(1);
    expect(r.stats.mistakes).toBe(1);
  });

  it('stopping part-way leaves the rest pending, not missing', () => {
    const r = analyzeWords(kursi, KURSI_HEARD.slice(0, 8), { ...opts, partial: true });
    expect(r.reached).toBe(7);
    expect(r.words.slice(8).every((w) => w.status === 'pending')).toBe(true);
    expect(r.stats.mistakes).toBe(0);
  });

  it('joins words the two scripts split differently (يَٰٓأَيُّهَا = يا أيها)', () => {
    const exp = ayahWords(4, '2:21').map((text) => ({ text }));
    const heard = words('يَا أَيُّهَا النَّاسُ اعْبُدُوا رَبَّكُمُ الَّذِي خَلَقَكُمْ وَالَّذِينَ مِنْ قَبْلِكُمْ لَعَلَّكُمْ تَتَّقُونَ');
    const r = analyzeWords(exp, heard, opts);
    expect(r.extras).toEqual([]);
    expect(r.stats.mistakes).toBe(0);
    expect(statuses(r).every((s) => s === 'correct')).toBe(true);
  });

  it('recognises short surahs as the model writes them', () => {
    const exp = ayahWords(604, '112:1').map((text) => ({ text }));
    const r = analyzeWords(exp, words('قُلْ هُوَ اللَّهُ أَحَدٌ'), opts);
    expect(statuses(r)).toEqual(['correct', 'correct', 'correct', 'correct']);
    const mulk = ayahWords(562, '67:1').map((text) => ({ text }));
    const r2 = analyzeWords(mulk, words('تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ'), opts);
    expect(r2.stats.mistakes).toBe(0);
    expect(statuses(r2).every((s) => s === 'correct')).toBe(true);
  });
});

describe('letter-level check', () => {
  const kursiWords = ayahWords(42, '2:255');
  const word = (text: string) => ({ text });
  /** a heard word whose letters have the given confidence, except `low` (character index → confidence) */
  const heard = (text: string, all: number, low: Record<number, number> = {}): HeardWord => {
    const pc = [...text].map((_, i) => low[i] ?? all);
    return { text, conf: Math.min(...pc), pc };
  };

  it('skeletonMap gives the same letters as skeleton, for Uthmani and imla\'i spelling', () => {
    for (const w of [...kursiWords, 'يَعْلَمُ', 'الْقَيُّومُ', 'السَّمَاوَاتِ', 'شَيْءٍ']) expect(skeletonMap(w).sk).toBe(skeleton(w));
  });

  it('marks every changed letter, not only the first', () => {
    const d = letterDiffs(word('يَعْلَمُ'), heard('يَعْمَلُ', 0.99));
    expect(d.map((x) => [x.expected, x.heard])).toEqual([['ل', 'م'], ['م', 'ل']]);
  });

  it('a spelling-only difference is not a letter difference', () => {
    expect(letterDiffs(word('ٱلسَّمَٰوَٰتِ'), heard('السَّمَاوَاتِ', 0.99))).toEqual([]);
  });

  it('a changed letter is judged on the confidence of that letter, not of the whole word', () => {
    const exp = [{ text: 'يَعۡلَمُ' }];
    // the model was unsure of another letter of the word, but sure of the changed one (ق for ك…)
    const sureLetter = analyzeWords([{ text: 'كَتَبَ' }], [heard('قَتَبَ', 0.97, { 4: 0.4 })], opts);
    expect(sureLetter.words[0].status).toBe('error');
    // …and the reverse: the changed letter itself was the unsure one
    const unsureLetter = analyzeWords([{ text: 'كَتَبَ' }], [heard('قَتَبَ', 0.99, { 0: 0.6 })], opts);
    expect(unsureLetter.words[0].status).toBe('uncertain');
    expect(analyzeWords(exp, [heard('يَعْلَمُ', 0.99)], opts).words[0].status).toBe('correct');
  });

  it('the original ḍād, which the model writes as another letter, is right', () => {
    const one = (exp: string, h: string) => analyzeWords([{ text: exp }], [heard(h, 0.99)], opts).words[0].status;
    expect(one('ٱلۡأَرۡضِ', 'الْأَرْظِ')).toBe('correct');
    expect(one('ٱلۡأَرۡضِ', 'الْأَرْدِ')).toBe('correct');
    expect(one('ٱلۡمَغۡضُوبِ', 'الْمَغْظُوبِ')).toBe('correct');
    expect(one('ٱلضَّآلِّينَ', 'الظَّالِّينَ')).toBe('correct');
    expect(one('فَضۡلٗا', 'فَذْلًا')).toBe('correct');
    // only for ض, and only for the letters it is heard as
    expect(one('ٱلۡأَرۡضِ', 'الْأَرْكِ')).toBe('error');
    expect(one('عَظِيمٌ', 'عَكِيمٌ')).toBe('error');
  });

  it('a letter close in sound (ع/غ, ح/خ) is a mistake only when the model is all but certain', () => {
    const at60 = { minConfidence: 0.6, partial: false };
    // وَعَلَىٰ heard as وَغَلَى, غِشَٰوَةٌ as عِشَاوَةٌ, خَتَمَ as حَتَمَ: at 90 % the model may simply have misheard
    expect(analyzeWords([{ text: 'وَعَلَىٰٓ' }], [heard('وَغَلَى', 0.99, { 2: 0.9 })], at60).words[0].status).toBe('uncertain');
    expect(analyzeWords([{ text: 'غِشَٰوَةٞۖ' }], [heard('عِشَاوَةٌ', 0.99, { 0: 0.9 })], at60).words[0].status).toBe('uncertain');
    expect(analyzeWords([{ text: 'خَتَمَ' }], [heard('حَتَمَ', 0.99, { 0: 0.92 })], at60).words[0].status).toBe('uncertain');
    // all but certain: a mistake
    expect(analyzeWords([{ text: 'خَتَمَ' }], [heard('حَتَمَ', 0.99)], at60).words[0].status).toBe('error');
    // a short word (عَن / غَن) is judged the same way, not as a different word
    expect(analyzeWords([{ text: 'عَن' }], [heard('غَن', 0.99, { 0: 0.9 })], at60).words[0].status).toBe('uncertain');
    // a letter not close in sound keeps the usual threshold (75 % at 60 %)
    expect(analyzeWords([{ text: 'خَتَمَ' }], [heard('خَتَلَ', 0.99, { 4: 0.9 })], at60).words[0].status).toBe('error');
  });
});
