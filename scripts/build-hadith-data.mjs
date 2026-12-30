// Builds public/hadith/daily.json: the hadiths of the daily memorisation plan, chosen by imam
// an-Nawawi and not by this script:
//   1. his Forty (all 42, in his order);
//   2. then, from his Riyad as-Salihin and in its order, the sayings he gives from al-Bukhari and
//      Muslim that stand alone: «عن فلان … قال رسول الله ﷺ: (…) متفق عليه».
//
// Nothing is retyped, and a hadith is taken only when independent copies agree on it:
//   the Forty    two transcriptions (hadith-json, with vowel marks, and Arabic Wikisource);
//   the Riyad    the same two for an-Nawawi's wording, which must then be found as one saying, from
//                its first word to its last, in al-Bukhari or Muslim. The text shown is the Sahih's
//                own, with its vowel marks and number (al-Bukhari's standard numbering, Muslim's by
//                Abdul-Baqi), from a narration of the companion he names.
// A saying of which the Sahih has more inside the same quotation marks is left out: nothing is cut.
//
//   node scripts/build-hadith-data.mjs            (after build-books.mjs; sources are kept in scripts/.cache)
//   REPORT=1 node scripts/build-hadith-data.mjs   also lists what was left out, and why
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { wikiPages } from './wikisource.mjs';

async function cached(file, get) {
  const path = `scripts/.cache/${file}`;
  if (!existsSync(path)) {
    mkdirSync(path.replace(/\/[^/]*$/, ''), { recursive: true });
    writeFileSync(path, JSON.stringify(await get()));
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}
const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
};
const api = (e) => cached(`hadith/ara-${e}.json`, () => json(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/ara-${e}.json`));
const second = (f, p) => cached(`verify/${f}.json`, () => json(`https://cdn.jsdelivr.net/gh/AhmedBaset/hadith-json@main/db/by_book/${p}.json`));

// ------------------------------------------------------------------ comparing words
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const bare = (s) => s.replace(INVISIBLE, '').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
const norm = (s) => bare(s).replace(/ﷺ|صل[ىي] الله عليه و ?سلم/g, ' ').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
  .replace(/[^\u0621-\u064A ]+/g, ' ').replace(/السماوات/g, 'السموات').replace(/\s+/g, ' ').trim();
const wordsOf = (s) => norm(s).split(' ').filter(Boolean);
/** the words of a text with their places in it */
const tokens = (text) => [...text.matchAll(/[^\s"“”«»()[\]{}]+/g)].map((m) => ({ i: m.index, end: m.index + m[0].length, n: norm(m[0]) })).filter((x) => x.n);
function lcs(a, b) {
  const d = new Array(b.length + 1).fill(0);
  for (const x of a) for (let j = 1, prev = 0; j <= b.length; j++) { const up = d[j]; d[j] = x === b[j - 1] ? prev + 1 : Math.max(d[j], d[j - 1]); prev = up; }
  return d[b.length];
}
const like = (a, b) => (2 * lcs(a, b)) / (a.length + b.length);
const grams = (a) => a.slice(0, -2).map((_, i) => a.slice(i, i + 3).join(' '));
/** Finds the texts that share the most with some words. */
function finder(list) {
  const map = new Map();
  list.forEach((h, i) => { for (const g of new Set(grams(h.w))) { const l = map.get(g); if (l) l.push(i); else map.set(g, [i]); } });
  return (w, most = 25) => {
    const n = new Map();
    for (const g of new Set(grams(w))) for (const i of map.get(g) ?? []) n.set(i, (n.get(i) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, most).map(([i]) => list[i]);
  };
}
/** Where a text has (nearly) these words, the first two and the last two the same. */
function locate(tok, w) {
  let best = null;
  const last = w.length - 1;
  for (let i = 0; i < tok.length - 1; i++) {
    if (tok[i].n !== w[0] || tok[i + 1].n !== w[1]) continue;
    for (let j = i + Math.floor(last * 0.88); j <= Math.min(tok.length - 1, i + Math.ceil(last * 1.12)); j++) {
      if (tok[j].n !== w[last] || tok[j - 1].n !== w[last - 1]) continue;
      const s = like(tok.slice(i, j + 1).map((x) => x.n), w);
      if (!best || s > best.s) best = { i, j, s };
    }
  }
  return best;
}

// ------------------------------------------------------------------ the sources
const clean = (s) => s.replace(INVISIBLE, '').replace(/صلى الله عليه و ?سلم/g, 'ﷺ').replace(/\s+/g, ' ').replace(/\s+([،,.؛:؟])/g, '$1').trim();
const trim = (s) => clean(s).replace(/["“”{}]/g, ' ').replace(/\s+/g, ' ').replace(/\s+([،,.؛:؟])/g, '$1').replace(/^[\s،,.:؛-]+|[\s،,.؛:-]+$/g, '');
const sahih = {
  b: (await api('bukhari')).hadiths.map((h) => ({ num: h.hadithnumber, t: h.text })),
  m: (await api('muslim')).hadiths.map((h) => ({ num: Math.floor(Number(h.arabicnumber)), t: h.text })),
};
const near = {};
for (const k of ['b', 'm']) {
  sahih[k] = sahih[k].filter((h) => h.t?.trim() && h.num);
  for (const h of sahih[k]) { h.t = h.t.replace(INVISIBLE, ''); h.w = wordsOf(h.t); }
  near[k] = finder(sahih[k]);
}
/** The number, in one of the two books, of the narration nearest to these words. */
function numberIn(k, w, name) {
  let best = null;
  for (const h of near[k](w, 60)) {
    if (name && !h.w.join(' ').includes(name)) continue;
    // (within a stretch of the text: scattered words of a long story are no match)
    const at = h.w.findIndex((x, n) => x === w[0] && h.w[n + 1] === w[1]);
    const part = at < 0 ? h.w : h.w.slice(at, at + Math.ceil(w.length * 1.5));
    const s = lcs(w, part) / w.length;
    if (!best || s > best.s + 0.02) best = { s, num: h.num };
  }
  return best && best.s >= (w.length < 10 ? 0.85 : 0.7) ? best.num : undefined;
}
const wiki = (s) => s.replace(/\{\{صل\}\}/g, 'ﷺ').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/<[^>]*>|\{\{[^}]*\}\}?/g, ' ').replace(/'''/g, '');

// ------------------------------------------------------------------ 1. the Forty
/** where the hadith begins, when that is not at its first quotation mark */
const FROM = { 16: 'أن رجلا', 29: 'قلت يا رسول', 31: 'جاء رجل', 38: 'إن الله تعالى قال', 40: 'أخذ رسول' };
/** the second quotation mark closes the hadith (the ones after it are around a book's name) */
const SECOND = new Set([1, 30, 32, 33, 37, 41]);
/** a slip of the vocalised copy, as Muslim (2699) and the other copy have it */
const SLIPS = { 36: [/أ[\u064b-\u0652]*ب[\u064b-\u0652]*ط[\u064b-\u0652]*أ[\u064b-\u0652]*/, 'بَطَّأَ'] };

const wikiForty = (await cached('verify/ws-nawawi.json', () => wikiPages('الأربعون النووية')))[0].text
  .split(/^=+\s*الحديث[^=]*=+\s*$/m).slice(1).map((x) => clean(wiki(x.split(/\n=+/)[0])));
const NUMBERS = { 4: { b: 3208 }, 5: { b: 2697, m: 1718 }, 9: { b: 7288 }, 14: { b: 6878 } };
const wrong = [];
const forty = (await second('nawawi', 'forties/nawawi40')).hadiths.map((h, k) => {
  const n = k + 1;
  // (a letter parted from its word, a stray colon, a quotation closed before «وفي رواية» or «رواه»)
  let text = clean(h.arabic).replace(/(^|\s)(وَ)\s+/g, '$1$2').replace(/قَالَ: رَسُولُ/, 'قَالَ رَسُولُ').replace(/"[\s.]*(?=(?:و[\u064b-\u0652]*ف[\u064b-\u0652]*ي[\u064b-\u0652]* ر|ر[\u064b-\u0652]*و[\u064b-\u0652]*ا[\u064b-\u0652]*ه[\u064b-\u0652]* م))/g, '". ');
  if (n === 5) text = text.replace(/ (?=و[\u064b-\u0652]*ف[\u064b-\u0652]*ي[\u064b-\u0652]* ر)/, '. ');
  if (SLIPS[n]) { if (!SLIPS[n][0].test(text)) throw new Error('slip not found: ' + n); text = text.replace(...SLIPS[n]); }
  const q = [...text.matchAll(/"/g)].map((m) => m.index);
  let open = q[0], close = SECOND.has(n) ? q[1] : q.at(-1);
  if (FROM[n]) {
    const want = wordsOf(FROM[n]).join(' ');
    const tok = tokens(text);
    open = tok.find((_, i) => tok.slice(i, i + want.split(' ').length).map((x) => x.n).join(' ') === want).i;
  }
  if (n === 40) close = text.length; // Ibn Umar's words after it are part of it
  const t = trim(text.slice(open, close));
  const other = wikiForty[k];
  let s = other.slice(other.lastIndexOf('(')).replace(/[()]/g, '');
  if (n === 19) s = 'رواه الترمذي وقال: حديث حسن صحيح';
  if (n === 16) s = 'رواه البخاري'; // (Muslim does not have it)
  if (n === 1 || n === 5) s = 'رواه البخاري ومسلم';
  s = trim(s.replace(/هكذا|بهذا اللفظ|في صحيحيهما بهذه الحروف/g, ''));
  const w = wordsOf(t), o = wordsOf(other), main = wordsOf(t.split(/\. (?=و[\u064b-\u0652]*ف[\u064b-\u0652]*ي)/)[0]);
  // (letter by letter: the copies part some words differently, «ما لا» and «مالا»)
  const agree = lcs([...w.join('')], [...o.join('')]) / w.join('').length;
  // (0.94 is the 37th: «إلى أضعاف كثيرة», which Muslim 131 has and the second copy has not)
  if (agree < 0.93) wrong.push(`${n}: ${agree.toFixed(2)} ${bare(t)} <> ${other}`);
  const hits = { b: /البخاري|الصحيحين/.test(s) ? numberIn('b', main) : undefined, m: /مسلم|الصحيحين/.test(s) ? numberIn('m', main) : undefined };
  // narrations worded too differently to be found so
  for (const [k, num] of Object.entries(NUMBERS[n] ?? {})) {
    const best = Math.max(...sahih[k].filter((h) => h.num === num).map((h) => main.filter((x) => h.w.includes(x)).length / main.length));
    if (!(best >= 0.6)) throw new Error(`${n}: not ${k} ${num} (${best})`);
    hits[k] = num;
  }
  return { id: 1000 + n, set: 'forty', n, by: trim(text.slice(0, open)), t, s, ...hits, w };
});
if (wrong.length || forty.length !== 42) throw new Error('the two copies of the Forty differ: ' + wrong.join(', '));

// ------------------------------------------------------------------ 2. the Riyad
const left = {};
const leave = (why, what) => { (left[why] ??= []).push(what); return null; };
const entries = new Map();
for (const p of await cached('verify/ws-riyad.json', () => wikiPages('رياض الصالحين'))) {
  for (const x of wiki(p.text).split(/\n(?=\s*\d{1,4}\s*[-ـ–.])/).slice(1)) {
    const n = Number(x.match(/^\s*(\d{1,4})\s*[-ـ–.]/)?.[1]);
    if (!n) continue;
    if (!entries.has(n)) entries.set(n, clean(bare(x).replace(/^\s*\d+\s*[-ـ–.]+\s*/, '')).replace(/صل[ىي] الله عليه وسلم/g, 'ﷺ'));
  }
}
const copies = (await second('riyad', 'other_books/riyad_assalihin')).hadiths.map((h) => ({ w: wordsOf(h.arabic) }));
const copy = finder(copies);

const PROPHET = '(?:رسول الله|النبي|نبي الله)\\s*ﷺ';
const SAYS = '(?:قال|يقول)';
const FORM = new RegExp(
  `^و?عن.{2,170}?(?:${PROPHET}\\s*:?\\s*(?:أنه )?${SAYS}|${SAYS}\\s*[،:]?\\s*${PROPHET})\\s*[:،,.]*\\s*["(“]+\\s*([^"()“”]*?)\\s*[")”]+[\\s.،,]*\\(*\\s*(متفق عليه|رواه البخاري|رواه مسلم|رواه الشيخان)([\\s\\S]*)$`,
);
/** after the hadith: nothing, or a gloss on one of its words; not another narration of it */
const onlyGloss = (rest) => !/رواي|روى|رواه|زاد|وعن|قال رسول|ﷺ|شك|بنحو/.test(rest);
const NAME = /^و?عن(ه|ها|هما)?\s*(.*?)\s*رضي الله (?:تعالى )?عن(ه|ها|هما|هم)(?=\s|$|[،:])/;
// said to one person or about one event: true and precious, but it does not stand alone
const CONTEXT = /^(نعم|لا$|بلي|هو |هي |هم |ذلك|ذاك|تلك|هذا |هذه |انه |انها |انهم |فان|ف[اي]|دعه|دعها|كلا |ما شيت)/;

// Read one by one: true sayings that do not fit being learnt alone (tied to an occasion, or in need of a
// scholar's explanation), and some that repeat one already in the list.
const NOT_ALONE = new Set([275, 306, 308, 314, 490, 546, 617, 772, 867, 1011, 1163, 1190, 1253, 1310, 1331, 1532, 1563, 1582, 1636, 1650, 1739, 1811, 1812, 1814, 1817, 1825, 1827, 1868]);
/** companions whose fathers were companions too: رضي الله عنهما */
const BOTH = /^(ابن عمر|ابن عباس|ابن عمرو|عبد الله بن عم|عبد الله بن عباس|عبد الله بن الزبير|النعمان بن بشير|أسامة|البراء)/;

let name = null;
const riyad = [];
for (const [n, x] of [...entries].sort((a, b) => a[0] - b[0])) {
  const who = x.match(NAME);
  if (who && who[2] && !who[1]) name = { n: who[2].replace(/^و?عن /, ''), s: who[3] };
  else if (!(who?.[1] || /^و?عنه/.test(x))) name = null;
  const m = x.match(FORM);
  if (!m) { leave('not a saying on its own', `${n} ${x.slice(0, 130)}`); continue; }
  if (!onlyGloss(m[3])) { leave('has other narrations', `${n} ${m[3].slice(0, 90)}`); continue; }
  if (!name) { leave('narrator not found', n); continue; }
  if (NOT_ALONE.has(n)) { leave('not to be learnt alone', n); continue; }
  const w = wordsOf(m[1]);
  if (w.length < 4 || w.length > 60) { leave('too short or long to learn', n); continue; }
  if (CONTEXT.test(norm(m[1]))) { leave('needs its context', `${n} ${m[1].slice(0, 80)}`); continue; }
  if (!copy(w, 4).some((c) => lcs(w, c.w) / w.length >= 0.93)) { leave('the two copies differ', `${n} ${m[1].slice(0, 110)}`); continue; }

  // the companion's name as the chains have it: the last two words of a name tell «أبي هريرة» from «أبي ذر»
  const short = wordsOf(name.n.split(/\s[-–،(]|،/)[0]).filter((y) => y !== 'بن' && y !== 'ابن').at(-1);
  let found = null, cut = false;
  for (const k of ['b', 'm']) {
    for (const h of near[k](w)) {
      const at = locate((h.tok ??= tokens(h.t)), w);
      if (!at || at.s < 0.9 || !h.w.join(' ').includes(short)) continue;
      const a = h.tok[at.i].i, z = h.tok[at.j].end;
      // the whole of what is between the quotation marks around it
      const before = h.t.slice(h.t.lastIndexOf('"', a - 1) + 1, a), nextQ = h.t.indexOf('"', z);
      const after = h.t.slice(z, nextQ < 0 ? undefined : nextQ);
      if (h.t.lastIndexOf('"', a - 1) < 0 || wordsOf(before).length || wordsOf(after).length) { cut = true; continue; }
      const f = { k, num: h.num, t: trim(h.t.slice(a, z)), s: at.s };
      if (!found || f.s > found.s) found = f;
    }
  }
  if (!found) { leave(cut ? 'the Sahih has more of it' : 'not word for word in the Sahih', `${n} ${m[1].slice(0, 130)}`); continue; }
  const own = found.k, w2 = wordsOf(found.t);
  const o = { id: 2000 + n, set: 'riyad', n, by: `عن ${name.n} رضي الله عن${BOTH.test(name.n) ? 'هما' : name.s} عن النبي ﷺ قال`.replace(/\s+/g, ' '), t: found.t, w: w2 };
  o.b = own === 'b' ? found.num : m[2] === 'رواه مسلم' ? undefined : numberIn('b', w2, short);
  o.m = own === 'm' ? found.num : m[2] === 'رواه البخاري' ? undefined : numberIn('m', w2, short);
  if (m[2] === 'رواه البخاري') delete o.m;
  if (m[2] === 'رواه مسلم') delete o.b;
  o.s = m[2];
  if (!o.b && !o.m) { leave('cited from the other Sahih', n); continue; }
  riyad.push(o);
}

// the same hadith twice (in the Forty, or in two chapters of the Riyad): only the first
const list = [];
for (const h of [...forty, ...riyad]) if (!list.some((k) => like(k.w, h.w) >= 0.8 || (h.set === 'riyad' && lcs(k.w, h.w) / h.w.length >= 0.92))) list.push(h);

// ------------------------------------------------------------------ those learnt from the first list
// (it was cut automatically at quotation marks, and some of its hadiths were not whole)
const first = JSON.parse(readFileSync('scripts/hadith-first-list.json', 'utf8'));
let carried = 0;
const kept = [];
for (const [id, t] of first) {
  const w = wordsOf(t);
  const h = list.map((x) => [Math.max(like(x.w, w), (lcs(x.w, w) / w.length) * 0.9), x]).sort((a, b) => b[0] - a[0])[0];
  if (h[0] >= 0.8) { (h[1].was ??= []).push([id, lcs(h[1].w, w) / h[1].w.length >= 0.97 ? 1 : 0]); carried++; }
  // one a day, for a few days: only its beginning can have been learnt. Those stay, for their reviews only.
  else if (id <= 40) kept.push(id);
}
const old = JSON.parse(readFileSync('scripts/hadith-first-list.json', 'utf8')).filter((x) => kept.includes(x[0])).map(([id, t, by, b, m]) => ({ id, set: 'old', n: id, by, t, ...(b ? { b } : {}), ...(m ? { m } : {}) }));

// where the two Sahihs of the app's library (scripts/build-books.mjs) have it: [chapter, paragraph]
const books = {};
for (const [k, f] of [['b', 'bukhari'], ['m', 'muslim']]) {
  books[k] = new Map();
  JSON.parse(readFileSync(`public/books/${f}.json`, 'utf8')).forEach((c, ci) => c.forEach((x, i) => { if (x[2]) books[k].set(x[2], [...(books[k].get(x[2]) ?? []), { at: [ci, i], w: wordsOf(x[1]) }]); }));
}
for (const h of [...list, ...old]) {
  const w = h.w ?? wordsOf(h.t);
  for (const k of ['b', 'm']) {
    if (!h[k]) continue;
    const best = (books[k].get(String(h[k])) ?? []).map((x) => ({ at: x.at, s: lcs(w, x.w) })).sort((a, b) => b.s - a.s)[0];
    if (!best) throw new Error(`${h.set} ${h.n}: the library's copy has no ${k} ${h[k]}`);
    (h.at ??= {})[k] = best.at;
  }
}

const hadiths = [...list.map(({ w, ...h }) => h), ...old];
const body = JSON.stringify(hadiths);
mkdirSync('public/hadith', { recursive: true });
writeFileSync('public/hadith/daily.json', JSON.stringify({ sha256: createHash('sha256').update(body).digest('hex'), count: list.length, hadiths }));
console.log(`wrote ${list.length}: ${forty.length} of the Forty, ${list.length - forty.length} of the Riyad; ${carried} of the first list's ${first.length} are among them`);
console.log(Object.entries(left).map(([k, v]) => `  left out, ${k}: ${v.length}`).join('\n'));
if (process.env.REPORT) {
  for (const [k, v] of Object.entries(left)) console.log(`\n== ${k}\n` + v.filter((_, i) => i % Math.ceil(v.length / 22) === 0).join('\n'));
  console.log('\n== the list');
  for (const h of hadiths) console.log(`${h.set} ${h.n} | ${bare(h.by)} | ${bare(h.t)} | ${h.s} ${h.b ? 'خ' + h.b : ''} ${h.m ? 'م' + h.m : ''}`);
}
