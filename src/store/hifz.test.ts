import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadMeta, ordinal, pageOf } from '../quran/data';
import { activity, advance, daysLeft, doneCount, doneToday, dueReviews, finishDay, makePlan, nextPortion, ordinalsToRanges, REVIEW_CAP, reviewed, taskOf, todaysTasks, type HifzPlan } from './hifz';

const DAY = '2026-03-01', NEXT = '2026-03-02';

beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string) => new Response(readFileSync('public/' + String(url).replace(/^\//, ''))));
  await loadMeta();
});

const juz30 = (over = {}) => makePlan({ kind: 'memorise', name: '30', scope: { type: 'juz', juz: 30 }, unit: 'ayahs', daily: 5, ...over });

/** Every portion of a plan, in order. */
function portions(plan: HifzPlan) {
  const out: { from: number; to: number }[] = [];
  let p = plan;
  for (let i = 0; i < 7000; i++) {
    const n = nextPortion(p);
    if (!n) return out;
    out.push(n);
    p = advance({ ...p, doneDays: [] }, 'good', DAY);
  }
  throw new Error('never ends');
}

describe('memorisation plans', () => {
  it('go through every ayah of the scope once, forwards or surah by surah from the end', () => {
    for (const plan of [juz30(), juz30({ backwards: true }), juz30({ daily: 3, backwards: true }), juz30({ unit: 'pages', daily: 1 }), juz30({ unit: 'pages', daily: 2, backwards: true })]) {
      const seen = portions(plan).flatMap((p) => Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i));
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.length).toBe(plan.end - plan.start + 1);
      expect([Math.min(...seen), Math.max(...seen)]).toEqual([plan.start, plan.end]);
      expect(daysLeft(plan)).toBe(portions(plan).length);
    }
  });

  it('begin with an-Nas when they go backwards, a short surah whole', () => {
    const all = portions(juz30({ backwards: true }));
    expect(ordinalsToRanges(all[0].from, all[0].to)).toEqual([{ surah: 114, from: 1, to: 6 }]);
    expect(ordinalsToRanges(all[1].from, all[1].to)).toEqual([{ surah: 113, from: 1, to: 5 }]);
    // never two surahs in a portion
    expect(all.every((p) => ordinalsToRanges(p.from, p.to).length === 1)).toBe(true);
  });

  it('do not leave an ayah or two of a surah for another day', () => {
    // al-Mulk has 30 ayahs, al-Kahf 110: 7 a day would leave 2 and 5
    const mulk = portions(makePlan({ kind: 'memorise', name: '', scope: { type: 'surah', surah: 67 }, unit: 'ayahs', daily: 7 }));
    expect(mulk.map((p) => p.to - p.from + 1)).toEqual([7, 7, 7, 9]);
  });

  it('count what is memorised in either direction', () => {
    let p = juz30({ backwards: true });
    expect(doneCount(p)).toBe(0);
    p = advance(p, 'good', DAY);
    expect(doneCount(p)).toBe(6);
    p = advance(p, 'good', NEXT);
    expect(doneCount(p)).toBe(11);
  });

  it('bring a portion back after 1, 3, 7 … days, and sooner when it was hard or forgotten', () => {
    let p = advance(juz30(), 'good', DAY);
    const at = p.portions[0].from;
    expect(p.portions[0].due).toBe(NEXT);
    p = reviewed(p, at, 'good', NEXT);
    expect(p.portions[0]).toMatchObject({ step: 1, due: '2026-03-05' });
    p = reviewed(p, at, 'hard', '2026-03-05');
    expect(p.portions[0]).toMatchObject({ step: 1, due: '2026-03-07' });
    p = reviewed(p, at, 'forgot', '2026-03-07');
    expect(p.portions[0]).toMatchObject({ step: 0, due: '2026-03-08' });
  });

  it('do not pile up after days away: some reviews, the most overdue first, and one new portion', () => {
    const p = { ...juz30(), portions: Array.from({ length: 12 }, (_, i) => ({ from: 6000 + i * 5, to: 6004 + i * 5, learnedOn: '2026-01-01', step: 0, due: `2026-02-${String(20 - i).padStart(2, '0')}` })) };
    const due = dueReviews(p, DAY);
    expect(due).toHaveLength(REVIEW_CAP);
    expect(due[0].due).toBe('2026-02-09');
    expect(todaysTasks([p], DAY).map((t) => t.type)).toEqual([...Array(REVIEW_CAP).fill('review'), 'new']);
    // the ones done count towards the day's reviews: no others take their place
    const q = reviewed(p, due[0].from, 'good', DAY);
    expect(dueReviews(q, DAY)).toHaveLength(REVIEW_CAP - 1);
    expect(doneToday([q], DAY)).toBe(1);
  });

  it('kept from earlier versions go on as they were', () => {
    // (a plan as the app saved it before there were kinds)
    const [start, end] = [ordinal(78, 1), 6236];
    const old: HifzPlan = { id: 'x', name: 'جزء', created: 1, scope: { type: 'juz', juz: 30 }, unit: 'ayahs', daily: 5, review: true, start, end, cursor: start + 10, portions: [{ from: start, to: start + 4, learnedOn: '2026-02-01', step: 1, due: '2026-02-05' }], doneDays: ['2026-02-01', DAY] };
    expect(todaysTasks([old], DAY).map((t) => t.type)).toEqual(['review']);
    expect(todaysTasks([old], NEXT).map((t) => t.type)).toEqual(['review', 'new']);
    expect(doneCount(old)).toBe(10);
    expect(doneToday([old], DAY)).toBe(1);
    expect(activity([old]).has('2026-02-01')).toBe(true);
  });
});

describe('review and reading plans', () => {
  it('a review plan goes round again, and what was weak comes back by itself until it is firm', () => {
    let p = makePlan({ kind: 'review', name: '', scope: { type: 'juz', juz: 29, to: 30 }, unit: 'pages', daily: 20 });
    const first = nextPortion(p)!;
    p = advance(p, 'forgot', DAY);
    expect(p.portions).toMatchObject([{ from: first.from, step: 0, due: NEXT }]);
    expect(todaysTasks([p], NEXT).map((t) => t.type)).toEqual(['review', 'round']);
    p = reviewed(p, first.from, 'good', NEXT);
    p = reviewed(p, first.from, 'good', '2026-03-05');
    expect(p.portions).toHaveLength(1);
    p = reviewed(p, first.from, 'good', '2026-03-12');
    expect(p.portions).toHaveLength(0);
    expect(doneToday([p], '2026-03-12')).toBe(1); // it has left the list, but it was done
    for (let i = 0; i < 4 && !p.rounds; i++) p = advance(p, 'good', DAY);
    expect(p.rounds).toBe(1);
    expect(p.cursor).toBe(p.start);
  });

  it('a khatma of 20 pages a day is read in 31 days, page after page', () => {
    const p = makePlan({ kind: 'khatma', name: '', scope: { type: 'quran' }, unit: 'pages', daily: 20 });
    expect(daysLeft(p)).toBe(31);
    expect(finishDay(p, DAY)).toBe('2026-03-31');
    const a = nextPortion(p)!;
    const last = ordinalsToRanges(a.from, a.to).at(-1)!;
    expect(pageOf(last.surah, last.to)).toBe(20);
  });

  it('a paused plan asks for nothing', () => {
    expect(todaysTasks([{ ...juz30(), paused: true }], DAY)).toEqual([]);
  });

  it('knows which task a recitation was', () => {
    const p = juz30();
    expect(taskOf(p, p.start + 1)).toMatchObject({ type: 'new', from: p.start });
    expect(taskOf(p, p.start + 50)).toBeNull();
  });
});
