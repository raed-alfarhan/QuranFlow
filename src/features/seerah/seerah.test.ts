import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeText, lengthMarks, parseText, toChapters, unpack, type Block, type PackedBlock } from './book';
import { openZip, resolveHref } from './epub';
import { excerpt, matches, plain, readPercent, terms, type Query } from './find';
import { normalizeArabic } from '../../quran/normalize';

const h = (t: string): Block => ({ k: 'h', t });
const p = (t: string): Block => ({ k: 'p', t });

describe('chapters', () => {
  it('start at the entries of the table of contents; a part names its first chapter', () => {
    const blocks = [h('الباب الأول'), h('فصل أ'), p('نص أ'), h('فصل ب'), p('نص ب'), p('بقية ب')];
    const got = toChapters(blocks, [{ title: 'الباب الأول', at: 0 }, { title: 'فصل أ', at: 1 }, { title: 'فصل ب', at: 3 }], 'كتاب');
    expect(got).toEqual([
      { title: 'فصل أ', part: 'الباب الأول', blocks: [p('نص أ')] },
      { title: 'فصل ب', blocks: [p('نص ب'), p('بقية ب')] },
    ]);
  });
  it('handles a part and its chapter at the same place, and text before the first entry', () => {
    const got = toChapters([p('تمهيد'), p('نص')], [{ title: 'الباب', at: 1 }, { title: 'الفصل', at: 1 }], 'كتاب');
    expect(got.map((c) => [c.part, c.title])).toEqual([[undefined, 'كتاب'], ['الباب', 'الفصل']]);
  });
  it('loses no text, whatever the marks', () => {
    const blocks = Array.from({ length: 40 }, (_, i) => p('كلمة '.repeat(100) + i));
    for (const marks of [[], lengthMarks(blocks, 3000), [{ title: 'x', at: 7 }, { title: 'y', at: 99 }]])
      expect(toChapters(blocks, marks, 'كتاب').flatMap((c) => c.blocks)).toEqual(blocks);
  });
});

describe('text files', () => {
  it('splits at headings', () => {
    const b = parseText('# الأول\nنص\r\n\r\nنص ثان\nالباب الثاني: كذا\nنص ثالث', 'كتاب');
    expect(b.chapters.map((c) => [c.title, c.blocks.length])).toEqual([['الأول', 2], ['الباب الثاني: كذا', 1]]);
  });
  it('refuses a file with no text', () => expect(() => parseText('\n \n', 'x')).toThrow('empty'));
  it('reads the old Arabic encoding and UTF-8', () => {
    expect(decodeText(Uint8Array.from([0xe3, 0xdf, 0xc9]))).toBe('مكة');
    expect(decodeText(new TextEncoder().encode('مكة'))).toBe('مكة');
  });
});

describe('zip', () => {
  it('reads stored and packed files, and refuses anything else', async () => {
    const zip = makeZip([['a.txt', 'مرحبا', false], ['d/b.txt', 'نص طويل '.repeat(500), true]]);
    const z = openZip(zip);
    expect(z.names).toEqual(['a.txt', 'd/b.txt']);
    expect(new TextDecoder().decode((await z.read('a.txt'))!)).toBe('مرحبا');
    expect(new TextDecoder().decode((await z.read('d/b.txt'))!)).toBe('نص طويل '.repeat(500));
    expect(await z.read('none')).toBeNull();
    expect(() => openZip(new TextEncoder().encode('not a zip, just some words in a file'))).toThrow('format');
    expect(() => openZip(new Uint8Array(3))).toThrow('format');
  });
  it('resolves links between files', () => {
    expect(resolveHref('OEBPS/toc/nav.xhtml', '../text/c%201.xhtml#p2')).toEqual({ file: 'OEBPS/text/c 1.xhtml', id: 'p2' });
    expect(resolveHref('a/b.html', '#x')).toEqual({ file: 'a/b.html', id: 'x' });
  });
});

describe('search', () => {
  const find = (text: string, q: Query) => matches(plain(text), terms(q), q);
  const q = (text: string, mode: Query['mode'] = 'phrase', whole = false): Query => ({ text, mode, whole });
  const text = 'خرج النبيُّ ﷺ من مَكَّةَ إلى المدينةِ، ومعه أبو بكرٍ';

  it('reads text as the search of the Quran does, whatever the vowels and hamzas', () => {
    for (const t of ['الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ', 'ٱلرَّحۡمَٰنِ', 'مَآ أُو۟لَٰٓئِكَ', 'شيءٌ، سُئِلَ؛ مؤمن (قرآن)', 'فتـــح مكّة: أوّل']) expect(plain(t)).toBe(normalizeArabic(t));
    expect(plain('Élan  Vital, 12 — ١٢')).toBe('elan vital 12 12');
  });
  it('finds a phrase, all the words, or any', () => {
    expect(find(text, q('مكة الى المد'))).toBe(true);
    expect(find(text, q('المدينة مكة'))).toBe(false);
    expect(find(text, q('المدينة مكة', 'all'))).toBe(true);
    expect(find(text, q('المدينة الطائف', 'all'))).toBe(false);
    expect(find(text, q('المدينة الطائف', 'any'))).toBe(true);
  });
  it('tells whole words from parts of words', () => {
    expect(find(text, q('مدينة'))).toBe(true);
    expect(find(text, q('مدينة', 'phrase', true))).toBe(false);
    expect(find(text, q('أبو بكر', 'phrase', true))).toBe(true);
    expect(find('قال ثم قالوا', q('قالوا', 'phrase', true))).toBe(true);
  });
  it('shows what it found as the text has it', () => {
    const hit = (t: string, x: Query) => excerpt(t, terms(x), x).filter((p) => p.hit).map((p) => p.t);
    expect(hit(text, q('مكة الى المد'))).toEqual(['مَكَّةَ إلى المدينةِ،']);
    expect(hit(text, q('بكر مكة', 'all'))).toEqual(['مَكَّةَ', 'بكرٍ']);
    const long = 'كلمة '.repeat(200) + 'زمردة ' + 'أخرى '.repeat(200);
    const parts = excerpt(long, terms(q('زمردة')), q('زمردة'));
    expect(parts.map((p) => p.t).join('').length).toBeLessThan(260);
    expect(parts.filter((p) => p.hit)).toHaveLength(1);
    expect(excerpt(text, terms(q('مكة')), q('مكة')).map((p) => p.t).join('')).toBe(text);
  });
  it('looks for nothing when nothing is typed', () => expect(find(text, q(' ، '))).toBe(false));
});

describe('progress', () => {
  it('measures how much was read', () => {
    const c = [{ chars: 100 }, { chars: 300 }];
    expect(readPercent(c, null)).toBe(0);
    expect(readPercent(c, { chapter: 1, part: 0.5 })).toBe(62);
    expect(readPercent(c, { chapter: 1, part: 1 })).toBe(100);
  });
});

describe('the books that come with the app', () => {
  const read = (n: string) => JSON.parse(readFileSync(`public/books/${n}.json`, 'utf8'));
  const index = read('index') as { id: string; title: string; author: string; kind: string; source: { licence: string }; chapters: { title: string; chars: number }[] }[];
  it.each(index.map((b) => [b.id, b] as const))('%s is whole and clean', (id, b) => {
    const chapters = (read(id) as PackedBlock[][]).map((c) => c.map(unpack));
    expect(chapters.map((c) => c.reduce((n, x) => n + x.t.length, 0))).toEqual(b.chapters.map((c) => c.chars));
    expect(b.source.licence).toBeTruthy();
    const odd = chapters.flat().filter((x) => !x.t.trim() || /\{\{|\}\}|\[\[|\]\]|<\/?[a-z]|&\w+;|'''|\ufffd|^=+|تصنيف:/.test(x.t));
    expect(odd).toEqual([]);
    expect(b.chapters.filter((c) => !c.title.trim())).toEqual([]);
  });
  it('has the hadiths under their known numbers', () => {
    const find = (id: string, n: string, words: string) => (read(id) as PackedBlock[][]).flat().map(unpack).some((x) => x.n === n && plain(x.t).includes(plain(words)));
    expect(find('bukhari', '1', 'إنما الأعمال بالنيات')).toBe(true);
    expect(find('muslim', '1907', 'إنما الأعمال بالنية')).toBe(true);
    expect(find('muslim', '55', 'الدين النصيحة')).toBe(true);
  });
});

function makeZip(files: [string, string, boolean][]): Uint8Array {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, text, pack] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = pack ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(pack ? 8 : 0, 8); local.writeUInt16LE(n.length, 26);
    const d = Buffer.alloc(46);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(pack ? 8 : 0, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length, 24);
    d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    parts.push(local, n, data); dir.push(d, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}
