/**
 * A floating button the user can drag anywhere on the screen. Its place is remembered (per key); a tap
 * that did not move still clicks, a drag does not.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';

const MOVE = 8; // px a finger may wander before a tap becomes a drag
const EDGE = 6; // px kept between the button and the screen's edges

type Pos = { x: number; y: number };
const load = (key: string): Pos | null => {
  try {
    const p = JSON.parse(localStorage.getItem(key) ?? 'null') as Pos | null;
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  } catch {
    return null;
  }
};

/** Keeps the button on screen (the window may have turned or shrunk since). */
function place(el: HTMLElement, p: Pos) {
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(EDGE, p.x), window.innerWidth - r.width - EDGE);
  const y = Math.min(Math.max(EDGE, p.y), window.innerHeight - r.height - EDGE);
  // the stylesheet's logical (right-to-left aware) place is cleared first: in Arabic its "end" is the left
  Object.assign(el.style, { insetInlineEnd: 'auto', insetInlineStart: 'auto', right: 'auto', bottom: 'auto' });
  Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
  return { x, y };
}

export function useDraggable<T extends HTMLElement>(key: string, ref: React.RefObject<T | null>) {
  const drag = useRef<{ id: number; dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const moved = useRef(false);

  // the remembered place, once the button is there (it may appear later than the screen) …
  const placed = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || placed.current === el) return;
    placed.current = el;
    const p = load(key);
    if (p) place(el, p);
  });
  // … and again whenever the screen changes size
  useEffect(() => {
    const apply = () => {
      const p = load(key);
      if (ref.current && p) place(ref.current, p);
    };
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [key, ref]);

  const onPointerDown = useCallback((e: ReactPointerEvent<T>) => {
    const el = ref.current;
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const r = el.getBoundingClientRect();
    drag.current = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
    moved.current = false;
    // the button follows the pointer even when it moves faster than the button
    try { el.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
  }, [ref]);

  const onPointerMove = useCallback((e: ReactPointerEvent<T>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || d.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < MOVE) return;
      d.moved = true;
    }
    place(el, { x: e.clientX - d.dx, y: e.clientY - d.dy });
  }, [ref]);

  const onPointerUp = useCallback((e: ReactPointerEvent<T>) => {
    const d = drag.current;
    const el = ref.current;
    drag.current = null;
    if (!d || !el || !d.moved) return;
    moved.current = true;
    const p = place(el, { x: e.clientX - d.dx, y: e.clientY - d.dy });
    try { localStorage.setItem(key, JSON.stringify(p)); } catch { /* full or private: the place is only forgotten */ }
  }, [key, ref]);

  /** a drag is not a tap: the click that ends it is swallowed */
  const onClickCapture = useCallback((e: ReactMouseEvent<T>) => {
    if (!moved.current) return;
    moved.current = false;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onClickCapture };
}
