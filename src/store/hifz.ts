import { create } from 'zustand';
import { db } from '../services/db';
import { chapter, fromOrdinal, getMeta, ordinal, pageOf } from '../quran/data';
import { dayKey } from './tasmee';
import type { AyahRange } from '../quran/types';

/**
 * Plans, of three kinds:
 *  - memorise: a small new portion a day; each portion comes back for review after 1, 3, 7, 14, 30
 *    and 60 days (then every 60);
 *  - review:   what is already memorised, a few pages a day, round after round; a portion that was
 *    weak also comes back by itself the next days until it is firm;
 *  - khatma:   reading, a number of pages a day.
 *
 * A plan is a place reached, not a calendar: a day missed does not pile up, the plan goes on from where
 * it stopped. At most REVIEW_CAP reviews a day come from one plan, the most overdue first.
 */
const INTERVALS = [1, 3, 7, 14, 30, 60];
export const REVIEW_CAP = 5;
/** in a review plan, a weak portion is firm again after so many good reviews */
const FIRM_STEP = 2;
const LAST = 6236;

export type PlanKind = 'memorise' | 'review' | 'khatma';
export type Grade = 'good' | 'hard' | 'forgot';

export interface Portion {
  /** inclusive ayah ordinals (1..6236) */
  from: number;
  to: number;
  learnedOn: string;
  step: number; // index into INTERVALS
  due: string; // YYYY-MM-DD
  /** the day of the last review */
  last?: string;
}

export type PlanScope = { type: 'surah'; surah: number } | { type: 'juz'; juz: number; to?: number } | { type: 'quran' };

export interface HifzPlan {
  id: string;
  name: string;
  created: number;
  /** absent in the plans of earlier versions: memorise */
  kind?: PlanKind;
  scope: PlanScope;
  unit: 'ayahs' | 'pages';
  daily: number;
  review: boolean;
  /** surah by surah from the end of the scope (an-Nas first), each from its first ayah */
  backwards?: boolean;
  paused?: boolean;
  /** inclusive ordinal bounds of the scope */
  start: number;
  end: number;
  /** next ayah ordinal; end + 1 once all is memorised */
  cursor: number;
  /** rounds completed (review, khatma) */
  rounds?: number;
  portions: Portion[];
  /** days on which the day's portion was completed */
  doneDays: string[];
  /** days on which anything of the plan was done */
  activeDays?: string[];
  /** how many tasks were done on the last of them */
  tally?: { day: string; n: number };
}

export const kindOf = (p: Pick<HifzPlan, 'kind'>): PlanKind => p.kind ?? 'memorise';

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}

export function scopeBounds(scope: PlanScope): [number, number] {
  if (scope.type === 'quran') return [1, LAST];
  if (scope.type === 'surah') return [ordinal(scope.surah, 1), ordinal(scope.surah, chapter(scope.surah).verses)];
  const meta = getMeta();
  const first = meta.juz[scope.juz - 1].first.split(':').map(Number);
  const next = meta.juz[Math.max(scope.juz, scope.to ?? 0)]?.first.split(':').map(Number);
  return [ordinal(first[0], first[1]), next ? ordinal(next[0], next[1]) - 1 : LAST];
}

/** Split an ordinal span into ranges that never cross a surah boundary. */
export function ordinalsToRanges(from: number, to: number): AyahRange[] {
  const out: AyahRange[] = [];
  let cur = from;
  while (cur <= to) {
    const { surah, ayah } = fromOrdinal(cur);
    const last = Math.min(to, ordinal(surah, chapter(surah).verses));
    out.push({ surah, from: ayah, to: fromOrdinal(last).ayah });
    cur = last + 1;
  }
  return out;
}

const page = (ord: number) => { const r = fromOrdinal(ord); return pageOf(r.surah, r.ayah); };
/** the mushaf pages an ordinal span touches */
export const pagesOf = (from: number, to: number): [number, number] => [page(from), page(to)];

/** The part of the scope that is gone through in one go: the whole of it, or (backwards) one surah. */
function stretch(plan: Pick<HifzPlan, 'start' | 'end' | 'backwards'>, at: number): [number, number] {
  if (!plan.backwards) return [plan.start, plan.end];
  const { surah } = fromOrdinal(at);
  return [Math.max(plan.start, ordinal(surah, 1)), Math.min(plan.end, ordinal(surah, chapter(surah).verses))];
}

/** Where a new plan begins. */
export const firstOf = (p: Pick<HifzPlan, 'start' | 'end' | 'backwards'>) => stretch(p, p.end)[0];

/** Where the plan goes on after a portion ending at `to`: end + 1 when that was the last. */
function after(plan: Pick<HifzPlan, 'start' | 'end' | 'backwards'>, to: number): number {
  const [lo, hi] = stretch(plan, to);
  if (to < hi) return to + 1;
  if (!plan.backwards || lo <= plan.start) return plan.end + 1;
  return stretch(plan, lo - 1)[0];
}

/** The portion of the day (ordinals), or null when a memorisation plan is complete. */
export function nextPortion(plan: Pick<HifzPlan, 'start' | 'end' | 'backwards' | 'cursor' | 'unit' | 'daily'>): { from: number; to: number } | null {
  const from = plan.cursor;
  if (from > plan.end) return null;
  const hi = stretch(plan, from)[1];
  if (plan.unit === 'pages') {
    const target = page(from) + plan.daily - 1;
    let to = from;
    while (to < hi && page(to + 1) <= target) to++;
    return { from, to };
  }
  let to = Math.min(hi, from + plan.daily - 1);
  // do not leave the last ayah or two of a surah, nor begin the next one with a couple of ayahs
  const { surah } = fromOrdinal(from);
  const surahEnd = Math.min(hi, ordinal(surah, chapter(surah).verses));
  const half = Math.floor(plan.daily / 2);
  if (surahEnd > to && surahEnd - to <= half) to = surahEnd;
  else if (surahEnd < to && surahEnd - from + 1 > half) to = surahEnd;
  return { from, to };
}

/** Ayahs gone through so far (in this round). */
export function doneCount(plan: HifzPlan): number {
  const total = plan.end - plan.start + 1;
  if (plan.cursor > plan.end) return total;
  if (!plan.backwards) return plan.cursor - plan.start;
  const [lo, hi] = stretch(plan, plan.cursor);
  return plan.end - hi + (plan.cursor - lo);
}

/** Days still needed at the plan's pace (one portion a day). */
export function daysLeft(plan: Pick<HifzPlan, 'start' | 'end' | 'backwards' | 'cursor' | 'unit' | 'daily'>): number {
  let n = 0;
  let cursor = plan.cursor;
  for (; ; n++) {
    const p = nextPortion({ ...plan, cursor });
    if (!p) return n;
    cursor = after(plan, p.to);
  }
}

/** The day the plan (or its round) ends at this pace. */
export const finishDay = (plan: HifzPlan, today = dayKey()): string => {
  const left = daysLeft(plan);
  return addDays(today, Math.max(0, left - (plan.doneDays.includes(today) ? 0 : 1)));
};

/** Today's reviews: the most overdue first, and no more than REVIEW_CAP in the day. */
export function dueReviews(plan: HifzPlan, today = dayKey()): Portion[] {
  if (!plan.review) return [];
  const done = plan.portions.filter((p) => p.last === today).length;
  return plan.portions
    .filter((p) => p.due <= today && p.last !== today)
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.from - b.from))
    .slice(0, Math.max(0, REVIEW_CAP - done));
}

export interface Task {
  plan: HifzPlan;
  /** review: of a portion memorised (or weak); new: the portion to memorise; round: of a review plan; read: of a khatma */
  type: 'review' | 'new' | 'round' | 'read';
  from: number;
  to: number;
}

/** What is left to do today, in the order to do it: reviews, then the new portion, then reading. */
export function todaysTasks(plans: HifzPlan[], today = dayKey()): Task[] {
  const active = plans.filter((p) => !p.paused);
  const portion = (kind: PlanKind, type: Task['type']): Task[] =>
    active.filter((p) => kindOf(p) === kind && !p.doneDays.includes(today)).flatMap((plan) => {
      const p = nextPortion(plan);
      return p ? [{ plan, type, ...p }] : [];
    });
  return [
    ...active.flatMap((plan) => dueReviews(plan, today).map((p): Task => ({ plan, type: 'review', from: p.from, to: p.to }))),
    ...portion('review', 'round'),
    ...portion('memorise', 'new'),
    ...portion('khatma', 'read'),
  ];
}

/** How many tasks were done today. */
export const doneToday = (plans: HifzPlan[], today = dayKey()): number =>
  plans.reduce((n, p) => n + (p.tally?.day === today ? p.tally.n : p.doneDays.includes(today) ? 1 : 0), 0);

/** All the days with something done, for the week and the days in a row. */
export function activity(plans: HifzPlan[]): Set<string> {
  return new Set(plans.flatMap((p) => [...p.doneDays, ...(p.activeDays ?? [])]));
}

const count = (plan: HifzPlan, day: string) => ({ activeDays: withDay(plan.activeDays, day), tally: { day, n: doneToday([plan], day) + 1 } });
const withDay = (days: string[] | undefined, day: string) => (days?.includes(day) ? days : [...(days ?? []), day]);

/** The plan once its portion of the day is done. */
export function advance(plan: HifzPlan, grade: Grade = 'good', today = dayKey()): HifzPlan {
  const p = nextPortion(plan);
  if (!p) return plan;
  const kind = kindOf(plan);
  let cursor = after(plan, p.to);
  let rounds = plan.rounds;
  let portions = plan.portions;
  if (kind === 'memorise') portions = [...portions, { ...p, learnedOn: today, step: 0, due: addDays(today, INTERVALS[0]) }];
  else {
    if (kind === 'review' && grade !== 'good')
      portions = [...portions.filter((x) => x.from !== p.from), { ...p, learnedOn: today, step: grade === 'forgot' ? 0 : 1, due: addDays(today, INTERVALS[grade === 'forgot' ? 0 : 1]) }];
    if (cursor > plan.end) { cursor = firstOf(plan); rounds = (rounds ?? 0) + 1; } // the next round
  }
  return { ...plan, cursor, ...(rounds ? { rounds } : {}), portions, doneDays: withDay(plan.doneDays, today), ...count(plan, today) };
}

/** The plan once one of its portions was reviewed. */
export function reviewed(plan: HifzPlan, from: number, grade: Grade, today = dayKey()): HifzPlan {
  const portions = plan.portions.flatMap((p): Portion[] => {
    if (p.from !== from) return [p];
    if (grade === 'forgot') return [{ ...p, step: 0, due: addDays(today, INTERVALS[0]), last: today }];
    if (grade === 'hard') return [{ ...p, due: addDays(today, Math.max(1, Math.round(INTERVALS[p.step] / 2))), last: today }];
    const step = Math.min(INTERVALS.length - 1, p.step + 1);
    if (kindOf(plan) === 'review' && step > FIRM_STEP) return []; // firm: the rounds are enough
    return [{ ...p, step, due: addDays(today, INTERVALS[step]), last: today }];
  });
  return { ...plan, portions, ...count(plan, today) };
}

export type NewPlan = Pick<HifzPlan, 'name' | 'scope' | 'unit' | 'daily'> & { kind: PlanKind; backwards?: boolean };

/** A plan as it begins. */
export function makePlan(input: NewPlan): HifzPlan {
  const [start, end] = scopeBounds(input.scope);
  const plan: HifzPlan = {
    ...input, id: crypto.randomUUID(), created: Date.now(), review: input.kind !== 'khatma', start, end, cursor: start,
    portions: [], doneDays: [], activeDays: [], daily: Math.max(1, Math.round(input.daily)),
  };
  return { ...plan, cursor: firstOf(plan) };
}

interface HifzStore {
  loaded: boolean;
  plans: HifzPlan[];
  /** the plan as it was before the last task was marked done */
  before: HifzPlan | null;
  load: () => Promise<void>;
  create: (p: NewPlan) => Promise<HifzPlan>;
  /** a task of the day was done */
  complete: (task: Pick<Task, 'type' | 'from'> & { planId: string }, grade?: Grade) => Promise<void>;
  undo: () => Promise<void>;
  /** the pace, a pause, the place reached */
  update: (planId: string, change: Partial<Pick<HifzPlan, 'daily' | 'unit' | 'paused' | 'cursor' | 'review'>>) => Promise<void>;
  remove: (planId: string) => Promise<void>;
}

export const useHifz = create<HifzStore>((set, get) => {
  const save = async (plan: HifzPlan) => {
    set({ plans: get().plans.map((p) => (p.id === plan.id ? plan : p)) });
    await db.set('hifz', plan.id, plan);
  };
  const find = (id: string) => get().plans.find((p) => p.id === id);
  return {
    loaded: false,
    plans: [],
    before: null,
    async load() {
      const rows = await db.list<HifzPlan>('hifz');
      set({ loaded: true, plans: rows.map((r) => r.value).sort((a, b) => a.created - b.created) });
    },
    async create(input) {
      const plan = makePlan(input);
      set({ plans: [...get().plans, plan] });
      await db.set('hifz', plan.id, plan);
      return plan;
    },
    async complete({ planId, type, from }, grade = 'good') {
      const plan = find(planId);
      if (!plan) return;
      set({ before: plan });
      await save(type === 'review' ? reviewed(plan, from, grade) : advance(plan, grade));
    },
    async undo() {
      const { before } = get();
      if (!before || !find(before.id)) return;
      set({ before: null });
      await save(before);
    },
    async update(planId, change) {
      const plan = find(planId);
      if (plan) await save({ ...plan, ...change });
    },
    async remove(planId) {
      set({ plans: get().plans.filter((p) => p.id !== planId) });
      await db.del('hifz', planId);
    },
  };
});

/** Which task of a plan a recitation of these ayahs was: a review due, or the day's portion; null: neither. */
export function taskOf(plan: HifzPlan, at: number): Pick<Task, 'type' | 'from' | 'to'> | null {
  const t = todaysTasks([plan]).find((x) => x.from <= at && at <= x.to);
  return t ? { type: t.type, from: t.from, to: t.to } : null;
}
