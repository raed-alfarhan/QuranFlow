import { describe, expect, it } from 'vitest';
import { parentOf, tabOf } from './back';

describe('back button: where back leads with no history', () => {
  it('leaves the app from the Mushaf', () => {
    expect(parentOf('/read', '')).toBeNull();
    expect(parentOf('/read/12', '')).toBeNull();
  });
  it('goes from another tab to the Mushaf', () => {
    for (const t of ['/hifz', '/tasmee', '/seerah', '/adhkar', '/index']) expect(parentOf(t, '')).toBe('/read');
    expect(parentOf('/more', '')).toBe('/read');
    expect(parentOf('/search', '?scope=adhkar')).toBe('/read');
  });
  it('goes from a screen inside a tab to the tab', () => {
    expect(parentOf('/adhkar', '?c=morning&d=kursi-m')).toBe('/adhkar');
    expect(parentOf('/tasmee/result/abc', '')).toBe('/tasmee');
    expect(parentOf('/hifz', '?tab=hadith')).toBe('/hifz');
    expect(parentOf('/seerah/zad/12', '?b=4')).toBe('/seerah/zad');
    expect(parentOf('/seerah/zad', '')).toBe('/seerah');
    expect(parentOf('/seerah/search', '?q=x')).toBe('/seerah');
  });
});

describe('the tab lit in the bottom navigation', () => {
  it('is the one the screen belongs to', () => {
    for (const p of ['/read', '/read/50', '/index', '/search', '/more']) expect(tabOf(p, '')).toBe('/read');
    for (const p of ['/hifz', '/hifz/hadith/3', '/tasmee', '/tasmee/result/abc']) expect(tabOf(p, '')).toBe('/hifz');
    for (const p of ['/seerah', '/seerah/4']) expect(tabOf(p, '')).toBe('/seerah');
    expect(tabOf('/adhkar', '?c=morning')).toBe('/adhkar');
    expect(tabOf('/search', '?scope=adhkar')).toBe('/adhkar');
  });
});
