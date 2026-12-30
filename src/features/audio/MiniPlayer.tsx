import { useEffect, useRef, useState } from 'react';
import { chapter, parseKey } from '../../quran/data';
import { useI18n } from '../../i18n';
import { usePlayer, player } from '../../services/player';
import { useSettings } from '../../store/settings';
import { RECITERS, reciterById, reciterName } from '../../services/reciters';
import { downloadSurahAudio, isSurahDownloaded } from '../../services/audioStore';
import { Icon } from '../../components/Icon';
import { ErrorNote, ProgressBar, Sheet } from '../../components/ui';

export function MiniPlayer() {
  const { t, lang, surahName } = useI18n();
  const { status, current, range } = usePlayer();
  const [open, setOpen] = useState(false);
  if (status === 'idle' || !range) return null;
  const c = chapter(range.surah);
  const ayah = current ? parseKey(current).ayah : null;
  const reciter = reciterById(usePlayer.getState().reciter);
  return (
    <>
      <div className="mini-player" role="region" aria-label={t('audio.settings')}>
        <button className="icon-btn" onClick={() => player.stop()} aria-label={t('audio.stop')}>
          <Icon name="x" size={20} />
        </button>
        <button className="info" style={{ background: 'none', border: 'none', color: 'inherit', textAlign: 'start' }} onClick={() => setOpen(true)}>
          <div>{surahName(c)}{ayah ? ` · ${t('fmt.ayah', { n: ayah })}` : ''}</div>
          <div style={{ opacity: 0.8 }}>{status === 'error' ? t('audio.error') : reciterName(reciter, lang)}</div>
        </button>
        <button className="icon-btn" onClick={() => player.previous()} aria-label={t('common.previous')}>
          <Icon name="next" size={18} />
        </button>
        <button className="icon-btn" onClick={() => (status === 'playing' ? player.pause() : void player.resume())} aria-label={t('ayah.play')}>
          <Icon name={status === 'playing' ? 'pause' : 'play'} />
        </button>
        <button className="icon-btn" onClick={() => player.next()} aria-label={t('common.next')}>
          <Icon name="prev" size={18} />
        </button>
      </div>
      <AudioSettingsSheet open={open} onClose={() => setOpen(false)} surah={range.surah} />
    </>
  );
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
const REPEATS = [1, 2, 3, 5, 10];

export function AudioSettingsSheet({ open, onClose, surah }: { open: boolean; onClose: () => void; surah: number }) {
  const { t, lang, num, surahName } = useI18n();
  const s = useSettings();
  const [downloaded, setDownloaded] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (open) void isSurahDownloaded(s.reciter, surah).then(setDownloaded);
  }, [open, s.reciter, surah]);
  useEffect(() => () => abort.current?.abort(), []);

  const download = async () => {
    setError(false);
    abort.current = new AbortController();
    setProgress(0);
    try {
      await downloadSurahAudio(s.reciter, surah, chapter(surah).verses, (d, total) => setProgress((d / total) * 100), abort.current.signal);
      setDownloaded(true);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(true);
    } finally {
      setProgress(null);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={t('audio.settings')}>
      <label className="field">
        <span>{t('audio.reciter')}</span>
        <select className="input" value={s.reciter} onChange={(e) => s.set({ reciter: e.target.value })}>
          {RECITERS.map((r) => <option key={r.id} value={r.id}>{reciterName(r, lang)}</option>)}
        </select>
      </label>
      <div className="field">
        <span>{t('audio.speed')}</span>
        <div className="chips">
          {SPEEDS.map((v) => (
            <button key={v} className={`chip ${s.speed === v ? 'active' : ''}`} onClick={() => s.set({ speed: v })} dir="ltr">
              {v}×
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>{t('audio.repeatAyah')}</span>
        <div className="chips">
          {REPEATS.map((v) => (
            <button key={v} className={`chip ${s.repeatAyah === v ? 'active' : ''}`} onClick={() => s.set({ repeatAyah: v })}>
              {t('fmt.times', { n: v })}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>{t('audio.repeatRange')}</span>
        <div className="chips">
          {[...REPEATS, 0].map((v) => (
            <button key={v} className={`chip ${s.repeatRange === v ? 'active' : ''}`} onClick={() => s.set({ repeatRange: v })}>
              {v === 0 ? t('audio.endless') : t('fmt.times', { n: v })}
            </button>
          ))}
        </div>
      </div>
      <div className="card" style={{ marginTop: 8 }}>
        <div className="row">
          <Icon name="download" />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{surahName(chapter(surah))}</div>
            <div className="muted small">{downloaded ? t('audio.offlineReady') : t('audio.downloadSurah')}</div>
          </div>
          {!downloaded && progress == null && <button className="btn secondary" onClick={() => void download()}>{t('common.download')}</button>}
          {downloaded && <Icon name="check" />}
        </div>
        {progress != null && (
          <div style={{ marginTop: 10 }}>
            <ProgressBar value={progress} />
            <div className="muted small" style={{ marginTop: 4 }}>{t('common.downloading', { p: num(Math.round(progress)) })}</div>
          </div>
        )}
        {error && <div style={{ marginTop: 10 }}><ErrorNote message={t('common.offline')} onRetry={() => void download()} /></div>}
      </div>
    </Sheet>
  );
}
