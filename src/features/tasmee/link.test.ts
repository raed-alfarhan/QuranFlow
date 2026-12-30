import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadMeta } from '../../quran/data';
import { nextRange, parseRange, restOfPage } from './link';

// the app's bundled Quran data, read from disk instead of fetched
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string) => ({ ok: true, status: 200, json: async () => JSON.parse(readFileSync('public' + url, 'utf8')) }));
  await loadMeta();
});

describe('where a check starts', () => {
  it('the ayah menu: from that ayah to the end of its page', () => {
    expect(restOfPage(2, 7)).toEqual({ surah: 2, from: 7, to: 16 });
    expect(restOfPage(1, 1)).toEqual({ surah: 1, from: 1, to: 7 });
  });
  it('again: after the last ayah recited correctly', () => {
    expect(nextRange({ surah: 2, from: 7, to: 16 }, 9)).toEqual({ surah: 2, from: 10, to: 16 });
    expect(nextRange({ surah: 2, from: 7, to: 16 }, null)).toEqual({ surah: 2, from: 7, to: 16 });
    // the whole range done: the next page
    expect(nextRange({ surah: 2, from: 7, to: 16 }, 16)).toEqual(restOfPage(2, 17));
    // the surah done: the next surah
    expect(nextRange({ surah: 1, from: 1, to: 7 }, 7)).toEqual(restOfPage(2, 1));
  });
  it('reads a reader link', () => {
    expect(parseRange('2:7-16')).toEqual({ surah: 2, from: 7, to: 16 });
    expect(parseRange(null)).toBeNull();
  });
});
