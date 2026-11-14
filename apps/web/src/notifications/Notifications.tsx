import { useEffect, useState } from 'react';
import { Shell } from '../auth/AuthScreens';

// «التنبيهات» (FR-036, FR-100, D-055): the inbox always receives; push is optional per category and carries no details.
// On iPhone, Web Push works only from Qurba added to the home screen; the condition is explained here, in context.

type Category = 'joins' | 'news' | 'comments' | 'corrections' | 'aid' | 'games';
const LABEL: Record<Category, string> = { joins: 'الدعوات والانضمام', news: 'أخبار العائلة', comments: 'التعليقات والتفاعل', corrections: 'التأكيدات والتصحيحات', aid: 'طلبات المساعدة', games: 'الألعاب والتحديات' };

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const b64ToBytes = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };

export function NotificationsPage() {
  const [cfg, setCfg] = useState<{ enabled: boolean; publicKey: string | null } | null>(null);
  const [prefs, setPrefs] = useState<Record<Category, boolean> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/push/config').then(r => r.json()).then(setCfg, () => setCfg({ enabled: false, publicKey: null }));
    fetch('/api/notifications/prefs', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(setPrefs, () => setPrefs(null));
  }, []);
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
  async function enable() {
    setMsg(null);
    try {
      if (!cfg?.publicKey) return;
      if ((await Notification.requestPermission()) !== 'granted') { setMsg('لم تسمح بالتنبيهات. يمكنك السماح بها من إعدادات المتصفح.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.publicKey) });
      const r = await fetch('/api/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...sub.toJSON(), standalone: isStandalone() }) });
      setMsg(r.ok ? 'فُعّلت التنبيهات على هذا الجهاز.' : 'تعذّر التفعيل.');
    } catch { setMsg('تعذّر التفعيل على هذا المتصفح.'); }
  }
  async function toggle(c: Category, v: boolean) {
    const r = await fetch('/api/notifications/prefs', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: c, push: v }) });
    if (r.ok) setPrefs(await r.json());
  }
  return (
    <Shell busy={!cfg}>
      <section className="flow">
        <h1 className="title">التنبيهات</h1>
        <p className="lead">كل إشعار يصل إلى صفحة الإشعارات في قُربى دائمًا. التنبيه على الجهاز يقول فقط «لديك إشعار جديد»، دون أسماء أو تفاصيل.</p>
        <p className="hint">لا تصل التنبيهات بين العاشرة ليلًا والسابعة صباحًا، ولا أكثر من تنبيه كل عشر دقائق.</p>
        {cfg && !cfg.enabled && <p className="note">التنبيهات على الأجهزة غير مفعّلة في قُربى بعد. تصلك الإشعارات داخل التطبيق.</p>}
        {cfg?.enabled && isIos() && !isStandalone() && (
          <p className="note">على الآيفون تعمل التنبيهات من قُربى المضاف إلى الشاشة الرئيسية فقط: اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتح قُربى من أيقونته، ثم عد إلى هذه الصفحة.</p>
        )}
        {cfg?.enabled && supported && !(isIos() && !isStandalone()) && <button type="button" className="btn primary" onClick={() => void enable()}>فعّل التنبيهات على هذا الجهاز</button>}
        {cfg?.enabled && !supported && <p className="hint">هذا المتصفح لا يدعم التنبيهات.</p>}
        {msg && <p className="note" role="status">{msg}</p>}
        {prefs && (
          <fieldset className="choice">
            <legend>التنبيه على الجهاز لكل نوع</legend>
            {(Object.keys(LABEL) as Category[]).map(c => (
              <label key={c} className="choice-item switch-row">
                <span>{LABEL[c]}</span>
                <span className="switch"><input type="checkbox" role="switch" checked={prefs[c]} aria-checked={prefs[c]} onChange={e => void toggle(c, e.target.checked)} /></span>
              </label>
            ))}
          </fieldset>
        )}
      </section>
    </Shell>
  );
}
