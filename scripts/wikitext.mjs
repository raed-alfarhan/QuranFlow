/** Turns the markup of Arabic Wikisource into plain blocks: { k: 'h'|'p'|'n', t, level? } (heading, paragraph, note). */

/** Templates that stand for words: what the site shows for each. */
const WORDS = {
  صل: 'ﷺ', صلل: 'ﷺ', ص: 'ﷺ', 'صلى الله عليه وسلم': 'ﷺ', صس: 'عليه الصلاة والسلام', عهس: 'عليه السلام', 'عز وجل': 'عز وجل',
  عنه: 'رضي الله عنه', 'عنه ى': 'رضي الله تعالى عنه', عنها: 'رضي الله عنها', 'عنها ى': 'رضي الله تعالى عنها',
  عنهما: 'رضي الله عنهما', 'عنهما ى': 'رضي الله تعالى عنهما', عنهم: 'رضي الله عنهم', 'عنهم ى': 'رضي الله تعالى عنهم',
  عنهن: 'رضي الله عنهن', 'عنهن ى': 'رضي الله تعالى عنهن', رحمه: 'رحمه الله', 'رحمه ى': 'رحمه الله تعالى', بسملة: '\nبسم الله الرحمن الرحيم\n',
};
/** Page furniture: titles, navigation, quality marks. */
const DROP = /^(رأسية|صفحة فرعية|ترويسة|تصفحية|فهرس|نثر|هامش|هوامش|عنوان|مطبوعة|ويكيبيديا|TextQuality|السيرة الحلبية|زاد المعاد|البداية والنهاية|سيدنا محمد|مراجع|شعر|تعليق يسار)/;
/** Tags that only dress the text. */
const DRESS = /<\/?(?:center|div|span|font|small|big|b|i|u|p|poem|blockquote|sup|sub|noinclude|includeonly|onlyinclude|s)(?:\s[^>]*)?\/?>/gi;

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', laquo: '«', raquo: '»', ndash: '–', mdash: '—', zwnj: '\u200c', rlm: '', lrm: '' };
const tidy = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m))
  .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '').replace(/\s+/g, ' ').trim();

export function toBlocks(src, page) {
  const stop = (what) => { if (process.env.SURVEY) { console.log('?', what); return ''; } throw new Error(`${page}: ${what}`); };
  let s = src.replace(/<!--[\s\S]*?-->/g, '').replace(/__[^\s_]+__/g, '');

  // templates, innermost first
  for (let again = true; again; ) {
    again = false;
    s = s.replace(/\{\{([^{}]*)\}\}/g, (_, inner) => {
      again = true;
      const [name, ...args] = inner.split('|');
      const n = name.trim().replace(/_/g, ' ');
      if (n in WORDS) return WORDS[n];
      if (/^(قصيدة|بيت|أبيات)$/.test(n)) return '\n' + args.map((a) => a.replace(/^\s*\d+\s*=/, '').trim()).filter(Boolean).join(n === 'بيت' ? ' … ' : '\n') + '\n';
      if (/^(مردخ|مرد)$/.test(n)) return ` (${args[0].trim()})`; // where a quoted verse is
      if (DROP.test(n)) return '';
      return stop(`template {{${inner.slice(0, 80)}}}`);
    });
  }

  // notes: numbered in the text, told under the paragraph
  const notes = [];
  s = s.replace(/<ref[^>/]*\/>/gi, '').replace(/<\/?references[^>]*>/gi, '');
  s = s.replace(/<ref[^>]*>([\s\S]*?)<\/ref>/gi, (_, t) => { notes.push(t); return `\u0001${notes.length - 1}\u0002`; });
  s = s.replace(/<\/?ref[^>]*>/gi, ''); // one left open or closed twice: its words stay in the text

  const inline = (t) => tidy(
    t
      .replace(/\[\[\s*:?\s*(?:تصنيف|ملف|صورة|Category|File|Image)\s*:[^\]]*\]\]/gi, '')
      .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1')
      .replace(/\[https?:\S+\s+([^\]]*)\]/g, '$1')
      .replace(/'{2,}/g, '')
      .replace(DRESS, ' '),
  );
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/^-{4,}\s*$/gm, '');

  const blocks = [];
  let count = 0;
  for (const raw of s.split('\n')) {
    const line = raw.trim();
    if (!line || /^[=_\s]+$/.test(line)) continue; // (a rule drawn by hand)
    if (/^(\{\||\|\}|\|-|!)/.test(line)) { if (/[\u0621-\u064a]/.test(line.replace(/style|align|class/g, ''))) stop(`table: ${line.slice(0, 80)}`); continue; }
    const h = line.match(/^(=+)\s*(.*?)\s*\1\s*$/) ?? line.match(/^(=)\s*([^=]{1,80})$/); // (or left unclosed)
    const bold = !h && line.match(/^'''([^']{1,120})'''\s*:?$/);
    const cited = [];
    const text = inline((h ? h[2] : bold ? bold[1] : line.replace(/^[*#:;|]+\s*/, '')).replace(/\u0001(\d+)\u0002/g, (_, i) => { cited.push(notes[i]); return ` [${++count}]`; }));
    if (/\{\{|\}\}|\[\[|\]\]|<[a-z/]/i.test(text)) stop(`markup left: ${text.match(/.{0,40}(\{\{|\}\}|\[\[|\]\]|<[a-z/]).{0,40}/i)[0]}`);
    if (!text) continue;
    if (h || bold) blocks.push({ k: 'h', t: text, level: h ? h[1].length : 9 });
    else blocks.push({ k: 'p', t: text });
    cited.forEach((c, i) => blocks.push({ k: 'n', t: `[${count - cited.length + i + 1}] ${inline(c)}` }));
  }
  return blocks;
}

export const plainTitle = (t) => tidy(t.replace(/\{\{\s*(\S[^{}|]*?)\s*\}\}/g, (m, n) => WORDS[n] ?? m).replace(/صلى الله عليه وسلم/g, 'ﷺ').replace(/'{2,}/g, ''));
