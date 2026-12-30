import { useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { useStepBack } from '../../services/back';
import { Icon } from '../../components/Icon';
import { useLibrary } from './store';

/** The bookmarks, of all books or (?in=) of one, the newest first. */
export function Marks() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [params] = useSearchParams();
  const only = params.get('in');
  const { books, marks, toggleMark } = useLibrary();
  const list = marks.flatMap((m) => {
    const book = books.find((b) => b.id === m.book);
    return book?.chapters[m.chapter] && (!only || only === m.book) ? [{ m, book }] : [];
  });
  return (
    <div className="screen">
      <div className="row title-row">
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="screen-title grow">{t('seerah.marks')}</h1>
      </div>
      {list.length === 0 ? <div className="empty">{t('seerah.noMarks')}</div> : (
        <div className="list">
          {list.map(({ m, book }) => (
            <div key={`${m.book}:${m.chapter}:${m.block}`} className="list-item">
              <button className="grow plain-btn" onClick={() => navigate(`/seerah/${m.book}/${m.chapter + 1}?b=${m.block}`)}>
                <span className="sub" dir="auto">{book.title} · {book.chapters[m.chapter].title}</span>
                <span className="book-snippet clip2" dir="auto">{m.text}</span>
              </button>
              <button className="icon-btn" aria-label={t('common.remove')} onClick={() => toggleMark(m)}><Icon name="trash" size={18} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
