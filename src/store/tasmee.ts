import { create } from 'zustand';
import { db } from '../services/db';
import type { ErrorKind, WordStatus } from '../features/tasmee/engine/align';
import type { AyahRange, VerseKey } from '../quran/types';

export type SessionErrorKind = ErrorKind | 'hesitation' | 'forgot' | 'mistake';

export interface SessionWord {
  k: VerseKey;
  /** token index within the ayah (0-based, KFGQPC tokens without the number) */
  i: number;
  s: WordStatus;
  e?: { kind: SessionErrorKind; g: number; ex?: string; h?: string }[];
  /** what was heard for the whole word (AI mode) */
  hd?: string;
}

export interface TasmeeSession {
  id: string;
  created: number;
  mode: 'ai' | 'self';
  range: AyahRange;
  durationMs: number;
  totalWords: number;
  /** only words that were not plainly correct */
  words: SessionWord[];
  extras: number;
  /** warnings: words with only a tajweed (vowel) hint, not counted as mistakes */
  stats: { checked: number; mistakes: number; uncertain: number; accuracy: number; warnings?: number };
  planId?: string;
  /** index of the last word reached (AI mode); later words were not recited */
  reached?: number;
}

interface TasmeeStore {
  loaded: boolean;
  sessions: TasmeeSession[];
  load: () => Promise<void>;
  add: (s: TasmeeSession) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useTasmee = create<TasmeeStore>((set, get) => ({
  loaded: false,
  sessions: [],
  async load() {
    const rows = await db.list<TasmeeSession>('tasmee');
    set({ loaded: true, sessions: rows.map((r) => r.value).sort((a, b) => b.created - a.created) });
  },
  async add(s) {
    set({ sessions: [s, ...get().sessions] });
    await db.set('tasmee', s.id, s);
  },
  async remove(id) {
    set({ sessions: get().sessions.filter((s) => s.id !== id) });
    await db.del('tasmee', id);
  },
}));

export function dayKey(t: number | Date = new Date()): string {
  const d = typeof t === 'number' ? new Date(t) : t;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface Stats {
  sessions: number;
  avgAccuracy: number;
  streak: number;
  last7: { day: string; sessions: number; accuracy: number | null }[];
  frequentKinds: { kind: SessionErrorKind; count: number }[];
  weakAyahs: { key: VerseKey; count: number }[];
  weakWords: { key: VerseKey; i: number; count: number }[];
}

export function computeStats(sessions: TasmeeSession[], now = new Date()): Stats {
  const judged = sessions.filter((s) => s.stats.checked > 0);
  const avgAccuracy = judged.length ? Math.round(judged.reduce((a, s) => a + s.stats.accuracy, 0) / judged.length) : 0;
  const days = new Set(sessions.map((s) => dayKey(s.created)));
  let streak = 0;
  const d = new Date(now);
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1); // today not done yet: streak still counts up to yesterday
  while (days.has(dayKey(d))) { streak++; d.setDate(d.getDate() - 1); }
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now);
    day.setDate(day.getDate() - (6 - i));
    const k = dayKey(day);
    const ss = judged.filter((s) => dayKey(s.created) === k);
    return { day: k, sessions: ss.length, accuracy: ss.length ? Math.round(ss.reduce((a, s) => a + s.stats.accuracy, 0) / ss.length) : null };
  });
  const kinds = new Map<SessionErrorKind, number>();
  const ayahs = new Map<VerseKey, number>();
  const wordsMap = new Map<string, { key: VerseKey; i: number; count: number }>();
  for (const s of sessions) for (const w of s.words) {
    if (w.s === 'correct' || w.s === 'pending' || w.s === 'uncertain' || w.s === 'warning') continue;
    ayahs.set(w.k, (ayahs.get(w.k) ?? 0) + 1);
    const wk = `${w.k}#${w.i}`;
    const cur = wordsMap.get(wk) ?? { key: w.k, i: w.i, count: 0 };
    cur.count++;
    wordsMap.set(wk, cur);
    for (const e of w.e ?? []) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
  }
  return {
    sessions: sessions.length,
    avgAccuracy,
    streak,
    last7,
    frequentKinds: [...kinds.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
    weakAyahs: [...ayahs.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    weakWords: [...wordsMap.values()].filter((w) => w.count >= 2).sort((a, b) => b.count - a.count).slice(0, 20),
  };
}
