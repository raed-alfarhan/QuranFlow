import { create } from 'zustand';
import { db } from '../services/db';
import { dayKey } from './tasmee';

/**
 * Today's adhkar counters. They start again every day; finished morning / evening sets are kept per
 * day (for the streak shown on the screen).
 */
interface AdhkarStore {
  loaded: boolean;
  day: string;
  counts: Record<string, number>;
  load: () => Promise<void>;
  /** one more repetition; returns the new count */
  increment: (id: string, target: number) => number;
  resetItems: (ids: string[]) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useAdhkar = create<AdhkarStore>((set, get) => {
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void db.set('adhkar', get().day, get().counts), 300);
  };
  /** a new day began while the app was open */
  const rollover = () => {
    const today = dayKey();
    if (get().day !== today) set({ day: today, counts: {} });
  };
  return {
    loaded: false,
    day: dayKey(),
    counts: {},
    async load() {
      const day = dayKey();
      const counts = (await db.get<Record<string, number>>('adhkar', day)) ?? {};
      set({ loaded: true, day, counts });
    },
    increment(id, target) {
      rollover();
      const cur = get().counts[id] ?? 0;
      if (cur >= target) return cur;
      const next = cur + 1;
      set({ counts: { ...get().counts, [id]: next } });
      persist();
      return next;
    },
    resetItems(ids) {
      rollover();
      const counts = { ...get().counts };
      for (const id of ids) delete counts[id];
      set({ counts });
      persist();
    },
  };
});
