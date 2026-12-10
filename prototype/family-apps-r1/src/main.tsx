// Entry: the real app's fonts and styles, the mock API, then the prototype frame.
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/reem-kufi/arabic-700.css';
import '@fontsource/amiri/arabic-400.css';
import '@fontsource/amiri/arabic-700.css';
import '@qurba/tokens/tokens.css';
import '@web/styles/app.css';
import './proto.css';
import { installMock } from './mock';
import { Proto } from './Proto';

// The real screens read a few local flags (tour, install prompt); set them so the prototype starts clean.
try { localStorage.setItem('qurba.tour', 'done'); localStorage.setItem('qurba.signed', '1'); localStorage.setItem('qurba.install.later', String(Date.now())); } catch { /* storage may be blocked */ }
installMock();
createRoot(document.getElementById('root')!).render(<Proto />);
