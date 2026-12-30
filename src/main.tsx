import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { initStorage } from './services/db';
import { useSettings } from './store/settings';
import { useReading } from './store/reading';
import { loadMeta } from './quran/data';
import { applyDocumentLanguage } from './i18n';

// The Android app serves its pages cross-origin isolated (IsolatedWebViewClient) so the speech model
// can use several cores. Should the very first load beat that (it is set up just after the WebView),
// load once more; a WebView that cannot isolate at all is remembered, so it is not reloaded again.
{
  const native = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
  const key = 'coi-reload-' + __APP_VERSION__;
  if (native && !self.crossOriginIsolated && !localStorage.getItem(key)) {
    localStorage.setItem(key, '1');
    location.reload();
  }
}

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  try {
    await initStorage();
    await Promise.all([useSettings.getState().load(), useReading.getState().load(), loadMeta()]);
    applyDocumentLanguage(useSettings.getState().lang);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (e) {
    console.error(e);
    // Last-resort screen: the bundled data could not be read (corrupt install).
    root.render(
      <div style={{ padding: 32, textAlign: 'center', fontFamily: 'system-ui' }}>
        <h2>قرآن وسنّة · Quran &amp; Sunnah</h2>
        <p>تعذّر تحميل بيانات المصحف. أعد تثبيت التطبيق.</p>
        <p>The Mushaf data could not be loaded. Please reinstall the app.</p>
        <button onClick={() => location.reload()}>↻</button>
      </div>,
    );
  }
}

void boot();
