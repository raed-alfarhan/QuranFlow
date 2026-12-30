import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { chapter, getMeta, parseKey } from '../../quran/data';
import { normalizeArabic, normalizeLatin } from '../../quran/normalize';
import { useI18n } from '../../i18n';
import { useReading } from '../../store/reading';
import { useStepBack } from '../../services/back';
import { Icon } from '../../components/Icon';

type Tab = 'surahs' | 'juz' | 'hizb' | 'bookmarks';

export default function IndexScreen() {
  const { t, num, surahName, surahSubtitle } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [tab, setTab] = useState<Tab>('surahs');
  const [filter, setFilter] = useState('');
  const meta = getMeta();
  const { bookmarks, lastPage, toggleBookmark } = useReading();
  const curSurah = useMemo(() => meta.chapters.findLast((c) => c.pages[0] <= lastPage)?.id ?? 1, [meta.chapters, lastPage]);
  const go = (page: number) => navigate(`/read/${page}`);

  const surahs = useMemo(() => {
    const f = filter.trim();
    if (!f) return meta.chapters;
    const fa = normalizeArabic(f), fl = normalizeLatin(f);
    return meta.chapters.filter((c) =>
      String(c.id) === f.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)) ||
      (fa && normalizeArabic(c.ar).includes(fa)) ||
      normalizeLatin(c.simple).includes(fl) ||
      normalizeLatin(surahName(c)).includes(fl) ||
      normalizeLatin(surahSubtitle(c) ?? '').includes(fl),
    );
  }, [filter, meta.chapters, surahName, surahSubtitle]);

  return (
    <div className="screen">
      <div className="row">
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="screen-title grow">{t('nav.index')}</h1>
        <button className="icon-btn" aria-label={t('search.title')} onClick={() => navigate('/search')}><Icon name="search" /></button>
      </div>
      <div className="tabs" role="tablist">
        {(['surahs', 'juz', 'hizb', 'bookmarks'] as Tab[]).map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? 'active' : ''} onClick={() => setTab(x)}>
            {t(`index.${x}` as const)}
          </button>
        ))}
      </div>

      {tab === 'surahs' && (
        <>
          <div className="search-box" style={{ marginBottom: 12 }}>
            <Icon name="search" size={18} />
            <input className="input" placeholder={t('index.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <div className="list">
            {surahs.map((c) => (
              <button key={c.id} className={`list-item ${c.id === curSurah ? 'current' : ''}`} onClick={() => go(c.pages[0])}>
                <span className="num-badge">{num(c.id)}</span>
                <span className="grow">
                  <div className="title">{surahName(c)}</div>
                  <div className="sub">
                    {[surahSubtitle(c), t(c.place === 'makkah' ? 'place.makkah' : 'place.madinah'), t('fmt.ayahCount', { n: c.verses })].filter(Boolean).join(' · ')}
                  </div>
                </span>
                <span style={{ textAlign: 'end' }}>
                  <div className="surah-ar">{c.ar}</div>
                  <div className="sub muted small">{t('fmt.page', { n: c.pages[0] })}</div>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'juz' && (
        <div className="list">
          {meta.juz.map((j) => {
            const { surah, ayah } = parseKey(j.first);
            return (
              <button key={j.n} className="list-item" onClick={() => go(j.page)}>
                <span className="num-badge">{num(j.n)}</span>
                <span className="grow">
                  <div className="title">{t('fmt.juz', { n: j.n })}</div>
                  <div className="sub">{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</div>
                </span>
                <span className="muted small">{t('fmt.page', { n: j.page })}</span>
              </button>
            );
          })}
        </div>
      )}

      {tab === 'hizb' && (
        <div className="list">
          {meta.rub.map((r) => {
            const { surah, ayah } = parseKey(r.first);
            const quarter = ((r.n - 1) % 4) + 1;
            return (
              <button key={r.n} className="list-item" onClick={() => go(r.page)} style={quarter === 1 ? { background: 'var(--surface-2)' } : undefined}>
                <span className="num-badge" style={quarter === 1 ? undefined : { opacity: 0.6, width: 30, height: 30 }}>{quarter === 1 ? num(r.hizb) : ['¼', '½', '¾'][quarter - 2]}</span>
                <span className="grow">
                  <div className="title">{quarter === 1 ? t('fmt.hizb', { n: r.hizb }) : `${t('fmt.hizb', { n: r.hizb })} · ${t('index.quarter', { n: quarter })}`}</div>
                  <div className="sub">{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</div>
                </span>
                <span className="muted small">{t('fmt.page', { n: r.page })}</span>
              </button>
            );
          })}
        </div>
      )}

      {tab === 'bookmarks' && (
        bookmarks.length === 0 ? <div className="empty">{t('index.noBookmarks')}</div> : (
          <div className="list">
            {bookmarks.map((b) => {
              const { surah, ayah } = parseKey(b.key);
              return (
                <div key={b.key} className="list-item">
                  <Icon name="bookmark" />
                  <button className="grow" style={{ background: 'none', border: 'none', textAlign: 'start', padding: 0 }} onClick={() => go(b.page)}>
                    <div className="title">{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</div>
                    <div className="sub">{t('fmt.page', { n: b.page })} · {new Date(b.created).toLocaleDateString(document.documentElement.lang)}</div>
                  </button>
                  <button className="icon-btn" aria-label={t('common.remove')} onClick={() => toggleBookmark(b.key, b.page)}>
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
