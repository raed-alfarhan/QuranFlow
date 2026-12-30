import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { BOOK_SCALE_MAX, BOOK_SCALE_MIN, useSettings, type Theme } from '../../store/settings';
import { useStepBack } from '../../services/back';
import { copyText, shareText } from '../../services/share';
import { Icon } from '../../components/Icon';
import { ErrorNote, Sheet, Spinner, toast } from '../../components/ui';
import type { Block } from './book';
import { chapterBlocks, chapterText, useLibrary, type BookInfo } from './store';

const THEMES: Theme[] = ['system', 'light', 'sepia', 'dark'];

/** The paragraphs. (Drawn again only when they or the bookmarks change, not at every scroll.) */
const Paragraphs = memo(function Paragraphs({ blocks, marked, found, num }: { blocks: Block[]; marked: ReadonlySet<number>; found: number | null; num: (n: string) => string }) {
  return (
    <>
      {blocks.map((b, k) => {
        const p = { 'data-b': k, dir: 'auto' as const, className: [found === k && 'found', marked.has(k) && 'marked', b.k === 'n' && 'note'].filter(Boolean).join(' ') || undefined };
        if (b.k === 'h') return <h2 key={k} {...p}>{b.t}</h2>;
        if (b.k === 'q') return <blockquote key={k} {...p}>{b.t}</blockquote>;
        return <p key={k} {...p}>{b.n && <span className="hadith-n">{num(b.n)}</span>}{b.t}</p>;
      })}
    </>
  );
});

/** One chapter to read. The place reached is kept as it scrolls; a tap on a paragraph opens what can be done with it. */
export function ChapterText({ book, i }: { book: BookInfo; i: number }) {
  const { t, num, numeral } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [params] = useSearchParams();
  const [blocks, setBlocks] = useState<Block[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [options, setOptions] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const setPlace = useLibrary((s) => s.setPlace);
  const marks = useLibrary((s) => s.marks);
  const toggleMark = useLibrary((s) => s.toggleMark);
  const { bookScale, theme, set } = useSettings();
  const box = useRef<HTMLDivElement>(null);
  /** Looking something up (a search result, a bookmark) does not move the place one is reading at, until one reads on from there. */
  const visit = useRef<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const info = book.chapters[i];
  const target = params.get('b');
  const marked = useMemo(() => new Set(marks.filter((m) => m.book === book.id && m.chapter === i).map((m) => m.block)), [marks, book.id, i]);
  // where to open: the search result or bookmark, else the place left here
  const start = useMemo(() => {
    if (target !== null) return Number(target) || 0;
    const p = useLibrary.getState().places[book.id];
    return p?.chapter === i ? p.block : 0;
  }, [target, book.id, i]);

  useEffect(() => {
    let alive = true;
    chapterBlocks(book, i).then((b) => alive && setBlocks(b), () => alive && setFailed(true));
    return () => { alive = false; };
  }, [book, i]);

  /** The first block on screen, and how far down the chapter the screen is. */
  const measure = () => {
    const el = box.current;
    if (!el) return null;
    const top = el.getBoundingClientRect().top + 8;
    const items = el.querySelectorAll<HTMLElement>('[data-b]');
    let lo = 0, hi = items.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (items[mid].getBoundingClientRect().bottom > top) hi = mid;
      else lo = mid + 1;
    }
    const room = el.scrollHeight - el.clientHeight;
    return { block: el.scrollTop < 8 ? 0 : lo, part: room > 8 ? Math.min(1, el.scrollTop / room) : 1 };
  };
  const track = () => {
    const m = measure();
    if (!m) return;
    if (bar.current) bar.current.style.transform = `scaleX(${m.part})`;
    const el = box.current;
    if (visit.current !== null && el && Math.abs(el.scrollTop - visit.current) < 1.5 * el.clientHeight) return;
    visit.current = null;
    setPlace(book.id, { chapter: i, ...m });
  };
  const toBlock = (b: number) => {
    const el = box.current?.querySelector<HTMLElement>(`[data-b="${b}"]`);
    if (el && box.current) box.current.scrollTop += el.getBoundingClientRect().top - box.current.getBoundingClientRect().top - 12;
  };
  useLayoutEffect(() => {
    if (!blocks) return;
    if (start > 0) toBlock(start);
    visit.current = target !== null ? box.current?.scrollTop ?? 0 : null;
    track();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, start]);

  /** Another size: the text on screen stays there. */
  const resize = (by: number) => {
    const at = measure()?.block ?? 0;
    set({ bookScale: Math.min(BOOK_SCALE_MAX, Math.max(BOOK_SCALE_MIN, Math.round((bookScale + by) * 10) / 10)) });
    requestAnimationFrame(() => { if (at > 0) toBlock(at); });
  };
  const go = (to: number) => navigate(`/seerah/${book.id}/${to + 1}`, { replace: true });

  const mark = (block: number) => {
    const b = blocks?.[block];
    if (b) toast(t(toggleMark({ book: book.id, chapter: i, block, text: b.t.slice(0, 160) }) ? 'reader.bookmarkAdded' : 'reader.bookmarkRemoved'));
  };
  const onTap = (e: React.MouseEvent) => {
    if (window.getSelection()?.toString()) return; // the user is selecting text to copy
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-b]');
    if (el) setPicked(Number(el.dataset.b));
  };
  const cur = picked === null ? null : blocks?.[picked] ?? null;
  const cite = (b: Block) => `${b.t}\n[${book.title}${b.n ? `، ${t('seerah.hadithNo', { n: numeral(b.n) })}` : `، ${info.title}`}]`;
  const copy = async (text: string | Promise<string>) => {
    setPicked(null);
    setOptions(false);
    try { await copyText(await text); toast(t('common.copied')); } catch (e) { console.error(e); toast(t('common.error')); }
  };

  return (
    <div className="book-reader">
      <header className="book-bar">
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <button className="titles" onClick={() => navigate(`/seerah/${book.id}`, { replace: true })} aria-label={t('seerah.contents')}>
          <div className="t1" dir="auto">{info.title}</div>
          <div className="t2">{book.title} · {num(i + 1)} / {num(book.chapters.length)}</div>
        </button>
        <button className="icon-btn" onClick={() => mark(measure()?.block ?? 0)} aria-label={t('seerah.mark')}><Icon name="bookmark" /></button>
        <button className="icon-btn" onClick={() => setOptions(true)} aria-label={t('reader.options')}><Icon name="sliders" /></button>
        <div className="book-line"><div ref={bar} /></div>
      </header>
      <div className="book-scroll" ref={box} onScroll={track} style={{ ['--book-scale' as string]: bookScale }}>
        {failed ? <ErrorNote message={t('common.error')} /> : !blocks ? <Spinner /> : (
          <article className="book-text" onClick={onTap}>
            <h1 dir="auto">{info.title}</h1>
            <Paragraphs blocks={blocks} marked={marked} found={target !== null ? start : null} num={numeral} />
            <div className="row book-turn">
              <button className="btn secondary grow" disabled={i === 0} onClick={() => go(i - 1)}><Icon name="back" className="flip-rtl" size={18} /> {t('common.previous')}</button>
              <button className="btn grow" disabled={i === book.chapters.length - 1} onClick={() => go(i + 1)}>{t('common.next')} <Icon name="chevron" className="flip-rtl" size={18} /></button>
            </div>
            {book.chapters[i + 1] && <p className="muted small center" dir="auto" style={{ margin: 0 }}>{book.chapters[i + 1].title}</p>}
          </article>
        )}
      </div>

      <Sheet open={cur !== null} onClose={() => setPicked(null)}>
        {cur && picked !== null && (
          <>
            <p className="book-snippet clip2 muted" dir="auto" style={{ marginTop: 0 }}>{cur.t.slice(0, 200)}</p>
            <div className="list">
              <button className="list-item" onClick={() => { setPicked(null); mark(picked); }}><Icon name="bookmark" /> <span className="grow">{t(marked.has(picked) ? 'seerah.unmark' : 'seerah.mark')}</span></button>
              <button className="list-item" onClick={() => void copy(cur.t)}><Icon name="copy" /> <span className="grow">{t('seerah.copy')}</span></button>
              <button className="list-item" onClick={() => void copy(cite(cur))}><Icon name="copy" /> <span className="grow">{t('seerah.copyRef')}</span></button>
              <button className="list-item" onClick={() => { setPicked(null); void shareText(cite(cur)).catch(() => undefined); }}><Icon name="share" /> <span className="grow">{t('common.share')}</span></button>
            </div>
            <p className="muted small" style={{ margin: '10px 4px 0' }}>{t('seerah.selectHint')}</p>
          </>
        )}
      </Sheet>
      <Sheet open={options} onClose={() => setOptions(false)} title={t('reader.options')}>
        <div className="row" style={{ marginBottom: 6 }}>
          <span className="grow">{t('seerah.textSize')}</span>
          <button className="icon-btn" onClick={() => resize(-0.1)} disabled={bookScale <= BOOK_SCALE_MIN} aria-label={t('reader.smaller')}><Icon name="minus" /></button>
          <span style={{ minWidth: 48, textAlign: 'center' }}>{t('fmt.percent', { n: Math.round(bookScale * 100) })}</span>
          <button className="icon-btn" onClick={() => resize(0.1)} disabled={bookScale >= BOOK_SCALE_MAX} aria-label={t('reader.larger')}><Icon name="plus" /></button>
        </div>
        <div className="section-title">{t('settings.theme')}</div>
        <div className="tabs">
          {THEMES.map((th) => (
            <button key={th} className={theme === th ? 'active' : ''} aria-pressed={theme === th} onClick={() => set({ theme: th })}>{t(`theme.${th}` as const)}</button>
          ))}
        </div>
        <div className="list">
          <button className="list-item" onClick={() => { setOptions(false); navigate(`/seerah/search?in=${book.id}`); }}><Icon name="search" /> <span className="grow">{t('seerah.search')}</span></button>
          <button className="list-item" onClick={() => void copy(chapterText(book, i))}><Icon name="copy" /> <span className="grow">{t('seerah.copyChapter')}</span></button>
        </div>
      </Sheet>
    </div>
  );
}
