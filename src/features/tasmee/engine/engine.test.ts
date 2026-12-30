import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildRangeModel, phonemizeWord, splitGraphemes } from './phonemize';
import { analyze, type HeardPhoneme } from './align';
import type { PageData } from '../../../quran/types';

const ctx = { surah: 1, ayah: 1, wordIndex: 1, isFirst: false, pauseAfter: false };
const phs = (t: string, c: Partial<typeof ctx> = {}) => phonemizeWord(t, { ...ctx, ...c }).phonemes.map((p) => p.ph + (p.optional ? '?' : '')).join(' ');

describe('phonemizer (KFGQPC Hafs encoding)', () => {
  it('bismi / Allah / ar-Rahman', () => {
    expect(phs('بِسۡمِ')).toBe('ب i س م i');
    expect(phs('ٱللَّهِ')).toBe('ل ل a ه i');
    expect(phs('ٱلرَّحۡمَٰنِ')).toBe('ر ر a ح م aa ن i');
  });
  it('alef wasla is pronounced only when starting', () => {
    expect(phs('ٱلۡحَمۡدُ', { isFirst: true, wordIndex: 0 })).toBe('ء? a? ل ح a م د u');
    expect(phs('ٱلۡحَمۡدُ')).toBe('ل ح a م د u');
    expect(phs('ٱهۡدِنَا', { isFirst: true, wordIndex: 0 })).toBe('ء? i? ه د i ن aa');
  });
  it('madd letters, silent alef, maddah', () => {
    expect(phs('إِيَّاكَ')).toBe('ء i ي ي aa ك a');
    expect(phs('نَسۡتَعِينُ')).toBe('ن a س ت a ع ii ن u');
    expect(phs('كَفَرُواْ')).toBe('ك a ف a ر uu');
    expect(phs('أُوْلَٰٓئِكَ')).toBe('ء u ل aa ء i ك a');
    expect(phs('ٱلضَّآلِّينَ')).toBe('ض ض aa ل ل ii ن a');
  });
  it('dagger alef on a carrier and silah', () => {
    expect(phs('ٱلصَّلَوٰةَ')).toBe('ص ص a ل aa ت a');
    expect(phs('بِهِۦ')).toBe('ب i ه ii');
  });
  it('pause forms are optional at the end of an ayah', () => {
    expect(phs('ٱلرَّحِيمِ', { pauseAfter: true })).toBe('ر ر a ح ii م i?');
    const m = phonemizeWord('رَغَدٗا', { ...ctx, pauseAfter: true });
    const tanweenVowel = m.phonemes.find((p) => p.role === 'tanween' && p.kind === 'V')!;
    expect(tanweenVowel.alts).toContain('aa');
  });
  it('tanween, hidden tanween and iqlab', () => {
    expect(phs('سَوَآءٌ')).toBe('س a و aa ء u ن');
    expect(phs('هُدٗى')).toBe('ه u د a ن?');
    expect(phs('أَلِيمُۢ')).toBe('ء a ل ii م u م?');
    expect(phs('مِنۢ')).toBe('م i م?');
  });
  it('assimilated letters before shadda are dropped', () => {
    const model = buildRangeModel(2, [{ ayah: 5, tokens: ['مِّن', 'رَّبِّهِمۡۖ'] }]);
    expect(model.words[0].phonemes.map((p) => p.ph).join(' ')).toBe('م م i');
  });
  it('disjoined letters are spelled out', () => {
    expect(phs('الٓمٓ', { surah: 2, ayah: 1, wordIndex: 0 })).toBe('ء a ل i ف ل aa م م ii م');
    expect(phs('حمٓ', { surah: 40, ayah: 1, wordIndex: 0 })).toBe('ح aa م ii م');
  });
  it('section and sajdah signs are silent', () => {
    expect(phonemizeWord('۞', ctx).silent).toBe(true);
    expect(splitGraphemes('يَسۡجُدُونَۤ۩').map((g) => g.base).join('')).toBe('يسجدون');
  });
  it('phonemises every word of the mushaf without throwing, all words non-empty', () => {
    let words = 0, empty = 0;
    for (let p = 1; p <= 604; p++) {
      const page = JSON.parse(readFileSync(`public/quran/pages/${String(p).padStart(3, '0')}.json`, 'utf8')) as PageData;
      const byAyah = new Map<string, string[]>();
      for (const l of page.lines) if (l.type === 'ayah') for (const w of l.words) if (!w.e) byAyah.set(w.k, [...(byAyah.get(w.k) ?? []), w.t]);
      for (const [k, tokens] of byAyah) {
        const [s, a] = k.split(':').map(Number);
        const m = buildRangeModel(s, [{ ayah: a, tokens }]);
        for (const w of m.words) {
          words++;
          if (!w.silent && w.phonemes.filter((x) => !x.optional).length === 0) empty++;
        }
      }
    }
    expect(words).toBeGreaterThan(77000);
    expect(empty).toBe(0);
  });
});

const fatiha2 = buildRangeModel(1, [{ ayah: 2, tokens: ['ٱلۡحَمۡدُ', 'لِلَّهِ', 'رَبِّ', 'ٱلۡعَٰلَمِينَ'] }]);
const expectedSeq = (m = fatiha2) => m.words.flatMap((w) => w.phonemes.filter((p) => !p.optional).map((p) => p.ph));
const hear = (phs: string[], conf = 0.95): HeardPhoneme[] => phs.map((ph, i) => ({ ph, conf, startMs: i * 80 }));

describe('alignment & error classification', () => {
  it('perfect recitation → all correct, 100%', () => {
    const r = analyze(fatiha2, hear(expectedSeq()), { minConfidence: 0.7, partial: false });
    expect(r.words.map((w) => w.status)).toEqual(['correct', 'correct', 'correct', 'correct']);
    expect(r.stats.accuracy).toBe(100);
  });
  it('wrong haraka is located on the right letter, and is a (yellow) warning, not a mistake', () => {
    const seq = expectedSeq();
    seq[seq.indexOf('u')] = 'a'; // al-hamda instead of al-hamdu
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: false });
    expect(r.words[0].status).toBe('warning');
    expect(r.stats.mistakes).toBe(0);
    expect(r.stats.warnings).toBe(1);
    expect(r.stats.accuracy).toBe(100);
    expect(r.words[0].errors[0]).toMatchObject({ kind: 'haraka', expected: 'u', heard: 'a', uncertain: false });
    expect(fatiha2.words[0].graphemes[r.words[0].errors[0].g].base).toBe('د');
  });
  it('wrong letter', () => {
    const seq = expectedSeq();
    seq[seq.indexOf('ح')] = 'ه'; // ha instead of Ha
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: false });
    expect(r.words[0].errors[0]).toMatchObject({ kind: 'letter', expected: 'ح', heard: 'ه' });
    expect(r.words[0].status).toBe('error');
    expect(r.stats.mistakes).toBe(1);
  });
  it('low confidence never produces a mistake', () => {
    const seq = expectedSeq();
    seq[seq.indexOf('ح')] = 'ه';
    const heard = hear(seq);
    heard[seq.indexOf('ه')].conf = 0.3;
    const r = analyze(fatiha2, heard, { minConfidence: 0.7, partial: false });
    expect(r.words[0].status).toBe('uncertain');
    expect(r.stats.mistakes).toBe(0);
  });
  it('vowel on a sakin letter → sukun error', () => {
    const seq = expectedSeq();
    const i = seq.indexOf('م'); // al-ḥam-du: م has sukun
    seq.splice(i + 1, 0, 'a');
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: false });
    expect(r.words[0].errors.some((e) => e.kind === 'sukun')).toBe(true);
  });
  it('missing shadda', () => {
    const seq = expectedSeq();
    const i = seq.indexOf('ب'); // rabbi → rabi
    seq.splice(i, 1);
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: false });
    expect(r.words[2].errors.some((e) => e.kind === 'shadda')).toBe(true);
  });
  it('skipped word → missing', () => {
    const lillah = fatiha2.words[1].phonemes.filter((p) => !p.optional).length;
    const seq = expectedSeq();
    const start = fatiha2.words[0].phonemes.filter((p) => !p.optional).length;
    seq.splice(start, lillah);
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: false });
    expect(r.words[1].status).toBe('missing');
    expect(r.words[2].status).toBe('correct');
  });
  it('partial recitation leaves the rest pending', () => {
    const seq = expectedSeq().slice(0, 9);
    const r = analyze(fatiha2, hear(seq), { minConfidence: 0.7, partial: true });
    expect(r.words[0].status).toBe('correct');
    expect(r.words[3].status).toBe('pending');
  });
  it('added word between words', () => {
    const seq = expectedSeq();
    const start = fatiha2.words[0].phonemes.filter((p) => !p.optional).length;
    const extra: HeardPhoneme[] = hear(['ك', 'a', 'ل', 'aa', 'م']).map((h, i) => ({ ...h, wordStart: i === 0 }));
    const heard = [...hear(seq.slice(0, start)), ...extra, ...hear(seq.slice(start))];
    const r = analyze(fatiha2, heard, { minConfidence: 0.7, partial: false });
    expect(r.extras).toHaveLength(1);
    expect(r.extras[0].after).toBe(0);
  });
});
