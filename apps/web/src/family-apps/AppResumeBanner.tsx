import { useEffect, useState } from 'react';
import { appPendingMark, clearAppPending, pendingAppFamily } from './founding';

/**
 * D-308: «أكمل نشر تطبيق عائلتكم» on the home, account and profile pages while this device's member has a family app still to
 * publish. Only a device that kept the founder's mark asks the server; the server decides, and a stale mark is cleared.
 */
export function AppResumeBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!appPendingMark()) return;
    let live = true;
    void pendingAppFamily().then(p => {
      if (!live) return;
      if (p) setShow(true); else clearAppPending();
    });
    return () => { live = false; };
  }, []);
  if (!show) return null;
  return (
    <aside className="card flow app-resume" aria-label="تطبيق عائلتكم">
      <p className="lead">تطبيق عائلتكم لم يُنشر بعد. أكمل من حيث توقفت.</p>
      <a className="btn primary small" href="/family-app/start">أكمل نشر تطبيق عائلتكم</a>
      <button type="button" className="link-btn" onClick={() => { clearAppPending(); setShow(false); }}>ليس الآن</button>
    </aside>
  );
}
