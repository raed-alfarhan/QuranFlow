/**
 * Builds the library of the Seerah tab: public/books/index.json and one file per book.
 *
 *   node scripts/build-books.mjs
 *
 * Sources (kept in scripts/.cache/books after the first run; delete a file there to fetch it again):
 *  - Arabic Wikisource (texts of authors long dead; the transcriptions are CC BY-SA 4.0, credited in the app)
 *  - fawazahmed0/hadith-api (public domain) for the hadith books
 *  - AhmedBaset/hadith-json for the Arabic names of the two Sahihs' chapters, for letters broken in the
 *    first source, and for the narrations of Muslim it has left empty (each found in Wikisource's copy
 *    of the book too, whose Abdul-Baqi number it takes)
 *
 * Only markup is removed. A template or a tag this script does not know stops it: nothing of a text
 * is dropped silently.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toBlocks, plainTitle } from './wikitext.mjs';
import { wikiPages } from './wikisource.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts/.cache/books');
const OUT = join(ROOT, 'public/books');
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function cached(name, get) {
  const f = join(CACHE, name + '.json');
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(await get()));
  return JSON.parse(readFileSync(f, 'utf8'));
}

/** Wikisource pages by title, as asked; the site allows few requests: one at a time, slowly. */
async function pages(titles) {
  const got = new Map();
  let ask = titles;
  while (ask.length) {
    // (a reply holds some 2 million characters: what is cut off is asked for again)
    const batch = ask.slice(0, 50);
    const body = new URLSearchParams({ action: 'query', prop: 'revisions', rvprop: 'content|ids', rvslots: 'main', format: 'json', formatversion: '2', titles: batch.join('|') });
    const r = await fetch('https://ar.wikisource.org/w/api.php', { method: 'POST', body, headers: { 'user-agent': 'BuildBooks/1.0' } });
    const t = await r.text();
    if (r.status !== 200 || t[0] !== '{') { await wait(1000 * (Number(r.headers.get('retry-after')) || 10)); continue; }
    for (const p of JSON.parse(t).query.pages) {
      if (p.missing) throw new Error('no such page: ' + p.title);
      if (p.revisions) got.set(p.title, { title: p.title, rev: p.revisions[0].revid, text: p.revisions[0].slots.main.content });
    }
    const left = ask.filter((x) => !got.has(x));
    if (left.length === ask.length) throw new Error('nothing came for ' + batch[0]);
    ask = left;
    await wait(1500);
  }
  return titles.map((x) => got.get(x));
}

/** Slips in the pages themselves: [what the page has, what it should be]. Each must still be there. */
const SLIPS = {
  'مختصر سيرة الرسول صلى الله عليه وسلم': [[/تتتت\s*$/, '']], // typed after the end of the book
  'البداية والنهاية/الجزء الثاني/قصة سليمان بن داود عليهما السلام': [['(44)|النمل: 38-44}}', '(44)} (النمل: 38-44)']],
};
function sound(p) {
  let text = p.text;
  for (const [a, b] of SLIPS[p.title] ?? []) {
    if (text.search(a instanceof RegExp ? a : a.replace(/[|()[\]{}]/g, '\\$&')) < 0) throw new Error('slip not found in ' + p.title);
    text = text.replace(a, b);
  }
  return toBlocks(text, p.title);
}

/** Chapters from one long page: at its headings of `level` (or those `isHead` finds among the paragraphs). */
function split(blocks, level, first, isHead) {
  const out = [];
  let cur = { t: first, b: [] };
  for (const b of blocks) {
    const head = b.k === 'h' ? b.level <= level : isHead?.(b);
    if (head) {
      if (cur.b.length || cur.level < (b.level ?? 9)) out.push(cur);
      cur = { t: b.t, level: b.level ?? 9, b: [] };
    } else cur.b.push(b);
  }
  out.push(cur);
  // a heading with nothing under it names the part that starts with the next chapter
  const res = [];
  let part = '';
  for (const c of out) {
    if (!c.b.length) { if (c.t) part = part ? `${part} · ${c.t}` : c.t; continue; }
    const next = out[out.indexOf(c) + 1];
    // the basmala alone, before the first heading: it opens the first chapter
    if (c === out[0] && next && c.b.length === 1 && c.b[0].t.length < 60) { next.b.unshift(...c.b); continue; }
    // «فصل» alone says nothing in a list of contents
    if (/^(فصل|فصول|باب)$/.test(c.t)) c.t += ': ' + c.b.find((b) => b.k !== 'h').t.replace(/^\d+\s*-\s*/, '').split(' ').slice(0, 7).join(' ') + '…';
    res.push({ t: c.t.replace(/صلى الله عليه وسلم/g, 'ﷺ').replace(/^\((.*)\)$/, '$1'), ...(part ? { p: part } : {}), b: c.b });
    part = '';
  }
  return res;
}

async function wikiBook(name, titles, level, opts = {}) {
  const src = await cached(name, async () => { const all = []; for (const t of titles) all.push(...(await pages([t]))); return all; });
  return {
    rev: src.map((p) => p.rev),
    chapters: src.flatMap((p, i) => {
      const ch = split(sound(p), level, opts.first ?? 'مقدمة', opts.isHead);
      if (opts.parts) ch[0].p = [opts.parts[i], ch[0].p].filter(Boolean).join(' · ');
      return ch;
    }),
  };
}

const VOL = { 2: 'الثاني', 3: 'الثالث', 4: 'الرابع', 5: 'الخامس', 6: 'السادس' };
async function bidaya() {
  const chapters = [], rev = [];
  for (const v of Object.values(VOL)) {
    const [tpl] = await cached('bidaya-toc-' + v, () => pages([`قالب:البداية والنهاية/الجزء ${v}`]));
    const toc = [...new Map([...tpl.text.matchAll(/\[\[(البداية والنهاية\/الجزء [^\]|/]+\/[^\]|]+)\|([^\]]*)\]\]/g)].map((m) => [m[1].replace(/_/g, ' ').trim(), m[2]]))];
    const src = await cached('bidaya-' + v, () => pages(toc.map((x) => x[0])));
    src.forEach((p, i) => {
      rev.push(p.rev);
      const title = plainTitle(toc[i][1]);
      const b = sound(p);
      if (b[0]?.k === 'h' && b[0].t === title) b.shift();
      if (!b.some((x) => x.k !== 'h')) throw new Error('empty: ' + p.title);
      chapters.push({ t: title, ...(i === 0 ? { p: 'الجزء ' + v } : {}), b });
    });
  }
  return { rev, chapters };
}

const tidyHadith = (t) => t.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/<br\s*\/?>/g, ' ').replace(/\s+/g, ' ').trim();

/** For finding a text among many by the runs of three words they share. */
const bareWords = (t) => t.replace(/[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/صلى الله عليه وسلم|رضي? الله عنه(ما|ا|م)?/g, ' ').replace(/[^\u0621-\u064a]+/g, ' ').trim().split(' ');
const threes = (t) => { const w = bareWords(t); return new Set(w.slice(2).map((_, i) => w.slice(i, i + 3).join(' '))); };
function finder(texts) {
  const sets = texts.map(threes), where = new Map();
  sets.forEach((g, i) => { for (const x of g) { const l = where.get(x); if (l) l.push(i); else where.set(x, [i]); } });
  /** the text most like this one: [its index, how much alike (0–1)] */
  return (t) => {
    const g = threes(t), n = new Map();
    for (const x of g) for (const i of where.get(x) ?? []) n.set(i, (n.get(i) ?? 0) + 1);
    let best = [-1, 0];
    for (const [i, c] of n) { const v = (2 * c) / (g.size + sets[i].size); if (v > best[1]) best = [i, v]; }
    return best;
  };
}

/** Muslim's narrations that the first source has left empty, from the second; and the numbers it lacks. */
async function completeMuslim(all, twins) {
  const f = join(ROOT, 'scripts/.cache/verify/ws-muslim.json');
  if (!existsSync(f)) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(await wikiPages('صحيح مسلم'))); }
  // «[1960] حدثنا …»: Abdul-Baqi's number before every narration
  const chapters = JSON.parse(readFileSync(f, 'utf8'));
  const third = chapters.flatMap((p) => [...p.text.matchAll(/^\s*\[(\d+)\]\s*([^\n]+)/gm)].map((m) => ({ n: Number(m[1]), t: m[2].replace(/\{\{صل\}\}/g, ' ') })));
  const wholes = chapters.map((p) => ({ intro: p.title.endsWith('المقدمة'), g: threes(p.text.replace(/\{\{صل\}\}/g, ' ')) }));
  const inThird = finder(third.map((x) => x.t)), inFirst = finder(all.map((h) => h.text));
  const key = (t) => bareWords(t).join('');
  const at = new Map();
  all.forEach((h, i) => { const k = key(h.text); if (!at.has(k)) at.set(k, i); });
  const after = new Map(), front = [];
  let last = -1, added = 0, unsure = 0;
  for (const t of twins) {
    const i = at.get(key(t));
    if (i !== undefined) { last = i; continue; }
    if (inFirst(t)[1] > 0.93) continue; // it is there, a letter or two apart
    // the third copy must have it as well (the narrations of the introduction have no numbers there)
    const g = [...threes(t)];
    const [share, intro] = wholes.map((p) => [g.filter((x) => p.g.has(x)).length / g.length, p.intro]).sort((a, b) => b[0] - a[0])[0];
    if (last < 0 || share < 0.65) { unsure++; if (process.env.REPORT) console.log('  not taken:', share.toFixed(2), t.slice(0, 160)); continue; }
    const [k, v] = inThird(t);
    const book = intro ? 0 : all[last].reference.book;
    const h = { text: t, ...(v >= 0.6 && !intro ? { arabicnumber: third[k].n } : {}), hadithnumber: all[last].hadithnumber, reference: { ...all[last].reference, book } };
    // (the second copy has the introduction at its end)
    if (book !== all[last].reference.book) front.push(h);
    else after.set(last, [...(after.get(last) ?? []), h]);
    added++;
  }
  let numbered = 0;
  for (const h of all) if (!h.arabicnumber && h.reference.book > 0) { const [k, v] = inThird(h.text); if (v >= 0.8) { h.arabicnumber = third[k].n; numbered++; } }
  console.log('muslim: added', added, 'narrations, numbered', numbered, unsure ? `(${unsure} in the second copy alone, not taken)` : '');
  return [...front, ...all.flatMap((h, i) => [h, ...(after.get(i) ?? [])])];
}

async function hadithBook(ed, names) {
  const src = await cached('hadith-' + ed, async () => (await fetch(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/ara-${ed}.min.json`)).json());
  const ch = names === null ? null : await cached('names-' + ed, async () => (await (await fetch(`https://cdn.jsdelivr.net/gh/AhmedBaset/hadith-json@main/db/by_book/the_9_books/${ed}.json`)).json()).chapters);
  const sections = Object.entries(src.metadata.sections).map(([id, en]) => ({ id: Number(id), en }));
  if (ch) {
    // the two sources must number the chapters alike
    const key = (s) => s.toLowerCase().replace(/\([^)]*\)|[^a-z]/g, '').replace(/^thebookof/, '');
    const odd = ch.filter((c) => c.id > 0 && key(sections.find((s) => s.id === c.id)?.en ?? '') !== key(c.english));
    if (odd.length) console.log(ed, 'names that differ:', odd.map((c) => `${c.id} ${c.english} ~ ${sections.find((s) => s.id === c.id)?.en} (${c.arabic})`).join(' | '));
  }
  // Hadiths filed under no chapter: they are in the chapter of the one before. (Muslim's introduction is chapter 0.)
  let all = src.hadiths.filter((h) => h.text.trim()).sort((a, b) => a.hadithnumber - b.hadithnumber);
  if (ch) {
    const intro = ed === 'muslim' ? all.find((h) => h.reference.book === 1).hadithnumber : 0;
    let book = 1, moved = 0;
    for (const h of all) {
      if (h.reference.book === 0 && h.hadithnumber > intro) { h.reference.book = book; moved++; }
      else book = h.reference.book || book;
    }
    // some letters were broken on the way into the first source: read them in the second
    const twins = (await cached('twin-' + ed, async () => (await (await fetch(`https://cdn.jsdelivr.net/gh/AhmedBaset/hadith-json@main/db/by_book/the_9_books/${ed}.json`)).json()).hadiths.map((h) => h.arabic))).map(tidyHadith);
    let mended = 0;
    for (const h of all.filter((x) => /[\ufffd\ufffc]/.test(x.text))) {
      const parts = tidyHadith(h.text).split(/[\ufffd\ufffc]+/).map((p, i, l) => (i === 0 ? p.slice(-25) : i === l.length - 1 ? p.slice(0, 25) : p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const re = new RegExp('(' + parts.join(')(.{0,3}?)(') + ')');
      const twin = twins.map((t) => t.match(re)).find(Boolean);
      if (!twin) { console.log(ed, h.hadithnumber, 'not mended:', parts.join('�')); continue; }
      let i = 0;
      h.text = tidyHadith(h.text).replace(/[\ufffd\ufffc]+/g, () => twin[2 + 2 * i++]);
      mended++;
    }
    console.log(ed, 'placed', moved, 'mended', mended);
    if (ed === 'muslim') all = await completeMuslim(all, twins);
  }
  const chapters = [];
  for (const s of sections) {
    const b = all.filter((h) => h.reference.book === s.id).map((h) => ({ k: 'p', ...(ed === 'muslim' ? (h.arabicnumber ? { n: String(Math.floor(h.arabicnumber)) } : {}) : { n: String(h.hadithnumber) }), t: tidyHadith(h.text) }));
    if (b.length) chapters.push({ t: plainTitle(ch ? ch.find((c) => c.id === s.id)?.arabic ?? 'مقدمة' : names ?? 'الأحاديث'), b });
  }
  if (chapters.some((c) => c.b.some((x) => /[<>]|&\w+;/.test(x.t)))) console.log(ed, 'markup left in', chapters.flatMap((c) => c.b).filter((x) => /[<>]|&\w+;/.test(x.t)).length, 'hadiths');
  return { chapters };
}

const WS = 'ويكي مصدر';
const wiki = (page) => ({ name: WS, url: 'https://ar.wikisource.org/wiki/' + page.replace(/ /g, '_'), licence: 'CC BY-SA 4.0' });
const API = { name: 'fawazahmed0/hadith-api', url: 'https://github.com/fawazahmed0/hadith-api', licence: 'Public domain' };
const zadVols = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
const halVols = zadVols.slice(0, 4);

const BOOKS = [
  { id: 'ibn-ishaq', kind: 'seerah', title: 'سيرة ابن إسحاق', author: 'محمد بن إسحاق', died: 151, note: 'partial', source: wiki('سيرة ابن إسحاق'),
    get: () => wikiBook('ibn-ishaq', ['سيرة ابن إسحاق/المجلد الأول', 'سيرة ابن إسحاق/المجلد الثاني', 'سيرة ابن اسحاق/المجلد الثالث'], 3) },
  { id: 'halabiyya', kind: 'seerah', title: 'السيرة الحلبية', author: 'علي بن برهان الدين الحلبي', died: 1044, source: wiki('السيرة الحلبية'),
    get: () => wikiBook('halabiyya', halVols.map((v) => 'السيرة الحلبية/الجزء ' + v), 2, { parts: halVols.map((v) => 'الجزء ' + v) }) },
  { id: 'zad', kind: 'seerah', title: 'زاد المعاد في هدي خير العباد', author: 'ابن قيم الجوزية', died: 751, source: wiki('زاد المعاد'),
    get: () => wikiBook('zad', zadVols.map((v) => 'زاد المعاد/المجلد ' + v), 3, { parts: zadVols.map((v) => 'المجلد ' + v) }) },
  { id: 'bidaya', kind: 'seerah', title: 'البداية والنهاية: أجزاء السيرة (٢–٦)', author: 'ابن كثير', died: 774, source: wiki('البداية والنهاية'), get: bidaya },
  { id: 'ibn-hibban', kind: 'seerah', title: 'السيرة النبوية وأخبار الخلفاء', author: 'ابن حبان', died: 354, source: wiki('كتاب السيرة النبوية وأخبار الخلفاء'),
    get: () => wikiBook('ibn-hibban', ['كتاب السيرة النبوية وأخبار الخلفاء'], 3) },
  { id: 'mukhtasar', kind: 'seerah', title: 'مختصر سيرة الرسول', author: 'محمد بن عبد الوهاب', died: 1206, source: wiki('مختصر سيرة الرسول صلى الله عليه وسلم'),
    get: () => wikiBook('mukhtasar', ['مختصر سيرة الرسول صلى الله عليه وسلم'], 2) },
  { id: 'rida', kind: 'seerah', title: 'سيدنا محمد ﷺ', author: 'محمد رضا', died: 1369, source: wiki('سيدنا محمد'), get: () => wikiBook('rida', ['سيدنا محمد'], 3) },
  // (the site names Abu Nuaym, d. 430; but the book narrates from al-Lalakai, d. 418, through two men: it is Abu al-Qasim's)
  { id: 'dalail', kind: 'seerah', title: 'دلائل النبوة', author: 'قوام السنة أبو القاسم الأصبهاني', died: 535, source: wiki('دلائل النبوة للأصبهاني'),
    get: () => wikiBook('dalail', ['دلائل النبوة للأصبهاني'], 3, { isHead: (b) => /^(فصل|باب)(\s|$)/.test(b.t) && b.t.length <= 160 }) },
  { id: 'bukhari', kind: 'hadith', title: 'صحيح البخاري', author: 'الإمام البخاري', died: 256, source: API, get: () => hadithBook('bukhari') },
  { id: 'muslim', kind: 'hadith', title: 'صحيح مسلم', author: 'الإمام مسلم', died: 261, source: API, get: () => hadithBook('muslim') },
  { id: 'nawawi', kind: 'hadith', title: 'الأربعون النووية', author: 'الإمام النووي', died: 676, source: API, get: () => hadithBook('nawawi', null) },
  { id: 'qudsi', kind: 'hadith', title: 'الأربعون القدسية', author: '', died: null, source: API, get: () => hadithBook('qudsi', null) },
];

const index = [];
for (const { get, ...meta } of BOOKS) {
  const { chapters, rev } = await get();
  // a paragraph is a string; anything else [kind, text] or, for a hadith, ['p', text, number]
  const pack = (b) => (b.k === 'p' && !b.n ? b.t : b.n ? [b.k, b.t, b.n] : [b.k, b.t]);
  const json = JSON.stringify(chapters.map((c) => c.b.map(pack)));
  writeFileSync(join(OUT, meta.id + '.json'), json);
  const info = { ...meta, ...(rev && rev.length < 10 ? { rev } : {}), chapters: chapters.map((c) => ({ title: c.t, ...(c.p ? { part: c.p } : {}), chars: c.b.reduce((n, b) => n + b.t.length, 0) })) };
  index.push(info);
  const sizes = info.chapters.map((c) => c.chars);
  console.log(meta.id.padEnd(11), 'chapters', String(chapters.length).padEnd(4), 'blocks', String(chapters.reduce((n, c) => n + c.b.length, 0)).padEnd(6), 'chars', (sizes.reduce((a, b) => a + b, 0) / 1e6).toFixed(2) + 'M', 'largest', Math.max(...sizes), 'file', (Buffer.byteLength(json) / 1e6).toFixed(1) + 'MB');
}
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index));
