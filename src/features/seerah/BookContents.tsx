import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { useStepBack } from '../../services/back';
import { saveTextFile } from '../../services/share';
import { Icon } from '../../components/Icon';
import { ErrorNote, ProgressBar, Sheet, Spinner, toast } from '../../components/ui';
import { Author } from './Author';
import { plain, readPercent } from './find';
import { bookText, useLibrary, type BookInfo } from './store';
import { useImport } from './useImport';

/** A book: carry on reading, its chapters, search in it, save it as a file. */
export function BookContents({ book }: { book: BookInfo }) {
  const { t, num } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const place = useLibrary((s) => s.places[book.id]);
  const marked = useLibrary((s) => s.marks).filter((m) => m.book === book.id).length;
  const remove = useLibrary((s) => s.remove);
  const file = useImport((b) => navigate(`/seerah/${b.id}`, { replace: true }));
  const [filter, setFilter] = useState('');
  const [more, setMore] = useState(false);
  const [sure, setSure] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const percent = readPercent(book.chapters, place);
  const listRef = useRef<HTMLDivElement>(null);

  const chapters = useMemo(() => {
    const f = plain(filter);
    return book.chapters.map((c, i) => ({ ...c, i })).filter((c) => !f || plain(c.title).includes(f) || String(c.i + 1) === f);
  }, [book, filter]);

  // the chapter being read, in view
  useLayoutEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('.current');
    const box = el?.closest('.screen');
    if (!el || !box) return;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 2;
  }, []);

  const save = async () => {
    setMore(false);
    setSaving(true);
    setError(false);
    try {
      if ((await saveTextFile(book.title, await bookText(book))) === 'saved') toast(t('seerah.saved'));
    } catch (e) {
      // (closing the share sheet is not a failure)
      if (!/cancel/i.test(String((e as Error)?.message))) { console.error(e); setError(true); }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="screen">
      {file.input}
      <div className="row title-row">
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="screen-title grow book-name" dir="auto">{book.title}</h1>
        <button className="icon-btn" aria-label={t('seerah.manage')} onClick={() => { setSure(false); setMore(true); }}><Icon name="more" /></button>
      </div>
      <div className="stack">
        <div className="hero book-head">
          <div className="book-author"><Author book={book} /></div>
          <div className="book-progress"><ProgressBar value={percent} /><span>{t('fmt.percent', { n: percent })}</span></div>
          <button className="btn gold block" onClick={() => navigate(`/seerah/${book.id}/${(place?.chapter ?? 0) + 1}`)}>
            <Icon name="book" /> {t(place ? 'reader.continue' : 'seerah.start')}
          </button>
          {place && <div className="book-at" dir="auto">{book.chapters[place.chapter]?.title}</div>}
        </div>
        <div className="book-tools">
          <button className="btn secondary" onClick={() => navigate(`/seerah/search?in=${book.id}`)}><Icon name="search" size={18} /> {t('common.search')}</button>
          <button className="btn secondary" onClick={() => void save()} disabled={saving}><Icon name="download" size={18} /> {t('common.download')}</button>
          <button className="btn secondary" onClick={() => navigate(`/seerah/marks?in=${book.id}`)} aria-label={t('seerah.marks')}><Icon name="bookmark" size={18} /> {num(marked)}</button>
        </div>
        {(saving || file.busy) && <Spinner />}
        {(error || file.error) && <ErrorNote message={file.error ?? t('common.error')} />}

        {book.chapters.length > 12 && (
          <div className="search-box">
            <Icon name="list" size={18} />
            <input className="input" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('seerah.findChapter')} />
          </div>
        )}
        <div className="list" ref={listRef}>
          {chapters.map((c) => (
            <div key={c.i} className="book-row">
              {c.part && <div className="book-part" dir="auto">{c.part}</div>}
              <button className={`list-item ${place?.chapter === c.i ? 'current' : ''}`} aria-current={place?.chapter === c.i || undefined} onClick={() => navigate(`/seerah/${book.id}/${c.i + 1}`)}>
                <span className="num-badge">{num(c.i + 1)}</span>
                <span className="grow title" dir="auto">{c.title}</span>
                <Icon name="chevron" className="flip-rtl" size={18} />
              </button>
            </div>
          ))}
          {chapters.length === 0 && <div className="empty">{t('search.noResults')}</div>}
        </div>
      </div>

      <Sheet open={more} onClose={() => setMore(false)} title={book.title}>
        <div className="list">
          <button className="list-item" onClick={() => void save()}><Icon name="download" /> <span className="grow">{t('seerah.saveText')}</span></button>
          {book.source && (
            <a className="list-item" href={book.source.url} target="_blank" rel="noreferrer">
              <Icon name="globe" />
              <span className="grow"><span className="title">{t('seerah.source')}</span><span className="sub" dir="auto">{book.source.name} · {book.source.licence}</span></span>
            </a>
          )}
          {book.kind === 'own' && !book.bundled && (
            <>
              <button className="list-item" onClick={() => { setMore(false); file.pick({ replace: book.id }); }}><Icon name="reset" /> <span className="grow">{t('seerah.replace')}</span></button>
              <button className="list-item" style={{ color: 'var(--err)' }} onClick={() => { if (!sure) setSure(true); else { navigate('/seerah', { replace: true }); void remove(book.id); } }}>
                <Icon name="trash" /> <span className="grow">{t(sure ? 'seerah.removeSure' : 'seerah.remove')}</span>
              </button>
            </>
          )}
        </div>
      </Sheet>
    </div>
  );
}
