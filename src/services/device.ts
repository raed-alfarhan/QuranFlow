/** Small integrations with the phone's system, as hooks. */
import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { awakeTimer } from './awakeTimer';

/** The app's own plugin (android ScreenPlugin.java, ios SanadScreenPlugin.swift). */
const Screen = registerPlugin<{ keepAwake(o: { on: boolean }): Promise<void> }>('SanadScreen');

/** How many parts of the app want the screen on: the phone has a single switch for all of them. */
let holders = 0;
function hold(change: 1 | -1) {
  const before = holders > 0;
  holders += change;
  const now = holders > 0;
  if (now !== before) void Screen.keepAwake({ on: now }).catch(() => {});
}

type Sentinel = { release(): Promise<void> };

/**
 * Keeps the screen on while `on`: in the app with the window's keep-screen-on flag, in a browser with
 * the screen wake lock (which the system drops whenever the page is hidden, so it is taken again when
 * the page comes back).
 */
export function useKeepAwake(on: boolean) {
  useEffect(() => {
    if (!on || !Capacitor.isNativePlatform()) return;
    hold(1);
    return () => hold(-1);
  }, [on]);
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } }).wakeLock;
    if (!on || !wl) return;
    let lock: Sentinel | null = null;
    let done = false;
    const take = () => {
      if (done || document.visibilityState !== 'visible') return;
      wl.request('screen').then((l) => {
        if (done) void l.release();
        else lock = l;
      }, () => {});
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}

/**
 * True while `on`, until `minutes` have passed since the screen was last touched (0 = no limit). Coming
 * back to the app, or a change of `restart`, counts as a touch.
 */
export function useAwakeFor(on: boolean, minutes: number, restart?: unknown): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    if (!on) return;
    const timer = awakeTimer(minutes, setAwake);
    const back = () => { if (document.visibilityState === 'visible') timer.touch(); };
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    timer.touch();
    for (const e of events) window.addEventListener(e, timer.touch, { capture: true, passive: true });
    document.addEventListener('visibilitychange', back);
    return () => {
      timer.stop();
      for (const e of events) window.removeEventListener(e, timer.touch, { capture: true });
      document.removeEventListener('visibilitychange', back);
    };
  }, [on, minutes, restart]);
  return on && awake;
}

/** Runs `onHide` when the app goes to the background (home button, another app, screen off) while `on`. */
export function useOnBackground(on: boolean, onHide: () => void) {
  const ref = useRef(onHide);
  useEffect(() => { ref.current = onHide; });
  useEffect(() => {
    if (!on) return;
    let removed = false;
    let remove: (() => void) | undefined;
    const web = () => document.visibilityState === 'hidden' && ref.current();
    if (Capacitor.isNativePlatform()) {
      void import('@capacitor/app').then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => !isActive && ref.current()).then((h) => {
          if (removed) void h.remove();
          else remove = () => void h.remove();
        }),
      );
    } else document.addEventListener('visibilitychange', web);
    return () => {
      removed = true;
      remove?.();
      document.removeEventListener('visibilitychange', web);
    };
  }, [on]);
}
