import { useMemo, useState } from 'react';
import { chapter, getMeta, ordinal, pageOf } from '../../quran/data';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/locales/en';
import { dayKey } from '../../store/tasmee';
import { addDays, daysLeft, doneCount, finishDay, kindOf, makePlan, nextPortion, pagesOf, useHifz, type HifzPlan, type NewPlan, type PlanKind } from '../../store/hifz';
import { Icon, type IconName } from '../../components/Icon';
import { ProgressBar, Sheet, Switch } from '../../components/ui';

const KINDS: { id: PlanKind; icon: IconName; title: MessageKey; sub: MessageKey }[] = [
  { id: 'memorise', icon: 'layers', title: 'plan.memorise', sub: 'plan.memoriseSub' },
  { id: 'review', icon: 'repeat', title: 'plan.review', sub: 'plan.reviewSub' },
  { id: 'khatma', icon: 'book', title: 'plan.khatma', sub: 'plan.khatmaSub' },
];
/** the paces offered: an amount a day */
const AYAHS = [3, 5, 7, 10, 15];
const PAGES: Record<PlanKind, number[]> = { memorise: [1, 2, 3, 5], review: [2, 5, 10, 20], khatma: [4, 10, 20, 30] };

function Amounts({ kind, unit, daily, onChange }: { kind: PlanKind; unit: HifzPlan['unit']; daily: number; onChange: (unit: HifzPlan['unit'], daily: number) => void }) {
  const { t, num } = useI18n();
  const base = unit === 'ayahs' ? AYAHS : PAGES[kind];
  const list = base.includes(daily) ? base : [...base, daily].sort((a, b) => a - b);
  return (
    <div className="field">
      <span>{t(unit === 'pages' ? 'plan.pagesADay' : 'plan.ayahsADay')}</span>
      {kind === 'memorise' && (
        <div className="tabs" style={{ marginBottom: 10 }}>
          <button className={unit === 'ayahs' ? 'active' : ''} onClick={() => onChange('ayahs', 5)}>{t('hifz.unitAyahs')}</button>
          <button className={unit === 'pages' ? 'active' : ''} onClick={() => onChange('pages', 1)}>{t('hifz.unitPages')}</button>
        </div>
      )}
      <div className="amounts">
        {list.map((n) => <button key={n} className={n === daily ? 'active' : ''} aria-pressed={n === daily} onClick={() => onChange(unit, n)}>{num(n)}</button>)}
      </div>
    </div>
  );
}

/** When it will be done at this pace: what makes a pace easy to choose. */
function Estimate({ plan }: { plan: HifzPlan }) {
  const { t, days, date } = useI18n();
  const n = useMemo(() => daysLeft(plan), [plan]);
  if (!n) return null;
  return (
    <div className="notice" style={{ marginBottom: 14 }}>
      <Icon name="star" />
      <span>{kindOf(plan) === 'review' ? t('plan.roundIn', { days: days(n) }) : t('plan.endsOn', { date: date(finishDay(plan)), days: days(n) })}</span>
    </div>
  );
}

/** A new plan in two steps: what for, then what and how much a day. */
export function NewPlanSheet({ open, first, onClose }: { open: boolean; /** what for, when already chosen */ first: PlanKind | null; onClose: () => void }) {
  const { t } = useI18n();
  const [picked, setKind] = useState<PlanKind | null | undefined>(undefined);
  const kind = picked === undefined ? first : picked;
  const close = () => { setKind(undefined); onClose(); };
  return (
    <Sheet open={open} onClose={close} title={kind ? t(KINDS.find((k) => k.id === kind)!.title) : t('hifz.newPlan')}>
      {kind ? <PlanForm key={kind} kind={kind} onBack={() => setKind(null)} onDone={close} /> : <KindCards onPick={setKind} />}
    </Sheet>
  );
}

export function KindCards({ onPick }: { onPick: (k: PlanKind) => void }) {
  const { t } = useI18n();
  return (
    <div className="stack">
      {KINDS.map((k) => (
        <button key={k.id} className="kind-card" onClick={() => onPick(k.id)}>
          <span className="book-ico"><Icon name={k.icon} /></span>
          <span className="grow">
            <strong>{t(k.title)}</strong>
            <span className="muted small">{t(k.sub)}</span>
          </span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      ))}
    </div>
  );
}

function PlanForm({ kind, onBack, onDone }: { kind: PlanKind; onBack: () => void; onDone: () => void }) {
  const { t, num, surahName } = useI18n();
  const create = useHifz((s) => s.create);
  const meta = getMeta();
  const [type, setType] = useState<'juz' | 'surah'>('juz');
  const [surah, setSurah] = useState(67);
  const [juz, setJuz] = useState(30);
  const [to, setTo] = useState(30);
  const [backwards, setBackwards] = useState(true);
  const [[unit, daily], setPace] = useState<[HifzPlan['unit'], number]>(kind === 'memorise' ? ['ayahs', 5] : ['pages', kind === 'review' ? 5 : 20]);

  const input: NewPlan = useMemo(() => {
    const last = Math.max(juz, to);
    const scope: NewPlan['scope'] = kind === 'khatma' ? { type: 'quran' } : type === 'surah' ? { type: 'surah', surah } : kind === 'review' && last > juz ? { type: 'juz', juz, to: last } : { type: 'juz', juz };
    const name = scope.type === 'quran' ? t('plan.khatma') : scope.type === 'surah' ? surahName(chapter(surah)) : scope.to ? t('plan.juzRange', { a: juz, b: scope.to }) : t('fmt.juz', { n: juz });
    return { kind, scope, unit, daily, name, ...(kind === 'memorise' && scope.type === 'juz' && backwards ? { backwards } : {}) };
  }, [kind, type, surah, juz, to, unit, daily, backwards, t, surahName]);
  const draft = useMemo(() => makePlan(input), [input]);

  const juzSelect = (value: number, onChange: (n: number) => void, min = 1) => (
    <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {meta.juz.filter((j) => j.n >= min).map((j) => <option key={j.n} value={j.n}>{t('fmt.juz', { n: j.n })}</option>)}
    </select>
  );
  return (
    <>
      {kind !== 'khatma' && (
        <div className="field">
          <span>{t(kind === 'review' ? 'plan.whatReview' : 'hifz.scope')}</span>
          <div className="tabs" style={{ marginBottom: 10 }}>
            <button className={type === 'juz' ? 'active' : ''} onClick={() => setType('juz')}>{t('hifz.scopeJuz')}</button>
            <button className={type === 'surah' ? 'active' : ''} onClick={() => setType('surah')}>{t('hifz.scopeSurah')}</button>
          </div>
          {type === 'surah' ? (
            <select className="input" value={surah} onChange={(e) => setSurah(Number(e.target.value))}>
              {meta.chapters.map((c) => <option key={c.id} value={c.id}>{num(c.id)}. {surahName(c)}</option>)}
            </select>
          ) : kind === 'review' ? (
            <div className="row">
              <label className="grow small muted">{t('plan.from')}{juzSelect(juz, setJuz)}</label>
              <label className="grow small muted">{t('plan.to')}{juzSelect(Math.max(juz, to), setTo, juz)}</label>
            </div>
          ) : juzSelect(juz, setJuz)}
          {kind === 'memorise' && type === 'juz' && <Switch checked={backwards} onChange={setBackwards} label={t('plan.backwards')} />}
        </div>
      )}
      <Amounts kind={kind} unit={unit} daily={daily} onChange={(u, d) => setPace([u, d])} />
      <Estimate plan={draft} />
      <div className="row">
        <button className="btn secondary" onClick={onBack}>{t('common.back')}</button>
        <button className="btn lg grow" onClick={() => void create(input).then(onDone)}>{t('hifz.create')}</button>
      </div>
    </>
  );
}

/** The plans, one line each: how far, and when it ends. A tap opens what can be changed. */
export function PlanList({ plans }: { plans: HifzPlan[] }) {
  const { t, date } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const plan = plans.find((p) => p.id === openId);
  return (
    <>
      <div className="list">
        {plans.map((p) => {
          const complete = p.cursor > p.end;
          return (
            <button key={p.id} className="list-item" onClick={() => setOpenId(p.id)}>
              <Icon name={complete ? 'star' : KINDS.find((k) => k.id === kindOf(p))!.icon} />
              <span className="grow">
                <span className="title">{p.name}</span>
                <span className="sub">{complete ? t('hifz.complete') : p.paused ? t('plan.paused') : t('plan.ends', { date: date(finishDay(p)) })}</span>
                <span className="plan-bar"><ProgressBar value={(doneCount(p) / (p.end - p.start + 1)) * 100} /></span>
              </span>
              <Icon name="chevron" className="flip-rtl" />
            </button>
          );
        })}
      </div>
      <Sheet open={!!plan} onClose={() => setOpenId(null)} title={plan?.name}>
        {plan && <PlanDetails key={plan.id} plan={plan} onClose={() => setOpenId(null)} />}
      </Sheet>
    </>
  );
}

function PlanDetails({ plan, onClose }: { plan: HifzPlan; onClose: () => void }) {
  const { t, num } = useI18n();
  const { update, remove } = useHifz();
  const [confirm, setConfirm] = useState(false);
  const kind = kindOf(plan);
  const total = plan.end - plan.start + 1;
  const complete = plan.cursor > plan.end;
  const portion = nextPortion(plan);
  const [lo, hi] = pagesOf(plan.start, plan.end);
  const at = complete ? hi : pagesOf(plan.cursor, plan.cursor)[0];

  /** goes on from the first ayah of a page */
  const goTo = (page: number) => {
    for (const c of getMeta().chapters) for (let a = 1; a <= c.verses; a++) {
      if (pageOf(c.id, a) === page) return void update(plan.id, { cursor: Math.min(plan.end, Math.max(plan.start, ordinal(c.id, a))) });
    }
  };

  if (confirm) return (
    <>
      <p>{t('hifz.confirmDelete')}</p>
      <div className="row">
        <button className="btn secondary grow" onClick={() => setConfirm(false)}>{t('common.cancel')}</button>
        <button className="btn danger grow" onClick={() => { onClose(); void remove(plan.id); }}>{t('common.delete')}</button>
      </div>
    </>
  );
  return (
    <>
      <div className="small muted" style={{ marginBottom: 6 }}>
        {t(kind === 'memorise' ? 'hifz.progress' : 'plan.progress', { a: doneCount(plan), b: total })}{plan.rounds ? ` · ${t('plan.rounds', { n: plan.rounds })}` : ''}
      </div>
      <div style={{ marginBottom: 14 }}><ProgressBar value={(doneCount(plan) / total) * 100} /></div>
      {!complete && (
        <>
          <Amounts kind={kind} unit={plan.unit} daily={plan.daily} onChange={(unit, daily) => void update(plan.id, { unit, daily })} />
          <Estimate plan={plan} />
          {kind !== 'memorise' && (
            <label className="field">
              <span>{t('plan.reached')}</span>
              <select className="input" value={at} onChange={(e) => goTo(Number(e.target.value))}>
                {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((n) => <option key={n} value={n}>{num(n)}</option>)}
              </select>
            </label>
          )}
          <Switch checked={!!plan.paused} onChange={(paused) => void update(plan.id, { paused })} label={t('plan.pause')} />
        </>
      )}
      {kind === 'memorise' && <Switch checked={plan.review} onChange={(review) => void update(plan.id, { review })} label={t('hifz.reviewDaily')} />}
      {portion && kind === 'memorise' && plan.review && <p className="muted small">{t('plan.policy')}</p>}
      <button className="btn danger block" style={{ marginTop: 10 }} onClick={() => setConfirm(true)}><Icon name="trash" size={18} /> {t('hifz.deletePlan')}</button>
    </>
  );
}

/** The last seven days, a mark on each with something done. */
export function Week({ days }: { days: Set<string> }) {
  const { lang } = useI18n();
  const today = dayKey();
  const names = new Intl.DateTimeFormat(lang, { weekday: 'short' });
  return (
    <div className="week">
      {Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => {
        const [y, m, day] = d.split('-').map(Number);
        return (
          <span key={d} className={`${days.has(d) ? 'on' : ''} ${d === today ? 'now' : ''}`}>
            <i>{days.has(d) && <Icon name="check" size={16} />}</i>
            {names.format(new Date(y, m - 1, day))}
          </span>
        );
      })}
    </div>
  );
}
