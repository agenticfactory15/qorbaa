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

applyTheme();

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell is optional */ });
}
