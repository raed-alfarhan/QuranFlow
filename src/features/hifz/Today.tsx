import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { chapter } from '../../quran/data';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/locales/en';
import { doneToday, kindOf, nextPortion, ordinalsToRanges, pagesOf, todaysTasks, useHifz, type Grade, type HifzPlan, type Task } from '../../store/hifz';
import { useAdhkar } from '../../store/adhkar';
import { dueCards, useHadith } from '../../store/hadith';
import { dayKey } from '../../store/tasmee';
import { player } from '../../services/player';
import { tap } from '../../services/haptics';
import { Icon, type IconName } from '../../components/Icon';
import { recitePath } from '../tasmee/link';
import { currentTimeCategory, loadAdhkar, type Dhikr } from '../adhkar/data';

const ICON: Record<Task['type'], IconName> = { review: 'repeat', round: 'repeat', new: 'plus', read: 'book' };
const TITLE: Record<Task['type'], MessageKey> = { review: 'hifz.review', round: 'hifz.round', new: 'hifz.newPortion', read: 'hifz.reading' };
/** a new portion is heard so many times, ayah by ayah */
const LISTEN_TIMES = 3;

const keyOf = (x: Task) => `${x.plan.id}:${x.type}:${x.from}`;

/** Where a task is in the mushaf: its ayahs, or (many surahs, reading) its pages. */
function usePlace() {
  const { t, num, surahName } = useI18n();
  return (x: Pick<Task, 'type' | 'from' | 'to'>) => {
    const ranges = ordinalsToRanges(x.from, x.to);
    const [a, b] = pagesOf(x.from, x.to);
    const pages = a === b ? t('fmt.page', { n: a }) : t('hifz.pages', { a, b });
    const names = ranges.length === 1
      ? t('fmt.range', { surah: surahName(chapter(ranges[0].surah)), from: num(ranges[0].from), to: num(ranges[0].to) })
      : `${surahName(chapter(ranges[0].surah))} – ${surahName(chapter(ranges.at(-1)!.surah))}`;
    return { ranges, page: a, pages, names };
  };
}

/** Today: one thing after another. The first task left is open; the others wait under it, a tap away. */
export function Today({ plans }: { plans: HifzPlan[] }) {
  const { t, num } = useI18n();
  const today = dayKey();
  const complete = useHifz((s) => s.complete);
  const undo = useHifz((s) => s.undo);
  const before = useHifz((s) => s.before);
  const [picked, setPicked] = useState<string | null>(null);
  /** the plan one goes on memorising from, though its portion of the day is done */
  const [more, setMore] = useState<string | null>(null);

  const extra = plans.find((p) => p.id === more && !p.paused);
  const extraPortion = extra ? nextPortion(extra) : null;
  const tasks = [...todaysTasks(plans, today), ...(extra && extraPortion && extra.doneDays.includes(today) ? [{ plan: extra, type: 'new', ...extraPortion } as Task] : [])];
  const done = doneToday(plans, today);
  const total = done + tasks.length;
  const open = tasks.find((x) => keyOf(x) === picked) ?? tasks[0];
  const canAdd = plans.filter((p) => !p.paused && kindOf(p) === 'memorise' && nextPortion(p));

  const finish = (x: Task, grade?: Grade) => {
    tap(true);
    setPicked(null);
    if (x.plan.id === more && x.type === 'new') setMore(null);
    void complete({ planId: x.plan.id, type: x.type, from: x.from }, grade);
  };

  return (
    <section className="card today">
      <div className="today-head">
        <span className="ring" style={{ ['--p' as string]: `${total ? (done / total) * 360 : 360}deg` }}>
          {tasks.length ? <span>{num(done)}/{num(total)}</span> : <Icon name="check" size={24} />}
        </span>
        <span className="grow">
          <strong>{tasks.length ? t('hifz.today') : t('hifz.allDone')}</strong>
          <span className="muted small">{tasks.length ? t('hifz.leftToday', { n: tasks.length }) : total ? t('hifz.allDoneSub') : t('hifz.nothingDue')}</span>
        </span>
        {before && done > 0 && <button className="btn ghost" onClick={() => void undo()}>{t('hifz.undo')}</button>}
      </div>

      {tasks.map((x) => (x === open
        ? <OpenTask key={keyOf(x)} task={x} onDone={(g) => finish(x, g)} many={plans.length > 1} />
        : <TaskRow key={keyOf(x)} task={x} onOpen={() => setPicked(keyOf(x))} />))}

      {!tasks.length && canAdd.length > 0 && (
        <button className="btn secondary block" style={{ marginTop: 12 }} onClick={() => setMore(canAdd[0].id)}><Icon name="plus" size={18} /> {t('hifz.more')}</button>
      )}
    </section>
  );
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const { t } = useI18n();
  const place = usePlace()(task);
  const reading = task.type === 'read' || task.type === 'round';
  return (
    <button className="task-row" onClick={onOpen}>
      <span className="task-ico"><Icon name={ICON[task.type]} size={18} /></span>
      <span className="grow">
        <span className="title">{reading ? place.pages : place.names}</span>
        <span className="sub">{t(TITLE[task.type])}</span>
      </span>
      <Icon name="chevron" className="flip-rtl" size={18} />
    </button>
  );
}

function OpenTask({ task, onDone, many }: { task: Task; onDone: (g?: Grade) => void; many: boolean }) {
  const { t, num, surahName } = useI18n();
  const navigate = useNavigate();
  const { ranges, page, pages, names } = usePlace()(task);
  const { type, plan } = task;
  const byPages = type === 'read' || type === 'round';
  // (a portion over several surahs is heard and recited surah by surah)
  const each = type === 'read' ? [] : ranges.length <= 4 ? ranges : [];
  return (
    <div className={`task ${type}`}>
      <div className="row">
        <span className="task-kind"><Icon name={ICON[type]} size={16} /> {t(TITLE[type])}</span>
        {many && <span className="muted small clip grow" style={{ textAlign: 'end' }}>{plan.name}</span>}
      </div>
      <div className="task-place">{byPages ? pages : names}</div>
      <div className="muted small">{byPages ? names : pages}</div>

      <button className="btn secondary block" style={{ marginTop: 12 }} onClick={() => navigate(`/read/${page}`)}><Icon name="book" size={18} /> {t('hifz.read')}</button>
      {each.length > 1 ? each.map((r) => (
        <div key={r.surah} className="task-line">
          <span className="grow clip">{t('fmt.range', { surah: surahName(chapter(r.surah)), from: num(r.from), to: num(r.to) })}</span>
          <button className="icon-btn" aria-label={t('hifz.listen')} onClick={() => void player.play(r, type === 'new' ? { repeatAyah: LISTEN_TIMES } : undefined)}><Icon name="headphones" size={20} /></button>
          <button className="icon-btn" aria-label={t('hifz.recite')} onClick={() => navigate(recitePath(r, plan.id))}><Icon name="mic" size={20} /></button>
        </div>
      )) : each.map((r) => (
        <div key={r.surah} className="task-acts">
          <button className="btn secondary" onClick={() => void player.play(r, type === 'new' ? { repeatAyah: LISTEN_TIMES } : undefined)}><Icon name="headphones" size={18} /> {t('hifz.listen')}</button>
          <button className="btn secondary" onClick={() => navigate(recitePath(r, plan.id))}><Icon name="mic" size={18} /> {t('hifz.recite')}</button>
        </div>
      ))}

      {type === 'new' && <p className="muted small task-hint">{t('hifz.howNew', { n: LISTEN_TIMES })}</p>}
      {type === 'new' || type === 'read' ? (
        <button className="btn block lg" onClick={() => onDone()}><Icon name="check" /> {t(type === 'new' ? 'hifz.learned' : 'hifz.readDone')}</button>
      ) : (
        <>
          <p className="muted small center task-hint">{t('hifz.howWas')}</p>
          <GradeBar onGrade={onDone} />
        </>
      )}
    </div>
  );
}

export function GradeBar({ onGrade }: { onGrade: (g: Grade) => void }) {
  const { t } = useI18n();
  return (
    <div className="grade-bar">
      <button className="btn" style={{ background: 'var(--err)' }} onClick={() => onGrade('forgot')}>{t('hadith.forgot')}</button>
      <button className="btn" style={{ background: 'var(--warn)' }} onClick={() => onGrade('hard')}>{t('hadith.hard')}</button>
      <button className="btn" style={{ background: 'var(--ok)' }} onClick={() => onGrade('good')}>{t('hadith.good')}</button>
    </div>
  );
}

/** The rest of the day, a tap away: the adhkar of this time, and the hadith. */
export function DayRest() {
  const { t, num } = useI18n();
  const navigate = useNavigate();
  const adhkar = useAdhkar();
  const hadith = useHadith();
  const [items, setItems] = useState<Dhikr[]>([]);
  const cat = currentTimeCategory();
  useEffect(() => {
    if (!adhkar.loaded) void adhkar.load();
    if (!hadith.loaded) void hadith.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { loadAdhkar().then((d) => setItems(d.items.filter((x) => x.cat === cat)), () => undefined); }, [cat]);
  const said = useMemo(() => items.filter((d) => (adhkar.counts[d.id] ?? 0) >= d.c).length, [items, adhkar.counts]);
  const due = dueCards(hadith.cards).length;
  const hadithDone = !due && hadith.lastNewDay === dayKey();
  const all = items.length > 0 && said === items.length;
  return (
    <>
      <div className="section-title">{t('hifz.dayRest')}</div>
      <div className="list">
        <button className="list-item" onClick={() => navigate(`/adhkar?c=${cat}`)}>
          <Icon name={all ? 'check' : cat === 'morning' ? 'sun' : 'moon'} />
          <span className="grow">
            <span className="title">{t('adhkar.title')}: {t(`adhkar.cat.${cat}` as MessageKey)}</span>
            <span className="sub">{num(said)} / {num(items.length)}</span>
          </span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
        <button className="list-item" onClick={() => navigate('/hifz?tab=hadith')}>
          <Icon name={hadithDone ? 'check' : 'quote'} />
          <span className="grow">
            <span className="title">{t('hadith.today')}</span>
            {(due > 0 || hadithDone) && <span className="sub">{due > 0 ? t('hadith.reviewToday', { n: due }) : t('common.done')}</span>}
          </span>
          <Icon name="chevron" className="flip-rtl" />
        </button>
      </div>
    </>
  );
}
