import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ayahWords, chapter, ordinal, pageOf, parseKey } from '../../quran/data';
import { useI18n } from '../../i18n';
import { useReading } from '../../store/reading';
import { useSettings } from '../../store/settings';
import { player } from '../../services/player';
import { copyText, shareText } from '../../services/share';
import { getTafsir, getWordMeanings, tafsirsFor, type WordMeaning } from '../../services/translations';
import { OfflineError } from '../../services/api';
import { Icon, type IconName } from '../../components/Icon';
import { ErrorNote, Sheet, Spinner, toast } from '../../components/ui';
import { useActiveTranslation } from './useTranslation';
import type { VerseKey } from '../../quran/types';
import { recitePath, restOfPage } from '../tasmee/link';

export function AyahSheet({ verseKey, onClose }: { verseKey: VerseKey | null; onClose: () => void }) {
  const { t, surahName } = useI18n();
  const navigate = useNavigate();
  const isBookmarked = useReading((s) => (verseKey ? s.bookmarks.some((b) => b.key === verseKey) : false));
  const toggleBookmark = useReading((s) => s.toggleBookmark);
  const tr = useActiveTranslation();
  const [sub, setSub] = useState<null | 'tafsir' | 'words'>(null);
  useEffect(() => setSub(null), [verseKey]);
  if (!verseKey) return null;
  const { surah, ayah } = parseKey(verseKey);
  const c = chapter(surah);
  const ref = `${surahName(c)} ${surah}:${ayah}`;

  /** Exact KFGQPC text, ornate brackets around the ayah number, and the reference. */
  const arabicCitation = async () => {
    const words = await ayahWords(surah, ayah);
    const text = words.filter((w) => !w.e).map((w) => w.t).join(' ');
    const number = words.find((w) => w.e)?.t ?? '';
    return `${text} ﴿${number}﴾\n[${c.ar}: ${ayah}]`;
  };

  const actions: { icon: IconName; label: string; run: () => void | Promise<void> }[] = [
    { icon: 'play', label: t('ayah.play'), run: () => void player.play({ surah, from: ayah, to: ayah }) },
    { icon: 'headphones', label: t('ayah.playFrom'), run: () => void player.play({ surah, from: ayah, to: c.verses }) },
    {
      icon: 'bookmark',
      label: isBookmarked ? t('ayah.unbookmark') : t('ayah.bookmark'),
      run: () => toast(toggleBookmark(verseKey, pageOf(surah, ayah)) ? t('reader.bookmarkAdded') : t('reader.bookmarkRemoved')),
    },
    { icon: 'copy', label: t('ayah.copy'), run: async () => { await copyText(await arabicCitation()); toast(t('common.copied')); } },
  ];
  if (tr.texts) {
    actions.push({
      icon: 'copy',
      label: t('ayah.copyWithTranslation'),
      run: async () => { await copyText(`${await arabicCitation()}\n\n${tr.texts![ordinal(surah, ayah) - 1]}\n— ${ref}`); toast(t('common.copied')); },
    });
  }
  actions.push(
    { icon: 'share', label: t('ayah.share'), run: async () => shareText(await arabicCitation()).catch(() => undefined) },
    { icon: 'book', label: t('ayah.tafsir'), run: () => setSub('tafsir') },
    { icon: 'globe', label: t('ayah.words'), run: () => setSub('words') },
    // the check runs right here, on this page: from this ayah to the end of the page
    { icon: 'mic', label: t('ayah.recite'), run: () => navigate(recitePath(restOfPage(surah, ayah))) },
  );

  return (
    <>
      <Sheet open={!sub} onClose={onClose} title={<>{ref}</>}>
        <div className="list">
          {actions.map((a, i) => (
            <button key={i} className="list-item" onClick={async () => { const keep = a.icon === 'book' || a.icon === 'globe'; await a.run(); if (!keep) onClose(); }}>
              <Icon name={a.icon} />
              <span className="grow">{a.label}</span>
            </button>
          ))}
        </div>
      </Sheet>
      {sub === 'tafsir' && <TafsirSheet verseKey={verseKey} title={ref} onClose={() => { setSub(null); onClose(); }} />}
      {sub === 'words' && <WordsSheet verseKey={verseKey} title={ref} onClose={() => { setSub(null); onClose(); }} />}
    </>
  );
}

function TafsirSheet({ verseKey, title, onClose }: { verseKey: VerseKey; title: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const sources = tafsirsFor(lang);
  const chosen = useSettings((s) => s.tafsir[lang]);
  const setSettings = useSettings((s) => s.set);
  const tafsirs = useSettings((s) => s.tafsir);
  const id = sources.some((x) => x.id === chosen) ? chosen! : sources[0].id;
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setText(null);
    setError(null);
    getTafsir(id, verseKey).then(
      (x) => alive && setText(x),
      (e) => alive && setError(e instanceof OfflineError ? t('tafsir.unavailable') : t('common.error')),
    );
    return () => { alive = false; };
  }, [id, verseKey, attempt, t]);
  const isArabicSource = sources.find((s) => s.id === id)?.name.match(/[\u0600-\u06FF]/);
  return (
    <Sheet open onClose={onClose} title={<>{t('tafsir.title')} — {title}</>}>
      <label className="field">
        <span>{t('tafsir.choose')}</span>
        <select className="input" value={id} onChange={(e) => setSettings({ tafsir: { ...tafsirs, [lang]: Number(e.target.value) } })}>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {error ? <ErrorNote message={error} onRetry={() => setAttempt((a) => a + 1)} /> : text == null ? <Spinner /> : (
        <div className={`prose ${isArabicSource ? 'ar' : ''}`} dir={isArabicSource ? 'rtl' : 'auto'}>{text}</div>
      )}
    </Sheet>
  );
}

function WordsSheet({ verseKey, title, onClose }: { verseKey: VerseKey; title: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [items, setItems] = useState<WordMeaning[] | null>(null);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    const { surah, ayah } = parseKey(verseKey);
    setItems(null);
    setError(null);
    ayahWords(surah, ayah)
      .then((ws) => getWordMeanings(lang, verseKey, ws.filter((w) => !w.e && /[\u0621-\u064A\u0671]/.test(w.t)).map((w) => w.t)))
      .then(
        (r) => { if (alive) { setItems(r.items); setFallback(r.fallback); } },
        (e) => alive && setError(e instanceof OfflineError ? t('common.offline') : t('common.error')),
      );
    return () => { alive = false; };
  }, [verseKey, lang, attempt, t]);
  return (
    <Sheet open onClose={onClose} title={<>{t('wbw.title')} — {title}</>}>
      {fallback && <div className="notice" style={{ marginBottom: 10 }}>{t('wbw.fallback')}</div>}
      {error ? <ErrorNote message={error} onRetry={() => setAttempt((a) => a + 1)} /> : !items ? <Spinner /> : (
        <div className="wbw-grid">
          {items.map((w, i) => (
            <div key={i} className="wbw-cell">
              <div className="q">{w.text}</div>
              <div className="m" dir="auto">{w.meaning}</div>
              {w.transliteration && <div className="tl">{w.transliteration}</div>}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
