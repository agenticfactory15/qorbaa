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
import { SoftNav } from './frame/SoftNav';
import { ErrorRefBar } from './frame/ErrorRefBar';
import { applyTheme } from './frame/theme';
import { cachedHostIdentity, loadHostBranding } from './family-apps/branding';
import { OfflineScreen, SuspendedScreen } from './member/HostProblem';
import { HostUnavailable, recordAppSignal } from './family-apps/api';
import { session } from './frame/AppFrame';
import { identify, installErrorCapture, pageview } from './frame/analytics';
import { endLaunch } from './frame/launch';
import { preloadRoutes } from './frame/lazyRoute';
import { completeFamilyHandoff } from './auth/family-handoff';
import { initPwaServiceWorker } from './frame/pwa-update';
import { syncPushRegistration } from './notifications/push';

applyTheme();
installErrorCapture(); // D-300: unhandled errors to PostHog Error tracking, scrubbed (only when PostHog is configured)
const root = createRoot(document.getElementById('root')!);

function setAppIdentity(name: string, icon?: string) {
  document.title = name;
  for (const node of document.querySelectorAll('link[rel="apple-touch-startup-image"]')) node.remove();
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[property^="og:"]')) {
    if (name && ['og:site_name', 'og:title'].includes(meta.getAttribute('property') ?? '')) meta.content = name;
    else meta.remove();
  }
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', name);
  for (const rel of ['icon', 'apple-touch-icon']) {
    const link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (icon && link) {
      link.removeAttribute('type');
      link.href = icon;
    } else if (!name) link?.remove();
  }
}

async function start() {
  try {
    const handoff = await completeFamilyHandoff();
    if (handoff === 'navigating') return;
    if (handoff === 'sign_in_needed') {
      root.render(<main className="flow">
        <h1>تعذّر نقل الجلسة</h1>
        <p>سجّل الدخول إلى قُربى العامة، ثم أعد المحاولة من تطبيق العائلة.</p>
        <a className="btn primary" href="/sign-in">تسجيل الدخول</a>
        <button type="button" className="btn quiet" onClick={() => history.back()}>رجوع</button>
      </main>);
      return;
    }
    if (location.pathname === '/auth/family-return') {
      const ticket = location.hash.slice(1);
      history.replaceState(null, '', location.pathname);
      const response = await fetch('/api/auth/google/family/redeem', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket }),
      });
      const result = response.ok ? await response.json() as { returnPath?: unknown; generalOrigin?: unknown } : null;
      const path = result && typeof result.returnPath === 'string' && /^\/(?![\/\\])/.test(result.returnPath) ? result.returnPath : '/sign-in?google=expired';
      const generalOrigin = typeof result?.generalOrigin === 'string' && /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(result.generalOrigin)
        ? result.generalOrigin : null;
      location.replace(generalOrigin ? new URL(path, generalOrigin) : path);
      return;
    }
    const app = await loadHostBranding().catch(error => {
      if (!(error instanceof HostUnavailable) && localStorage.getItem('qurba:general-shell') === '1') return null;
      throw error;
    });
    try { if (app) localStorage.removeItem('qurba:general-shell'); else localStorage.setItem('qurba:general-shell', '1'); } catch { /* storage is optional */ }
    // Owner report 2026-12-16: the iPhone takes this icon when the app is added to the home screen; ?v= changes with the logo.
    if (app?.id) setAppIdentity(app.branding?.name ?? 'تطبيق العائلة', `/api/family-apps/${app.id}/icon/192.png${app.iconVersion ? `?v=${encodeURIComponent(app.iconVersion)}` : ''}`);
    void session().then(me => {
      if (me) identify(me.analytics ?? null);
      pageview(location.pathname);
      if (me) void syncPushRegistration(app?.id ?? null);
    });
    root.render(<StrictMode><SoftNav render={(path, search) => <Root path={path} search={search} />} /><ErrorRefBar /></StrictMode>);
    // D-295 (8): the other pages' chunks load while the phone is idle, so a later tap opens its page at once.
    preloadRoutes();
    if (app?.id) {
      const id = app.id;
      const signal = (kind: 'appinstalled' | 'standalone_launch') => { void recordAppSignal(id, kind).catch(() => undefined); };
      window.addEventListener('appinstalled', () => signal('appinstalled'));
      if (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone) signal('standalone_launch');
    }
    if (import.meta.env.PROD) initPwaServiceWorker();
  } catch (error) {
    setAppIdentity('');
    document.title = 'التطبيق غير متاح';
    document.querySelector('link[rel="manifest"]')?.remove();
    const general = error instanceof HostUnavailable ? error.generalOrigin : null;
    const link = general && /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(general) ? general : null;
    // #265 P1: no connection → «أنت دون اتصال» with a retry; a family app this device opened before and that no longer
    // opens → «تطبيق <العائلة> متوقف حاليًا» (R1). An address never seen here keeps its plain page.
    const identity = cachedHostIdentity();
    if (!(error instanceof HostUnavailable)) {
      root.render(<OfflineScreen identity={identity} onRetry={() => { void start(); }} />);
      return;
    }
    if (identity) {
      document.title = 'التطبيق متوقف حاليًا';
      root.render(<SuspendedScreen identity={identity} generalOrigin={link} />);
      return;
    }
    root.render(<main className="flow">
      <h1>التطبيق غير متاح</h1>
      <p>{error instanceof HostUnavailable ? 'تحقّق من عنوان تطبيق العائلة.' : 'تحقّق من الاتصال بالإنترنت ثم أعد تحميل الصفحة.'}</p>
      {link && <a className="btn quiet" href={link}>افتح قُربى العامة</a>}
    </main>);
  } finally {
    requestAnimationFrame(() => endLaunch());
  }
}

void start();
