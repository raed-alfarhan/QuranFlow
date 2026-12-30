import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { chapter, getBasmala } from '../../quran/data';
import { useI18n } from '../../i18n';
import { ErrorNote, Spinner } from '../../components/ui';
import { usePage } from './usePage';
import { useSettings } from '../../store/settings';
import { applyFonts, ayahEnd } from '../../services/fonts';
import type { PageData, Word } from '../../quran/types';

/**
 * How the recitation check shows one word of the page (undefined: as in the reader). Only classes and
 * the word's own text change, never its width, so the page keeps the mushaf's lines.
 */
export interface WordView {
  className: string;
  /** index in the recited range, passed to onIndexTap */
  i?: number;
  /** the word's text with marks inside (same letters) */
  content?: ReactNode;
  /** a word the reciter added after this one, shown above it */
  extra?: string;
}
export type WordViewFn = (w: Word) => WordView | undefined;

/**
 * One Madinah-mushaf page rendered as selectable Unicode text, line for line.
 * Words are <span class="w" data-k="s:a"> separated by real spaces, so any
 * selection copies correctly. Each line is justified to the page width; lines
 * whose text would overflow are scaled down individually, and lines that are
 * naturally short (end of a surah, first two pages) are centred.
 *
 * It is the same page everywhere (reading, recitation check, a saved result) and at every size: text
 * size never moves a word to another line. All its measures are multiples of the CSS variable --zoom
 * (default 1), which magnifies the page as a whole. fill: spread the lines over the height of the
 * reader's slot.
 */
export const MushafPage = memo(function MushafPage({ page, fill, onWordTap, wordView, onIndexTap }: { page: number; fill?: boolean; onWordTap: (key: string) => void; wordView?: WordViewFn; onIndexTap?: (i: number) => void }) {
  const { data, error, retry } = usePage(page);
  const { t, num } = useI18n();
  if (error) return <div className="mushaf-page"><ErrorNote message={t('reader.pageError')} onRetry={retry} /></div>;
  if (!data) return <div className="mushaf-page"><Spinner /></div>;
  return (
    <div className="mushaf-page">
      <div className="page-frame">
        <PageLines data={data} fill={fill} onWordTap={onWordTap} wordView={wordView} onIndexTap={onIndexTap} />
        <div className="page-foot">
          <span>{t('fmt.juz', { n: data.juz })}</span>
          <span className="pg">{num(page)}</span>
          <span>{t('fmt.hizb', { n: data.hizb })}</span>
        </div>
      </div>
    </div>
  );
});

/** a length that follows the page's magnification */
const z = (px: number) => `calc(var(--zoom, 1) * ${Math.round(px * 100) / 100}px)`;

/** the frame around the text (padding and border: .page-frame), and the footer under it */
const FRAME_X = 26;
const FRAME_Y = 56;

interface Fit {
  base: number;
  lines: { size: number; centered: boolean }[];
}

function PageLines({ data, fill, onWordTap, wordView, onIndexTap }: { data: PageData; fill?: boolean; onWordTap: (key: string) => void; wordView?: WordViewFn; onIndexTap?: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const quranFont = useSettings((s) => s.quranFont);
  const textFont = useSettings((s) => s.textFont);

  // Track the room for the text, unmagnified: from what holds the page, whose size --zoom does not change.
  useLayoutEffect(() => {
    const host = ref.current?.closest<HTMLElement>('.mushaf-page');
    if (!host) return;
    const slot = fill ? host.closest<HTMLElement>('.slot') : null;
    const measure = () => {
      const h = getComputedStyle(host);
      setWidth(Math.floor(host.clientWidth - parseFloat(h.paddingLeft) - parseFloat(h.paddingRight) - FRAME_X));
      if (!slot) return;
      const s = getComputedStyle(slot);
      setHeight(Math.floor(slot.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) - parseFloat(h.paddingTop) - parseFloat(h.paddingBottom) - FRAME_Y));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    if (slot) ro.observe(slot);
    return () => ro.disconnect();
  }, [fill]);

  // Measure natural line widths at a reference size, then fit.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || width <= 0) return;
    let cancelled = false;
    // measure only once the chosen font is in effect (another font gives other widths)
    void applyFonts(quranFont, textFont).then(() => {
      if (cancelled || !ref.current) return;
      const REF = 20;
      el.classList.add('measuring');
      const spans = [...el.querySelectorAll<HTMLElement>('.mline > .lt')];
      const naturals = spans.map((s) => {
        s.style.fontSize = REF + 'px';
        const w = s.getBoundingClientRect().width;
        s.style.fontSize = '';
        return w;
      });
      el.classList.remove('measuring');
      const ratios = naturals.map((w) => (w > 0 ? width / w : 0)).filter((r) => r > 0);
      if (!ratios.length) return;
      const sorted = [...ratios].sort((a, b) => a - b);
      // Base size: the typical full line fills the width exactly.
      const median = sorted[Math.floor(sorted.length / 2)];
      const special = data.page <= 2;
      const baseRatio = special ? Math.min(median, sorted[0] * 1.0) * 0.82 : median;
      const base = Math.min(REF * baseRatio, 64);
      const lines = naturals.map((w) => {
        if (!w) return { size: base, centered: true };
        const r = width / w; // size multiplier that makes this line exactly fill
        const fitSize = REF * r;
        return { size: Math.min(base, fitSize * 0.995), centered: special || r / median > 1.33 };
      });
      setFit({ base, lines });
    });
    return () => { cancelled = true; };
  }, [width, data, quranFont, textFont]);

  let ayahLine = 0;
  // the mushaf's spacing; in the reader, opened up (a little) so that the page fills the screen
  const lineHeight = fit ? Math.max(fit.base * 1.95, Math.min(fit.base * 2.5, height / data.lines.length)) : undefined;
  const row = lineHeight ? { height: z(lineHeight), lineHeight: z(lineHeight) } : undefined;
  return (
    <div
      ref={ref}
      className="page-lines quran"
      style={{ fontSize: z(fit?.base ?? 20), visibility: fit ? 'visible' : 'hidden', minHeight: lineHeight ? z(lineHeight * data.lines.length) : undefined }}
      onClick={(e) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return; // user is selecting text to copy
        const w = (e.target as HTMLElement).closest<HTMLElement>('.w');
        if (w?.dataset.i && onIndexTap) onIndexTap(Number(w.dataset.i));
        else if (w?.dataset.k) onWordTap(w.dataset.k);
      }}
    >
      {data.lines.map((line) => {
        if (line.type === 'surah') {
          const c = chapter(line.surah);
          return (
            <div key={line.n} className="mline header-line" style={row}>
              <span className="lt" style={{ display: 'none' }} />
              <div className="surah-header"><span>سُورَةُ {c.ar}</span></div>
            </div>
          );
        }
        if (line.type === 'basmala') {
          return (
            <div key={line.n} className="mline basmala-line" style={row}>
              <span className="lt" style={{ display: 'none' }} />
              {getBasmala()}
            </div>
          );
        }
        const lf = fit?.lines[data.lines.indexOf(line)];
        ayahLine++;
        return (
          <div key={line.n} className={`mline ${lf?.centered ? 'centered' : ''}`} style={lf ? { fontSize: z(lf.size), ...row } : undefined} data-line={ayahLine}>
            <span className="lt">
              {line.words.map((w, i) => {
                const v = wordView?.(w);
                return (
                  <span key={i}>
                    {i > 0 && ' '}
                    <span className={(w.e ? 'w e' : 'w') + (v ? ' ' + v.className : '')} data-k={w.k} data-i={v?.i} data-extra={v?.extra}>
                      {w.e ? ayahEnd(w.t, quranFont) : v?.content ?? w.t}
                    </span>
                  </span>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}
