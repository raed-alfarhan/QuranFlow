import { create } from 'zustand';
import { db } from '../services/db';
import type { VerseKey } from '../quran/types';

export interface Bookmark {
  key: VerseKey;
  page: number;
  created: number;
}

interface ReadingStore {
  loaded: boolean;
  lastPage: number;
  lastKey: VerseKey | null;
  bookmarks: Bookmark[];
  load: () => Promise<void>;
  setPosition: (page: number, key?: VerseKey) => void;
  toggleBookmark: (key: VerseKey, page: number) => boolean;
  isBookmarked: (key: VerseKey) => boolean;
}

let posTimer: ReturnType<typeof setTimeout> | undefined;

export const useReading = create<ReadingStore>((set, get) => ({
  loaded: false,
  lastPage: 1,
  lastKey: null,
  bookmarks: [],
  async load() {
    const [pos, bms] = await Promise.all([
      db.get<{ page: number; key: VerseKey | null }>('reading', 'position'),
      db.get<Bookmark[]>('reading', 'bookmarks'),
    ]);
    set({
      loaded: true,
      lastPage: pos?.page && pos.page >= 1 && pos.page <= 604 ? pos.page : 1,
      lastKey: pos?.key ?? null,
      bookmarks: Array.isArray(bms) ? bms : [],
    });
  },
  setPosition(page, key) {
    set({ lastPage: page, lastKey: key ?? get().lastKey });
    clearTimeout(posTimer);
    posTimer = setTimeout(() => void db.set('reading', 'position', { page: get().lastPage, key: get().lastKey }), 400);
  },
  toggleBookmark(key, page) {
    const exists = get().bookmarks.some((b) => b.key === key);
    const bookmarks = exists ? get().bookmarks.filter((b) => b.key !== key) : [{ key, page, created: Date.now() }, ...get().bookmarks];
    set({ bookmarks });
    void db.set('reading', 'bookmarks', bookmarks);
    return !exists;
  },
  isBookmarked(key) {
    return get().bookmarks.some((b) => b.key === key);
  },
}));
