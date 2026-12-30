import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { useStepBack } from '../../services/back';
import { Icon } from '../../components/Icon';
import { ErrorNote, Spinner } from '../../components/ui';
import type { Mode } from './find';
import { useLibrary } from './store';
import { useSearch } from './useSearch';

const MODES = [['phrase', 'seerah.modePhrase'], ['all', 'seerah.modeAll'], ['any', 'seerah.modeAny']] as const;
/** Where a list of results was left, to come back to it from one of them. */
const left = new Map<string, number>();

/**
 * Search in the library. All of it is in the address (q, m: mode, w: whole words, in: all, a kind of
 * books or one book), so that coming back from a result finds the results.
 */
export function LibrarySearch() {
  const { t, num, numeral } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [params, setParams] = useSearchParams();
  const books = useLibrary((s) => s.books);
  const q = params.get('q') ?? '';
  const mode: Mode = MODES.find((m) => m[0] === params.get('m'))?.[0] ?? 'phrase';
  const whole = params.get('w') === '1';
  const scope = params.get('in') ?? 'all';
  const change = (key: string, v: string) => setParams((p) => { if (v) p.set(key, v); else p.delete(key); return p; }, { replace: true });

  const chosen = useMemo(() => (scope === 'all' ? books : books.filter((b) => b.id === scope || b.kind === scope)), [books, scope]);
  const one = chosen.length === 1;
  const res = useSearch(chosen, { text: q, mode, whole }, one ? 300 : 12);
  const total = res?.books.reduce((n, b) => n + b.total, 0) ?? 0;
  const byId = new Map(books.map((b) => [b.id, b]));

  const box = useRef<HTMLDivElement>(null);
  const key = params.toString();
  useLayoutEffect(() => {
    const y = left.get(key);
    if (res?.done && y && box.current) { box.current.scrollTop = y; left.delete(key); }
  }, [res, key]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!input.current?.value) input.current?.focus(); }, []);

  return (
    <div className="screen" ref={box}>
      <div className="row" style={{ marginBottom: 10, gap: 4 }}>
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <div className="search-box grow">
          <Icon name="search" size={18} />
          <input ref={input} className="input" type="search" value={q} onChange={(e) => change('q', e.target.value)} placeholder={t(one ? 'seerah.search' : 'seerah.searchAll')} enterKeyHint="search" />
        </div>
      </div>
      <div className="tabs" role="radiogroup" style={{ marginBottom: 10 }}>
        {MODES.map(([m, label]) => (
          <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'active' : ''} onClick={() => change('m', m === 'phrase' ? '' : m)}>{t(label)}</button>
        ))}
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 6 }}>
        <select className="input grow" value={scope} aria-label={t('seerah.scope')} onChange={(e) => change('in', e.target.value === 'all' ? '' : e.target.value)}>
          <option value="all">{t('seerah.scopeAll')}</option>
          <option value="seerah">{t('seerah.seerahBooks')}</option>
          <option value="hadith">{t('seerah.hadithBooks')}</option>
          {books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select>
        <button className={`chip ${whole ? 'active' : ''}`} style={{ minHeight: 46 }} aria-pressed={whole} onClick={() => change('w', whole ? '' : '1')}>{t('seerah.whole')}</button>
      </div>

      {!res && <p className="muted small">{t('seerah.searchHint')}</p>}
      {res && (
        <p className="muted small" role="status">
          {total || !res.done ? t('search.results', { n: num(total) }) : t('search.noResults')}
          {!res.done && ` · ${t('seerah.searching')}`}
        </p>
      )}
      {res?.failed && <ErrorNote message={t('common.error')} />}
      {res?.books.map((r) => {
        const book = byId.get(r.book);
        if (!book) return null;
        return (
          <section key={r.book}>
            {!one && <div className="section-title">{book.title} · {num(r.total)}</div>}
            <div className="list">
              {r.hits.map((h) => (
                <button
                  key={`${h.chapter}:${h.block}`} className="list-item hit"
                  onClick={() => { left.set(key, box.current?.scrollTop ?? 0); navigate(`/seerah/${r.book}/${h.chapter + 1}${h.block === null ? '?b=0' : `?b=${h.block}`}`); }}
                >
                  <div className="sub" dir="auto">{h.block === null ? t('seerah.inTitle') : book.chapters[h.chapter]?.title}{h.n ? ` · ${t('seerah.hadithNo', { n: numeral(h.n) })}` : ''}</div>
                  <div className="book-snippet" dir="auto">{h.pieces.map((p, i) => (p.hit ? <mark key={i}>{p.t}</mark> : p.t))}</div>
                </button>
              ))}
              {r.total > r.hits.length && (one ? (
                <div className="empty small">{t('search.capped', { n: num(r.hits.length) })}</div>
              ) : (
                <button className="list-item more-hits" onClick={() => setParams((p) => { p.set('in', r.book); return p; })}>{t('seerah.moreIn', { n: num(r.total) })}</button>
              ))}
            </div>
          </section>
        );
      })}
      {res && !res.done && <Spinner />}
    </div>
  );
}
