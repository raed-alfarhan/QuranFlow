import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { chapter, pageOf, parseKey } from '../../quran/data';
import { isArabicQuery, parseReference, searchQuran, searchTranslation, type SearchHit } from '../../quran/search';
import { useI18n } from '../../i18n';
import { useActiveTranslation } from '../mushaf/useTranslation';
import { useStepBack } from '../../services/back';
import { Icon } from '../../components/Icon';
import { ErrorNote, Spinner } from '../../components/ui';
import { translationName } from '../../services/translations';
import { searchAdhkar, type AdhkarHit } from '../adhkar/search';
import type { MessageKey } from '../../i18n/locales/en';

const LIMIT = 200;

export default function SearchScreen() {
  const { t, lang, surahName } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') === 'adhkar' ? 'adhkar' : 'quran';
  const [adhkar, setAdhkar] = useState<AdhkarHit[] | null>(null);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [result, setResult] = useState<{ hits: SearchHit[]; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const tr = useActiveTranslation();

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const ref = useMemo(() => (scope === 'quran' ? parseReference(debounced) : null), [debounced, scope]);

  useEffect(() => {
    let alive = true;
    if (scope !== 'adhkar' || debounced.length < 2) { setAdhkar(null); return; }
    void searchAdhkar(debounced).then((r) => alive && setAdhkar(r), () => alive && setAdhkar([]));
    return () => { alive = false; };
  }, [debounced, scope]);

  useEffect(() => {
    let alive = true;
    if (scope !== 'quran' || debounced.length < 2 || ref) { setResult(null); return; }
    setBusy(true);
    const run = async () => {
      if (isArabicQuery(debounced) || lang === 'ar') return searchQuran(debounced, LIMIT);
      if (tr.texts) return searchTranslation(debounced, tr.texts, LIMIT);
      return null; // the download prompt explains what is missing
    };
    void run().then((r) => { if (alive) { setResult(r); setBusy(false); } });
    return () => { alive = false; };
  }, [debounced, ref, lang, tr.texts, scope]);

  const open = (s: number, a: number) => navigate(`/read/${pageOf(s, a)}`);

  return (
    <div className="screen">
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}>
          <Icon name="back" className="flip-rtl" />
        </button>
        <div className="search-box grow">
          <Icon name="search" size={18} />
          <input className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={scope === 'adhkar' ? t('search.adhkarPlaceholder') : t('search.placeholder')} enterKeyHint="search" />
        </div>
      </div>
      <div className="tabs" role="tablist" style={{ marginBottom: 12 }}>
        {(['quran', 'adhkar'] as const).map((sc) => (
          <button key={sc} role="tab" aria-selected={scope === sc} className={scope === sc ? 'active' : ''} onClick={() => setParams(sc === 'quran' ? {} : { scope: sc }, { replace: true })}>
            {t(sc === 'quran' ? 'search.tabQuran' : 'search.tabAdhkar')}
          </button>
        ))}
      </div>

      {scope === 'adhkar' && q.trim().length > 0 && q.trim().length < 2 && <p className="muted">{t('search.minChars')}</p>}
      {scope === 'adhkar' && adhkar && (
        <>
          <p className="muted small">{adhkar.length ? t('search.results', { n: adhkar.length }) : t('search.noResults')}</p>
          <div className="list">
            {adhkar.map(({ d, snippet }) => (
              <button key={d.id} className="list-item" style={{ display: 'block' }} onClick={() => navigate(`/adhkar?c=${d.cat}&d=${d.id}`)}>
                <div className="sub" style={{ marginBottom: 4 }}>{t(`adhkar.cat.${d.cat}` as MessageKey)}</div>
                <div dir="rtl" style={{ fontFamily: d.q ? 'var(--quran-font)' : 'var(--naskh-font)', fontSize: '1.15rem', lineHeight: 1.9 }}>
                  <Highlight text={snippet.length > 220 ? snippet.slice(0, 220) + '…' : snippet} query={debounced} arabic />
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {ref && (
        <button className="card row" style={{ width: '100%', textAlign: 'start' }} onClick={() => open(ref.surah, ref.ayah ?? 1)}>
          <Icon name="book" />
          <span className="grow">{t('search.goTo', { ref: ref.ayah ? t('fmt.surahAyah', { surah: surahName(chapter(ref.surah)), ayah: ref.ayah }) : surahName(chapter(ref.surah)) })}</span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      )}
      {scope === 'quran' && !ref && q.trim().length > 0 && q.trim().length < 2 && <p className="muted">{t('search.minChars')}</p>}
      {scope === 'quran' && lang !== 'ar' && debounced.length >= 2 && !ref && !isArabicQuery(debounced) && tr.state === 'missing' && tr.id != null && (
        <div className="notice" style={{ marginBottom: 12 }}>
          <div className="grow">
            <div>{t('search.needTranslation')}</div>
            <div className="small muted">{translationName(tr.id)}</div>
            <button className="btn" style={{ marginTop: 8 }} onClick={() => void tr.download()}>{t('common.download')}</button>
          </div>
        </div>
      )}
      {scope === 'quran' && (tr.state === 'offline' || tr.state === 'error') && !isArabicQuery(debounced) && <ErrorNote message={t(tr.state === 'offline' ? 'common.offline' : 'common.error')} onRetry={() => void tr.download()} />}
      {scope === 'quran' && (busy || tr.state === 'loading') && <Spinner />}
      {scope === 'quran' && result && !busy && (
        <>
          <p className="muted small">{result.total ? t('search.results', { n: result.total }) : t('search.noResults')}{result.total > LIMIT ? ` · ${t('search.capped', { n: LIMIT })}` : ''}</p>
          <div className="list">
            {result.hits.map((h) => {
              const { surah, ayah } = parseKey(h.key);
              return (
                <button key={h.key} className="list-item" style={{ display: 'block' }} onClick={() => open(surah, ayah)}>
                  <div className="sub" style={{ marginBottom: 4 }}>{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</div>
                  <div dir="auto" style={h.source === 'quran' ? { fontFamily: 'var(--quran-font)', fontSize: '1.25rem', lineHeight: 2 } : undefined}>
                    <Highlight text={h.snippet} query={debounced} arabic={h.source === 'quran'} />
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** Highlight the query inside a result (simple text: exact substring, else none). */
function Highlight({ text, query, arabic }: { text: string; query: string; arabic: boolean }) {
  const idx = arabic ? text.indexOf(query) : text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark style={{ background: 'var(--hl)', color: 'inherit', borderRadius: 4 }}>{text.slice(idx, idx + query.length)}</mark>
      {text.slice(idx + query.length)}
    </>
  );
}
