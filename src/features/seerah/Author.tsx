import { useI18n } from '../../i18n';
import type { BookInfo } from './store';

/** The author and the year of death, each in its own direction (an Arabic name in an English line). */
export function Author({ book }: { book: BookInfo }) {
  const { t, numeral } = useI18n();
  return <><bdi>{book.author}</bdi>{book.died ? <> <bdi>{t('seerah.died', { n: numeral(book.died) })}</bdi></> : null}</>;
}
