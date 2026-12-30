import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { chapter, getMeta, juzOfPage, pageOf, parseKey, surahsOnPage, TOTAL_PAGES } from '../../quran/data';
import { useI18n } from '../../i18n';
import { SCALE_MAX, SCALE_MIN, useSettings } from '../../store/settings';
import { useReading } from '../../store/reading';
import { usePlayer, player } from '../../services/player';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/ui';
import { normalizeArabic, normalizeLatin } from '../../quran/normalize';
import { MushafPage } from './MushafPage';
import { PageTranslation } from './PageTranslation';
import { AyahSheet } from './AyahSheet';
import { ReaderOptions } from './ReaderOptions';
import { keepInView, usePinch, zoomSlot } from './zoom';
import type { VerseKey } from '../../quran/types';
import { useBackHandler } from '../../services/back';
import { TasmeeRunner, type RecitationDone, type RecitationView } from '../tasmee/TasmeeSession';
import { SessionSummary } from '../tasmee/SessionResult';
import type { TasmeeSession } from '../../store/tasmee';
import type { Word } from '../../quran/types';
import { useRecitationWordView } from '../tasmee/RecitationPages';
import { nextRange, parseRange, recitePath, restOfPage } from '../tasmee/link';
import type { RangeModel } from '../tasmee/engine/phonemize';

const NO_MODEL = { words: [] } as unknown as RangeModel;

const PAGES = Array.from({ length: TOTAL_PAGES }, (_, i) => i + 1);

export function Reader() {
  const params = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  // The recitation check runs here, on the page being read (?tasmee=surah:from-to, see tasmee/link.ts).
  const recite = useMemo(() => parseRange(search.get('tasmee')), [search]);
  const planId = search.get('plan') ?? undefined;
  const [view, setView] = useState<RecitationView | null>(null);
  const [reciting, setReciting] = useState(false);
  const checkView = useRecitationWordView(view?.model ?? NO_MODEL, view?.display ?? [], view?.extrasAfter);
  // Ayahs recited correctly in this sitting (earlier checks of it): shown; the rest of the page hidden.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const [lastTake, setLastTake] = useState<TasmeeSession | null>(null);
  const [takeOpen, setTakeOpen] = useState(false);
  const continuesAt = useRef<string | null>(null);
  const reciteKey = recite ? `${recite.surah}:${recite.from}-${recite.to}` : null;
  useEffect(() => {
    // a check that does not carry on from the last one (the ayah menu, the tab…) starts a new sitting
    if (recite && `${recite.surah}:${recite.from}` !== continuesAt.current) { setRevealed(new Set()); setLastTake(null); }
    continuesAt.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reciteKey]);
  const reciteView = useCallback(
    (w: Word) => {
      const v = checkView(w);
      if (v?.className !== 'out') return v;
      if (w.e || revealed.has(w.k)) return undefined; // ayah numbers, and what was recited correctly
      return { className: 'tw hidden' };
    },
    [checkView, revealed],
  );
  const { t, num, surahName } = useI18n();
  const lastPage = useReading((s) => s.lastPage);
  const setPosition = useReading((s) => s.setPosition);
  const mode = useSettings((s) => s.readerMode);
  const scale = useSettings((s) => s.quranScale);
  const setSettings = useSettings((s) => s.set);
  const playing = usePlayer((s) => s.current);
  const playerStatus = usePlayer((s) => s.status);

  const requested = clampPage(Number(params.page) || lastPage);
  const [current, setCurrent] = useState(requested);
  const [selected, setSelected] = useState<VerseKey | null>(null);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [jumpKey, setJumpKey] = useState(0);
  const [immersive, setImmersive] = useState(false);
  const pagerRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  /** the page on screen, as last scrolled to */
  const shown = useRef(0);
  const [optionsOpen, setOptionsOpen] = useState(false);

  const scrollToPage = useCallback((p: number, smooth = false) => {
    const el = slotRefs.current[p - 1];
    const pager = pagerRef.current;
    if (!el || !pager) return;
    shown.current = p;
    // only the pager moves, sideways: scrollIntoView could also shift what is around it
    // (and to a place, not by a distance: that would stop at the first page on the way, see scroll-snap-stop)
    pager.scrollTo({ left: pager.scrollLeft + el.getBoundingClientRect().left - pager.getBoundingClientRect().left, behavior: smooth ? 'smooth' : 'instant' });
    setCurrent(p);
  }, []);

  // Initial position / external navigation (index, search, bookmarks).
  useLayoutEffect(() => {
    // (the address also follows a swipe: the page is then already there, and must not be moved again)
    if (requested !== shown.current) scrollToPage(requested);
  }, [requested, scrollToPage]);

  // Track the visible page.
  useEffect(() => {
    const root = pagerRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > 0.6) {
            // a report can come late (a busy phone), after a jump to another page: only what is there now counts
            const off = e.target.getBoundingClientRect().left - root.getBoundingClientRect().left;
            if (Math.abs(off) > root.clientWidth * 0.4) continue;
            const p = Number((e.target as HTMLElement).dataset.page);
            shown.current = p;
            setCurrent(p);
          }
        }
      },
      { root, threshold: [0.6] },
    );
    slotRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    setPosition(current);
    if (Number(params.page) !== current) navigate(`/read/${current}${location.search}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // Follow the recitation onto the next page.
  useEffect(() => {
    if (!playing || playerStatus === 'idle') return;
    const { surah, ayah } = parseKey(playing);
    const p = pageOf(surah, ayah);
    if (p !== current) scrollToPage(p, true);
    // and down (or across, when magnified) the page to the ayah
    const id = setTimeout(() => keepInView(slotRefs.current[p - 1], `[data-k="${playing}"]`), p !== current ? 700 : 50);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // Text size: the page is magnified in place, around the fingers or the middle of the screen.
  const setScale = useCallback((next: number) => setSettings({ quranScale: next }), [setSettings]);
  const slotOnScreen = useCallback(() => slotRefs.current[shown.current - 1], []);
  usePinch(pagerRef, slotOnScreen, setScale);
  const zoomTo = (next: number) => {
    if (pagerRef.current) zoomSlot(pagerRef.current, slotOnScreen(), next);
    setScale(next);
  };

  // Full-screen reading: a tap on the page (not on a word) hides the bars; the class lives on <body>
  // so the app's bottom navigation hides too. The bars lie over the page, so it does not move.
  useEffect(() => {
    document.body.classList.toggle('immersive', immersive);
    return () => document.body.classList.remove('immersive');
  }, [immersive]);
  // back leaves full-screen reading first
  useBackHandler(immersive, () => setImmersive(false));
  const onPagerTap = (e: React.MouseEvent) => {
    if (recite || (e.target as HTMLElement).closest('.w, .tr-item, button, a, input')) return;
    setImmersive((v) => !v);
  };

  // --- the recitation check on this page
  /** A check ended: keep what was right on show, and start the next one after it. */
  const onReciteDone = useCallback(
    (d: RecitationDone) => {
      if (!recite) return;
      if (d.session) setLastTake(d.session);
      if (d.goodTo === null) return;
      const done = new Set(revealed);
      for (let a = recite.from; a <= d.goodTo; a++) done.add(`${recite.surah}:${a}`);
      setRevealed(done);
      const next = nextRange(recite, d.goodTo);
      if (next.surah === recite.surah && next.from === recite.from && next.to === recite.to) return;
      continuesAt.current = `${next.surah}:${next.from}`;
      navigate(recitePath(next, planId), { replace: true });
    },
    [recite, revealed, navigate, planId],
  );
  // taps on the page: while listening they belong to the check (show a hidden ayah, open a mistake);
  // otherwise a mistake opens, and any other word opens the ayah menu, as when reading
  const onReciteIndexTap = useCallback(
    (i: number) => {
      if (!view) return;
      if (view.active || view.hasDetail(i)) view.onWordTap(i);
      else setSelected(view.model.words[i].key as VerseKey);
    },
    [view],
  );
  const onReciteWordTap = useCallback((k: string) => { if (!view?.active) setSelected(k as VerseKey); }, [view]);
  const startRecite = () => {
    const first = parseKey(meta.pages[current - 1]);
    navigate(recitePath(restOfPage(first.surah, first.ayah)));
  };
  const exitRecite = useCallback(() => navigate(`/read/${current}`, { replace: true }), [navigate, current]);
  // back closes the check (when it is not listening: then back stops it, see TasmeeRunner)
  useBackHandler(!!recite, exitRecite);
  // the bottom navigation and the player make room for the check's controls
  useEffect(() => {
    document.body.classList.toggle('reciting', !!recite);
    if (recite) setImmersive(false);
    return () => document.body.classList.remove('reciting');
  }, [recite]);
  // follow the reciter: onto the page of the word being recited, and down the page to it
  const curWord = view ? view.display.findIndex((d) => d.current) : -1;
  const curKey = curWord >= 0 ? view!.model.words[curWord].key : null;
  useEffect(() => {
    if (!curKey) return;
    const { surah, ayah } = parseKey(curKey);
    const p = pageOf(surah, ayah);
    if (p !== current) scrollToPage(p, true);
    requestAnimationFrame(() => keepInView(slotRefs.current[p - 1], '.w.cur'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curKey, curWord]);

  const onWordTap = useCallback((k: string) => setSelected(k as VerseKey), []);
  const surahs = surahsOnPage(current);
  const headSurah = chapter(surahs[0] ?? 1);
  const meta = getMeta();

  const highlightCss = useMemo(() => {
    const rules: string[] = [];
    if (selected) rules.push(`.w[data-k="${selected}"]{background:var(--hl)}`);
    if (playing && playerStatus !== 'idle') rules.push(`.w[data-k="${playing}"]{background:var(--hl-play)}`, `.tr-item[data-k="${playing}"]{background:var(--hl-play);border-radius:10px}`);
    return rules.join('');
  }, [selected, playing, playerStatus]);

  const playPage = () => {
    if (playerStatus === 'playing') return player.pause();
    if (playerStatus === 'paused') return void player.resume();
    const first = parseKey(meta.pages[current - 1]);
    void player.play({ surah: first.surah, from: first.ayah, to: chapter(first.surah).verses });
  };

  return (
    <div className="reader">
      <style>{highlightCss}</style>
      {recite ? (
        <header className="reader-bar">
          {/* while listening the stop button ends the check; close only once it is stopped */}
          <button className="icon-btn" aria-label={t('common.close')} onClick={exitRecite} disabled={reciting} style={{ visibility: reciting ? 'hidden' : undefined }}>
            <Icon name="x" />
          </button>
          <div className="titles">
            <div className="t1">{t('tasmee.title')} · {t('fmt.range', { surah: surahName(chapter(recite.surah)), from: num(recite.from), to: num(recite.to) })}</div>
            {/* the one message of the check: the ayah to repeat after a mistake */}
            {view?.repeatAyah ? <div className="t2 recite-alert">{t('tasmee.repeatAyah', { n: view.repeatAyah })}</div> : null}
          </div>
          {/* the last take's result, on request */}
          {lastTake && !reciting ? (
            <button className="chip" onClick={() => setTakeOpen(true)}>{t('fmt.percent', { n: lastTake.stats.accuracy })}</button>
          ) : (
            <span style={{ width: 40 }} />
          )}
        </header>
      ) : (
      <header className="reader-bar">
        <button className="icon-btn" aria-label={t('reader.options')} onClick={() => setOptionsOpen(true)}>
          <Icon name="sliders" />
        </button>
        <button className="titles" style={{ background: 'none', border: 'none' }} onClick={() => { setJumpKey((k) => k + 1); setGotoOpen(true); }} aria-label={t('reader.jump')}>
          <div className="t1">{surahName(headSurah)}</div>
          <div className="t2">
            {t('fmt.page', { n: current })} · {t('fmt.juz', { n: juzOfPage(current) })} <span aria-hidden="true">▾</span>
          </div>
        </button>
        <button className="icon-btn" aria-label={t('search.placeholder')} onClick={() => navigate('/search')}>
          <Icon name="search" />
        </button>
        <button className="icon-btn" aria-label={t('ayah.play')} onClick={playPage}>
          <Icon name={playerStatus === 'playing' ? 'pause' : 'headphones'} />
        </button>
        <button className="icon-btn" aria-label={t('tasmee.start')} onClick={startRecite}>
          <Icon name="mic" />
        </button>
      </header>
      )}

      {/* until the check knows the range, its words are not shown (they are to be recited from memory) */}
      <div className={`pager${recite ? ' tasmee-pages' : ''}${recite && !view ? ' wait' : ''}`} ref={pagerRef} onClick={onPagerTap} style={{ ['--zoom' as string]: Math.max(SCALE_MIN, scale), ['--qscale' as string]: scale }}>
        {PAGES.map((p) => (
          <div key={p} className="slot" data-page={p} ref={(el) => { slotRefs.current[p - 1] = el; }}>
            {Math.abs(p - current) <= 1 &&
              (recite ? (
                <MushafPage page={p} fill onWordTap={onReciteWordTap} wordView={view ? reciteView : undefined} onIndexTap={onReciteIndexTap} />
              ) : mode === 'mushaf' ? (
                <MushafPage page={p} fill onWordTap={onWordTap} />
              ) : (
                <PageTranslation page={p} onAyahTap={(k) => setSelected(k)} />
              ))}
          </div>
        ))}
      </div>

      {recite && <TasmeeRunner key={reciteKey} range={recite} planId={planId} onActive={setReciting} onView={setView} onDone={onReciteDone} />}
      {recite && (
        <Sheet open={takeOpen && !!lastTake} onClose={() => setTakeOpen(false)} title={t('tasmee.title')}>
          {lastTake && <SessionSummary session={lastTake} />}
        </Sheet>
      )}

      <ReaderOptions
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        scale={Math.min(SCALE_MAX, Math.max(SCALE_MIN, scale))}
        onScale={zoomTo}
      />
      <AyahSheet verseKey={selected} onClose={() => setSelected(null)} />
      <JumpSheet key={jumpKey} open={gotoOpen} onClose={() => setGotoOpen(false)} current={current} onGo={(p) => { setGotoOpen(false); scrollToPage(p); }} />
      {immersive && <div className="immersive-page">{num(current)}</div>}
    </div>
  );
}

function clampPage(p: number) {
  return Math.min(TOTAL_PAGES, Math.max(1, Math.round(p) || 1));
}

/**
 * One place to move around the mushaf, made for the thumb: a surah (with a filter and the current
 * surah in view), a juz (a grid), or a page (a slider that names the surah as it moves).
 */
function JumpSheet({ open, onClose, current, onGo }: { open: boolean; onClose: () => void; current: number; onGo: (p: number) => void }) {
  const navigate = useNavigate();
  const { t, num, surahName } = useI18n();
  const meta = getMeta();
  const [tab, setTab] = useState<'surah' | 'juz' | 'page'>('surah');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(current);
  const listRef = useRef<HTMLDivElement>(null);
  const curSurah = surahsOnPage(current)[0] ?? 1;
  const curJuz = juzOfPage(current);

  useEffect(() => {
    if (!open) return;
    // bring the current surah into view (the sheet is mounted fresh for each opening)
    requestAnimationFrame(() => listRef.current?.querySelector('.current')?.scrollIntoView({ block: 'center' }));
  }, [open]);

  const surahs = useMemo(() => {
    const f = filter.trim();
    if (!f) return meta.chapters;
    const digits = f.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660));
    const fa = normalizeArabic(f), fl = normalizeLatin(f);
    return meta.chapters.filter((c) => String(c.id) === digits || (fa && normalizeArabic(c.ar).includes(fa)) || normalizeLatin(c.simple).includes(fl) || normalizeLatin(surahName(c)).includes(fl));
  }, [filter, meta.chapters, surahName]);

  const prev = curSurah > 1 ? chapter(curSurah - 1) : null;
  const next = curSurah < 114 ? chapter(curSurah + 1) : null;

  return (
    <Sheet open={open} onClose={onClose} title={t('reader.jump')}>
      <div className="row" style={{ gap: 8, marginBottom: 10 }}>
        <button className="btn secondary grow" disabled={!prev} onClick={() => prev && onGo(prev.pages[0])} aria-label={t('common.previous')}>
          <Icon name="back" className="flip-rtl" size={18} /> {prev ? surahName(prev) : '—'}
        </button>
        <button className="btn secondary grow" disabled={!next} onClick={() => next && onGo(next.pages[0])} aria-label={t('common.next')}>
          {next ? surahName(next) : '—'} <Icon name="chevron" className="flip-rtl" size={18} />
        </button>
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'surah'} className={tab === 'surah' ? 'active' : ''} onClick={() => setTab('surah')}>{t('label.surah')}</button>
        <button role="tab" aria-selected={tab === 'juz'} className={tab === 'juz' ? 'active' : ''} onClick={() => setTab('juz')}>{t('label.juz')}</button>
        <button role="tab" aria-selected={tab === 'page'} className={tab === 'page' ? 'active' : ''} onClick={() => setTab('page')}>{t('label.page')}</button>
      </div>

      {tab === 'surah' && (
        <>
          <div className="search-box" style={{ marginBottom: 8 }}>
            <Icon name="search" size={18} />
            <input className="input" placeholder={t('index.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <div className="jump-list" ref={listRef}>
            {surahs.map((c) => (
              <button key={c.id} className={`jump-surah ${c.id === curSurah ? 'current' : ''}`} onClick={() => onGo(c.pages[0])}>
                <span className="num-badge">{num(c.id)}</span>
                <span className="grow">{surahName(c)}</span>
                <span className="surah-ar">{c.ar}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'juz' && (
        <div className="juz-grid">
          {meta.juz.map((j) => (
            <button key={j.n} className={j.n === curJuz ? 'current' : ''} onClick={() => onGo(j.page)}>{num(j.n)}</button>
          ))}
        </div>
      )}

      {tab === 'page' && (
        <div className="stack" style={{ paddingTop: 6 }}>
          <div className="center">
            <div className="page-big">{num(page)}</div>
            <div className="muted">{surahName(chapter(surahsOnPage(page)[0] ?? 1))} · {t('fmt.juz', { n: juzOfPage(page) })}</div>
          </div>
          {/* the mushaf runs right to left whatever the UI language: page 1 on the right */}
          <div className="row" dir="rtl" style={{ gap: 8 }}>
            <button className="icon-btn" onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label={t('common.previous')}><Icon name="minus" /></button>
            <input
              type="range" className="grow page-slider" min={1} max={TOTAL_PAGES} value={page}
              onChange={(e) => setPage(Number(e.target.value))} aria-label={t('label.page')}
            />
            <button className="icon-btn" onClick={() => setPage((p) => Math.min(TOTAL_PAGES, p + 1))} aria-label={t('common.next')}><Icon name="plus" /></button>
          </div>
          <button className="btn block lg" onClick={() => onGo(page)}>{t('reader.goToPage')} {num(page)}</button>
        </div>
      )}
      {/* the rest of the index: quarters, bookmarks */}
      <button className="list-item jump-more" onClick={() => { onClose(); navigate('/index'); }}>
        <Icon name="bookmark" />
        <span className="grow">{t('nav.index')} · {t('index.hizb')} · {t('index.bookmarks')}</span>
        <Icon name="chevron" className="flip-rtl" />
      </button>
    </Sheet>
  );
}
