import { isStoreBuild } from './platform/buildTarget';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are served with the app (no request to Google Fonts: visitors' addresses stay with us, D-041; works offline).
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/reem-kufi/arabic-700.css';
import '@fontsource/amiri/arabic-400.css';
import '@fontsource/amiri/arabic-700.css';
import '@qurba/tokens/tokens.css';
import './styles/app.css';
import { Root } from './Root';
import { applyTheme } from './frame/theme';
import { session } from './frame/AppFrame';
import { identify, pageview } from './frame/analytics';
import { endLaunch } from './frame/launch';
import { requestAndroidPushOnFirstOpen, syncPush } from './notifications/push';

applyTheme();

const root = createRoot(document.getElementById('root')!);

function renderApp() {
  // D-098: identify before the first event, then one page view by route.
  const currentMember = session();
  void currentMember.then(me => { if (me) identify(me.analytics ?? null); pageview(location.pathname); });
  root.render(<StrictMode><Root /></StrictMode>);
  requestAnimationFrame(() => {
    endLaunch();
    if (isStoreBuild) {
      void requestAndroidPushOnFirstOpen().then(async granted => {
        if (granted && await currentMember) await syncPush();
      });
    }
  });
}

if (isStoreBuild) {
  function showUnconfiguredPreview() {
    root.render(<main className="screen invite">
      <h1 className="title">قُربى التجريبي</h1>
      <p className="lead">هذه النسخة تحتاج إلى إعداد بيئة الاختبار قبل تسجيل الدخول.</p>
    </main>);
    requestAnimationFrame(() => endLaunch());
  }
  void import('./platform/startPreview').then(({ startPreview }) => startPreview()).then(
    ready => { if (ready) renderApp(); else showUnconfiguredPreview(); },
    showUnconfiguredPreview,
  );
} else {
  renderApp();
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell is optional */ });
  }
}
