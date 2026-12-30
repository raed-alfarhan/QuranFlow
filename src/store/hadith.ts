import { create } from 'zustand';
import { db } from '../services/db';
import { dayKey } from './tasmee';
import { loadHadiths, type Hadith } from '../features/hadith/data';

/**
 * Daily-hadith memorisation with spaced review.
 *
 * Policy:
 *  - one new hadith a day, in the order of the list (an-Nawawi's Forty, then his Riyad as-Salihin);
 *  - the day's reviews come first: the new hadith opens once they are done, so what was learnt is
 *    kept before more is added; at most REVIEW_CAP reviews a day (the rest wait for tomorrow,
 *    most overdue first), so a missed week never blocks learning;
 *  - after each review the reciter grades their recall:
 *      forgot → back to the first step (review tomorrow) and counted as a lapse,
 *      hard   → same step, half the interval,
 *      good   → next step: 1, 2, 4, 7, 15, 30, 60, 120, 240 days;
 *  - a hadith is "mastered" from the 30-day step on (it still comes back, ever more rarely).
 */
export const INTERVALS = [1, 2, 4, 7, 15, 30, 60, 120, 240];
export const MASTERED_STEP = 5;
export const REVIEW_CAP = 10;

export type Grade = 'forgot' | 'hard' | 'good';

export interface HadithCard {
  id: number;
  learnedOn: string;
  step: number;
  due: string;
  reviews: number;
  lapses: number;
  lastReview?: string;
}

interface State {
  /** index (in the list) of the next new hadith */
  next: number;
  /** the day the last new hadith was learnt */
  lastNewDay?: string;
  cards: Record<number, HadithCard>;
  /** 2: the list taken from an-Nawawi's two books (absent: the first list) */
  v?: number;
}

/**
 * What was learnt from the first list, carried over to this one. A hadith whose words were cut there
 * starts its reviews again (today), to be learnt whole; one that is not in this list keeps its card.
 */
export function carryOver(s: State, list: Hadith[], today = dayKey()): State {
  const cards: Record<number, HadithCard> = {};
  const now = new Map(list.flatMap((h) => (h.was ?? []).map(([id, same]) => [id, { id: h.id, same }] as const)));
  const known = new Set(list.map((h) => h.id));
  for (const card of Object.values(s.cards)) {
    const to = now.get(card.id) ?? (known.has(card.id) ? { id: card.id, same: 1 } : null);
    if (!to) continue;
    const moved = to.same ? { ...card, id: to.id } : { ...card, id: to.id, step: 0, due: today, lastReview: undefined };
    // (two of the first list may be one hadith in this one: the less firm of the two)
    if (!cards[to.id] || moved.step < cards[to.id].step) cards[to.id] = moved;
  }
  return { ...s, next: 0, cards, v: 2 };
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}

/** Reviews for today, most overdue first, at most REVIEW_CAP. */
export function dueCards(cards: Record<number, HadithCard>, today = dayKey()): HadithCard[] {
  return Object.values(cards)
    .filter((c) => c.due <= today && c.lastReview !== today)
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.step - b.step))
    .slice(0, REVIEW_CAP);
}

/** Next step after a review. */
export function schedule(card: HadithCard, grade: Grade, today = dayKey()): HadithCard {
  let step = card.step;
  let days: number;
  if (grade === 'forgot') { step = 0; days = INTERVALS[0]; }
  else if (grade === 'hard') days = Math.max(1, Math.round(INTERVALS[step] / 2));
  else { step = Math.min(INTERVALS.length - 1, step + 1); days = INTERVALS[step]; }
  return { ...card, step, due: addDays(today, days), reviews: card.reviews + 1, lapses: card.lapses + (grade === 'forgot' ? 1 : 0), lastReview: today };
}

interface HadithStore extends State {
  loaded: boolean;
  load: () => Promise<void>;
  /** the new hadith of the day was memorised */
  learn: (id: number) => void;
  /** show another hadith today instead (this one comes back at the end of the list) */
  skip: () => void;
  review: (id: number, grade: Grade) => void;
}

export const useHadith = create<HadithStore>((set, get) => {
  const save = () => {
    const { next, lastNewDay, cards, v } = get();
    void db.set('hadith', 'state', { next, lastNewDay, cards, ...(v ? { v } : {}) } satisfies State);
  };
  return {
    loaded: false,
    next: 0,
    cards: {},
    async load() {
      let s = (await db.get<State>('hadith', 'state')) ?? { next: 0, cards: {}, v: 2 };
      if (s.v !== 2) {
        s = carryOver(s, await loadHadiths());
        await db.set('hadith', 'state', s);
      }
      set({ loaded: true, next: s.next, lastNewDay: s.lastNewDay, cards: s.cards, v: s.v });
    },
    learn(id) {
      const today = dayKey();
      if (get().cards[id]) return;
      set({
        next: get().next + 1,
        lastNewDay: today,
        cards: { ...get().cards, [id]: { id, learnedOn: today, step: 0, due: addDays(today, INTERVALS[0]), reviews: 0, lapses: 0 } },
      });
      save();
    },
    skip() {
      set({ next: get().next + 1 });
      save();
    },
    review(id, grade) {
      const card = get().cards[id];
      if (!card) return;
      set({ cards: { ...get().cards, [id]: schedule(card, grade) } });
      save();
    },
  };
});
