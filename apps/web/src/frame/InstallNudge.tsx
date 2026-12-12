import { useEffect, useState } from 'react';
import { isInAppBrowser } from '../auth/api';
import { useHostBranding } from '../family-apps/branding';
import { recordAppSignal } from '../family-apps/api';

// «احفظ قُربى على شاشتك» (owner's review: the reminder to add Qurba as an app had gone). Shown in the app frame while
// Qurba is not installed; «لاحقًا» hides it for three days on this device.
type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const KEY = 'qurba.install.later';
const DAYS = 3;
let deferred: BIP | null = null;
if (typeof window !== 'undefined') window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as BIP; });

/** #265 P1: the family app's invite screen uses the same captured install prompt (one owner of `beforeinstallprompt`). */
export const hasInstallPrompt = () => !!deferred;
/** Shows the browser's install dialog once; null when the browser offered none. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | null> {
  const prompt = deferred;
  if (!prompt) return null;
  deferred = null;
  await prompt.prompt();
  const result = await prompt.userChoice;
  return result.outcome === 'accepted' ? 'accepted' : 'dismissed';
}

const standalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
const snoozed = () => { try { return Date.now() < Number(localStorage.getItem(KEY) ?? 0); } catch { return false; } };

export function InstallNudge() {
  const { app } = useHostBranding();
  const appName = app?.branding?.shortName ?? 'قُربى';
  const [show, setShow] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  useEffect(() => {
    if (standalone() || snoozed()) return;
    setShow(true);
    setCanPrompt(!!deferred);
    const on = () => setCanPrompt(true);
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  if (!show) return null;
  const later = () => { try { localStorage.setItem(KEY, String(Date.now() + DAYS * 864e5)); } catch { /* this page only */ } setShow(false); };
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const ios = /iPhone|iPad|iPod/.test(ua);
  return (
    <aside className="install note" aria-labelledby="install-h">
      <p id="install-h"><b>احفظ {appName} على شاشتك</b> ليفتح كتطبيق بلمسة، وتصلك التنبيهات.</p>
      {isInAppBrowser(ua) ? <p>افتح الرابط في المتصفح أولًا (من القائمة ⋮ أو زر المشاركة: «افتح في المتصفح»).</p>
        : canPrompt ? null
        : ios ? <p>في Safari: اضغط زر المشاركة ⬆︎ ثم «إضافة إلى الشاشة الرئيسية».</p>
        : <p>من قائمة المتصفح ⋮ اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</p>}
      <div className="actions">
        {canPrompt && <button type="button" className="btn primary small" onClick={async () => {
          const prompt = deferred;
          if (!prompt) return;
          deferred = null;
          await prompt.prompt();
          const result = await prompt.userChoice;
          if (result.outcome === 'accepted' && app?.id) {
            void recordAppSignal(app.id, 'install_accepted').catch(() => undefined);
          }
          setShow(false);
        }}>ثبّت {appName}</button>}
        <button type="button" className="btn quiet small" onClick={later}>لاحقًا</button>
      </div>
    </aside>
  );
}
