import { lazy, Suspense, useEffect, useRef } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { I18nProvider, useT } from './i18n';
import { useSettings, type Theme } from './store/settings';
import { Icon, type IconName } from './components/Icon';
import { Spinner, ToastHost } from './components/ui';
import { ScreenAwake } from './components/ScreenAwake';
import { Onboarding } from './features/onboarding/Onboarding';
import { Reader } from './features/mushaf/Reader';
import { MiniPlayer } from './features/audio/MiniPlayer';
import { player } from './services/player';
import { applyFonts } from './services/fonts';
import { installBackButton, tabOf, type Tab } from './services/back';

const IndexScreen = lazy(() => import('./features/index/IndexScreen'));
const SearchScreen = lazy(() => import('./features/search/SearchScreen'));
const TasmeeScreen = lazy(() => import('./features/tasmee/TasmeeScreen'));
const HifzScreen = lazy(() => import('./features/hifz/HifzScreen'));
const SettingsScreen = lazy(() => import('./features/settings/SettingsScreen'));
const SeerahScreen = lazy(() => import('./features/seerah/SeerahScreen'));
const AdhkarScreen = lazy(() => import('./features/adhkar/AdhkarScreen'));

function useTheme(theme: Theme) {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const t = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = t;
      const color = t === 'dark' ? '#0a1310' : t === 'sepia' ? '#efe4cc' : '#f6f3ea';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
      // The app draws behind the system bars (edge to edge): only their icons follow the theme, light
      // on the dark theme, dark otherwise, for the status bar and the navigation bar alike. The strip
      // behind the status bar is the app's own (.status-scrim), in the theme's background colour.
      if (Capacitor.isNativePlatform()) void SystemBars.setStyle({ style: t === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

/** Android's back button: see services/back.ts. Installed once; reads the current location when pressed. */
function useBackButton() {
  const navigate = useNavigate();
  const location = useLocation();
  const now = useRef({ pathname: location.pathname, search: location.search, navigate });
  useEffect(() => { now.current = { pathname: location.pathname, search: location.search, navigate }; });
  useEffect(
    () =>
      installBackButton(() => ({
        pathname: now.current.pathname,
        search: now.current.search,
        go: (to) => (to === -1 ? now.current.navigate(-1) : now.current.navigate(to, { replace: true })),
      })),
    [],
  );
}

// Four things to do, one tab each. The index, the search and the settings open from the reader; the
// recitation check from the reader and as a section of memorisation.
const TABS: { to: Tab; icon: IconName; label: 'nav.read' | 'nav.hifz' | 'nav.seerah' | 'nav.adhkar' }[] = [
  { to: '/read', icon: 'book', label: 'nav.read' },
  { to: '/hifz', icon: 'layers', label: 'nav.hifz' },
  { to: '/seerah', icon: 'scroll', label: 'nav.seerah' },
  { to: '/adhkar', icon: 'beads', label: 'nav.adhkar' },
];

function Shell() {
  const t = useT();
  useBackButton();
  const { pathname, search } = useLocation();
  const tab = tabOf(pathname, search);
  // the mushaf has the whole screen, under the bars: see .app.over
  const over = pathname === '/read' || pathname.startsWith('/read/');
  return (
    <div className={`app${over ? ' over' : ''}`}>
      <div className="status-scrim" aria-hidden="true" />
      <main className="app-main">
        <Suspense fallback={<Spinner />}>
          <Routes>
            <Route path="/" element={<Navigate to="/read" replace />} />
            <Route path="/read" element={<Reader />} />
            <Route path="/read/:page" element={<Reader />} />
            <Route path="/index" element={<IndexScreen />} />
            <Route path="/search" element={<SearchScreen />} />
            <Route path="/tasmee/*" element={<TasmeeScreen />} />
            <Route path="/hifz/*" element={<HifzScreen />} />
            <Route path="/seerah/*" element={<SeerahScreen />} />
            <Route path="/adhkar" element={<AdhkarScreen />} />
            <Route path="/more" element={<SettingsScreen />} />
            <Route path="*" element={<Navigate to="/read" replace />} />
          </Routes>
        </Suspense>
      </main>
      <ScreenAwake />
      <div className="app-foot">
        <MiniPlayer />
        <nav className="bottom-nav">
          {TABS.map((x) => (
            <Link key={x.to} to={x.to} className={x.to === tab ? 'active' : ''} aria-current={x.to === tab ? 'page' : undefined}>
              <span className="nav-ico">
                <Icon name={x.icon} />
              </span>
              <span>{t(x.label)}</span>
            </Link>
          ))}
        </nav>
      </div>
      <ToastHost />
    </div>
  );
}

export function App() {
  const lang = useSettings((s) => s.lang);
  const theme = useSettings((s) => s.theme);
  const onboarded = useSettings((s) => s.onboarded);
  const s = useSettings();
  useTheme(theme);
  useEffect(() => { void applyFonts(s.quranFont, s.textFont); }, [s.quranFont, s.textFont]);
  useEffect(() => {
    player.configure({ reciter: s.reciter, speed: s.speed, repeatAyah: s.repeatAyah, repeatRange: s.repeatRange });
  }, [s.reciter, s.speed, s.repeatAyah, s.repeatRange]);
  useEffect(() => {
    if (Capacitor.isNativePlatform()) void import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide()).catch(() => undefined);
  }, []);
  return (
    <I18nProvider lang={lang} fallback={<Spinner />}>
      <HashRouter>{onboarded ? <Shell /> : <Onboarding />}</HashRouter>
    </I18nProvider>
  );
}
