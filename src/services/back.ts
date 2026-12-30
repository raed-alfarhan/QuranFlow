/**
 * Android's back button (and back gesture), handled the way Android apps do:
 *
 * 1. Whatever is open on top closes first: a sheet, full-screen reading, a running recitation check
 *    (which stops and is saved). Components register that with useBackHandler while it is open; the
 *    last one registered is the one on top.
 * 2. Otherwise one step back within the app: from a screen inside a tab back through what led to it
 *    (or to the tab itself when the app was opened there), from another tab to the Mushaf.
 * 3. On the Mushaf the app goes to the background, as the home button would, so what it is playing
 *    keeps playing and it opens again where it was.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';

type Handler = { run: () => void };
const stack: Handler[] = [];

/** While `active`, the back button runs `onBack` (instead of navigating). */
export function useBackHandler(active: boolean, onBack: () => void) {
  const ref = useRef(onBack);
  useEffect(() => { ref.current = onBack; });
  useEffect(() => {
    if (!active) return;
    const h: Handler = { run: () => ref.current() };
    stack.push(h);
    return () => {
      const i = stack.lastIndexOf(h);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [active]);
}

/** Runs the handler on top, if any. */
export function closeTop(): boolean {
  const h = stack[stack.length - 1];
  if (!h) return false;
  h.run();
  return true;
}

export const HOME = '/read' as const;
/** The tabs' own screens: back from one of them goes to the Mushaf. (/tasmee is a section of memorisation.) */
export const TAB_ROOTS = ['/hifz', '/tasmee', '/seerah', '/adhkar'];

export type Tab = '/read' | '/hifz' | '/seerah' | '/adhkar';

/** The tab a location belongs to: the one lit in the bottom navigation. The index, the search and the settings are the reader's. */
export function tabOf(pathname: string, search: string): Tab {
  const under = (p: string) => pathname === p || pathname.startsWith(p + '/');
  if (under('/hifz') || under('/tasmee')) return '/hifz';
  if (under('/seerah')) return '/seerah';
  if (under('/adhkar') || (under('/search') && new URLSearchParams(search).get('scope') === 'adhkar')) return '/adhkar';
  return HOME;
}

/** react-router numbers its history entries: above 0 there is a screen of the app to go back to. */
const canStepBack = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

/** What a screen's own back arrow does: the same as the phone's back button. */
export function useStepBack(): () => void {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return () => {
    if (canStepBack()) void navigate(-1);
    else void navigate(parentOf(pathname, search) ?? HOME, { replace: true });
  };
}

/** Where back leads from a location with no history in the app: its tab, else the Mushaf. */
export function parentOf(pathname: string, search: string): string | null {
  const isHome = pathname === HOME || /^\/read\/\d+$/.test(pathname);
  if (isHome && !search) return null;
  if (isHome) return pathname;
  const chapter = pathname.match(/^(\/seerah\/[^/]+)\/\d+$/);
  if (chapter) return chapter[1]; // of a book: its contents
  const tab = TAB_ROOTS.find((t) => pathname === t || pathname.startsWith(t + '/'));
  if (tab && (pathname !== tab || search)) return tab;
  return HOME;
}

/**
 * Listens to the hardware back button once, for the app's lifetime. `go(-1)` steps back in history;
 * `go(path)` replaces the current location.
 */
export function installBackButton(get: () => { pathname: string; search: string; go: (to: string | -1) => void }) {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  let remove: (() => void) | undefined;
  void import('@capacitor/app').then(({ App }) =>
    App.addListener('backButton', () => {
      if (closeTop()) return;
      const { pathname, search, go } = get();
      const parent = parentOf(pathname, search);
      if (parent === null) {
        void App.minimizeApp();
        return;
      }
      const fromTabRoot = TAB_ROOTS.includes(pathname) && !search;
      if (canStepBack() && !fromTabRoot) go(-1);
      else go(parent);
    }).then((h) => {
      if (removed) void h.remove();
      else remove = () => void h.remove();
    }),
  );
  return () => {
    removed = true;
    remove?.();
  };
}
