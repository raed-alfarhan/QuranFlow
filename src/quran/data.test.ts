import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { normalizeArabic } from './normalize';
import { SURAH_NAMES_EXTRA } from '../i18n/surahNames';
import { en } from '../i18n/locales/en';
import type { PageData, QuranMeta } from './types';

const meta = JSON.parse(readFileSync('public/quran/meta.json', 'utf8')) as QuranMeta;
const page = (n: number) => JSON.parse(readFileSync(`public/quran/pages/${String(n).padStart(3, '0')}.json`, 'utf8')) as PageData;

describe('bundled mushaf data', () => {
  it('text is stored exactly as KFGQPC encodes it (not NFC-normalised)', () => {
    const words = page(1).lines.flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => w.k === '1:1' && !w.e);
    const text = words.map((w) => w.t).join(' ');
    expect(text).toContain('\u0644\u0651\u064E'); // lam, shadda, fatha — KFGQPC order
    expect(text.normalize('NFC')).not.toBe(text);
  });
  it('pages fingerprint matches meta (no file altered after the build)', () => {
    const hashes = Array.from({ length: 604 }, (_, i) =>
      createHash('sha256').update(readFileSync(`public/quran/pages/${String(i + 1).padStart(3, '0')}.json`, 'utf8')).digest('hex'),
    );
    expect(createHash('sha256').update(hashes.join('')).digest('hex')).toBe(meta.pagesSha256);
  });
  it('every page has 15 lines (pages 1–2: 8 lines)', () => {
    for (let p = 1; p <= 604; p++) {
      const n = page(p).lines.length;
      expect(n, `page ${p}`).toBe(p <= 2 ? 8 : 15);
    }
  });
  it('6236 ayahs, each ending with its number', () => {
    let count = 0;
    for (let p = 1; p <= 604; p++)
      for (const l of page(p).lines) if (l.type === 'ayah') for (const w of l.words) if (w.e) {
        count++;
        const n = +w.t.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660));
        expect(n).toBe(+w.k.split(':')[1]);
      }
    expect(count).toBe(6236);
  });
});

describe('search normalisation', () => {
  it('maps Uthmani and simple spellings together', () => {
    expect(normalizeArabic('ٱلرَّحۡمَٰنِ')).toBe('الرحمن');
    expect(normalizeArabic('إِيَّاكَ')).toBe('اياك');
    expect(normalizeArabic('الصلاة')).toBe('الصلاه');
  });
});

describe('localisation completeness', () => {
  it('surah meaning tables have 114 entries', () => {
    expect(SURAH_NAMES_EXTRA.hi).toHaveLength(114);
    expect(SURAH_NAMES_EXTRA.ja).toHaveLength(114);
  });
  it('every locale has every key, non-empty, and the same placeholders', async () => {
    const codes = ['ar', 'zh', 'hi', 'es', 'fr', 'id', 'ur', 'ru', 'ja'] as const;
    for (const c of codes) {
      const mod = (await import(`../i18n/locales/${c}.ts`)) as Record<string, Record<string, string>>;
      const msgs = mod[c];
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(msgs[key], `${c}:${key}`).toBeTruthy();
        const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
        expect(ph(msgs[key]), `${c}:${key} placeholders`).toBe(ph(en[key]));
      }
      expect(Object.keys(msgs).length, c).toBe(Object.keys(en).length);
    }
  });
});
