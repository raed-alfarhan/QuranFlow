/** Magnifying the mushaf page in place, and keeping a word in view on it (see Reader). */
import { useEffect, type RefObject } from 'react';
import { SCALE_MAX, SCALE_MIN } from '../../store/settings';

const clamp = (s: number) => Math.min(SCALE_MAX, Math.max(SCALE_MIN, s));

/**
 * Sets the pager's magnification, keeping what is under the point (`x`, `y`; the middle of the page's
 * slot when not given) where it is. The page's measures all follow --zoom, so nothing is laid out anew.
 */
export function zoomSlot(pager: HTMLElement, slot: HTMLElement | null | undefined, next: number, x?: number, y?: number) {
  const from = Number(pager.style.getPropertyValue('--zoom')) || 1;
  const set = () => {
    pager.style.setProperty('--zoom', String(next));
    pager.style.setProperty('--qscale', String(next));
  };
  if (!slot || next === from) return set();
  const r = slot.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(slot).paddingTop);
  const k = next / from;
  // the point, from the page's top right corner (the mushaf reads from the right: scrollLeft runs from 0 down)
  const fromRight = r.right - (x ?? r.left + r.width / 2);
  const fromTop = (y ?? r.top + r.height / 2) - r.top - pad;
  const right = fromRight - slot.scrollLeft;
  const top = fromTop + slot.scrollTop;
  set();
  slot.scrollLeft = fromRight - right * k;
  slot.scrollTop = top * k - fromTop;
}

/** Two fingers on the pager magnify the page; `onEnd` gets the size they leave it at. */
export function usePinch(pagerRef: RefObject<HTMLElement | null>, slot: () => HTMLElement | null, onEnd: (scale: number) => void) {
  useEffect(() => {
    const pager = pagerRef.current;
    if (!pager) return;
    let start: { dist: number; scale: number } | null = null;
    let last = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      last = Number(pager.style.getPropertyValue('--zoom')) || 1;
      start = { dist: dist(e.touches), scale: last };
    };
    const move = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault(); // not a swipe to another page
      const t = e.touches;
      last = Math.round(clamp((start.scale * dist(t)) / start.dist) * 100) / 100;
      zoomSlot(pager, slot(), last, (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
    };
    const up = (e: TouchEvent) => {
      if (!start || e.touches.length >= 2) return;
      start = null;
      onEnd(last);
    };
    pager.addEventListener('touchstart', down, { passive: true });
    pager.addEventListener('touchmove', move, { passive: false });
    pager.addEventListener('touchend', up);
    pager.addEventListener('touchcancel', up);
    return () => {
      pager.removeEventListener('touchstart', down);
      pager.removeEventListener('touchmove', move);
      pager.removeEventListener('touchend', up);
      pager.removeEventListener('touchcancel', up);
    };
  }, [pagerRef, slot, onEnd]);
}

/** Scrolls a page's slot, only as needed, so that the first match of `selector` is clear of the bars. */
export function keepInView(slot: HTMLElement | null | undefined, selector: string) {
  const el = slot?.querySelector<HTMLElement>(selector);
  if (!slot || !el) return;
  const r = el.getBoundingClientRect();
  const b = slot.getBoundingClientRect();
  const s = getComputedStyle(slot);
  const top = b.top + parseFloat(s.paddingTop) + 8;
  const bottom = b.bottom - parseFloat(s.paddingBottom) - (document.querySelector('.mini-player') ? 74 : 8);
  const dy = r.top < top || r.bottom > bottom ? r.top - (top + (bottom - top) / 3) : 0;
  const dx = r.left < b.left + 4 || r.right > b.right - 4 ? r.left + r.width / 2 - (b.left + b.width / 2) : 0;
  if (dx || dy) slot.scrollBy({ top: dy, left: dx, behavior: 'smooth' });
}
