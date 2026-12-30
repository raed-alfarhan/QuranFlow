import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { rangeWords } from '../../quran/data';
import { useI18n } from '../../i18n';
import { clampConfidence, DEFAULT_CONFIDENCE, useSettings } from '../../store/settings';
import { useTasmee, type SessionWord, type TasmeeSession as Session } from '../../store/tasmee';
import { Icon } from '../../components/Icon';
import { ErrorNote, ProgressBar, Spinner } from '../../components/ui';
import { buildRangeModel, type RangeModel } from './engine/phonemize';
import type { AnalysisResult } from './engine/align';
import { useDraggable } from '../../services/drag';
import { listen, pickEngine, prepare, warmUp, type EngineInfo, type Listening, type LiveInfo } from './engine/listen';
import { WordDetail } from './WordDetail';
import { player } from '../../services/player';
import { buzz, primeBuzz, BUZZ_MS } from '../../services/alert';
import type { DisplayWord } from './RecitationText';
import { RecitationPages } from './RecitationPages';
import { SessionSummary } from './SessionResult';
import { recordings } from './recordings';
import { useBackHandler } from '../../services/back';
import { useKeepAwake, useOnBackground } from '../../services/device';
import type { Word } from '../../quran/types';
import type { Range } from './link';

interface Loaded {
  ayahs: { ayah: number; words: Word[] }[];
  model: RangeModel;
}

export type { Range } from './link';

/** What the reader needs to show the check on its own pages (see TasmeeRunner's onView). */
export interface RecitationView {
  model: RangeModel;
  display: DisplayWord[];
  extrasAfter: Map<number, string[]>;
  onWordTap: (wordIndex: number) => void;
  /** listening (or starting): the words are the check's; otherwise the reader's (ayah menu) */
  active: boolean;
  /** after a mistake: the ayah to recite again */
  repeatAyah: number | null;
  /** the word at this index has something to show (a mistake): a tap opens it */
  hasDetail: (wordIndex: number) => boolean;
}

/** A finished check, for the reader: the take saved, and how far it was recited correctly. */
export interface RecitationDone {
  session: Session | null;
  /** last ayah of the unbroken correct run from the range's start (mistakes corrected count), or null */
  goodTo: number | null;
}

interface RunnerProps {
  range: Range;
  planId?: string;
  onActive?: (active: boolean) => void;
  /**
   * Given, the check draws no pages of its own: it reports how the range's words look, for the
   * reader to show on the mushaf page being read. Only its controls are drawn here.
   */
  onView?: (view: RecitationView | null) => void;
  /** a check ended (stopped, or the whole range recited) */
  onDone?: (done: RecitationDone) => void;
}

/** The recitation check for one range: the controls, and the range's pages unless onView takes them. */
export function TasmeeRunner({ range, planId, onActive, onView, onDone }: RunnerProps) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState(false);
  const { surah, from, to } = range;

  useEffect(() => {
    let alive = true;
    setLoaded(null);
    setError(false);
    rangeWords(surah, from, to).then(
      (ayahs) => {
        if (!alive) return;
        const model = buildRangeModel(surah, ayahs.map((a) => ({ ayah: a.ayah, tokens: a.words.filter((w) => !w.e).map((w) => w.t) })));
        setLoaded({ ayahs, model });
      },
      () => alive && setError(true),
    );
    return () => { alive = false; };
  }, [surah, from, to]);

  if (error) return <ErrorNote message={t('reader.pageError')} />;
  if (!loaded) return <Spinner />;
  return <AiRunner key={`${surah}:${from}-${to}`} data={loaded} range={range} planId={planId} onActive={onActive} onView={onView} onDone={onDone} />;
}

// ------------------------------------------------------------------ AI listening

type Phase = 'checking' | 'unavailable' | 'download' | 'downloading' | 'ready' | 'starting' | 'listening' | 'error';

/**
 * Live recitation check. Words appear as they are recited: correct ones in green, a wrong letter
 * or word in red, a vowel / tajweed difference in yellow (a hint, not a mistake). Words not yet
 * recited stay hidden. At a mistake the alert sounds and the phone vibrates; the recitation cannot
 * go on until that ayah has been recited again correctly. Recording lasts until the reciter stops
 * it (or recites the whole range); the result then shows here, on the same page.
 */
function AiRunner({ data, range, planId, onActive, onView, onDone }: RunnerProps & { data: Loaded }) {
  const { t } = useI18n();
  const add = useTasmee((s) => s.add);
  const tolerant = useSettings((s) => s.tasmeeMode === 'tolerant');
  const chosen = useSettings((s) => s.minConfidence);
  const minConfidence = tolerant ? DEFAULT_CONFIDENCE : clampConfidence(chosen);
  const keepRecordings = useSettings((s) => s.keepRecordings);
  const [phase, setPhase] = useState<Phase>('checking');
  const [engine, setEngine] = useState<EngineInfo | null>(null);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [live, setLive] = useState<AnalysisResult | null>(null);
  const [info, setInfo] = useState<LiveInfo | null>(null);
  const [summary, setSummary] = useState<Session | null>(null);
  const [saving, setSaving] = useState(false);
  const [shake, setShake] = useState(0);
  const [peek, setPeek] = useState<Set<string>>(() => new Set());
  const [detail, setDetail] = useState<number | null>(null);
  const session = useRef<Listening | null>(null);
  const startedAt = useRef(0);
  const micBtn = useRef<HTMLButtonElement>(null);
  const fabDrag = useDraggable('recite-fab-pos', micBtn);
  const lastInfo = useRef<LiveInfo | null>(null);
  const { model } = data;

  const active = phase === 'listening' || phase === 'starting';
  useEffect(() => { onActive?.(active || saving); }, [active, saving, onActive]);

  useEffect(() => {
    void pickEngine().then((e) => {
      setEngine(e);
      setPhase(e.state === 'ready' ? 'ready' : e.state === 'needs_download' ? 'download' : 'unavailable');
      // load the model into memory now, so the first words are checked without delay
      if (e.state === 'ready') warmUp(e.kind);
    });
    return () => { void session.current?.cancel(); session.current = null; };
  }, []);

  const fail = (e: unknown) => {
    const msg = String((e as Error)?.message ?? e);
    setErrorMsg(/NotAllowed|Permission|denied|microphone/i.test(msg) ? t('engine.micDenied') : /fetch|network|needs_connection|Failed to load/i.test(msg) ? t('engine.needsConnection') : t('engine.failed', { msg }));
    setPhase('error');
    const s = session.current;
    session.current = null;
    void s?.cancel();
  };

  const download = async () => {
    if (!engine) return;
    setPhase('downloading');
    try {
      await prepare(engine.kind, setProgress);
      setPhase('ready');
    } catch (e) {
      fail(e);
    }
  };

  /** Stop: the microphone goes off at once; the last phrase is checked and the take saved. */
  const stop = async () => {
    const s = session.current;
    if (!s) return;
    session.current = null;
    setPhase('ready');
    setSaving(true);
    setDetail(null);
    if (micBtn.current) micBtn.current.style.boxShadow = '';
    try {
      const { result, audio } = await s.finish();
      setLive(result);
      setInfo(null);
      // how far the recitation went right: whole ayahs from the start, a corrected mistake counting as right
      const fixedSet = new Set(lastInfo.current?.fixed ?? []);
      let goodTo: number | null = null;
      for (let a = range.from; a <= range.to; a++) {
        const key = `${range.surah}:${a}`;
        const idx = model.words.map((w, i) => (w.key === key && !w.silent ? i : -1)).filter((i) => i >= 0);
        const ok = idx.length > 0 && idx.every((i) => {
          const st = result.words[i]?.status ?? 'pending';
          return st !== 'pending' && (st === 'correct' || st === 'warning' || st === 'uncertain' || fixedSet.has(i));
        });
        if (!ok) break;
        goodTo = a;
      }
      lastInfo.current = null;
      const words: SessionWord[] = [];
      result.words.forEach((w, i) => {
        if (w.status === 'correct' || w.status === 'pending') return;
        const mw = model.words[i];
        words.push({ k: mw.key as SessionWord['k'], i: mw.index, s: w.status, hd: w.heard || undefined, e: w.errors.map((e) => ({ kind: e.kind, g: e.g, ex: e.expected, h: e.heard })) });
      });
      if (result.reached < 0 && words.length === 0) { onDone?.({ session: null, goodTo }); return; } // nothing recited: nothing to keep
      const rec: Session = {
        id: crypto.randomUUID(), created: Date.now(), mode: 'ai', range, durationMs: Date.now() - startedAt.current,
        totalWords: model.words.length, words, extras: result.extras.filter((x) => !x.uncertain).length, stats: result.stats, planId,
        reached: result.reached,
      };
      if (audio && keepRecordings) recordings.set(rec.id, URL.createObjectURL(audio));
      setSummary(rec);
      await add(rec);
      onDone?.({ session: rec, goodTo });
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };
  const stopRef = useRef(stop);
  useEffect(() => { stopRef.current = stop; });
  // back while listening stops the check (and saves it), like the stop button; it does not leave the page
  useBackHandler(active, () => void stopRef.current());
  // the screen stays on while listening; leaving the app stops (the system takes the microphone away)
  useKeepAwake(active);
  useOnBackground(phase === 'listening', () => void stopRef.current());

  const start = async () => {
    if (!engine || session.current || saving) return;
    primeBuzz(); // from the tap, so the alert may sound later
    setLive(null);
    setInfo(null);
    setSummary(null);
    setPeek(new Set());
    setDetail(null);
    setPhase('starting');
    try {
      session.current = await listen(engine.kind, model, range, {
        minConfidence,
        tolerant,
        alertMs: BUZZ_MS,
        onLive: (r, i) => { setLive(r); setInfo(i ?? null); lastInfo.current = i ?? null; },
        onMistake: () => { buzz(); setShake((n) => n + 1); },
        onAutoEnd: () => void stopRef.current(),
        onError: (m) => fail(m),
        // straight to the DOM: a React update ~15 times a second would re-render the whole page
        onLevel: (rms) => {
          const el = micBtn.current;
          if (el) el.style.boxShadow = `0 0 0 ${Math.min(22, Math.round(rms * 260))}px color-mix(in srgb, var(--err) 25%, transparent)`;
        },
      });
      startedAt.current = Date.now();
      setPhase('listening');
    } catch (e) {
      fail(e);
    }
  };

  const correcting = phase === 'listening' ? info?.correcting ?? null : null;

  // the next word to recite: marked so the reciter sees where they are (after a mistake: the
  // start of the ayah to recite again)
  const next = useMemo(() => {
    if (correcting) return correcting.from;
    if (!live) return 0;
    for (let i = Math.max(0, live.reached + 1); i < model.words.length; i++) if (!model.words[i].silent) return i;
    return -1;
  }, [live, model, correcting]);

  const display: DisplayWord[] = useMemo(() => {
    const fixed = new Set(info?.fixed ?? []);
    return model.words.map((mw, i) => {
      const w = live?.words[i];
      const status = w?.status ?? 'pending';
      const pending = status === 'pending';
      return {
        status,
        hidden: pending && !peek.has(mw.key),
        peek: pending && peek.has(mw.key),
        current: phase === 'listening' && i === next,
        fixed: fixed.has(i),
        letters: w && (w.status === 'error' || w.status === 'warning') ? [...new Set(w.errors.filter((e) => !e.uncertain).map((e) => e.g))] : undefined,
      };
    });
  }, [live, info, model, peek, phase, next]);

  const extrasAfter = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const x of live?.extras ?? []) if (!x.uncertain && x.after >= 0) m.set(x.after, [...(m.get(x.after) ?? []), x.heard]);
    return m;
  }, [live]);

  const onWordTap = useCallback(
    (i: number) => {
      const st = live?.words[i]?.status ?? 'pending';
      if (st === 'pending') {
        // a hidden (not yet recited) ayah: show or hide it again
        const key = model.words[i].key;
        setPeek((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
      } else if (st !== 'correct') setDetail(i);
    },
    [model, live],
  );

  // the reader shows the words on its own pages, and the check's state in its bar
  const repeatAyah = correcting ? Number(model.words[correcting.at].key.split(':')[1]) : null;
  const hasDetail = useCallback((i: number) => { const st = live?.words[i]?.status; return !!st && st !== 'correct' && st !== 'pending'; }, [live]);
  useEffect(() => { onView?.({ model, display, extrasAfter, onWordTap, active, repeatAyah, hasDetail }); }, [onView, model, display, extrasAfter, onWordTap, active, repeatAyah, hasDetail]);
  useEffect(() => () => onView?.(null), [onView]);

  const dWord = detail != null ? live?.words[detail] : undefined;
  const dModel = detail != null ? model.words[detail] : undefined;

  const detailSheet = (
    <WordDetail
      data={dWord && dModel ? { expected: dModel.text, status: dWord.status, heard: dWord.heard || undefined, errors: dWord.errors.map((e) => ({ kind: e.kind, ex: e.expected, h: e.heard })) } : null}
      onClose={() => setDetail(null)}
      onListen={dModel ? () => void player.play({ surah: range.surah, from: Number(dModel.key.split(':')[1]), to: Number(dModel.key.split(':')[1]) }) : undefined}
    />
  );

  // In the reader: one small button over the page, nothing around it; what the reciter must know
  // (the ayah to repeat, the result) shows in the reader's bar. A card only when the check cannot run.
  if (onView) {
    if (phase === 'checking') return null;
    const blocked = phase === 'unavailable' || phase === 'download' || phase === 'downloading' || phase === 'error';
    return (
      <>
        {blocked && (
          <div className="recite-card card stack">
            {phase === 'error' ? (
              <ErrorNote message={errorMsg} onRetry={() => setPhase(engine?.state === 'needs_download' ? 'download' : 'ready')} />
            ) : phase === 'unavailable' ? (
              <div className="notice"><Icon name="info" /><span>{t('engine.unsupported')}</span></div>
            ) : (
              <>
                <p>{t('engine.needsDownload', { mb: engine?.mb ?? 100 })}</p>
                {phase === 'downloading' ? (
                  <><ProgressBar value={progress} /><p className="muted small">{t('engine.downloading', { p: progress })}</p></>
                ) : (
                  <button className="btn block" onClick={() => void download()}><Icon name="download" /> {t('common.download')}</button>
                )}
              </>
            )}
          </div>
        )}
        {!blocked && (
          // one floating button, alone over the page; the reciter can drag it out of the way
          <button ref={micBtn} {...fabDrag} className={'recite-fab' + (active ? ' on' : '')} onClick={() => void (active ? stop() : start())} disabled={!active && saving} aria-label={t(active ? 'tasmee.finish' : 'tasmee.start')}>
            <Icon name={active ? 'stop' : 'mic'} size={active ? 22 : 24} />
          </button>
        )}
        {detailSheet}
      </>
    );
  }

  if (phase === 'checking') return <Spinner />;
  const ayahNo = correcting ? Number(model.words[correcting.at].key.split(':')[1]) : 0;
  return (
    <>
      {phase === 'error' && <ErrorNote message={errorMsg} onRetry={() => setPhase(engine?.state === 'needs_download' ? 'download' : 'ready')} />}
      {correcting && (
        <div key={shake} className="notice err shake" role="alert" style={{ marginBottom: 8 }}>
          <Icon name="info" /><span>{t('tasmee.repeatAyah', { n: ayahNo })}</span>
        </div>
      )}
      {!onView && (
        <>
          <RecitationPages ayahs={data.ayahs} model={model} display={display} extrasAfter={extrasAfter} onWordTap={onWordTap} />
          <p className="muted small center">{t('tasmee.tapHint')}</p>
        </>
      )}

      {summary && !active && <div style={{ marginTop: 8 }}><SessionSummary session={summary} /></div>}

      {phase === 'unavailable' ? (
        <div className="notice" style={{ marginTop: 8 }}><Icon name="info" /><span>{t('engine.unsupported')}</span></div>
      ) : phase === 'download' || phase === 'downloading' ? (
        <div className="card stack" style={{ marginTop: 8 }}>
          <p>{t('engine.needsDownload', { mb: engine?.mb ?? 100 })}</p>
          {phase === 'downloading' ? (
            <>
              <ProgressBar value={progress} />
              <p className="muted small">{t('engine.downloading', { p: progress })}</p>
            </>
          ) : (
            <button className="btn block" onClick={() => void download()}><Icon name="download" /> {t('common.download')}</button>
          )}
        </div>
      ) : (
      <div style={{ position: 'sticky', bottom: 0, background: 'var(--bg)', padding: '12px 0', zIndex: 2 }} className="center">
        {active ? (
          <>
            <button ref={micBtn} className="mic on" onClick={() => void stop()} aria-label={t('tasmee.finish')}><Icon name="stop" size={34} /></button>
            <p className="muted">{phase === 'listening' ? t('tasmee.listening') : t('common.loading')}</p>
            <p className="muted small">{t('tasmee.tapToStop')}</p>
          </>
        ) : (
          <>
            <button className="mic" onClick={() => void start()} aria-label={t('tasmee.start')} disabled={saving}><Icon name="mic" size={36} /></button>
            <p className="muted">{saving ? t('common.loading') : summary ? t('tasmee.retryAll') : t('tasmee.speakNow')}</p>
          </>
        )}
        <p className="muted small">{t('tasmee.privacy')}</p>
      </div>
      )}
      {detailSheet}
    </>
  );
}
