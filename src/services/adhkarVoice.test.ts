import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AdhkarData } from '../features/adhkar/data';
import type { VoiceIndex } from './adhkarVoice';

const adhkar = JSON.parse(readFileSync('public/adhkar.json', 'utf8')) as AdhkarData;
const voice = JSON.parse(readFileSync('public/adhkar-audio.json', 'utf8')) as VoiceIndex;
const byId = new Map(adhkar.items.map((d, i) => [d.id, { d, i }]));

describe('the adhkar reader index (scripts/build-adhkar-audio.mjs)', () => {
  it('names only adhkar the app has', () => {
    for (const [id, x] of Object.entries(voice.files)) {
      expect(byId.has(id), id).toBe(true);
      for (const w of x.with ?? []) expect(byId.has(w), w).toBe(true);
    }
  });

  it('reads together only adhkar that follow one another in the same section', () => {
    for (const [id, x] of Object.entries(voice.files)) {
      const { d, i } = byId.get(id)!;
      (x.with ?? []).forEach((w, k) => {
        const next = byId.get(w)!;
        expect(next.i, `${w} after ${id}`).toBe(i + 1 + k);
        expect(next.d.cat).toBe(d.cat);
        // read by the recording, not on its own
        expect(voice.files[w], w).toBeUndefined();
      });
    }
  });

  it('reads the Quls from one whole recording only when all three are there', () => {
    for (const [id, x] of Object.entries(voice.files)) {
      if (x.from !== undefined || x.to !== undefined) continue; // a cut part reads only its own surahs
      const surahs = [id, ...(x.with ?? [])].map((k) => byId.get(k)!.d.q?.[0]).filter((s) => s && s >= 112);
      if (surahs.length) expect(surahs.sort(), id).toEqual([112, 113, 114]);
    }
  });

  it('cuts only inside a recording, its end after its start', () => {
    for (const [id, x] of Object.entries(voice.files)) {
      if (x.from === undefined && x.to === undefined) continue;
      expect(x.from ?? 0, id).toBeGreaterThanOrEqual(0);
      expect(x.to, id).toBeGreaterThan((x.from ?? 0) + 0.5);
    }
  });

  it('plays from a secure address, and knows its size for the download', () => {
    expect(voice.url).toMatch(/^https:\/\//);
    expect(voice.bytes).toBeGreaterThan(1e6);
    expect(voice.reader.ar && voice.reader.en).toBeTruthy();
  });
});
