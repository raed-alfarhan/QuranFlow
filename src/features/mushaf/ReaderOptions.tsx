import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { SCALE_MAX, SCALE_MIN, useSettings, type Theme } from '../../store/settings';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/ui';

const THEMES: Theme[] = ['system', 'light', 'sepia', 'dark'];
const STEP = 0.1;

/** How the page looks, one tap from reading it: its size, the meanings, the colours; and all settings. */
export function ReaderOptions({ open, onClose, scale, onScale }: { open: boolean; onClose: () => void; scale: number; onScale: (s: number) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const mode = useSettings((s) => s.readerMode);
  const theme = useSettings((s) => s.theme);
  const set = useSettings((s) => s.set);
  const step = (by: number) => onScale(Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round((scale + by) * 100) / 100)));
  return (
    <Sheet open={open} onClose={onClose} title={t('reader.options')}>
      <div className="section-title" style={{ marginTop: 4 }}>{t('settings.quranSize')} · {t('fmt.percent', { n: Math.round(scale * 100) })}</div>
      <div className="row" style={{ gap: 8 }}>
        <button className="icon-btn" onClick={() => step(-STEP)} disabled={scale <= SCALE_MIN} aria-label={t('reader.smaller')}><Icon name="minus" /></button>
        <input
          type="range" className="grow page-slider" min={SCALE_MIN} max={SCALE_MAX} step={0.05} value={scale}
          onChange={(e) => onScale(Number(e.target.value))} aria-label={t('settings.quranSize')}
        />
        <button className="icon-btn" onClick={() => step(STEP)} disabled={scale >= SCALE_MAX} aria-label={t('reader.larger')}><Icon name="plus" /></button>
      </div>
      <p className="muted small" style={{ margin: '4px 4px 0' }}>{t('reader.pinchHint')}</p>

      <div className="tabs" style={{ marginTop: 16 }}>
        <button className={mode === 'mushaf' ? 'active' : ''} aria-pressed={mode === 'mushaf'} onClick={() => set({ readerMode: 'mushaf' })}>{t('reader.mushaf')}</button>
        <button className={mode === 'translation' ? 'active' : ''} aria-pressed={mode === 'translation'} onClick={() => set({ readerMode: 'translation' })}>{t('reader.translation')}</button>
      </div>

      <div className="section-title">{t('settings.theme')}</div>
      <div className="tabs">
        {THEMES.map((th) => (
          <button key={th} className={theme === th ? 'active' : ''} aria-pressed={theme === th} onClick={() => set({ theme: th })}>{t(`theme.${th}` as const)}</button>
        ))}
      </div>

      <button className="list-item jump-more" onClick={() => { onClose(); navigate('/more'); }}>
        <Icon name="settings" />
        <span className="grow">{t('settings.title')}</span>
        <Icon name="chevron" className="flip-rtl" />
      </button>
    </Sheet>
  );
}
