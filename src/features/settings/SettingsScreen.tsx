import { useEffect, useMemo, useState } from 'react';
import { useStepBack } from '../../services/back';
import { LANGUAGES } from '../../i18n/languages';
import { useI18n } from '../../i18n';
import { CONFIDENCE_MAX, CONFIDENCE_MIN, SCALE_MAX, SCALE_MIN, clampConfidence, useSettings, type Theme } from '../../store/settings';
import { AWAKE_MINUTES } from '../../services/awakeTimer';
import { db, storageKind } from '../../services/db';
import { downloadTranslation, isTranslationDownloaded, removeTranslation, tafsirsFor, translationsFor } from '../../services/translations';
import { OfflineError } from '../../services/api';
import { RECITERS, reciterName } from '../../services/reciters';
import { getLoadedPage, getMeta } from '../../quran/data';
import { Icon } from '../../components/Icon';
import { ErrorNote, Sheet, Switch, toast } from '../../components/ui';
import { BrandHero } from '../../components/Logo';
import { ayahEnd, isInstalled, loadFont, QURAN_FONTS, TEXT_FONTS, type QuranFontId, type TextFontId } from '../../services/fonts';

const VERSION = __APP_VERSION__;

export default function SettingsScreen() {
  const back = useStepBack();
  const { t, lang, num } = useI18n();
  const s = useSettings();
  const [langOpen, setLangOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const themes: Theme[] = ['system', 'light', 'sepia', 'dark'];
  const tafsirs = tafsirsFor(lang);

  return (
    <div className="screen">
      <div className="row">
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="screen-title grow">{t('settings.title')}</h1>
      </div>

      <div className="list">
        <button className="list-item" onClick={() => setLangOpen(true)}>
          <Icon name="globe" />
          <span className="grow"><div className="title">{t('settings.language')}</div></span>
          <span className="muted">{LANGUAGES.find((l) => l.code === lang)?.native}</span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      </div>

      <div className="section-title">{t('settings.theme')}</div>
      <div className="tabs">
        {themes.map((th) => (
          <button key={th} className={s.theme === th ? 'active' : ''} onClick={() => s.set({ theme: th })}>{t(`theme.${th}` as const)}</button>
        ))}
      </div>

      <ScreenSettings />

      <div className="section-title">{t('settings.quranSize')}</div>
      <div className="card">
        <input type="range" min={SCALE_MIN} max={SCALE_MAX} step={0.05} value={s.quranScale} onChange={(e) => s.set({ quranScale: Number(e.target.value) })} style={{ width: '100%' }} aria-label={t('settings.quranSize')} />
        <div className="quran center" style={{ fontSize: `${1.6 * s.quranScale}rem`, lineHeight: 2 }}>{sampleAyah(s.quranFont)}</div>
      </div>

      <FontSettings />

      {lang !== 'ar' && <TranslationSettings />}

      <div className="section-title">{t('settings.tafsir')}</div>
      <select className="input" value={s.tafsir[lang] ?? tafsirs[0].id} onChange={(e) => s.set({ tafsir: { ...s.tafsir, [lang]: Number(e.target.value) } })}>
        {tafsirs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>

      <div className="section-title">{t('settings.reciter')}</div>
      <select className="input" value={s.reciter} onChange={(e) => s.set({ reciter: e.target.value })}>
        {RECITERS.map((r) => <option key={r.id} value={r.id}>{reciterName(r, lang)}</option>)}
      </select>

      <div className="section-title">{t('settings.recitation')}</div>
      <div className="tabs">
        {(['tolerant', 'exact'] as const).map((m) => (
          <button key={m} className={s.tasmeeMode === m ? 'active' : ''} aria-pressed={s.tasmeeMode === m} onClick={() => s.set({ tasmeeMode: m })}>{t(m === 'tolerant' ? 'settings.tasmeeTolerant' : 'settings.tasmeeExact')}</button>
        ))}
      </div>
      {s.tasmeeMode === 'tolerant' ? <p className="small muted">{t('settings.tasmeeTolerantNote')}</p> : <div className="card">
        <p className="small muted" style={{ marginTop: 0 }}>{t('settings.tasmeeExactNote')}</p>
        <div className="small">{t('settings.confidence', { n: Math.round(clampConfidence(s.minConfidence) * 100) })}</div>
        {/* 30–90 % */}
        <input type="range" min={CONFIDENCE_MIN} max={CONFIDENCE_MAX} step={0.05} value={clampConfidence(s.minConfidence)} onChange={(e) => s.set({ minConfidence: Number(e.target.value) })} style={{ width: '100%' }} />
      </div>}

      <div className="section-title">{t('settings.downloads')}</div>
      <div className="list">
        <button className="list-item" onClick={async () => { await Promise.all([db.clear('tafsir'), db.clear('wbw')]); toast(t('settings.cleared')); }}>
          <Icon name="trash" />
          <span className="grow">{t('settings.clearCache')}</span>
        </button>
        <div className="list-item">
          <Icon name="info" />
          <span className="grow small muted">{t('settings.storage')}: {storageKind === 'sqlite' ? 'SQLite' : storageKind === 'indexeddb' ? 'IndexedDB' : '—'}</span>
        </div>
      </div>

      <div className="section-title">{t('settings.about')}</div>
      <div className="list">
        <button className="list-item" onClick={() => setAboutOpen(true)}>
          <Icon name="star" />
          <span className="grow"><div className="title">{t('app.name')}</div><div className="sub">{t('app.slogan')}</div></span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      </div>

      <Sheet open={langOpen} onClose={() => setLangOpen(false)} title={t('settings.language')}>
        <div className="lang-grid">
          {LANGUAGES.map((l) => (
            <button key={l.code} lang={l.bcp47} dir={l.dir} className={`lang-btn ${lang === l.code ? 'active' : ''}`} onClick={() => { s.set({ lang: l.code }); setLangOpen(false); }}>
              {l.native}
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={aboutOpen} onClose={() => setAboutOpen(false)} title={t('settings.about')}>
        <div className="stack">
          <BrandHero><div>{t('app.slogan')}</div></BrandHero>
          <p>{t('about.mission')}</p>
          <div className="notice"><Icon name="star" />{t('about.free')}</div>
          <div className="section-title">{t('about.sources')}</div>
          <p className="small">{t('about.quranText')}</p>
          <p className="small">{t('about.translations')}</p>
          <p className="small">{t('about.audio')}</p>
          <p className="small">{t('about.model')}</p>
          <p className="small">{t('about.privacy')}</p>
          <p className="small muted">{t('about.version', { v: VERSION })} · {t('about.dataCheck')}: <code dir="ltr">{getMeta().pagesSha256.slice(0, 16)}</code> · {num(604)}</p>
        </div>
      </Sheet>
    </div>
  );
}

/** Exact text of 1:2 from the bundled mushaf (page 1 is loaded at startup). Never hand-typed. */
function sampleAyah(font: QuranFontId) {
  const p = getLoadedPage(1);
  return p ? p.lines.flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => w.k === '1:2').map((w) => (w.e ? ayahEnd(w.t, font) : w.t)).join(' ') : '';
}

/** The opening words of the first hadith of al-Bukhari, as a sample of the reading fonts. */
const TEXT_SAMPLE = 'إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ';

/** Keeping the phone from locking: while the app is open, and while it recites, each with its timer. */
function ScreenSettings() {
  const { t } = useI18n();
  const s = useSettings();
  return (
    <>
      <div className="section-title">{t('settings.screen')}</div>
      <div className="card">
        <Switch label={t('settings.awakeOpen')} checked={s.awakeOpen} onChange={(v) => s.set({ awakeOpen: v })} />
        {s.awakeOpen && <AwakeTime label={t('settings.awakeOpen')} value={s.awakeOpenMinutes} onChange={(m) => s.set({ awakeOpenMinutes: m })} />}
        <Switch label={t('settings.awakeAudio')} checked={s.awakeAudio} onChange={(v) => s.set({ awakeAudio: v })} />
        {s.awakeAudio && <AwakeTime label={t('settings.awakeAudio')} value={s.awakeAudioMinutes} onChange={(m) => s.set({ awakeAudioMinutes: m })} />}
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>{t('settings.awakeNote')}</p>
    </>
  );
}

function AwakeTime({ label, value, onChange }: { label: string; value: number; onChange: (minutes: number) => void }) {
  const { t, minutes } = useI18n();
  return (
    <label className="field">
      <span>{t('settings.awakeTimer')}</span>
      <select className="input" aria-label={`${label}: ${t('settings.awakeTimer')}`} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {AWAKE_MINUTES.map((m) => <option key={m} value={m}>{m === 0 ? t('settings.awakeAlways') : minutes(m)}</option>)}
      </select>
    </label>
  );
}

/** Choice of the Quran font and of the reading-text font, each option shown in its own font. */
function FontSettings() {
  const { t } = useI18n();
  const s = useSettings();
  const [, setLoaded] = useState(0);
  const installed = useMemo(() => Object.fromEntries(Object.entries(TEXT_FONTS).filter(([, f]) => f.local).map(([id, f]) => [id, isInstalled(f.family)])), []);
  // load every bundled font so each option previews in its own letters (they are local files)
  useEffect(() => {
    for (const f of [...Object.values(QURAN_FONTS), ...Object.values(TEXT_FONTS)]) if (!f.local) void loadFont(f).then(() => setLoaded((n) => n + 1));
  }, []);

  return (
    <>
      <div className="section-title">{t('settings.quranFont')}</div>
      <div className="list" role="radiogroup" aria-label={t('settings.quranFont')}>
        {(Object.entries(QURAN_FONTS) as [QuranFontId, (typeof QURAN_FONTS)[QuranFontId]][]).map(([id, f]) => (
          <button key={id} role="radio" aria-checked={s.quranFont === id} className={`list-item font-opt ${s.quranFont === id ? 'selected' : ''}`} onClick={() => s.set({ quranFont: id })}>
            <span className="grow">
              <span className="sub">{f.label}</span>
              <span className="font-sample" style={{ fontFamily: `'${f.family}', serif`, fontSize: `${1.45 * f.scale}rem` }}>{sampleAyah(id)}</span>
            </span>
            {s.quranFont === id && <Icon name="check" />}
          </button>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>{t('settings.quranFontNote')}</p>

      <div className="section-title">{t('settings.textFont')}</div>
      <div className="list" role="radiogroup" aria-label={t('settings.textFont')}>
        {(Object.entries(TEXT_FONTS) as [TextFontId, (typeof TEXT_FONTS)[TextFontId]][]).map(([id, f]) => {
          const missing = f.local && !installed[id];
          return (
            <button key={id} role="radio" aria-checked={s.textFont === id} disabled={missing} className={`list-item font-opt ${s.textFont === id ? 'selected' : ''}`} onClick={() => s.set({ textFont: id })}>
              <span className="grow">
                <span className="sub">{f.label}</span>
                <span className="font-sample" style={{ fontFamily: `'${f.family}', serif`, fontSize: `${1.2 * f.scale}rem` }}>{TEXT_SAMPLE}</span>
                {missing && <span className="sub">{t('settings.fontNotInstalled')}</span>}
              </span>
              {s.textFont === id && <Icon name="check" />}
            </button>
          );
        })}
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>{t('settings.textFontNote')}</p>
    </>
  );
}

function TranslationSettings() {
  const { t, lang } = useI18n();
  const s = useSettings();
  const options = translationsFor(lang);
  const chosen = s.translation[lang] === undefined ? options[0]?.id ?? null : s.translation[lang];
  const [downloaded, setDownloaded] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all(options.map(async (o) => [o.id, await isTranslationDownloaded(o.id)] as const)).then((e) => setDownloaded(Object.fromEntries(e)));
  }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async (id: number) => {
    setBusy(id);
    setError(null);
    try {
      await downloadTranslation(id);
      setDownloaded((d) => ({ ...d, [id]: true }));
    } catch (e) {
      setError(e instanceof OfflineError ? t('common.offline') : t('common.error'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="section-title">{t('settings.translation')}</div>
      <div className="list">
        <button className={`list-item ${chosen === null ? 'selected' : ''}`} onClick={() => s.set({ translation: { ...s.translation, [lang]: null } })}>
          <span className="grow">{t('common.none')}</span>
          {chosen === null && <Icon name="check" />}
        </button>
        {options.map((o) => (
          <div key={o.id} className={`list-item ${chosen === o.id ? 'selected' : ''}`}>
            <button className="grow" style={{ background: 'none', border: 'none', textAlign: 'start', padding: 0 }} onClick={() => s.set({ translation: { ...s.translation, [lang]: o.id } })}>
              <div className="title">{o.name}</div>
              {o.kfgqpc && <div className="sub">KFGQPC</div>}
            </button>
            {busy === o.id ? <span className="muted small">{t('common.loading')}</span> : downloaded[o.id] ? (
              <button className="icon-btn" aria-label={t('common.remove')} onClick={async () => { await removeTranslation(o.id); setDownloaded((d) => ({ ...d, [o.id]: false })); }}><Icon name="trash" size={18} /></button>
            ) : (
              <button className="icon-btn" aria-label={t('common.download')} onClick={() => void download(o.id)}><Icon name="download" size={18} /></button>
            )}
            {chosen === o.id && <Icon name="check" />}
          </div>
        ))}
      </div>
      {error && <div style={{ marginTop: 8 }}><ErrorNote message={error} /></div>}
    </>
  );
}
