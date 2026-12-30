// Builds public/adhkar-audio.json: which recording of Hisn al-Muslim (hisnmuslim.com, read in one voice
// throughout by Hamad Al-Duraihim) reads which of the app's adhkar.
//
// A recording is taken only when what it reads is the dhikr as the app shows it: the words of its text
// (the part inside (( )), without notes) must agree with the app's text both ways (85 %), so nothing is
// read that is not shown and nothing shown is left out. One recording may read several adhkar that are
// said together (the three Quls, "astaghfirullah ×3" + "Allahumma anta as-salam"); then each of them
// must be in it. A recording whose length shows it holds more than its text (for instance the evening
// wording after the morning one) is not used whole.
//
// The adhkar left are cut out of a longer recording that reads them among other words (the evening
// wording after the morning one, the three tasbihs read in one go, a hadith around the dhikr): the
// recording is split at the reader's pauses, each piece is heard by the app's own speech model, and the
// run of pieces whose words are the dhikr's is kept (from, to: seconds). A cut is always in a pause, so
// no word is clipped. Adhkar found nowhere keep the device's voice.
//
//   node scripts/build-adhkar-audio.mjs   (the cutting needs the speech model: scripts/bench-asr.mjs
//                                          downloads it into scripts/.cache/hf)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const CACHE = 'scripts/.cache/hisn';
const API = 'https://www.hisnmuslim.com/api/ar';
export const AUDIO = 'https://www.hisnmuslim.com/audio/ar';

async function cached(file, url, kind = 'text') {
  const path = `${CACHE}/${file}`;
  if (!existsSync(path)) {
    mkdirSync(CACHE, { recursive: true });
    for (let t = 0; ; t++) {
      try {
        writeFileSync(path, kind === 'audio' ? JSON.stringify(await audioLength(url)) : await text(url));
        break;
      } catch (e) {
        if (t === 2) throw e;
      }
    }
  }
  return readFileSync(path, 'utf8');
}
async function text(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return (await r.text()).replace(/^\uFEFF/, '');
}
const range = async (url, from, to) => {
  const r = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(30000) });
  if (r.status !== 206) throw new Error(`${url}: no range (${r.status})`);
  return { b: new Uint8Array(await r.arrayBuffer()), total: Number(r.headers.get('content-range')?.split('/')[1]) };
};
/** A recording's size and the seconds of sound in it: the ID3 tag (with a cover picture) is not sound. */
async function audioLength(url) {
  const { b: h, total } = await range(url, 0, 9);
  const tag = h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33 ? 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]) : 0;
  // the first frame, after any padding
  const { b } = await range(url, tag, tag + 8191);
  let at = 0;
  while (at + 3 < b.length && !(b[at] === 0xff && (b[at + 1] & 0xe6) === 0xe2 && b[at + 2] >> 4 !== 15 && b[at + 2] >> 4 !== 0)) at++;
  if (at + 3 >= b.length) throw new Error(`${url}: no MPEG frame after the tag`);
  const f = b.subarray(at);
  // MPEG-1 or MPEG-2 layer III bitrates (kbps)
  const v1 = (f[1] >> 3 & 3) === 3;
  const kbps = (v1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[f[2] >> 4];
  return { total, secs: ((total - tag - at) * 8) / (kbps * 1000) };
}
const json = (txt) => {
  try { return JSON.parse(txt); } catch { return JSON.parse(txt.replace(/[\u0000-\u001f]+/g, ' ')); }
};

// --- Hisn al-Muslim: every chapter's adhkar, with their recordings
const chapters = Object.values(json(await cached('index.json', `${API}/husn_ar.json`)))[0];
const hisn = [];
const queue = [...chapters];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let c; (c = queue.shift()); ) {
    const items = Object.values(json(await cached(`${c.ID}.json`, `${API}/${c.ID}.json`)))[0];
    for (const it of items) hisn.push({ id: it.ID, text: it.ARABIC_TEXT, audio: it.AUDIO });
  }
}));

const norm = (s) => s.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[^\u0621-\u064A ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
/** the dhikr itself: what is inside (( )), without [notes] and (how many times) */
const core = (t) => {
  const inner = [...t.matchAll(/\(\(([\s\S]*?)\)\)/g)].map((m) => m[1]).join(' ') || t;
  // the reader says the blessing after the Prophet's name, which the hadith's text leaves out
  return inner.replace(/صلى الله عليه وسلم|ﷺ/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\([^()]*\)/g, (x) => (/ثلاث|ثَلاَث|مرة|مرات|مائة|مِائَة|سبع|عشر/.test(x) ? ' ' : x));
};
const lcs = (a, b) => {
  const d = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(d[j], d[j - 1]); prev = t; }
  }
  return d[b.length];
};
const H = hisn.map((h) => ({ ...h, core: norm(core(h.text)), all: norm(h.text) }));

// --- the app's adhkar (Quran passages by their opening words)
const app = JSON.parse(readFileSync('public/adhkar.json', 'utf8')).items;
const QURAN = {
  '2:255': 'الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم',
  '2:285': 'امن الرسول بما انزل اليه من ربه والمومنون',
  '112:1': 'قل هو الله احد الله الصمد لم يلد ولم يولد',
  '113:1': 'قل اعوذ برب الفلق من شر ما خلق',
  '114:1': 'قل اعوذ برب الناس ملك الناس اله الناس',
};
const holds = (h, key) => h.all.join(' ').includes(norm(QURAN[key]).join(' '));
const SURE = 0.85;
/** each dhikr of a run read in one recording: its wording may differ a little more (a joining word) */
const SURE_EACH = 0.8;
// The morning and the evening wording differ in a word or two ("asbahna" / "amsayna"): close as texts,
// but the wrong one to hear. A recording is never used for the other time of day.
const MORNING = /^(اصبحنا|اصبح|اصبحت)$/;
const EVENING = /^(امسينا|امسي|امسيت)$/;
const sameTime = (w, h) => [MORNING, EVENING].every((re) => w.some((x) => re.test(x)) === h.some((x) => re.test(x)));

const files = {};
for (let i = 0; i < app.length; ) {
  const it = app[i];
  if (it.q) {
    // the Quls are read together in one recording: used only for a run of all three
    const key = `${it.q[0]}:${it.q[1]}`;
    const quls = [];
    for (let j = i; j < app.length && app[j].q && app[j].cat === it.cat && [112, 113, 114].includes(app[j].q[0]); j++) quls.push(app[j]);
    if (quls.length) {
      const all3 = [112, 113, 114].every((s) => quls.some((x) => x.q[0] === s));
      const h = all3 && H.filter((x) => holds(x, '112:1') && holds(x, '113:1') && holds(x, '114:1')).sort((a, b) => a.all.length - b.all.length)[0];
      if (h) files[it.id] = { f: h.id, with: quls.slice(1).map((x) => x.id) };
      i += quls.length;
      continue;
    }
    // a single passage: the shortest recording that holds it and no other passage
    const h = H.filter((x) => holds(x, key) && Object.keys(QURAN).filter((k) => holds(x, k)).length === 1).sort((a, b) => a.all.length - b.all.length)[0];
    if (h) files[it.id] = { f: h.id };
    i++;
    continue;
  }
  let best = null;
  for (let k = 1; k <= 3 && i + k <= app.length; k++) {
    const run = app.slice(i, i + k);
    if (run.some((x) => x.q || x.cat !== it.cat)) break;
    const w = run.flatMap((x) => norm(x.t));
    for (const h of H) {
      const l = lcs(w, h.core);
      const s = Math.min(l / w.length, l / h.core.length);
      // each dhikr of a run must be in the recording
      if (s < SURE || !sameTime(w, h.core) || run.some((x) => lcs(norm(x.t), h.core) / norm(x.t).length < (k > 1 ? SURE_EACH : SURE))) continue;
      if (!best || s > best.s + 0.02) best = { h, k, s };
    }
  }
  if (best) {
    files[it.id] = { f: best.h.id, ...(best.k > 1 ? { with: app.slice(i + 1, i + best.k).map((x) => x.id) } : {}) };
    i += best.k;
  } else i++;
}

// --- a recording longer than its words (beyond what every recording has besides them) holds more
const used = [...new Set(Object.values(files).map((x) => x.f))];
const secs = {};
const bytes = {};
for (const id of used) {
  const a = JSON.parse(await cached(`${id}.audio.json`, `${AUDIO}/${id}.mp3`, 'audio'));
  bytes[id] = a.total;
  secs[id] = a.secs;
}
// the words said: a phrase marked "(three times)" inside the dhikr is said three times
const words = (id) => {
  const inner = [...H.find((h) => h.id === id).text.matchAll(/\(\(([\s\S]*?)\)\)/g)].map((m) => m[1]).join(' ');
  const thrice = [...inner.matchAll(/([^،,.(]+)\((?:ثَلاَثَاً|ثلاثاً|ثلاثا|ثَلاَثاً)\)/g)].reduce((n, m) => n + 2 * norm(m[1]).length, 0);
  return H.find((h) => h.id === id).core.length + thrice;
};
// the usual length for so many words, from the recordings of plain text (not Quran, read slower)
const plain = used.filter((id) => !Object.values(files).some((x) => x.f === id && app.find((a) => files[a.id] === x)?.q));
const n = plain.length;
const mx = plain.reduce((s, id) => s + words(id), 0) / n;
const my = plain.reduce((s, id) => s + secs[id], 0) / n;
const slope = plain.reduce((s, id) => s + (words(id) - mx) * (secs[id] - my), 0) / plain.reduce((s, id) => s + (words(id) - mx) ** 2, 0);
const base = my - slope * mx;
const LONGER = 6; // seconds beyond the usual: more than a repetition or a breath
for (const [id, x] of Object.entries(files)) {
  if (app.find((a) => a.id === id).q) continue;
  const extra = secs[x.f] - (base + slope * words(x.f));
  if (extra > LONGER) {
    console.log(`  not used: #${x.f} for ${id} is ${extra.toFixed(0)} s longer than its words`);
    delete files[id];
  }
}

await cutTheRest();

const covered = new Set(Object.entries(files).flatMap(([id, x]) => [id, ...(x.with ?? [])]));
const missing = app.filter((a) => !covered.has(a.id)).map((a) => a.id);
for (const f of new Set(Object.values(files).map((x) => x.f))) bytes[f] ??= JSON.parse(await cached(`${f}.audio.json`, `${AUDIO}/${f}.mp3`, 'audio')).total;
const total = [...new Set(Object.values(files).map((x) => x.f))].reduce((s, f) => s + bytes[f], 0);
writeFileSync('public/adhkar-audio.json', JSON.stringify({ reader: { ar: 'حمد الدريهم', en: 'Hamad Al-Duraihim' }, source: 'hisnmuslim.com', url: AUDIO, bytes: total, files }));
console.log(`${covered.size} of ${app.length} adhkar read by the reader (${Object.keys(files).length} recordings); the device's voice: ${missing.join(' ') || 'none'}`);
console.log(`usual length: ${base.toFixed(1)} s + ${slope.toFixed(2)} s a word; ${(total / 1e6).toFixed(1)} MB in all`);

// --- cutting: the adhkar no whole recording reads

/** The recording as 16 kHz mono samples. */
async function samples(id) {
  const path = `${CACHE}/${id}.mp3`;
  if (!existsSync(path)) {
    const r = await fetch(`${AUDIO}/${id}.mp3`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`#${id}: HTTP ${r.status}`);
    writeFileSync(path, Buffer.from(await r.arrayBuffer()));
  }
  let raw = new Uint8Array(readFileSync(path));
  // the ID3 tag (with its cover picture) is not sound; the browser's timeline also starts after it
  if (raw[0] === 0x49 && raw[1] === 0x44 && raw[2] === 0x33) raw = raw.subarray(10 + ((raw[6] << 21) | (raw[7] << 14) | (raw[8] << 7) | raw[9]));
  const { MPEGDecoder } = await import('mpg123-decoder');
  const dec = new MPEGDecoder();
  await dec.ready;
  const parts = [];
  let rate = 0;
  for (let i = 0; i < raw.length; i += 16384) {
    const r = dec.decode(raw.subarray(i, i + 16384));
    if (r.samplesDecoded) { parts.push(r.channelData[0].slice()); rate = r.sampleRate; }
  }
  dec.free();
  const src = new Float32Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) { src.set(x, o); o += x.length; }
  const n = Math.floor((src.length * 16000) / rate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i * rate) / 16000, k = Math.floor(t), f = t - k;
    out[i] = src[k] * (1 - f) + (src[k + 1] ?? src[k]) * f;
  }
  return out;
}

/** The reader's phrases: sound between pauses of at least PAUSE seconds, with the pauses around it. */
function phrases(a) {
  const FRAME = 320; // 20 ms
  const rms = [];
  for (let i = 0; i + FRAME <= a.length; i += FRAME) {
    let e = 0;
    for (let j = i; j < i + FRAME; j++) e += a[j] * a[j];
    rms.push(Math.sqrt(e / FRAME));
  }
  const loud = [...rms].sort((x, y) => x - y)[Math.floor(rms.length * 0.9)];
  const quiet = Math.max(0.004, loud * 0.12);
  const PAUSE = 0.22 / 0.02; // frames
  const out = [];
  let start = -1, silent = 0;
  for (let i = 0; i <= rms.length; i++) {
    const on = i < rms.length && rms[i] > quiet;
    if (on) { if (start < 0) start = i; silent = 0; continue; }
    if (start < 0) continue;
    if (++silent >= PAUSE || i === rms.length) {
      const end = i - silent + 1;
      if ((end - start) * 0.02 >= 0.15) out.push({ from: start * 0.02, to: end * 0.02 });
      start = -1; silent = 0;
    }
  }
  return out;
}

var asr; // (var: the cutting runs above, before this line)
/** What the speech model hears in each phrase of a recording (kept in the cache: the model is slow). */
async function heard(id) {
  const path = `${CACHE}/${id}.phrases.json`;
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
  const a = await samples(id);
  if (!asr) {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = 'scripts/.cache/hf';
    asr = await pipeline('automatic-speech-recognition', 'aaqibhabib/whisper-base-ar-quran-onnx', { revision: 'fbf6820f87babc9ead58282a52c48c3577b50b77', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } });
  }
  const out = [];
  for (const p of phrases(a)) {
    const piece = new Float32Array(Math.round((p.to - p.from + 0.6) * 16000));
    piece.set(a.subarray(Math.round(p.from * 16000), Math.round(p.to * 16000)), Math.round(0.3 * 16000));
    const r = await asr(piece, { max_new_tokens: Math.min(200, Math.ceil((p.to - p.from) * 12) + 8) });
    out.push({ ...p, text: r.text.trim() });
  }
  writeFileSync(path, JSON.stringify({ secs: a.length / 16000, phrases: out }));
  return { secs: a.length / 16000, phrases: out };
}

/** How alike two words are, 0..1 (edit distance, without a leading "al"): to follow the model's hearing. */
function alike(x, y) {
  const a = x.replace(/^ال/, ''), b = y.replace(/^ال/, '');
  if (a === b) return 1;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return 1 - d[b.length] / Math.max(a.length, b.length);
}

/**
 * Which words of the recording's text each heard phrase reads. The model's hearing only places the
 * phrases in the text (an alignment that allows its slips); the words given back are the text's own.
 * Text words between two phrases go to the nearer one. Phrases the text does not hold (the chapter's
 * title the reader announces) read none.
 */
function textOfPhrases(ps, text) {
  const A = [];
  ps.forEach((p, k) => norm(p.text).forEach((w) => A.push({ w, k })));
  const n = A.length, m = text.length;
  const S = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const sim = alike(A[i - 1].w, text[j - 1]);
      S[i][j] = Math.max(S[i - 1][j], S[i][j - 1], sim >= 0.6 ? S[i - 1][j - 1] + sim : 0);
    }
  const at = Array.from({ length: ps.length }, () => []); // text indices per phrase
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const sim = alike(A[i - 1].w, text[j - 1]);
    if (sim >= 0.6 && Math.abs(S[i][j] - (S[i - 1][j - 1] + sim)) < 1e-4) { at[A[i - 1].k].push(j - 1); i--; j--; }
    else if (S[i - 1][j] >= S[i][j - 1]) i--;
    else j--;
  }
  const spans = at.map((js, k) => ({ lo: Math.min(...js), hi: Math.max(...js), sure: js.length / Math.max(1, norm(ps[k].text).length) }));
  // the text words no phrase matched, to the phrase before or after them
  const placed = spans.filter((x) => x.lo <= x.hi);
  for (let q = 0; q < placed.length; q++) {
    const next = placed[q + 1];
    if (next && next.lo > placed[q].hi + 1) {
      const mid = Math.floor((placed[q].hi + next.lo) / 2);
      next.lo = mid + 1;
      placed[q].hi = mid;
    }
  }
  return spans.map((x) => (x.lo <= x.hi ? text.slice(x.lo, x.hi + 1) : []));
}

async function cutTheRest() {
  const covered = new Set(Object.entries(files).flatMap(([id, x]) => [id, ...(x.with ?? [])]));
  const verses = JSON.parse(readFileSync('public/quran/search.json', 'utf8'));
  const ayahs = (s, a, b) => Array.from({ length: b - a + 1 }, (_, k) => verses[`${s}:${a + k}`]).join(' ');
  const BASMALA = 'بسم الله الرحمن الرحيم';
  const surahEnd = { 112: 4, 113: 5, 114: 6 };
  /** the words a dhikr is heard as (a surah with the basmala the reader says before it) */
  const said = (x) => norm(x.q ? (x.q[0] >= 112 ? BASMALA + ' ' : '') + ayahs(x.q[0], x.q[1], x.q[2] ?? surahEnd[x.q[0]]) : x.t);
  // a joining "wa" the reader says before a word that the dhikr starts without
  const bare = (w) => w.map((x) => (x.length > 3 && x.startsWith('و') ? x.slice(1) : x));
  const texts = new Map();

  for (let i = 0; i < app.length; i++) {
    if (covered.has(app[i].id)) continue;
    // with the dhikr after it, when it is missing too and said with it (Falaq and Nas after prayer)
    const run = [app[i]];
    if (app[i + 1] && !covered.has(app[i + 1].id) && app[i + 1].cat === app[i].cat && app[i].q && app[i + 1].q) run.push(app[i + 1]);
    const want = run.flatMap(said);
    const cands = H.filter((h) => lcs(bare(want), bare(h.all)) / want.length >= SURE)
      // already heard first (the model is slow), then the shortest
      .sort((a, b) => existsSync(`${CACHE}/${b.id}.phrases.json`) - existsSync(`${CACHE}/${a.id}.phrases.json`) || a.all.length - b.all.length).slice(0, 12);
    let best = null;
    for (const h of cands) {
      const { phrases: ps } = await heard(h.id);
      if (!texts.has(h.id)) texts.set(h.id, textOfPhrases(ps, h.all));
      const words = texts.get(h.id);
      for (let a = 0; a < ps.length; a++) {
        let got = [];
        for (let b = a; b < ps.length && b < a + 40; b++) {
          got = got.concat(words[b]);
          if (!got.length) continue;
          // exact words first; a joining "wa" costs more than a slip of the hearing
          for (const [loose, W, G] of [[false, want, got], [true, bare(want), bare(got)]]) {
            const l = lcs(W, G);
            const sc = Math.min(l / W.length, l / G.length) - (loose ? 0.1 : 0);
            if (sc >= SURE - (loose ? 0.1 : 0) && sameTime(want, got) && (!best || sc > best.sc + 0.001)) best = { sc, h, a, b, ps, got };
          }
        }
      }
    }
    if (!best) { console.log(`  ${run.map((x) => x.id).join('+')}: not found in any recording`); continue; }
    const { ps, a, b, h, sc, got } = best;
    // cut in the middle of the pauses around the phrases (at most 0.4 s of them)
    const from = Math.max(a ? (ps[a - 1].to + ps[a].from) / 2 : 0, ps[a].from - 0.4);
    const to = Math.min(b + 1 < ps.length ? (ps[b].to + ps[b + 1].from) / 2 : ps[b].to + 0.4, ps[b].to + 0.4);
    files[run[0].id] = { f: h.id, from: +from.toFixed(2), to: +to.toFixed(2), ...(run.length > 1 ? { with: run.slice(1).map((x) => x.id) } : {}) };
    for (const x of run) covered.add(x.id);
    console.log(`  ${run.map((x) => x.id).join('+')}: #${h.id} ${from.toFixed(1)}–${to.toFixed(1)} s (${(sc * 100).toFixed(0)} %): ${got.join(' ')}`);
    i += run.length - 1;
  }
}
