import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/locales/en';
import type { SessionErrorKind } from '../../store/tasmee';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/ui';
import { isTajweed, phonemesToArabic } from './engine/align';

const KIND_KEY: Record<SessionErrorKind, MessageKey> = {
  letter: 'err.letter', haraka: 'err.haraka', sukun: 'err.sukun', shadda: 'err.shadda', madd: 'err.madd', missing: 'err.missing',
  extra: 'err.extra', substituted: 'err.substituted', hesitation: 'err.hesitation', forgot: 'err.forgot', mistake: 'err.mistake',
};
export const kindLabel = (k: SessionErrorKind) => KIND_KEY[k];

export interface WordDetailData {
  /** the word as in the mushaf */
  expected: string;
  status: string;
  /** what the recogniser heard for this word, in Arabic script */
  heard?: string;
  errors: { kind: SessionErrorKind; ex?: string; h?: string }[];
}

/** Arabic for a phoneme from the phoneme engine; words-engine values are already words. */
const ar = (p: string) => (/^[aiu]{1,2}$/.test(p) || [...p].length === 1 ? phonemesToArabic([p]) : p);

/** Bottom sheet that explains one word: what was expected, what was heard, and what differed. */
export function WordDetail({ data, onClose, onListen }: { data: WordDetailData | null; onClose: () => void; onListen?: () => void }) {
  const { t } = useI18n();
  const d = data;
  const title = d?.status === 'warning' ? t('tasmee.warning') : d?.status === 'uncertain' ? t('tasmee.uncertain') : t('tasmee.mistakes');
  const phonemeDiffs = d?.errors.filter((e) => e.ex || (e.h && e.h !== d.heard)) ?? [];
  return (
    <Sheet open={d != null} onClose={onClose} title={title}>
      {d && (
        <div className="stack">
          <div className="muted small">{t('tasmee.expected')}</div>
          <div className="quran" style={{ fontSize: '2.2rem', textAlign: 'center', lineHeight: 2 }}>{d.expected}</div>
          {d.heard && d.status !== 'missing' && (
            <>
              <div className="muted small">{t('tasmee.heard')}</div>
              <div style={{ fontSize: '1.6rem', textAlign: 'center', direction: 'rtl', color: d.status === 'warning' ? 'var(--warn)' : d.status === 'uncertain' ? undefined : 'var(--err)' }}>{d.heard}</div>
            </>
          )}
          <div className="chips">
            {[...new Map(d.errors.map((e) => [e.kind, e])).values()].map((e) => (
              <span key={e.kind} className="chip" style={{ color: isTajweed(e.kind) ? 'var(--warn)' : undefined }}>{t(KIND_KEY[e.kind])}</span>
            ))}
            {phonemeDiffs.map((e, i) => (
              <span key={`d${i}`} className="chip" dir="rtl">{e.ex ? ar(e.ex) : '∅'} → {e.h ? ar(e.h) : '∅'}</span>
            ))}
          </div>
          {d.status === 'warning' && <div className="notice">{t('tasmee.warningNote')}</div>}
          {d.status === 'uncertain' && <div className="notice">{t('tasmee.uncertainNote')}</div>}
          {onListen && (
            <button className="btn secondary block" onClick={onListen}>
              <Icon name="headphones" /> {t('tasmee.listenCorrect')}
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
