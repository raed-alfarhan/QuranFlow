import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { carryOver, dueCards, INTERVALS, REVIEW_CAP, schedule, type HadithCard } from '../../store/hadith';
import type { Hadith } from './data';
import type { AdhkarData } from '../adhkar/data';

const card = (over: Partial<HadithCard> = {}): HadithCard => ({ id: 1, learnedOn: '2026-01-01', step: 0, due: '2026-01-02', reviews: 0, lapses: 0, ...over });

describe('hadith review schedule', () => {
  it('good moves to the next, longer interval', () => {
    const c = schedule(card({ step: 2 }), 'good', '2026-03-01');
    expect(c.step).toBe(3);
    expect(c.due).toBe('2026-03-08'); // 7 days
    expect(c.reviews).toBe(1);
  });
  it('forgot starts again tomorrow and counts a lapse', () => {
    const c = schedule(card({ step: 6 }), 'forgot', '2026-03-01');
    expect(c).toMatchObject({ step: 0, due: '2026-03-02', lapses: 1 });
  });
  it('hard keeps the step with half the interval', () => {
    const c = schedule(card({ step: 5 }), 'hard', '2026-03-01'); // 30 days → 15
    expect(c).toMatchObject({ step: 5, due: '2026-03-16' });
  });
  it('never goes beyond the longest interval', () => {
    const c = schedule(card({ step: INTERVALS.length - 1 }), 'good', '2026-03-01');
    expect(c.step).toBe(INTERVALS.length - 1);
  });
  it('today\'s reviews: most overdue first, capped, not twice a day', () => {
    const cards: Record<number, HadithCard> = {};
    for (let i = 1; i <= 15; i++) cards[i] = card({ id: i, due: `2026-02-${String(i).padStart(2, '0')}` });
    cards[99] = card({ id: 99, due: '2026-01-01', lastReview: '2026-03-01' });
    const due = dueCards(cards, '2026-03-01');
    expect(due).toHaveLength(REVIEW_CAP);
    expect(due[0].id).toBe(1);
    expect(due.some((c) => c.id === 99)).toBe(false);
  });
});

describe('bundled hadith and adhkar data', () => {
  const hadith = JSON.parse(readFileSync('public/hadith/daily.json', 'utf8')) as { count: number; hadiths: Hadith[] };
  const list = hadith.hadiths.filter((h) => h.set !== 'old');
  it('the daily hadiths are the Forty, then the Riyad, each with its narrator and who recorded it', () => {
    expect(list.length).toBe(hadith.count);
    expect(new Set(hadith.hadiths.map((h) => h.id)).size).toBe(hadith.hadiths.length);
    expect(list.slice(0, 42).map((h) => [h.set, h.n])).toEqual(Array.from({ length: 42 }, (_, k) => ['forty', k + 1]));
    expect(list.slice(42).every((h) => h.set === 'riyad')).toBe(true);
    for (const h of list) {
      expect(h.t.split(' ').length, String(h.id)).toBeGreaterThanOrEqual(4);
      expect(h.by, String(h.id)).toMatch(/ع[\u064b-\u0652]*ن/);
      expect(h.s, String(h.id)).toMatch(/رواه|متفق عليه|روى|حديث/);
      // nothing left of the copies' punctuation or half a quotation
      expect(h.t, String(h.id)).not.toMatch(/["“”{}<>[\]]|^[،,.]|[،,]$/);
      if (h.set === 'riyad') expect(h.b || h.m, String(h.id)).toBeTruthy();
    }
  });
  it('the first hadith is whole', () => {
    const bare = list[0].t.replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا');
    expect(bare).toContain('انما الاعمال بالنيات');
    expect(bare).toContain('فمن كانت هجرته الى الله ورسوله فهجرته الى الله ورسوله');
    expect(bare).toContain('ومن كانت هجرته لدنيا يصيبها');
  });
  it('leads to the same hadith in the library', () => {
    const words = (t: string) => t.replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').split(/[^\u0621-\u064a]+/).filter(Boolean);
    for (const [k, file] of [['b', 'bukhari'], ['m', 'muslim']] as const) {
      const book = JSON.parse(readFileSync(`public/books/${file}.json`, 'utf8')) as [string, string, string?][][];
      for (const h of hadith.hadiths) {
        const at = h.at?.[k];
        expect(!!at, String(h.id)).toBe(!!h[k]);
        if (!at) continue;
        const [, text, n] = book[at[0]][at[1]];
        expect(n).toBe(String(h[k]));
        const has = new Set(words(text)), w = words(h.t);
        if (h.set === 'riyad' && !h.at?.[k === 'b' ? 'm' : 'b']) expect(w.filter((x) => has.has(x)).length / w.length, String(h.id)).toBeGreaterThan(0.85);
      }
    }
  });
  it('what was learnt from the first list is carried over; what had been cut is reviewed again whole', () => {
    const same = list.find((h) => h.was?.some((x) => x[1] === 1))!, cut = list.find((h) => h.was?.some((x) => x[1] === 0))!;
    const a = same.was!.find((x) => x[1] === 1)![0], b = cut.was!.find((x) => x[1] === 0)![0];
    const old = hadith.hadiths.find((h) => h.set === 'old')!;
    const s = carryOver({ next: 9, lastNewDay: '2026-02-28', cards: { [a]: card({ id: a, step: 4, due: '2026-04-01' }), [b]: card({ id: b, step: 4, due: '2026-04-01' }), [old.id]: card({ id: old.id, step: 2 }) } }, hadith.hadiths, '2026-03-01');
    expect(s).toMatchObject({ next: 0, v: 2, lastNewDay: '2026-02-28' });
    expect(s.cards[same.id]).toMatchObject({ id: same.id, step: 4, due: '2026-04-01' });
    expect(s.cards[cut.id]).toMatchObject({ id: cut.id, step: 0, due: '2026-03-01' });
    expect(s.cards[old.id]).toMatchObject({ step: 2 });
  });
  it('every dhikr has its words or Quran text, a count and a source', () => {
    const a = JSON.parse(readFileSync('public/adhkar.json', 'utf8')) as AdhkarData;
    const cats = new Set(a.categories.map((c) => c.id));
    expect(cats.has('morning') && cats.has('evening')).toBe(true);
    for (const d of a.items) {
      expect(cats.has(d.cat)).toBe(true);
      expect(Boolean(d.t) !== Boolean(d.q)).toBe(true);
      expect(d.c).toBeGreaterThan(0);
      expect(d.src[0]).toBeTruthy();
      // outside the two Sahihs, its grading is said (an-Nasa'i's Kubra is cited for Quran text alone)
      expect(!!d.g, d.id).toBe(!['bukhari', 'muslim', 'nasai-kubra'].includes(d.src[0]));
    }
    // morning and evening each include Ayat al-Kursi and the three Quls
    for (const cat of ['morning', 'evening']) {
      const qs = a.items.filter((d) => d.cat === cat && d.q).map((d) => d.q![0]);
      expect(qs).toEqual(expect.arrayContaining([2, 112, 113, 114]));
    }
  });
});
