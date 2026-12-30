import { useEffect, useState } from 'react';
import { chapter, ordinal, parseKey } from '../../quran/data';
import { useI18n } from '../../i18n';
import { getTafsir, translationName } from '../../services/translations';
import { ErrorNote, Spinner } from '../../components/ui';
import { usePage } from './usePage';
import { useActiveTranslation } from './useTranslation';
import { LANG_BY_CODE } from '../../i18n/languages';
import type { PageData, VerseKey } from '../../quran/types';

/** Verse-by-verse view of a page: exact Arabic text + translation of the meanings (or Tafsir al-Muyassar for Arabic). */
export function PageTranslation({ page, onAyahTap }: { page: number; onAyahTap: (k: VerseKey) => void }) {
  const { data, error, retry } = usePage(page);
  const { t } = useI18n();
  if (error) return <div className="tr-list"><ErrorNote message={t('reader.pageError')} onRetry={retry} /></div>;
  if (!data) return <Spinner />;
  return <TranslationList data={data} onAyahTap={onAyahTap} />;
}

function verseTexts(data: PageData) {
  const map = new Map<VerseKey, string[]>();
  for (const l of data.lines) if (l.type === 'ayah') for (const w of l.words) map.set(w.k, [...(map.get(w.k) ?? []), w.t]);
  return map;
}

function TranslationList({ data, onAyahTap }: { data: PageData; onAyahTap: (k: VerseKey) => void }) {
  const { t, lang, surahName } = useI18n();
  const tr = useActiveTranslation();
  const texts = verseTexts(data);
  const isArabic = lang === 'ar';
  const trDir = LANG_BY_CODE[lang].dir;

  return (
    <div className="tr-list">
      {!isArabic && tr.id == null && <div className="notice">{t('reader.noTranslation')}</div>}
      {!isArabic && tr.state === 'missing' && (
        <div className="notice">
          <div className="grow">
            <div>{translationName(tr.id!)}</div>
            <button className="btn" style={{ marginTop: 8 }} onClick={() => void tr.download()}>{t('common.download')}</button>
          </div>
        </div>
      )}
      {!isArabic && tr.state === 'loading' && <Spinner />}
      {!isArabic && (tr.state === 'offline' || tr.state === 'error') && <ErrorNote message={t(tr.state === 'offline' ? 'common.offline' : 'common.error')} onRetry={() => void tr.download()} />}
      {[...texts.entries()].map(([key, words]) => {
        const { surah, ayah } = parseKey(key);
        return (
          <div key={key} className="tr-item" data-k={key} onClick={() => !window.getSelection()?.toString() && onAyahTap(key)}>
            <div className="ref">
              <span>{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</span>
            </div>
            <div className="quran ar">{words.join(' ')}</div>
            {isArabic ? (
              <MuyassarText verseKey={key} />
            ) : (
              tr.texts && (
                <div className="meaning" dir={trDir} lang={LANG_BY_CODE[lang].bcp47}>
                  {tr.texts[ordinal(surah, ayah) - 1]}
                </div>
              )
            )}
          </div>
        );
      })}
      {!isArabic && tr.texts && tr.id != null && <p className="muted small center" style={{ marginTop: 12 }}>{translationName(tr.id)} — {t('reader.translationDisclaimer')}</p>}
    </div>
  );
}

function MuyassarText({ verseKey }: { verseKey: VerseKey }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    // Al-Muyassar (KFGQPC) is concise enough to sit under each ayah; other tafsirs open from the ayah menu.
    getTafsir(16, verseKey).then((x) => alive && setText(x), () => alive && setFailed(true));
    return () => { alive = false; };
  }, [verseKey]);
  if (failed) return null;
  return <div className="meaning prose ar" style={{ fontSize: '1rem' }}>{text ?? '…'}</div>;
}
