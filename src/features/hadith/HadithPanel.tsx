import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';
import { dueCards, MASTERED_STEP, useHadith, type Grade } from '../../store/hadith';
import { dayKey } from '../../store/tasmee';
import { tap } from '../../services/haptics';
import { Icon } from '../../components/Icon';
import { ErrorNote, Spinner } from '../../components/ui';
import { firstLetter, loadHadiths, words, type Hadith } from './data';

function useHadithList() {
  const [list, setList] = useState<Hadith[] | null>(null);
  const [failed, setFailed] = useState(false);
  const loaded = useHadith((s) => s.loaded);
  const load = useHadith((s) => s.load);
  useEffect(() => {
    if (!loaded) void load();
    loadHadiths().then(setList, () => setFailed(true));
  }, [loaded, load]);
  return { list: loaded ? list : null, failed };
}

/** The new hadith for today, or null when today's was already learnt. */
function todaysNew(list: Hadith[], next: number, cards: Record<number, unknown>, lastNewDay?: string): Hadith | null {
  if (lastNewDay === dayKey()) return null;
  for (let k = 0; k < list.length; k++) {
    const h = list[(next + k) % list.length];
    if (!cards[h.id] && h.set !== 'old') return h;
  }
  return null;
}

/** Where it is from: an-Nawawi's book, who recorded it, and its place in the two Sahihs, which opens there. */
export function SourceLine({ h }: { h: Hadith }) {
  const { t, numeral } = useI18n();
  const navigate = useNavigate();
  const link = (book: 'bukhari' | 'muslim', n: number, at?: [number, number]) => (
    <button className="chip ref" disabled={!at} onClick={() => at && navigate(`/seerah/${book}/${at[0] + 1}?b=${at[1]}`)}>
      {t(`hadith.${book}`, { n: numeral(n) })}{at && <Icon name="chevron" size={14} className="flip-rtl" />}
    </button>
  );
  return (
    <div className="hadith-source">
      {h.s && <div className="hadith-by">{h.s}</div>}
      <div className="chips">
        {h.set !== 'old' && <span className="chip">{t(h.set === 'forty' ? 'hadith.forty' : 'hadith.riyad', { n: numeral(h.n) })}</span>}
        {h.b && link('bukhari', h.b, h.at?.b)}
        {h.m && link('muslim', h.m, h.at?.m)}
      </div>
    </div>
  );
}

/** The hadith part of the memorisation tab: today's reviews, then today's new hadith, then progress. */
export function HadithPanel() {
  const { t, num } = useI18n();
  const navigate = useNavigate();
  const { list, failed } = useHadithList();
  const { next, cards, lastNewDay } = useHadith();
  const byId = useMemo(() => new Map(list?.map((h) => [h.id, h]) ?? []), [list]);

  if (failed) return <ErrorNote message={t('common.error')} />;
  if (!list) return <Spinner />;

  const due = dueCards(cards);
  const fresh = todaysNew(list, next, cards, lastNewDay);
  const all = Object.values(cards);
  const mastered = all.filter((c) => c.step >= MASTERED_STEP).length;
  const count = list.filter((h) => h.set !== 'old').length;

  return (
    <div className="stack">
      <div className="stat-grid">
        <div className="stat"><div className="v">{num(all.length)} <span className="muted small">/ {num(count)}</span></div><div className="l">{t('hadith.memorised')}</div></div>
        <div className="stat"><div className="v">{num(mastered)}</div><div className="l">{t('hadith.mastered')}</div></div>
      </div>

      {due.length > 0 && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>{t('hadith.reviewToday', { n: num(due.length) })}</div>
          <div className="list">
            {due.map((c) => {
              const h = byId.get(c.id);
              if (!h) return null;
              return (
                <button key={c.id} className="list-item" onClick={() => navigate(`/hifz/hadith/${c.id}?m=review`)}>
                  <Icon name="repeat" />
                  <span className="grow">
                    <div className="title hadith-snippet">{words(h.t).slice(0, 6).join(' ')}…</div>
                    <div className="sub">{h.by}</div>
                  </span>
                  <Icon name="chevron" className="flip-rtl" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>{t('hadith.today')}</div>
        {fresh ? (
          <>
            <div className="hadith-by">{fresh.by}</div>
            <div className="hadith-text">«{fresh.t}»</div>
            <SourceLine h={fresh} />
            {due.length > 0 ? (
              <div className="notice" style={{ marginTop: 10 }}><Icon name="info" /> {t('hadith.reviewFirst')}</div>
            ) : (
              <button className="btn block lg" style={{ marginTop: 12 }} onClick={() => navigate(`/hifz/hadith/${fresh.id}?m=learn`)}>
                <Icon name="layers" /> {t('hadith.memorise')}
              </button>
            )}
          </>
        ) : (
          <div className="notice"><Icon name="check" /> {t('hadith.doneToday')}</div>
        )}
      </div>
      <p className="muted small">{t('hadith.policy', { n: count })}</p>
    </div>
  );
}

// ------------------------------------------------------------------ study screen

const LEVELS = ['hadith.level0', 'hadith.level1', 'hadith.level2', 'hadith.level3', 'hadith.level4'] as const;

/** Whether word i is hidden at a level (the first two words always stay as a cue at the top level). */
function hiddenAt(level: number, i: number): 'show' | 'hide' | 'first' {
  if (level === 0) return 'show';
  if (level === 1) return i % 4 === 3 ? 'hide' : 'show';
  if (level === 2) return i % 2 === 1 ? 'hide' : 'show';
  if (level === 3) return 'first';
  return i < 2 ? 'show' : 'hide';
}

/** Memorise (learn) or recall (review) one hadith, hiding more and more of it. */
export function HadithStudy() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { id } = useParams();
  const [params] = useSearchParams();
  const review = params.get('m') === 'review';
  const { list, failed } = useHadithList();
  const learn = useHadith((s) => s.learn);
  const grade = useHadith((s) => s.review);
  const skip = useHadith((s) => s.skip);
  const [level, setLevel] = useState(review ? 4 : 0);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [shown, setShown] = useState(false);

  const h = list?.find((x) => x.id === Number(id));
  if (failed) return <div className="screen"><ErrorNote message={t('common.error')} /></div>;
  if (!list) return <Spinner />;
  if (!h) return <div className="screen"><div className="empty">—</div></div>;

  const ws = words(h.t);
  const back = () => navigate('/hifz?tab=hadith', { replace: true });
  const reveal = (i: number) => { tap(); setRevealed((r) => new Set(r).add(i)); };
  const setLvl = (l: number) => { setLevel(l); setRevealed(new Set()); };
  const finish = (g: Grade) => { tap(true); grade(h.id, g); back(); };

  return (
    <div className="screen">
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="icon-btn" onClick={back} aria-label={t('common.back')}><Icon name="back" className="flip-rtl" /></button>
        <div className="grow" style={{ fontWeight: 700 }}>{review ? t('hadith.review') : t('hadith.today')}</div>
      </div>

      <div className="card">
        <div className="hadith-by">{h.by}</div>
        <div className="hadith-text study">
          «
          {ws.map((w, i) => {
            const mode = shown || revealed.has(i) ? 'show' : hiddenAt(level, i);
            return (
              <span key={i}>
                {i > 0 && ' '}
                {mode === 'show' ? <span className="hw">{w}</span>
                  : mode === 'first' ? <button className="hw cue" onClick={() => reveal(i)}>{firstLetter(w)}<span className="blank">{'ـ'.repeat(Math.max(1, Math.min(4, w.length / 3)))}</span></button>
                  : <button className="hw blank-word" onClick={() => reveal(i)} aria-label={t('hadith.tapReveal')}>{w}</button>}
              </span>
            );
          })}
          »
        </div>
        <SourceLine h={h} />
      </div>

      {!review && (
        <>
          <div className="section-title">{t('hadith.hideLevel')}</div>
          <div className="tabs level-tabs">
            {LEVELS.map((k, l) => <button key={k} className={l === level ? 'active' : ''} onClick={() => setLvl(l)}>{t(k)}</button>)}
          </div>
          <p className="muted small">{t('hadith.learnHint')}</p>
          <div className="row" style={{ marginTop: 8 }}>
            {level < 4 && <button className="btn secondary grow" onClick={() => setLvl(level + 1)}>{t('hadith.hideMore')}</button>}
            <button className="btn gold grow" onClick={() => { tap(true); learn(h.id); back(); }}><Icon name="check" /> {t('hadith.learned')}</button>
          </div>
          <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => { skip(); back(); }}>{t('hadith.another')}</button>
        </>
      )}

      {review && (
        !shown ? (
          <>
            <p className="muted small center">{t('hadith.recallHint')}</p>
            <button className="btn block lg" onClick={() => setShown(true)}><Icon name="eye" /> {t('hadith.show')}</button>
          </>
        ) : (
          <>
            <p className="muted small center">{t('hadith.gradeHint')}</p>
            <div className="grade-bar">
              <button className="btn" style={{ background: 'var(--err)' }} onClick={() => finish('forgot')}>{t('hadith.forgot')}</button>
              <button className="btn" style={{ background: 'var(--warn)' }} onClick={() => finish('hard')}>{t('hadith.hard')}</button>
              <button className="btn" style={{ background: 'var(--ok)' }} onClick={() => finish('good')}>{t('hadith.good')}</button>
            </div>
          </>
        )
      )}
    </div>
  );
}
