/**
 * Quran Foundation content API (translations, tafsir, word meanings).
 * Used only to DOWNLOAD content once; everything is cached locally afterwards.
 * The Quranic text itself is bundled and never fetched.
 */
export const QF_API = 'https://api.quran.com/api/v4';

export class OfflineError extends Error {
  constructor() {
    super('offline');
  }
}

export async function apiJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(QF_API + path, { signal, headers: { accept: 'application/json' } });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new OfflineError();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/**
 * Convert the API's limited HTML to safe plain text with paragraph breaks.
 * Footnote markers (<sup foot_note=…>) are removed.
 */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  doc.querySelectorAll('sup').forEach((s) => s.remove());
  doc.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  doc.querySelectorAll('p, div, h1, h2, h3, h4, li').forEach((b) => b.append('\n'));
  return (doc.body.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}
