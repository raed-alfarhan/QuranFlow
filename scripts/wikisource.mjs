// Pages of Arabic Wikisource, politely: one request at a time, and waiting when asked to.
const UA = { headers: { 'User-Agent': 'hadith-text-check/1.0' } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(q) {
  for (let t = 0; t < 6; t++) {
    const r = await fetch('https://ar.wikisource.org/w/api.php?format=json&formatversion=2&' + q, UA);
    if (r.ok) { await wait(1200); return r.json(); }
    await wait(1000 * (Number(r.headers.get('retry-after')) || 10));
  }
  throw new Error('Wikisource: ' + q.slice(0, 80));
}
const more = (j) => (j.continue ? Object.entries(j.continue).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('') : '');

/** Every page whose title starts so: [{ title, text }] */
export async function wikiPages(prefix) {
  const titles = [], out = [];
  for (let c = ''; c !== null; ) {
    const j = await api('action=query&list=allpages&aplimit=500&apfilterredir=nonredirects&apprefix=' + encodeURIComponent(prefix) + c);
    titles.push(...j.query.allpages.map((x) => x.title));
    c = more(j) || null;
  }
  for (let i = 0; i < titles.length; i += 20) {
    const some = titles.slice(i, i + 20), got = {};
    for (let c = ''; c !== null; ) {
      const j = await api('action=query&prop=revisions&rvprop=content&rvslots=main&titles=' + encodeURIComponent(some.join('|')) + c);
      for (const p of j.query.pages) if (p.revisions) got[p.title] = p.revisions[0].slots.main.content;
      c = more(j) || null;
    }
    for (const t of some) if (got[t]) out.push({ title: t, text: got[t] });
  }
  return out;
}
