import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { Icon } from '../../components/Icon';
import { ErrorNote, ProgressBar, Spinner } from '../../components/ui';
import { Author } from './Author';
import { BookContents } from './BookContents';
import { ChapterText } from './ChapterPage';
import { LibrarySearch } from './LibrarySearch';
import { Marks } from './Marks';
import { readPercent } from './find';
import { isRaheeq, useLibrary, type BookInfo } from './store';
import { closeSearch } from './useSearch';
import { useImport } from './useImport';

/** Where ar-Raheeq al-Makhtum can be read online (al-Maktaba ash-Shamela). */
const ONLINE = 'https://shamela.ws/book/9900';

/** The Prophet's biography, peace be upon him, and the books beside it. */
export default function SeerahScreen() {
  const { t } = useI18n();
  const loaded = useLibrary((s) => s.loaded);
  const load = useLibrary((s) => s.load);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => { if (!loaded) load().then(() => setFailed(false), () => setFailed(true)); }, [loaded, load, tries]);
  useEffect(() => closeSearch, []);
  if (failed) return <div className="screen"><ErrorNote message={t('common.error')} onRetry={() => setTries((n) => n + 1)} /></div>;
  if (!loaded) return <Spinner />;
  return (
    <Routes>
      <Route index element={<LibraryHome />} />
      <Route path="search" element={<LibrarySearch />} />
      <Route path="marks" element={<Marks />} />
      <Route path=":book" element={<OneBook />} />
      <Route path=":book/:n" element={<OneChapter />} />
    </Routes>
  );
}

function OneBook() {
  const { book: id } = useParams();
  const book = useLibrary((s) => s.books.find((b) => b.id === id));
  return book ? <BookContents key={book.id} book={book} /> : <Navigate to="/seerah" replace />;
}

function OneChapter() {
  const { book: id, n } = useParams();
  const book = useLibrary((s) => s.books.find((b) => b.id === id));
  const i = Number(n) - 1;
  if (!book?.chapters[i]) return <Navigate to={book ? `/seerah/${book.id}` : '/seerah'} replace />;
  return <ChapterText key={`${book.id}:${i}`} book={book} i={i} />;
}

function LibraryHome() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { books, places, marks } = useLibrary();
  const file = useImport((b) => navigate(`/seerah/${b.id}`));
  const last = books.filter((b) => places[b.id]).sort((a, b) => places[b.id].at - places[a.id].at)[0];
  const raheeq = books.find(isRaheeq);
  const mine = books.filter((b) => b.kind === 'own' && b !== raheeq);
  const seerah = books.filter((b) => b.kind === 'seerah');

  return (
    <div className="screen">
      {file.input}
      <div className="row title-row">
        <h1 className="screen-title grow">{t('seerah.title')}</h1>
        <button className="icon-btn" aria-label={t('seerah.marks')} onClick={() => navigate('/seerah/marks')}>
          <Icon name="bookmark" />
          {marks.length > 0 && <span className="dot" />}
        </button>
      </div>
      <button className="search-door" onClick={() => navigate('/seerah/search')}><Icon name="search" size={18} /> {t('seerah.searchAll')}</button>

      {last && <ContinueCard book={last} />}
      {file.error && <ErrorNote message={file.error} />}
      {file.busy && <Spinner />}

      <div className="section-title">{t('seerah.seerahBooks')}</div>
      <div className="list">
        {raheeq ? <BookRow book={raheeq} /> : <RaheeqRow onAdd={() => file.pick({ raheeq: true })} busy={file.busy} />}
        {seerah.map((b) => <BookRow key={b.id} book={b} />)}
      </div>

      <div className="section-title">{t('seerah.hadithBooks')}</div>
      <div className="list">{books.filter((b) => b.kind === 'hadith').map((b) => <BookRow key={b.id} book={b} />)}</div>

      <div className="section-title">{t('seerah.myBooks')}</div>
      <div className="list">
        {mine.map((b) => <BookRow key={b.id} book={b} />)}
        <button className="list-item" disabled={file.busy} onClick={() => file.pick()}>
          <span className="book-ico"><Icon name="plus" /></span>
          <span className="grow">
            <span className="title">{t('seerah.addBook')}</span>
            <span className="sub">{t('seerah.formats')}</span>
          </span>
        </button>
      </div>
    </div>
  );
}

function ContinueCard({ book }: { book: BookInfo }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const place = useLibrary((s) => s.places[book.id]);
  const percent = readPercent(book.chapters, place);
  return (
    <button className="hero book-continue" onClick={() => navigate(`/seerah/${book.id}/${place.chapter + 1}`)}>
      <span className="grow">
        <span className="small">{t('reader.continue')}</span>
        <span className="book-title" dir="auto">{book.title}</span>
        <span className="small clip" dir="auto">{book.chapters[place.chapter]?.title}</span>
        <span className="book-progress"><ProgressBar value={percent} /><span>{t('fmt.percent', { n: percent })}</span></span>
      </span>
      <Icon name="play" className="flip-rtl" />
    </button>
  );
}

function BookRow({ book }: { book: BookInfo }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const place = useLibrary((s) => s.places[book.id]);
  return (
    <button className="list-item" onClick={() => navigate(`/seerah/${book.id}`)}>
      <span className="book-ico"><Icon name={book.kind === 'hadith' ? 'quote' : 'book'} /></span>
      <span className="grow">
        <span className="title" dir="auto">{book.title}</span>
        <span className="sub"><Author book={book} />{book.note === 'partial' && ` · ${t('seerah.partial')}`}</span>
      </span>
      {place && <span className="chip small">{t('fmt.percent', { n: readPercent(book.chapters, place) })}</span>}
      <Icon name="chevron" className="flip-rtl" size={18} />
    </button>
  );
}

/** ar-Raheeq al-Makhtum before the user has added it. */
function RaheeqRow({ onAdd, busy }: { onAdd: () => void; busy: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="list-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="book-ico"><Icon name="book" /></span>
        <span className="grow">
          <span className="title">{t('seerah.book')}</span>
          <span className="sub">{t('seerah.author')}</span>
        </span>
        <span className="chip small">{t('seerah.yourCopy')}</span>
      </button>
      {open && (
        <div className="book-rights">
          <p>{t('seerah.rights')}</p>
          <button className="btn block" onClick={onAdd} disabled={busy}><Icon name="download" size={18} /> {t(busy ? 'seerah.importing' : 'seerah.import')}</button>
          <a className="btn secondary block" href={ONLINE} target="_blank" rel="noreferrer"><Icon name="globe" size={18} /> {t('seerah.online')}</a>
        </div>
      )}
    </>
  );
}
