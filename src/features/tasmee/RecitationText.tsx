import { memo } from 'react';
import type { Word } from '../../quran/types';
import type { RangeModel } from './engine/phonemize';
import { useSettings } from '../../store/settings';
import { ayahEnd } from '../../services/fonts';

export type DisplayStatus = 'pending' | 'correct' | 'error' | 'warning' | 'uncertain' | 'missing' | 'substituted' | 'mistake' | 'hesitation' | 'forgot';

export interface DisplayWord {
  status: DisplayStatus;
  hidden?: boolean;
  /** not recited yet, shown only because the reciter tapped its (hidden) ayah */
  peek?: boolean;
  current?: boolean;
  /** recited wrong earlier in this take, since recited right */
  fixed?: boolean;
  /** grapheme indexes to highlight inside the word */
  letters?: number[];
}

/**
 * Renders the recited range as exact Quran text (selectable), one span per token,
 * with per-word status colours and optional per-letter highlights.
 * Memoised: it is the heaviest part of the session screen and must not re-render on every
 * microphone level update.
 */
export const RecitationText = memo(function RecitationText({
  ayahs,
  model,
  display,
  extrasAfter,
  onWordTap,
}: {
  ayahs: { ayah: number; words: Word[] }[];
  model: RangeModel;
  display: DisplayWord[];
  extrasAfter?: Map<number, string[]>;
  onWordTap?: (wordIndex: number) => void;
}) {
  const quranFont = useSettings((s) => s.quranFont);
  // index of each ayah's first word in the range (ayah-number tokens are not words)
  const firsts: number[] = [];
  ayahs.reduce((n, a) => { firsts.push(n); return n + a.words.filter((w) => !w.e).length; }, 0);
  return (
    <div className="quran tasmee-text">
      {ayahs.map(({ ayah, words }, ai) => (
        <span key={ayah}>
          {words.map((w, i) => {
            if (w.e) return <span key={i} className="ayah-end">{' '}{ayahEnd(w.t, quranFont)}{' '}</span>;
            const idx = firsts[ai] + words.slice(0, i).filter((x) => !x.e).length;
            const d = display[idx] ?? { status: 'pending' };
            const cls = ['w', `s-${d.status}`, d.hidden ? 'hidden' : '', d.peek ? 'peek' : '', d.current ? 'cur' : '', d.fixed ? 'fixed' : ''].join(' ');
            const extras = extrasAfter?.get(idx);
            return (
              <span key={i}>
                {i > 0 && ' '}
                <span className={cls} onClick={() => onWordTap?.(idx)} data-i={idx}>
                  {d.letters?.length && !d.hidden ? <LetterMarks text={w.t} graphemes={model.words[idx].graphemes} marks={d.letters} /> : w.t}
                </span>
                {extras?.map((x, k) => <span key={k} className="extra" dir="rtl"> +{x}</span>)}
              </span>
            );
          })}
        </span>
      ))}
    </div>
  );
});

export function LetterMarks({ text, graphemes, marks }: { text: string; graphemes: { start: number; end: number }[]; marks: number[] }) {
  const set = new Set(marks);
  const parts: { s: string; m: boolean }[] = [];
  let pos = 0;
  graphemes.forEach((g, gi) => {
    if (g.start > pos) parts.push({ s: text.slice(pos, g.start), m: false });
    parts.push({ s: text.slice(g.start, g.end), m: set.has(gi) });
    pos = g.end;
  });
  if (pos < text.length) parts.push({ s: text.slice(pos), m: false });
  return <>{parts.map((p, i) => (p.m ? <mark key={i} className="letter">{p.s}</mark> : <span key={i}>{p.s}</span>))}</>;
}
