import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { chapter, getMeta } from '../../quran/data';
import { useI18n } from '../../i18n';
import { useTasmee } from '../../store/tasmee';
import { clampConfidence, useSettings } from '../../store/settings';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/ui';
import { pickEngine, type EngineInfo } from './engine/listen';
import { SessionResult } from './SessionResult';
import { MAX_AYAHS, recitePath } from './link';
import { HifzTabs } from '../hifz/HifzTabs';

export default function TasmeeScreen() {
  const load = useTasmee((s) => s.load);
  const loaded = useTasmee((s) => s.loaded);
  useEffect(() => { if (!loaded) void load(); }, [loaded, load]);
  return (
    <Routes>
      <Route index element={<TasmeePage />} />
      {/* older links (?s=&from=&to=&plan=) open the check on the mushaf page */}
      <Route path="session" element={<OldLink />} />
      <Route path="result/:id" element={<SavedResult />} />
    </Routes>
  );
}

function OldLink() {
  const [params] = useSearchParams();
  const s = clamp(Number(params.get('s')) || 1, 1, 114);
  const f = clamp(Number(params.get('from')) || 1, 1, chapter(s).verses);
  const to = clamp(Number(params.get('to')) || f, f, chapter(s).verses);
  return <Navigate replace to={recitePath({ surah: s, from: f, to }, params.get('plan') ?? undefined)} />;
}

/**
 * The recitation section of the memorisation tab: choose a range and start; the check itself runs on the mushaf page (the
 * reader), like a check started from the ayah menu. Past checks are listed below.
 */
function TasmeePage() {
  const { t, num, surahName } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const meta = getMeta();
  const sessions = useTasmee((s) => s.sessions);
  const confidence = clampConfidence(useSettings((s) => s.minConfidence));
  const tolerant = useSettings((s) => s.tasmeeMode === 'tolerant');
  const [surah, setSurah] = useState(1);
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('7');
  const [engine, setEngine] = useState<EngineInfo | null>(null);
  const planId = params.get('plan') ?? undefined;

  // a link with a range (ayah menu, memorisation plan) sets it
  useEffect(() => {
    const s = clamp(Number(params.get('s')) || 1, 1, 114);
    const v = chapter(s).verses;
    const f = clamp(Number(params.get('from')) || 1, 1, v);
    setSurah(s);
    setFrom(String(f));
    setTo(String(clamp(Number(params.get('to')) || Math.min(v, f + 6), f, Math.min(v, f + MAX_AYAHS - 1))));
  }, [params]);

  useEffect(() => {
    void pickEngine().then(setEngine);
  }, []);

  const verses = chapter(surah).verses;
  const f = Number(from), tt = Number(to);
  const valid = Number.isInteger(f) && Number.isInteger(tt) && f >= 1 && tt >= f && tt <= verses && tt - f < MAX_AYAHS;

  const onSurah = (s: number) => {
    setSurah(s);
    setFrom('1');
    setTo(String(Math.min(chapter(s).verses, 7)));
  };

  return (
    <div className="screen">
      <div className="row title-row">
        <h1 className="screen-title">{t('hifz.title')}</h1>
      </div>
      <HifzTabs active="tasmee" />

      <div className="card" style={{ marginBottom: 10 }}>
        <div className="tasmee-range">
          <label className="field">
            <span>{t('label.surah')}</span>
            <select className="input" value={surah} onChange={(e) => onSurah(Number(e.target.value))}>
              {meta.chapters.map((c) => <option key={c.id} value={c.id}>{num(c.id)}. {surahName(c)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('label.from')}</span>
            <input className="input" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="field">
            <span>{t('label.to')}</span>
            <input className="input" inputMode="numeric" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))} />
          </label>
        </div>
        <p className="muted small" style={{ margin: '6px 0 0' }}>
          {t('fmt.ayahCount', { n: verses })} · ≤ {num(MAX_AYAHS)} · {tolerant ? t('settings.tasmeeTolerantNote') : t('settings.confidence', { n: Math.round(confidence * 100) })}
          {engine?.state === 'unavailable' && <> · <EngineLine st={engine} /></>}
        </p>
      </div>

      <button className="btn block lg" disabled={!valid} onClick={() => navigate(recitePath({ surah, from: f, to: tt }, planId))}>
        <Icon name="mic" /> {t('tasmee.start')}
      </button>

      <>
          <div className="section-title">{t('tasmee.history')}</div>
          {sessions.length === 0 ? <div className="empty">{t('tasmee.noHistory')}</div> : (
            <div className="list">
              {sessions.slice(0, 30).map((s) => (
                <button key={s.id} className="list-item" onClick={() => navigate(`/tasmee/result/${s.id}`)}>
                  <span className="num-badge" style={{ width: 52, borderRadius: 12 }}>{t('fmt.percent', { n: s.stats.accuracy })}</span>
                  <span className="grow">
                    <div className="title">{t('fmt.range', { surah: surahName(chapter(s.range.surah)), from: s.range.from, to: s.range.to })}</div>
                    <div className="sub">
                      {new Date(s.created).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' })} · {t('tasmee.mistakes')}: {num(s.stats.mistakes)}
                    </div>
                  </span>
                  <Icon name="chevron" className="flip-rtl" />
                </button>
              ))}
            </div>
          )}
      </>
    </div>
  );
}

function EngineLine({ st }: { st: EngineInfo }) {
  const { t } = useI18n();
  if (st.state === 'ready') return <span className="small" style={{ color: 'var(--ok)' }}>● {t('engine.ready')}</span>;
  if (st.state === 'needs_download') return <span className="small" style={{ color: 'var(--warn)' }}>{t('engine.needsDownload', { mb: st.mb })}</span>;
  return <span className="small" style={{ color: 'var(--warn)' }}>{t('engine.unsupported')}</span>;
}

function SavedResult() {
  const { id } = useParams();
  const session = useTasmee((s) => s.sessions.find((x) => x.id === id));
  const loaded = useTasmee((s) => s.loaded);
  if (!loaded) return <Spinner />;
  if (!session) return <div className="screen"><div className="empty">—</div></div>;
  return <SessionResult session={session} />;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
