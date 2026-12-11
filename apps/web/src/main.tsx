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
import { loadHostBranding } from './family-apps/branding';
import { session } from './frame/AppFrame';
import { identify, pageview } from './frame/analytics';
import { endLaunch } from './frame/launch';

applyTheme();
void loadHostBranding();

// D-098: identify before the first event, then one page view by route.
void session().then(me => { if (me) identify(me.analytics ?? null); pageview(location.pathname); });

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
// The launch screen (installed app, cold start only) leaves once the first page is drawn.
requestAnimationFrame(() => endLaunch());

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell is optional */ });
}
