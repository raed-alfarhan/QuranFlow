import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { pageOf } from '../../quran/data';
import { MushafPage, type WordView } from '../mushaf/MushafPage';
import { LetterMarks, type DisplayWord } from './RecitationText';
import type { RangeModel } from './engine/phonemize';
import type { Word } from '../../quran/types';

const NO_TAP = () => {};

/**
 * How each word of a mushaf page looks during the check: words of the range hidden until recited, then
 * coloured (with the wrong letters marked); words outside the range faded. MushafPage's wordView, for
 * the reader (which runs the check on its own pages) and for RecitationPages.
 */
export function useRecitationWordView(model: RangeModel, display: DisplayWord[], extrasAfter?: Map<number, string[]>) {
  // page word (verse key, token position) → index in the range
  const indexOf = useMemo(() => {
    const m = new Map<string, number>();
    model.words.forEach((w, i) => m.set(`${w.key}#${w.index}`, i));
    return m;
  }, [model]);
  const inRange = useMemo(() => new Set(model.words.map((w) => w.key)), [model]);
  return useCallback(
    (w: Word): WordView | undefined => {
      if (!inRange.has(w.k)) return { className: 'out' };
      if (w.e) return undefined;
      const i = indexOf.get(`${w.k}#${w.p - 1}`);
      if (i === undefined) return undefined;
      const d = display[i] ?? { status: 'pending' };
      const extras = extrasAfter?.get(i);
      return {
        i,
        className: ['tw', `s-${d.status}`, d.hidden ? 'hidden' : '', d.peek ? 'peek' : '', d.current ? 'cur' : '', d.fixed ? 'fixed' : ''].join(' '),
        content: d.letters?.length && !d.hidden ? <LetterMarks text={w.t} graphemes={model.words[i].graphemes} marks={d.letters} /> : undefined,
        extra: extras?.length ? extras.map((x) => '+' + x).join(' ') : undefined,
      };
    },
    [display, extrasAfter, indexOf, inRange, model],
  );
}

/**
 * The pages that hold a range, line for line as in the reader, with the check's word view (a saved
 * result shows on them). Keeps the word being recited in view.
 */
export const RecitationPages = memo(function RecitationPages({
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
  const ref = useRef<HTMLDivElement>(null);
  const surah = model.words[0]?.surah ?? 1;
  const pages = useMemo(() => [...new Set(ayahs.map((a) => pageOf(surah, a.ayah)))], [ayahs, surah]);
  const wordView = useRecitationWordView(model, display, extrasAfter);

  // keep the word being recited on screen
  useEffect(() => {
    const cur = ref.current?.querySelector<HTMLElement>('.w.cur');
    if (!cur) return;
    const r = cur.getBoundingClientRect();
    if (r.top < 80 || r.bottom > window.innerHeight - 200) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [display]);

  return (
    <div className="tasmee-pages" ref={ref}>
      {pages.map((p) => (
        <MushafPage key={p} page={p} onWordTap={NO_TAP} wordView={wordView} onIndexTap={onWordTap} />
      ))}
    </div>
  );
});
