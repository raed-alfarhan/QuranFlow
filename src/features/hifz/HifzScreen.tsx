import { useEffect, useMemo, useState } from 'react';
import { Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { chapter, parseKey } from '../../quran/data';
import { useI18n } from '../../i18n';
import { activity, addDays, doneCount, kindOf, useHifz, type PlanKind } from '../../store/hifz';
import { computeStats, dayKey, useTasmee } from '../../store/tasmee';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/ui';
import { kindLabel } from '../tasmee/WordDetail';
import { HadithPanel, HadithStudy } from '../hadith/HadithPanel';
import { recitePath } from '../tasmee/link';
import { HifzTabs } from './HifzTabs';
import { KindCards, NewPlanSheet, PlanList, Week } from './Plans';
import { DayRest, Today } from './Today';

export default function HifzScreen() {
  return (
    <Routes>
      <Route index element={<HifzHome />} />
      <Route path="hadith/:id" element={<HadithStudy />} />
    </Routes>
  );
}

/** Memorisation: the Quran plans, or the daily hadith (?tab=hadith). */
function HifzHome() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const tab = params.get('tab') === 'hadith' ? 'hadith' : 'quran';
  const hifz = useHifz();
  const tasmee = useTasmee();
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<PlanKind | null>(null);
  useEffect(() => {
    if (!hifz.loaded) void hifz.load();
    if (!tasmee.loaded) void tasmee.load();
  }, [hifz, tasmee]);
  if (!hifz.loaded || !tasmee.loaded) return <Spinner />;
  return (
    <div className="screen">
      <div className="row title-row">
        <h1 className="screen-title grow">{t('hifz.title')}</h1>
        {tab === 'quran' && hifz.plans.length > 0 && <button className="btn" aria-label={t('hifz.newPlan')} onClick={() => setCreating(true)}><Icon name="plus" size={18} /> <span className="wide">{t('hifz.newPlan')}</span></button>}
      </div>
      <HifzTabs active={tab} />
      {tab === 'hadith' ? <HadithPanel /> : (
        <>
          {hifz.plans.length === 0 ? (
            <>
              <p className="muted">{t('hifz.noPlans')}</p>
              <KindCards onPick={(k) => { setKind(k); setCreating(true); }} />
            </>
          ) : (
            <>
              <Today plans={hifz.plans} />
              <DayRest />
              <div className="section-title">{t('plan.mine')}</div>
              <PlanList plans={hifz.plans} />
            </>
          )}
          <StatsPanel />
        </>
      )}
      <NewPlanSheet open={creating} first={kind} onClose={() => { setCreating(false); setKind(null); }} />
    </div>
  );
}

function StatsPanel() {
  const { t, num, surahName } = useI18n();
  const navigate = useNavigate();
  const sessions = useTasmee((s) => s.sessions);
  const plans = useHifz((s) => s.plans);
  const stats = useMemo(() => computeStats(sessions), [sessions]);
  const memorized = plans.reduce((a, p) => a + (kindOf(p) === 'memorise' ? doneCount(p) : 0), 0);
  const [details, setDetails] = useState(false);
  const days = useMemo(() => new Set([...activity(plans), ...sessions.map((s) => dayKey(s.created))]), [plans, sessions]);
  // days in a row, up to today (or to yesterday, while today is not done yet)
  const streak = useMemo(() => {
    let d = dayKey(), n = 0;
    if (!days.has(d)) d = addDays(d, -1);
    for (; days.has(d); d = addDays(d, -1)) n++;
    return n;
  }, [days]);
  if (!plans.length && !stats.sessions) return null;
  return (
    <>
      <div className="section-title">{t('stats.title')}</div>
      <div className="card">
        <Week days={days} />
        <div className="figures">
          <span><b>{num(memorized)}</b>{t('stats.memorized')}</span>
          <span><b>{num(streak)}</b>{t('stats.streak')}</span>
          {stats.sessions > 0 && <span><b>{t('fmt.percent', { n: stats.avgAccuracy })}</b>{t('stats.accuracy')}</span>}
        </div>
      </div>
      {stats.sessions > 0 && <button className="btn ghost block" aria-expanded={details} onClick={() => setDetails(!details)}>{t(details ? 'stats.less' : 'stats.more')}</button>}
      {!details ? null : (
        <>
          <div className="card" style={{ marginTop: 12 }}>
            <div className="muted small" style={{ marginBottom: 8 }}>{t('stats.last7')} · {t('tasmee.accuracy')}</div>
            <div className="bars" dir="ltr">
              {stats.last7.map((d) => (
                <div key={d.day} className={d.accuracy == null ? 'none' : ''} style={{ height: `${d.accuracy ?? 4}%` }} title={`${d.day}: ${d.accuracy ?? '—'}`} />
              ))}
            </div>
          </div>
          {stats.frequentKinds.length > 0 && (
            <>
              <div className="section-title">{t('stats.frequent')}</div>
              <div className="chips">{stats.frequentKinds.map((k) => <span key={k.kind} className="chip">{t(kindLabel(k.kind))}: {num(k.count)}</span>)}</div>
            </>
          )}
          {stats.weakAyahs.length > 0 && (
            <>
              <div className="section-title">{t('stats.weakAyahs')}</div>
              <div className="list">
                {stats.weakAyahs.map((w) => {
                  const { surah, ayah } = parseKey(w.key);
                  return (
                    <button key={w.key} className="list-item" onClick={() => navigate(recitePath({ surah, from: ayah, to: ayah }))}>
                      <span className="grow">{t('fmt.surahAyah', { surah: surahName(chapter(surah)), ayah })}</span>
                      <span className="chip">{num(w.count)}</span>
                      <Icon name="mic" size={18} />
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
