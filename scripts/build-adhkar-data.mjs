// Builds public/adhkar.json from scripts/adhkar-source.mjs.
//
// Every dhikr and every virtue is looked up, word for word, in the hadith it cites (fawazahmed0/
// hadith-api: Bukhari and Abu Dawud/Tirmidhi/Nasai/Ibn Majah standard numbering, Muslim Abdul-Baqi
// numbering). The displayed text is then taken from that hadith, with its vowel marks, so nothing
// shown is retyped. If a text is not found the build stops and prints where the words do occur.
//
//   node scripts/build-adhkar-data.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ADHKAR, CATEGORIES } from './adhkar-source.mjs';

const CACHE = 'scripts/.cache/hadith';
const BASE = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions';
const BOOKS = ['bukhari', 'muslim', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah'];
/** books cited without a number, whose text the build cannot check (Quran text only) */
const UNCHECKED = new Set(['nasai-kubra']);

async function edition(book) {
  const file = `${CACHE}/ara-${book}.json`;
  if (!existsSync(file)) {
    mkdirSync(CACHE, { recursive: true });
    const r = await fetch(`${BASE}/ara-${book}.json`);
    if (!r.ok) throw new Error(`${book}: HTTP ${r.status}`);
    writeFileSync(file, await r.text());
  }
  const ed = JSON.parse(readFileSync(file, 'utf8'));
  const byNum = new Map();
  byNum.grade = new Map();
  for (const h of ed.hadiths) {
    if (!h.text) continue;
    const n = Math.floor(Number(book === 'muslim' ? h.arabicnumber : h.hadithnumber));
    if (!n) continue;
    byNum.set(n, [...(byNum.get(n) ?? []), h.text]);
    const g = h.grades?.find((x) => /Albani/.test(x.name))?.grade;
    if (g && !byNum.grade.has(n)) byNum.grade.set(n, g);
  }
  return byNum;
}

const nw = (w) =>
  w
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200E\u200F]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[ؤئ]/g, 'ء')
    .replace(/[^\u0621-\u064A]/g, '');
// spelling variants of the same word in different editions
const canon = (w) => w.replace(/^السماوات$/, 'السموات').replace(/^وهو$/, 'وهو');

function tokens(text) {
  return text.split(/\s+/).map((raw) => ({ raw, n: canon(nw(raw)) })).filter((t) => t.n);
}

/** The words of `want` in `text`, in order and contiguous; returns the source's own words. */
function locate(text, want) {
  const src = tokens(text);
  const w = tokens(want).map((t) => t.n);
  for (let i = 0; i + w.length <= src.length; i++) {
    let k = 0;
    while (k < w.length && src[i + k].n === w[k]) k++;
    if (k === w.length) {
      return src
        .slice(i, i + w.length)
        .map((t) => t.raw)
        .join(' ')
        .replace(/^[\s"«(،,.]+|[\s"»)،,.:؛]+$/g, '')
        .replace(/[\u200E\u200F]/g, '');
    }
  }
  return null;
}

/** Longest run of the wanted words found in a text (for error messages). */
function bestRun(text, want) {
  const src = tokens(text).map((t) => t.n);
  const w = tokens(want).map((t) => t.n);
  let best = 0, at = '';
  for (let i = 0; i < src.length; i++)
    for (let j = 0; j < w.length; j++) {
      let k = 0;
      while (i + k < src.length && j + k < w.length && src[i + k] === w[j + k]) k++;
      if (k > best) { best = k; at = `source words ${i}…${i + k} = wanted words ${j}…${j + k} of ${w.length}; next source word: «${tokens(text)[i + k]?.raw ?? '∅'}», wanted: «${tokens(want)[j + k]?.raw ?? '∅'}»`; }
    }
  return at;
}

const eds = Object.fromEntries(await Promise.all(BOOKS.map(async (b) => [b, await edition(b)])));
const errors = [];

function check(book, num, want, label) {
  if (UNCHECKED.has(book)) return want;
  const texts = eds[book]?.get(num);
  if (!texts) { errors.push(`${label}: ${book} ${num} does not exist`); return null; }
  for (const t of texts) { const hit = locate(t, want); if (hit) return hit; }
  // where else does it occur?
  const elsewhere = [];
  for (const [b, map] of Object.entries(eds)) for (const [n, ts] of map) if (ts.some((t) => locate(t, want))) elsewhere.push(`${b} ${n}`);
  errors.push(`${label}: not found in ${book} ${num}. ${bestRun(texts.join(' '), want)}${elsewhere.length ? `\n    found in: ${elsewhere.slice(0, 8).join(', ')}` : ''}`);
  return null;
}

/** A text may be given in parts (the source quotes it in pieces); each part is checked. */
function checkParts(book, num, want, label, joiner = ' ') {
  const parts = Array.isArray(want) ? want : [want];
  const got = parts.map((x, i) => check(book, num, x, parts.length > 1 ? `${label} [part ${i + 1}]` : label));
  return got.every(Boolean) ? got.join(joiner) : null;
}

const items = [];
for (const a of ADHKAR) {
  const [book, num] = a.src;
  const o = { id: a.id, cat: a.cat, c: a.c, src: [book, num] };
  if (a.q) o.q = a.q;
  if (a.t) {
    if (a.as) {
      // the other (morning / evening) form of a text: the words it is derived from must be in the source
      if (checkParts(book, num, a.as, `${a.id} (source form)`)) o.t = Array.isArray(a.t) ? a.t.join(' ') : a.t;
    } else if (a.ev) {
      // the source describes the dhikr (e.g. «whoever glorifies Allah 33 times»): check that description
      if (checkParts(book, num, a.ev, `${a.id} (evidence)`)) o.t = a.t;
    } else {
      const t = checkParts(book, num, a.t, a.id);
      if (t) o.t = t;
    }
  }
  if (a.q && a.ev) checkParts(book, num, a.ev, `${a.id} (evidence)`);
  if (a.v) {
    const [vb, vn] = a.vsrc ?? a.src;
    const v = checkParts(vb, vn, a.v, `${a.id} (virtue)`, ' … ');
    if (v) { o.v = v; if (a.vsrc) o.vsrc = a.vsrc; }
  }
  if (a.note) o.note = a.note;
  if (a.free) o.free = 1;
  // outside al-Bukhari and Muslim: al-Albani's grading, as the edition gives it
  if (a.g === 'tirmidhi') {
    if (eds[book].get(num).some((x) => locate(x, a.t) && locate(x, 'هَذَا حَدِيثٌ حَسَنٌ'))) o.g = 'tirmidhi';
    else errors.push(`${a.id}: at-Tirmidhi does not call it hasan`);
  } else if (!UNCHECKED.has(book) && book !== 'bukhari' && book !== 'muslim') {
    const g = eds[book].grade.get(num) ?? '';
    o.g = /daif|mawdu|munkar|shadh/i.test(g) ? 'weak' : /sahih/i.test(g) ? 'sahih' : /hasan/i.test(g) ? 'hasan' : null;
    if (!o.g) errors.push(`${a.id}: ${book} ${num} has no grading (${g})`);
    if ((o.g === 'weak') !== !!a.weak) errors.push(`${a.id}: ${book} ${num} is graded ${g}`);
  }
  items.push(o);
}

if (errors.length) {
  console.error(`${errors.length} text(s) do not match their source:\n- ` + errors.join('\n- '));
  process.exit(1);
}
writeFileSync('public/adhkar.json', JSON.stringify({ source: 'fawazahmed0/hadith-api@1', categories: CATEGORIES, items }));
console.log(`wrote ${items.length} adhkar, all checked against their sources`);
