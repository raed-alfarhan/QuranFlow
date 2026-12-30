import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getBasmala, getMeta, rangeWords } from '../../quran/data';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/locales/en';
import { useAdhkar } from '../../store/adhkar';
import { useStepBack } from '../../services/back';
import { tap } from '../../services/haptics';
import { adhkarReader, useAdhkarAudio } from '../../services/adhkarAudio';
import { downloadVoice, loadVoice, voiceDownloaded, type VoiceIndex } from '../../services/adhkarVoice';
import { ayahEnd, type QuranFontId } from '../../services/fonts';
import { useSettings } from '../../store/settings';
import { Icon, type IconName } from '../../components/Icon';
import { ErrorNote, ProgressBar, Spinner, toast } from '../../components/ui';
import { currentTimeCategory, loadAdhkar, type AdhkarCategory, type AdhkarData, type Dhikr, type SourceBook } from './data';

const BOOK_KEY: Record<SourceBook, MessageKey> = {
  bukhari: 'book.bukhari', muslim: 'book.muslim', abudawud: 'book.abudawud', tirmidhi: 'book.tirmidhi',
  nasai: 'book.nasai', ibnmajah: 'book.ibnmajah', 'nasai-kubra': 'book.nasaiKubra',
};

export default function AdhkarScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const back = useStepBack();
  const [data, setData] = useState<AdhkarData | null>(null);
  const [failed, setFailed] = useState(false);
  const loaded = useAdhkar((s) => s.loaded);
  const load = useAdhkar((s) => s.load);
  const cat = params.get('c') as AdhkarCategory | null;

  useEffect(() => {
    if (!loaded) void load();
    loadAdhkar().then(setData, () => setFailed(true));
  }, [loaded, load]);

  if (failed) return <div className="screen"><ErrorNote message={t('common.error')} onRetry={() => { setFailed(false); loadAdhkar().then(setData, () => setFailed(true)); }} /></div>;
  if (!data || !loaded) return <Spinner />;
  if (cat && data.categories.some((c) => c.id === cat))
    return <CategoryDeck key={cat} data={data} cat={cat} startId={params.get('d')} onBack={back} />;
  return <CategoryGrid data={data} onOpen={(c) => setParams({ c })} />;
}

/** The sections as cards: progress of each today, the one for the time of day first in line. */
function CategoryGrid({ data, onOpen }: { data: AdhkarData; onOpen: (c: AdhkarCategory) => void }) {
  const { t, num } = useI18n();
  const navigate = useNavigate();
  const counts = useAdhkar((s) => s.counts);
  const now = currentTimeCategory();
  return (
    <div className="screen adhkar">
      <div className="row">
        <h1 className="screen-title grow">{t('adhkar.title')}</h1>
        <button className="icon-btn" aria-label={t('search.adhkarPlaceholder')} onClick={() => navigate('/search?scope=adhkar')}>
          <Icon name="search" />
        </button>
      </div>
      <div className="cat-grid">
        {data.categories.map((c) => {
          const items = data.items.filter((d) => d.cat === c.id);
          const done = items.filter((d) => (counts[d.id] ?? 0) >= d.c).length;
          const complete = items.length > 0 && done === items.length;
          return (
            <button key={c.id} className={`cat-card ${c.id === now ? 'now' : ''} ${complete ? 'complete' : ''}`} onClick={() => onOpen(c.id)}>
              <span className="cat-ico"><Icon name={(complete ? 'check' : c.icon) as IconName} size={26} /></span>
              <span className="cat-name">{t(`adhkar.cat.${c.id}` as MessageKey)}</span>
              <span className="cat-meta">{c.id === now && !complete ? t('adhkar.now') + ' · ' : ''}{num(done)} / {num(items.length)}</span>
              <span className="cat-bar"><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></span>
            </button>
          );
        })}
      </div>
      <p className="muted small center" style={{ marginTop: 16 }}>{t('adhkar.verified')}</p>
    </div>
  );
}

/**
 * One section as a deck of cards, one dhikr per card: swipe (or the arrows) to move, tap the card to
 * count; a finished dhikr moves on to the next card. The listen button reads the section aloud from
 * the card shown, and the deck follows the dhikr being read.
 */
function CategoryDeck({ data, cat, startId, onBack }: { data: AdhkarData; cat: AdhkarCategory; startId: string | null; onBack: () => void }) {
  const { t, num } = useI18n();
  const counts = useAdhkar((s) => s.counts);
  const resetItems = useAdhkar((s) => s.resetItems);
  const audio = useAdhkarAudio();
  const items = useMemo(() => data.items.filter((d) => d.cat === cat), [data, cat]);
  const done = items.filter((d) => (counts[d.id] ?? 0) >= d.c).length;
  const deck = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() => Math.max(0, items.findIndex((d) => d.id === startId)));
  const reading = audio.status === 'playing' && items.some((d) => d.id === audio.id);

  const go = useCallback((i: number, smooth = true) => {
    const el = deck.current?.children[i] as HTMLElement | undefined;
    if (!el) return;
    el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: smooth ? 'smooth' : 'instant' });
    setPos(i);
  }, []);

  // open on the card asked for (from search) or the first one not finished
  useLayoutEffect(() => {
    const i = startId ? items.findIndex((d) => d.id === startId) : items.findIndex((d) => (useAdhkar.getState().counts[d.id] ?? 0) < d.c);
    go(Math.max(0, i), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the card in view, as the reciter swipes
  const onScroll = () => {
    const el = deck.current;
    if (!el) return;
    const i = Math.round(Math.abs(el.scrollLeft) / el.clientWidth);
    if (i !== pos && i >= 0 && i < items.length) setPos(i);
  };

  // follow the dhikr being read aloud
  useEffect(() => {
    if (audio.status !== 'playing' || !audio.id) return;
    const i = items.findIndex((d) => d.id === audio.id);
    if (i >= 0 && i !== pos) go(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio.id, audio.status]);

  // stop reading when leaving the section
  useEffect(() => () => { if (useAdhkarAudio.getState().status === 'playing') adhkarReader.stop(); }, []);

  useEffect(() => {
    if (audio.error === 'no_voice') toast(t('adhkar.noVoice'));
  }, [audio.error, t]);

  const listen = () => {
    if (reading) adhkarReader.stop();
    else adhkarReader.play(items, items[pos]?.id);
  };

  return (
    <div className="screen adhkar deck-screen">
      <div className="row">
        <button className="icon-btn" onClick={onBack} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="screen-title grow" style={{ margin: 0 }}>{t(`adhkar.cat.${cat}` as MessageKey)}</h1>
        <button className="icon-btn" aria-label={t('adhkar.reset')} onClick={() => { resetItems(items.map((d) => d.id)); toast(t('adhkar.resetDone')); go(0); }}>
          <Icon name="reset" />
        </button>
      </div>

      <div className="adhkar-progress">
        <ProgressBar value={items.length ? (done / items.length) * 100 : 0} />
        <span className="muted small">{num(done)} / {num(items.length)}</span>
      </div>
      {done === items.length && items.length > 0 && <div className="notice" style={{ marginBottom: 8 }}><Icon name="star" /> {t('adhkar.allDone')}</div>}

      <div className="dhikr-deck" ref={deck} onScroll={onScroll}>
        {items.map((d, i) => (
          <div key={d.id} className={`dhikr-slide ${audio.id === d.id && reading ? 'reading' : ''}`}>
            <DhikrCard d={d} onDone={() => { if (i + 1 < items.length) setTimeout(() => go(i + 1), 350); }} bookKey={BOOK_KEY} />
          </div>
        ))}
      </div>

      <div className="deck-bar">
        <button className="icon-btn" disabled={pos <= 0} onClick={() => (reading ? adhkarReader.previous() : go(pos - 1))} aria-label={t('common.previous')}>
          <Icon name="back" className="flip-rtl" />
        </button>
        <span className="muted small grow center nowrap" aria-label={t('adhkar.position', { n: pos + 1, total: items.length })}>{num(pos + 1)} / {num(items.length)}{reading && audio.rep > 1 ? ` · ${t('fmt.times', { n: audio.rep })}` : ''}</span>
        <button className={`btn ${reading ? 'secondary' : ''}`} onClick={listen}>
          <Icon name={reading ? 'stop' : 'headphones'} size={18} /> {reading ? t('adhkar.stopListening') : t('adhkar.listen')}
        </button>
        <span className="grow" />
        <button className="icon-btn" disabled={pos >= items.length - 1} onClick={() => (reading ? adhkarReader.next() : go(pos + 1))} aria-label={t('common.next')}>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      </div>
      <label className="row small muted center" style={{ justifyContent: 'center', gap: 6, marginTop: 4 }}>
        <input type="checkbox" checked={audio.byCount} onChange={(e) => useAdhkarAudio.setState({ byCount: e.target.checked })} />
        {t('adhkar.byCount')}
      </label>
      <ReaderVoice />
      {audio.error === 'no_voice' && (
        <button className="btn ghost block small" onClick={() => void import('@capacitor-community/text-to-speech').then((m) => m.TextToSpeech.openInstall()).catch(() => undefined)}>
          {t('adhkar.installVoice')}
        </button>
      )}
    </div>
  );
}

/** Whose voice reads the adhkar, and (until it is on the device) a download for listening offline. */
function ReaderVoice() {
  const { t, lang, num } = useI18n();
  const [voice, setVoice] = useState<VoiceIndex | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  useEffect(() => {
    void loadVoice().then(setVoice).catch(() => undefined);
    void voiceDownloaded().then(setSaved);
  }, []);
  if (!voice) return null;
  const download = () => {
    setPct(0);
    downloadVoice((done, total) => setPct(Math.round((done / total) * 100)))
      .then(() => { setSaved(true); toast(t('adhkar.voiceSaved')); })
      .catch(() => toast(t('common.error')))
      .finally(() => setPct(null));
  };
  return (
    <div className="small muted center" style={{ marginTop: 4 }}>
      <div>{t('adhkar.reader', { name: lang === 'ar' || lang === 'ur' ? voice.reader.ar : voice.reader.en })}</div>
      {saved === false && (pct === null ? (
        <button className="btn ghost block small wrap" onClick={download}><Icon name="download" size={16} /> {t('adhkar.downloadVoice', { mb: num(Math.round(voice.bytes / 1e6)) })}</button>
      ) : (
        <div style={{ marginTop: 6 }}><ProgressBar value={pct} /></div>
      ))}
    </div>
  );
}

function DhikrCard({ d, onDone, bookKey }: { d: Dhikr; onDone: () => void; bookKey: Record<SourceBook, MessageKey> }) {
  const { t, num, numeral, surahName } = useI18n();
  const count = useAdhkar((s) => s.counts[d.id] ?? 0);
  const increment = useAdhkar((s) => s.increment);
  const finished = count >= d.c;
  const [pulse, setPulse] = useState(false);

  const press = () => {
    if (finished) return;
    const n = increment(d.id, d.c);
    tap(n >= d.c);
    setPulse(true);
    setTimeout(() => setPulse(false), 160);
    if (n >= d.c) onDone();
  };

  const source = (book: SourceBook, n: number) => (book === 'nasai-kubra' ? t(bookKey[book]) : t('adhkar.source', { book: t(bookKey[book]), n: numeral(n) }));
  const remaining = d.c - count;
  // which passage it is: the whole surah, or the surah with its ayah numbers
  const quranRef = ([su, from, to]: [number, number, number]) => {
    const ch = getMeta().chapters[su - 1];
    return from === 1 && to === ch.verses ? surahName(ch) : `${surahName(ch)} ${num(from)}${to > from ? `–${num(to)}` : ''}`;
  };

  return (
    <button data-id={d.id} className={`dhikr ${finished ? 'done' : ''} ${pulse ? 'pulse' : ''}`} onClick={press} aria-label={finished ? t('common.done') : t('fmt.times', { n: remaining })}>
      {d.note && <div className="dhikr-note">{t(`adhkar.note.${d.note}` as MessageKey)}</div>}
      {d.q && <div className="dhikr-note">{quranRef(d.q)}</div>}
      {d.q ? <QuranText q={d.q} /> : <div className="dhikr-text">{d.t}</div>}
      {d.v && (
        <div className="dhikr-virtue">
          <Icon name="star" size={14} /> <span>{d.v}</span>
        </div>
      )}
      <div className="dhikr-foot">
        <span className="muted small">
          {source(d.src[0], d.src[1])}
          {d.vsrc && <> · {source(d.vsrc[0], d.vsrc[1])}</>}
          {d.g && <span className={`grade ${d.g}`}>{t(`adhkar.grade.${d.g}` as MessageKey)}</span>}
          {d.free && <span className="grade">{t('adhkar.free')}</span>}
        </span>
        <span className="dhikr-count" style={{ ['--p' as string]: `${(count / d.c) * 360}deg` }}>
          {finished ? <Icon name="check" size={20} /> : <span>{num(remaining)}</span>}
        </span>
      </div>
    </button>
  );
}

const quranCache = new Map<string, Promise<string>>();

/** Quran text of the dhikr, taken from the bundled mushaf (with the basmala before a whole surah). */
function quranText([s, from, to]: [number, number, number], font: QuranFontId): Promise<string> {
  const key = `${s}:${from}-${to}:${font}`;
  let p = quranCache.get(key);
  if (!p) {
    p = rangeWords(s, from, to).then((ayahs) => {
      const body = ayahs.map((a) => a.words.map((w) => (w.e ? ayahEnd(w.t, font) : w.t)).join(' ')).join(' ');
      return from === 1 && s !== 1 && s !== 9 ? `${getBasmala()}\n${body}` : body;
    });
    p.catch(() => quranCache.delete(key));
    quranCache.set(key, p);
  }
  return p;
}

function QuranText({ q }: { q: [number, number, number] }) {
  const font = useSettings((s) => s.quranFont);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void quranText(q, font).then((x) => alive && setText(x));
    return () => { alive = false; };
  }, [q, font]);
  return <div className="dhikr-text quran">{text ?? '…'}</div>;
}
