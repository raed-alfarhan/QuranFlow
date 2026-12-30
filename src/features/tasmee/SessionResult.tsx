import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { chapter, ordinal, rangeWords } from '../../quran/data';
import { useI18n } from '../../i18n';
import { taskOf, useHifz } from '../../store/hifz';
import { type SessionErrorKind, type TasmeeSession } from '../../store/tasmee';
import { player } from '../../services/player';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/ui';
import { buildRangeModel, type RangeModel } from './engine/phonemize';
import { phonemesToArabic } from './engine/align';
import { WordDetail, kindLabel } from './WordDetail';
import type { DisplayStatus, DisplayWord } from './RecitationText';
import { RecitationPages } from './RecitationPages';
import { recordings } from './recordings';
import type { Word } from '../../quran/types';
import { recitePath } from './link';
import { useStepBack } from '../../services/back';

export function SessionResult({ session }: { session: TasmeeSession }) {
  const { t, surahName } = useI18n();
  const navigate = useNavigate();
  const back = useStepBack();
  const [data, setData] = useState<{ ayahs: { ayah: number; words: Word[] }[]; model: RangeModel } | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const [peek, setPeek] = useState<Set<string>>(() => new Set());
  const { range } = session;

  useEffect(() => {
    void rangeWords(range.surah, range.from, range.to).then((ayahs) =>
      setData({ ayahs, model: buildRangeModel(range.surah, ayahs.map((a) => ({ ayah: a.ayah, tokens: a.words.filter((w) => !w.e).map((w) => w.t) }))) }),
    );
  }, [range.surah, range.from, range.to]);

  const byWord = useMemo(() => {
    const m = new Map<string, TasmeeSession['words'][number]>();
    for (const w of session.words) m.set(`${w.k}#${w.i}`, w);
    return m;
  }, [session.words]);

  if (!data) return <div className="screen"><Spinner /></div>;
  const { model } = data;
  const display: DisplayWord[] = model.words.map((mw, i) => {
    const w = byWord.get(`${mw.key}#${mw.index}`);
    // not recited: stays hidden (tap its ayah to show it)
    if (session.reached != null && i > session.reached) return { status: 'pending', hidden: !peek.has(mw.key), peek: peek.has(mw.key) };
    if (!w) return { status: 'correct' };
    const selfKind = w.e?.[0]?.kind;
    const status: DisplayStatus = session.mode === 'self' && (selfKind === 'hesitation' || selfKind === 'mistake' || selfKind === 'forgot') ? selfKind : w.s;
    return { status, letters: (w.s === 'error' || w.s === 'warning') && session.mode === 'ai' ? [...new Set((w.e ?? []).map((e) => e.g))] : undefined };
  });

  const dw = detail != null ? model.words[detail] : null;
  const dRec = dw ? byWord.get(`${dw.key}#${dw.index}`) : undefined;
  const heardOf = (r: NonNullable<typeof dRec>) => r.hd ?? (r.e?.some((e) => e.h) ? phonemesToArabic(r.e.filter((e) => e.h).map((e) => e.h!)) : undefined);
  const tapWord = (i: number) => {
    const st = display[i].status;
    if (st === 'pending') {
      const key = model.words[i].key;
      setPeek((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    } else if (st !== 'correct') setDetail(i);
  };

  return (
    <div className="screen">
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <div className="grow">
          <div style={{ fontWeight: 700 }}>{t('tasmee.result')} — {t('fmt.range', { surah: surahName(chapter(range.surah)), from: range.from, to: range.to })}</div>
          <div className="muted small">{new Date(session.created).toLocaleString(document.documentElement.lang)}</div>
        </div>
      </div>

      <SessionSummary session={session} />

      <div className="card" style={{ marginTop: 12 }}>
        <RecitationPages ayahs={data.ayahs} model={model} display={display} onWordTap={tapWord} />
        <div className="legend" style={{ marginTop: 8 }}>
          <span><i style={{ background: 'var(--ok)' }} />{t('tasmee.markCorrect')}</span>
          <span><i style={{ background: 'var(--err)' }} />{t('tasmee.markMistake')}</span>
          <span><i style={{ background: 'var(--warn)' }} />{session.mode === 'ai' ? t('tasmee.warning') : t('tasmee.markHesitation')}</span>
        </div>
        {session.mode === 'ai' && <p className="muted small" style={{ marginTop: 6 }}>{t('tasmee.tapHint')}</p>}
      </div>

      <div className="stack" style={{ marginTop: 12 }}>
        <button className="btn secondary block" onClick={() => navigate(recitePath(range, session.planId))}>
          {t('tasmee.retryAll')}
        </button>
      </div>

      <WordDetail
        data={dw && dRec ? { expected: dw.text, status: dRec.s, heard: heardOf(dRec), errors: dRec.e ?? [] } : dw ? { expected: dw.text, status: 'correct', errors: [] } : null}
        onClose={() => setDetail(null)}
        onListen={dw ? () => void player.play({ surah: range.surah, from: Number(dw.key.split(':')[1]), to: Number(dw.key.split(':')[1]) }) : undefined}
      />
    </div>
  );
}

/**
 * A session's figures and what to do next: shown under the text right after a recitation (same
 * page), and on a saved session from the history.
 */
export function SessionSummary({ session }: { session: TasmeeSession }) {
  const { t, num } = useI18n();
  const navigate = useNavigate();
  const complete = useHifz((s) => s.complete);
  const plans = useHifz((s) => s.plans);
  const { range } = session;
  const counts = new Map<SessionErrorKind, number>();
  for (const w of session.words) for (const e of w.e ?? []) if (w.s !== 'uncertain' && w.s !== 'warning') counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const plan = session.planId ? plans.find((p) => p.id === session.planId) : undefined;
  // the task of the day this recitation was (none: it was done already, or another passage was recited)
  const task = plan ? taskOf(plan, ordinal(range.surah, range.from)) : null;
  const recording = recordings.get(session.id);
  const warnings = session.stats.warnings ?? session.words.filter((w) => w.s === 'warning').length;
  return (
    <>
      <div className="stat-grid">
        <div className="stat"><div className="v">{t('fmt.percent', { n: session.stats.accuracy })}</div><div className="l">{t('tasmee.accuracy')}</div></div>
        <div className="stat"><div className="v">{num(session.stats.mistakes)}</div><div className="l">{t('tasmee.mistakes')}</div></div>
        <div className="stat"><div className="v">{num(session.stats.checked)}</div><div className="l">{t('tasmee.wordsChecked')}</div></div>
        {warnings > 0 && <div className="stat"><div className="v" style={{ color: 'var(--warn)' }}>{num(warnings)}</div><div className="l">{t('tasmee.warning')}</div></div>}
        {session.stats.uncertain > 0 && <div className="stat"><div className="v">{num(session.stats.uncertain)}</div><div className="l">{t('tasmee.uncertain')}</div></div>}
      </div>

      {counts.size > 0 && (
        <div className="chips" style={{ marginTop: 12 }}>
          {[...counts.entries()].map(([k, n]) => <span key={k} className="chip">{t(kindLabel(k))}: {num(n)}</span>)}
        </div>
      )}
      {session.stats.mistakes === 0 && session.stats.checked > 0 && <div className="notice" style={{ marginTop: 12 }}><Icon name="star" />{t('tasmee.noMistakes')}</div>}

      {recording && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="small muted" style={{ marginBottom: 6 }}>{t('tasmee.playRecording')}</div>
          <audio controls src={recording} style={{ width: '100%' }} />
        </div>
      )}

      <div className="stack" style={{ marginTop: 12 }}>
        <button className="btn ghost block" onClick={() => void player.play(range)}><Icon name="headphones" /> {t('tasmee.listenCorrect')}</button>
        {plan && task && (
          <button
            className="btn gold block"
            onClick={async () => {
              const { mistakes, accuracy } = session.stats;
              await complete({ planId: plan.id, ...task }, mistakes === 0 ? 'good' : accuracy >= 90 ? 'hard' : 'forgot');
              navigate('/hifz');
            }}
          >
            <Icon name="check" /> {t('hifz.markDone')}
          </button>
        )}
      </div>
    </>
  );
}
