import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@qurba/tokens/tokens.css';
import './styles/app.css';
import { Root } from './Root';

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell is optional */ });
}
