/**
 * Reads an EPUB file (a zip of web pages with a table of contents) into chapters of plain text.
 * Only text is taken from it: no markup, script, style or link of the file reaches the app's pages.
 */
import { BookError, headingMarks, lengthMarks, toChapters, type Block, type Book, type Mark } from './book';

// ---------------------------------------------------------------- zip
interface Entry { method: number; packed: number; offset: number }

/** The files of a zip, unpacked when asked for. */
export function openZip(bytes: Uint8Array): { names: string[]; read: (name: string) => Promise<Uint8Array | null> } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // the directory's address is in the record that ends the file (a comment may follow it)
  let end = bytes.length - 22;
  const stop = Math.max(0, end - 65535);
  while (end >= stop && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < stop) throw new BookError('format');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const files = new Map<string, Entry>();
  const utf8 = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw new BookError('format');
    const n = v.getUint16(p + 28, true);
    files.set(utf8.decode(bytes.subarray(p + 46, p + 46 + n)), {
      method: v.getUint16(p + 10, true), packed: v.getUint32(p + 20, true), offset: v.getUint32(p + 42, true),
    });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return {
    names: [...files.keys()],
    async read(name) {
      const e = files.get(name);
      if (!e) return null;
      if (e.offset + 30 > bytes.length || v.getUint32(e.offset, true) !== 0x04034b50) throw new BookError('format');
      const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
      const data = bytes.slice(start, start + e.packed);
      if (e.method === 0) return data;
      if (e.method !== 8) throw new BookError('format');
      try {
        const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(out).arrayBuffer());
      } catch {
        throw new BookError('format');
      }
    },
  };
}

/** A link inside the book, from the file it is in: the file it leads to, and the place in it. */
export function resolveHref(from: string, href: string): { file: string; id: string } {
  const [path, id = ''] = href.split('#');
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  if (!path) return { file: from, id: dec(id) };
  const parts = from.split('/').slice(0, -1);
  for (const x of dec(path).split('/')) {
    if (x === '..') parts.pop();
    else if (x && x !== '.') parts.push(x);
  }
  return { file: parts.join('/'), id: dec(id) };
}

// ---------------------------------------------------------------- pages
function parsePage(src: string): Document {
  const x = new DOMParser().parseFromString(src, 'application/xhtml+xml');
  // not well-formed (or it uses named HTML entities): read it as a browser would
  return x.getElementsByTagName('parsererror').length ? new DOMParser().parseFromString(src, 'text/html') : x;
}
const parseXml = (src: string) => new DOMParser().parseFromString(src, 'application/xml');
const all = (root: Document | Element, name: string) => [...root.getElementsByTagNameNS('*', name)];

const SKIP = new Set(['script', 'style', 'head', 'svg', 'nav', 'template', 'noscript']);
const BLOCKS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'blockquote', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'td',
  'th', 'thead', 'tbody', 'figure', 'figcaption', 'pre', 'hr', 'body', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);

/** Adds a page's text to `blocks`; `ids` gets where each of its anchors is. */
function readPage(doc: Document, blocks: Block[], ids: Map<string, number>) {
  let buf = '';
  const flush = (k: Block['k']) => {
    const t = buf.replace(/[ \t\r\n\f]+/g, ' ').trim();
    if (t) blocks.push({ k, t });
    buf = '';
  };
  const walk = (node: Node, k: Block['k']) => {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) { buf += node.nodeValue ?? ''; return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const name = el.localName.toLowerCase();
    if (SKIP.has(name)) return;
    if (name === 'br') { flush(k); return; }
    const isBlock = BLOCKS.has(name);
    if (isBlock) flush(k);
    const id = el.getAttribute('id') ?? (name === 'a' ? el.getAttribute('name') : null);
    if (id && !ids.has(id)) ids.set(id, blocks.length);
    const own: Block['k'] = /^h[1-6]$/.test(name) ? 'h' : name === 'blockquote' ? 'q' : k;
    el.childNodes.forEach((c) => walk(c, own));
    if (isBlock) flush(own);
  };
  const body = all(doc, 'body')[0];
  if (body) walk(body, 'p');
}

export async function parseEpub(bytes: Uint8Array): Promise<Book> {
  const zip = openZip(bytes);
  const read = async (name: string) => {
    const b = await zip.read(name);
    return b && new TextDecoder().decode(b);
  };
  const container = await read('META-INF/container.xml');
  const opfPath = container && all(parseXml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && (await read(opfPath));
  if (!opfPath || !opfText) throw new BookError('format');
  const opf = parseXml(opfText);

  const items = new Map(
    all(opf, 'item').map((e) => [
      e.getAttribute('id') ?? '',
      { file: resolveHref(opfPath, e.getAttribute('href') ?? '').file, type: e.getAttribute('media-type') ?? '', props: e.getAttribute('properties') ?? '' },
    ]),
  );
  const spine = all(opf, 'itemref').flatMap((e) => items.get(e.getAttribute('idref') ?? '') ?? []);
  // bought books are often locked to a shop's own reader (fonts alone may be too, which does not matter)
  const locked = await read('META-INF/encryption.xml');
  if (locked) {
    const names = new Set(all(parseXml(locked), 'CipherReference').map((e) => resolveHref('', e.getAttribute('URI') ?? '').file));
    if (spine.some((s) => names.has(s.file))) throw new BookError('protected');
  }

  const nav = [...items.values()].find((i) => i.props.split(' ').includes('nav'));
  const blocks: Block[] = [];
  const starts = new Map<string, { at: number; ids: Map<string, number> }>();
  for (const s of spine) {
    if (starts.has(s.file) || s === nav) continue;
    const src = await read(s.file);
    if (src === null) continue;
    const ids = new Map<string, number>();
    starts.set(s.file, { at: blocks.length, ids });
    readPage(parsePage(src), blocks, ids);
  }
  if (!blocks.some((b) => b.k !== 'h')) throw new BookError('empty');

  // the table of contents: EPUB 3 (a page with a <nav>), else EPUB 2 (an .ncx file)
  const marks: Mark[] = [];
  const mark = (from: string, title: string, href: string | null) => {
    if (!href) return;
    const { file, id } = resolveHref(from, href);
    const s = starts.get(file);
    if (s) marks.push({ title, at: s.ids.get(id) ?? s.at });
  };
  const navSrc = nav && (await read(nav.file));
  if (nav && navSrc) {
    const navs = all(parsePage(navSrc), 'nav');
    const toc = navs.find((n) => (n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type')) === 'toc') ?? navs[0];
    if (toc) for (const a of all(toc, 'a')) mark(nav.file, a.textContent ?? '', a.getAttribute('href'));
  }
  const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  const ncxSrc = !marks.length && ncx && (await read(ncx.file));
  if (ncx && ncxSrc) {
    for (const p of all(parseXml(ncxSrc), 'navPoint')) {
      const own = (name: string) => [...p.children].find((c) => c.localName === name);
      mark(ncx.file, own('navLabel')?.textContent ?? '', own('content')?.getAttribute('src') ?? null);
    }
  }

  const meta = (name: string) => (all(opf, name)[0]?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const title = meta('title');
  const use = marks.length > 1 ? marks : headingMarks(blocks);
  return { title, author: meta('creator'), chapters: toChapters(blocks, use.length ? use : lengthMarks(blocks), title || '—') };
}
