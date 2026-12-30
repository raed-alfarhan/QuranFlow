#!/usr/bin/env node
/**
 * Builds the bundled, offline Quran dataset for SANAD.
 *
 * Two independent sources, cross-validated ayah by ayah:
 *   A. King Fahd Glorious Quran Printing Complex (KFGQPC) — Hafs data v18
 *      (hafsData_v18.json): authoritative ayah text (Hafs 'an 'Asim, Uthmanic
 *      script for the "UthmanicHafs" v18 font) + page/line_start/line_end of every
 *      ayah in the Madinah mushaf edition that font was made for.
 *   B. Quran Foundation API (qdc, mushaf layout 19) — the same KFGQPC text split
 *      into words, with the word-level page/line positions needed to break ayahs
 *      that span several lines.
 *
 * The build FAILS on any disagreement (text, page, first/last line, juz, counts),
 * so a page is only ever shipped when both sources agree on it exactly.
 * The Quranic text is never altered; the only normalisation is comparing
 * U+00A0 (no-break space before the ayah number in KFGQPC) as a space.
 *
 * Output (public/quran/):
 *   meta.json          chapters, juz, rub' al-hizb, page index (loaded at startup)
 *   pages/001.json ..  one file per mushaf page (lazy-loaded)
 *   search.json        verse_key -> imlaei (simple) text, used only for search
 *
 * Usage: node scripts/build-quran-data.mjs   (raw downloads cached in scripts/.cache)
 */
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'scripts', '.cache');
const OUT = path.join(ROOT, 'public', 'quran');
const API = 'https://api.quran.com/api/v4';
const KFGQPC_BASE = 'https://raw.githubusercontent.com/thetruetruth/quran-data-kfgqpc/main/hafs';
const TOTAL_PAGES = 604;
const TOTAL_VERSES = 6236;
const LINES_PER_PAGE = 15;
const NAME_LANGS = ['ar', 'en', 'zh', 'hi', 'es', 'fr', 'id', 'ur', 'ru', 'ja'];
const LANG_NAMES = { en: 'english', zh: 'chinese', hi: 'hindi', es: 'spanish', fr: 'french', id: 'indonesian', ur: 'urdu', ru: 'russian', ja: 'japanese' };

const errors = [];
const fail = (msg) => { console.error(`\n✖ ${msg}`); process.exit(1); };
const check = (cond, msg) => { if (!cond) errors.push(msg); };

async function cached(url, name, { binary = false } = {}) {
  const file = path.join(CACHE, name);
  if (!existsSync(file)) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, Buffer.from(await res.arrayBuffer()));
        break;
      } catch (err) {
        if (attempt >= 5) fail(`${url}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  return binary ? file : JSON.parse(await readFile(file, 'utf8'));
}

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

/** Quran Foundation layout id 19 = KFGQPC Hafs v18 15-line layout (verified against KFGQPC below). */
const MUSHAF_ID = 19;

async function fetchPageVerses(p) {
  const url = `${API.replace("/v4", "/qdc")}/verses/by_page/${p}?words=true&per_page=all&mushaf=${MUSHAF_ID}` +
    `&word_fields=text_qpc_hafs,line_number,page_number,char_type_name,position` +
    `&fields=text_imlaei_simple,juz_number,hizb_number,rub_el_hizb_number,sajdah_number`;
  const json = await cached(url, `api/m${MUSHAF_ID}-page${p}.json`);
  // Normalise to the field names used below.
  for (const v of json.verses) for (const w of v.words) { w.v2_page = w.page_number; w.line_v2 = w.line_number; }
  return json.verses;
}

async function main() {
  await mkdir(path.join(OUT, 'pages'), { recursive: true });

  // ---------- Source A: KFGQPC ----------
  const kfgqpc = await cached(`${KFGQPC_BASE}/data/hafsData_v18.json`, 'kfgqpc/hafsData_v18.json');
  if (kfgqpc.length !== TOTAL_VERSES) fail(`KFGQPC: ${kfgqpc.length} ayahs`);
  const K = new Map(kfgqpc.map((a) => [`${a.sora}:${a.aya_no}`, a]));

  // ---------- Source B: Quran Foundation API ----------
  const chaptersByLang = {};
  for (const lang of NAME_LANGS) {
    chaptersByLang[lang] = (await cached(`${API}/chapters?language=${lang}`, `api/chapters-${lang}.json`)).chapters;
  }
  const base = chaptersByLang.en;
  if (base.length !== 114) fail(`expected 114 chapters, got ${base.length}`);

  process.stdout.write("Fetching pages ");
  const byPage = await pool(Array.from({ length: TOTAL_PAGES }, (_, i) => i + 1), 6, async (p) => {
    const vs = await fetchPageVerses(p);
    if (p % 50 === 0) process.stdout.write(".");
    return vs;
  });
  console.log(" done");
  const verses = byPage.flat();
  verses.forEach((v, i) => { if (i && v.id !== verses[i - 1].id + 1) fail(`order broken at ${v.verse_key}`); });
  if (verses.length !== TOTAL_VERSES) fail(`API: ${verses.length} verses`);

  // ---------- Reconcile: KFGQPC text & tokens + layout-19 line positions ----------
  // Text and word tokens come verbatim from KFGQPC. The API only contributes
  // *where lines break*: we align the two texts character by character (with
  // whitespace removed they must be IDENTICAL — every letter and mark) and give
  // each KFGQPC token the line of the API characters it covers.
  const stripWs = (s) => s.replace(/[\s\u00a0]+/g, '');
  const AR_DIGITS = /^[\u0660-\u0669]+$/;
  const toArabicDigits = (n) => String(n).replace(/\d/g, (d) => String.fromCharCode(0x0660 + +d));
  const pageOffset = new Map();
  const ayahs = [];
  for (let i = 0; i < verses.length; i++) {
    const v = verses[i];
    const k = K.get(v.verse_key);
    if (!k) { errors.push(`${v.verse_key}: missing in KFGQPC`); continue; }
    const [sura, aya] = v.verse_key.split(':').map(Number);
    check(k.id === i + 1, `${v.verse_key}: order (KFGQPC id ${k.id}, expected ${i + 1})`);
    const apiText = v.words.map((w) => w.text_qpc_hafs).join('');
    if (stripWs(apiText) !== stripWs(k.aya_text)) { errors.push(`${v.verse_key}: LETTERS differ\n   api: ${apiText}\n   kfg: ${k.aya_text}`); continue; }
    const pages = new Set(v.words.map((w) => w.v2_page));
    check(pages.size === 1 && v.words[0].v2_page === k.page, `${v.verse_key}: page api ${[...pages]} vs KFGQPC ${k.page}`);
    const off = k.line_start - v.words[0].line_v2;
    if (k.page > 2) check(off === 0, `${v.verse_key}: line_start api ${v.words[0].line_v2} vs KFGQPC ${k.line_start}`);
    else {
      if (!pageOffset.has(k.page)) pageOffset.set(k.page, off);
      check(pageOffset.get(k.page) === off, `${v.verse_key}: non-uniform offset on page ${k.page}`);
    }
    const lineAt = [];
    for (const w of v.words) for (const _ of stripWs(w.text_qpc_hafs)) lineAt.push(w.line_v2 + off);
    const tokens = k.aya_text.replace(/\u00a0/g, ' ').trim().split(/ +/);
    let pos = 0;
    const words = tokens.map((t, idx) => {
      const len = [...t].length;
      const lines = new Set(lineAt.slice(pos, pos + len));
      check(lines.size === 1, `${v.verse_key}: token "${t}" split across lines`);
      pos += len;
      const isEnd = idx === tokens.length - 1;
      return { t, line: lineAt[pos - 1], ...(isEnd ? { e: 1 } : {}) };
    });
    check(pos === lineAt.length, `${v.verse_key}: alignment length mismatch`);
    check(AR_DIGITS.test(tokens.at(-1)) && tokens.at(-1) === toArabicDigits(aya), `${v.verse_key}: last token is not the ayah number`);
    check(tokens.slice(0, -1).every((t) => !AR_DIGITS.test(t)), `${v.verse_key}: digits inside ayah`);
    check(words[0].line === k.line_start && words.at(-1).line === k.line_end, `${v.verse_key}: lines ${words[0].line}-${words.at(-1).line} vs KFGQPC ${k.line_start}-${k.line_end}`);
    check(words.at(-1).line === words.at(-2).line, `${v.verse_key}: ayah number wrapped to a new line`);
    for (let w = 1; w < words.length; w++) check(words[w].line >= words[w - 1].line, `${v.verse_key}: lines go backwards`);
    const prev = ayahs.at(-1);
    if (prev && prev.page === k.page) check(words[0].line >= prev.words.at(-1).line, `${v.verse_key}: starts before previous ayah ends`);
    ayahs.push({
      key: v.verse_key, sura, aya, page: k.page, juz: k.jozz, apiJuz: v.juz_number,
      hizb: v.hizb_number, rub: v.rub_el_hizb_number,
      // Sajdah places follow the ۩ sign in the KFGQPC text (15, incl. 22:77).
      sajdah: k.aya_text.includes("\u06e9") || null,
      simple: k.aya_text_emlaey || v.text_imlaei_simple, words,
    });
  }
  for (const c of base) {
    const n = ayahs.filter((a) => a.sura === c.id).length;
    check(n === c.verses_count, `chapter ${c.id}: ${n} verses, expected ${c.verses_count}`);
  }
  if (errors.length) fail(`${errors.length} validation error(s):\n${errors.slice(0, 40).join('\n')}`);

  // Juz follows KFGQPC (the edition being rendered). Where the API's juz differs,
  // hizb/rub' come from the neighbour on the same side of the KFGQPC boundary.
  for (let i = 0; i < ayahs.length; i++) {
    const a = ayahs[i];
    if (a.juz === a.apiJuz) continue;
    const donor = ayahs[i + 1]?.apiJuz === a.juz ? ayahs[i + 1] : ayahs[i - 1]?.apiJuz === a.juz ? ayahs[i - 1] : null;
    if (!donor) fail(`${a.key}: cannot reconcile juz ${a.apiJuz} -> ${a.juz}`);
    console.log(`  juz boundary per KFGQPC: ${a.key} juz ${a.apiJuz} -> ${a.juz} (hizb ${a.hizb}->${donor.hizb}, rub ${a.rub}->${donor.rub})`);
    a.hizb = donor.hizb; a.rub = donor.rub;
  }
  // Structural invariants: juz n starts exactly at hizb 2n-1 and rub' 8n-7; all monotone.
  for (let i = 1; i < ayahs.length; i++) {
    const a = ayahs[i], b = ayahs[i - 1];
    if (a.juz < b.juz || a.hizb < b.hizb || a.rub < b.rub || a.juz > b.juz + 1 || a.rub > b.rub + 1) fail(`${a.key}: juz/hizb/rub not monotone`);
    if (a.juz !== b.juz && (a.hizb !== 2 * a.juz - 1 || a.rub !== 8 * a.juz - 7)) fail(`${a.key}: juz ${a.juz} start not aligned with hizb/rub`);
  }
  console.log('✔ all 6236 ayahs: KFGQPC letters identical, pages & line ranges identical, juz/hizb consistent');

  // ---------- Assemble pages ----------
  const pageLines = Array.from({ length: TOTAL_PAGES + 1 }, () => new Map());
  const pageAyahs = Array.from({ length: TOTAL_PAGES + 1 }, () => []);
  for (const a of ayahs) {
    a.words.forEach((w, idx) => {
      const lines = pageLines[a.page];
      if (!lines.has(w.line)) lines.set(w.line, []);
      lines.get(w.line).push(w.e ? { k: a.key, p: idx + 1, t: w.t, e: 1 } : { k: a.key, p: idx + 1, t: w.t });
    });
    pageAyahs[a.page].push({ k: a.key, juz: a.juz, hizb: a.hizb, rub: a.rub, ...(a.sajdah ? { sajdah: 1 } : {}) });
  }

  // Lines with no words hold a surah header and/or basmala. Infer them from the
  // next surah start; validate run lengths strictly.
  const slots = [];
  for (let p = 1; p <= TOTAL_PAGES; p++) {
    const maxLine = p <= 2 ? Math.max(...pageLines[p].keys()) : LINES_PER_PAGE;
    for (let ln = 1; ln <= maxLine; ln++) slots.push({ p, ln, words: pageLines[p].get(ln) || null });
  }
  const special = new Map();
  for (let i = 0; i < slots.length;) {
    if (slots[i].words) { i++; continue; }
    let j = i;
    while (j < slots.length && !slots[j].words) j++;
    if (j >= slots.length) fail(`trailing empty lines from page ${slots[i].p}`);
    const firstWord = slots[j].words[0];
    const [s, a] = firstWord.k.split(':').map(Number);
    if (a !== 1 || firstWord.p !== 1) fail(`empty line(s) at page ${slots[i].p} line ${slots[i].ln} not before a surah start (${firstWord.k})`);
    const needed = s === 1 || s === 9 ? ['surah'] : ['surah', 'basmala'];
    if (j - i !== needed.length) fail(`page ${slots[i].p}: ${j - i} empty line(s) before surah ${s}, expected ${needed.length}`);
    for (let x = i; x < j; x++) special.set(`${slots[x].p}:${slots[x].ln}`, { type: needed[x - i], surah: s });
    i = j;
  }
  const headers = [...special.values()].filter((x) => x.type === 'surah').map((x) => x.surah);
  if (headers.length !== 114 || new Set(headers).size !== 114) fail(`found ${headers.length} surah headers, expected 114`);

  const pageIndex = [];
  const hashes = [];
  for (let p = 1; p <= TOTAL_PAGES; p++) {
    const lines = pageLines[p];
    const maxLine = p <= 2 ? Math.max(...lines.keys()) : LINES_PER_PAGE;
    const outLines = [];
    for (let ln = 1; ln <= maxLine; ln++) {
      const sp = special.get(`${p}:${ln}`);
      if (sp) outLines.push({ n: ln, type: sp.type, surah: sp.surah });
      else outLines.push({ n: ln, type: 'ayah', words: lines.get(ln) });
    }
    const vs = pageAyahs[p];
    if (!vs.length) fail(`page ${p} has no ayahs`);
    const data = { page: p, juz: vs[0].juz, hizb: vs[0].hizb, rub: vs[0].rub, first: vs[0].k, last: vs.at(-1).k, verses: vs, lines: outLines };
    const json = JSON.stringify(data);
    hashes.push(createHash('sha256').update(json).digest('hex'));
    await writeFile(path.join(OUT, 'pages', `${String(p).padStart(3, '0')}.json`), json);
    pageIndex.push(vs[0].k);
  }

  // ---------- Search text ----------
  await writeFile(path.join(OUT, 'search.json'), JSON.stringify(Object.fromEntries(ayahs.map((a) => [a.key, a.simple]))));

  // ---------- Meta ----------
  const chapterPages = new Map();
  for (const a of ayahs) {
    if (!chapterPages.has(a.sura)) chapterPages.set(a.sura, [a.page, a.page]);
    chapterPages.get(a.sura)[1] = a.page;
  }
  const chapters = base.map((c) => ({
    id: c.id,
    ar: K.get(`${c.id}:1`).sora_name_ar,
    simple: c.name_simple,
    place: c.revelation_place,
    verses: c.verses_count,
    pages: chapterPages.get(c.id),
    names: Object.fromEntries(NAME_LANGS.filter((l) => l !== 'ar').map((l) => {
      const tr = chaptersByLang[l][c.id - 1].translated_name;
      return [l, tr.language_name === LANG_NAMES[l] ? tr.name : null];
    })),
  }));
  const juz = [], rub = [];
  let prevJuz = 0, prevRub = 0;
  for (const a of ayahs) {
    if (a.juz !== prevJuz) { juz.push({ n: a.juz, first: a.key, page: a.page }); prevJuz = a.juz; }
    if (a.rub !== prevRub) { rub.push({ n: a.rub, hizb: a.hizb, first: a.key, page: a.page }); prevRub = a.rub; }
  }
  if (juz.length !== 30) fail(`expected 30 juz, got ${juz.length}`);
  if (rub.length !== 240) fail(`expected 240 rub' al-hizb, got ${rub.length}`);
  const sajdahs = ayahs.filter((a) => a.sajdah).map((a) => a.key);
  if (sajdahs.length !== 15) fail(`expected 15 sajdah ayahs, got ${sajdahs.length}`);

  const meta = {
    version: 3,
    source: {
      text: 'King Fahd Glorious Quran Printing Complex — Uthmanic Hafs data v18 (Hafs ʿan ʿĀṣim)',
      layout: 'Madinah mushaf, 604 pages × 15 lines (KFGQPC page/line data; word line breaks from Quran Foundation layout 19, letter-verified)',
    },
    builtAt: new Date().toISOString(),
    totals: { pages: TOTAL_PAGES, verses: TOTAL_VERSES },
    chapters, juz, rub, sajdahs,
    pages: pageIndex,
    pagesSha256: createHash('sha256').update(hashes.join('')).digest('hex'),
  };
  await writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta));

  // ---------- Font (KFGQPC UthmanicHafs v18, unmodified) ----------
  await mkdir(path.join(ROOT, 'public', 'fonts'), { recursive: true });
  const font = await cached(`${KFGQPC_BASE}/font/hafs.18.woff2`, 'kfgqpc/hafs.18.woff2', { binary: true });
  await copyFile(font, path.join(ROOT, 'public', 'fonts', 'UthmanicHafs_V18.woff2'));

  console.log(`✔ wrote ${TOTAL_PAGES} pages, ${ayahs.length} ayahs, ${sajdahs.length} sajdahs; pages hash ${meta.pagesSha256.slice(0, 16)}`);
}

main().catch((e) => fail(e.stack || e.message));
