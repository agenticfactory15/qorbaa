import { useEffect, useState } from 'react';
import { Shell } from '../auth/AuthScreens';
import { pushConfig, pushState, syncPushRegistration, testPush, type PushConfig, type PushState } from './push';
import { useHostBranding } from '../family-apps/branding';
import { EnableButton, PUSH_GAINS, PushSteps } from './PushPrompts';

// «التنبيهات» (FR-036, FR-100, D-055): the inbox always receives; push is optional per category and carries no details.
// On iPhone, Web Push works only from Qurba added to the home screen; the condition is explained here, in context.
// D-131: the page says where this device stands, the way there from each state, and offers a test notification.

type Category = 'joins' | 'news' | 'comments' | 'corrections' | 'aid' | 'games' | 'messages';
const LABEL: Record<Category, string> = { joins: 'الدعوات والانضمام', news: 'أخبار العائلة', comments: 'التعليقات والتفاعل', corrections: 'التأكيدات والتصحيحات', aid: 'طلبات المساعدة', games: 'الألعاب والتحديات', messages: 'الرسائل' };

export function NotificationsPage() {
  const [cfg, setCfg] = useState<PushConfig | null>(null);
  const [state, setState] = useState<PushState>('loading');
  const [prefs, setPrefs] = useState<Record<Category, boolean> | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const { app: hostApp } = useHostBranding();
  useEffect(() => {
    void pushConfig().then(c => { setCfg(c); return pushState(c); }).then(setState);
    fetch('/api/notifications/prefs', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(setPrefs, () => setPrefs(null));
  }, []);
  async function sendTest() {
    setTest(null);
    await syncPushRegistration(hostApp?.id ?? null, true);
    const r = await testPush();
    setTest(r.sent ? 'أُرسل تنبيه تجريبي. إن لم يظهر خلال دقيقة فراجع إعدادات الإشعارات في جهازك.' : (state === 'on' ? 'لم يصل التنبيه إلى هذا الجهاز. أوقف الإشعارات وفعّلها من جديد في هذه الصفحة، ثم جرّب بعد دقيقة.' : 'فعّل الإشعارات في هذا الجهاز أولًا من هذه الصفحة، ثم جرّب.'));
  }
  async function toggle(c: Category, v: boolean) {
    const r = await fetch('/api/notifications/prefs', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: c, push: v }) });
    if (r.ok) setPrefs(await r.json());
  }
  return (
    <Shell busy={!cfg}>
      <section className="flow">
        <h1 className="title">التنبيهات</h1>
        <p className="lead">كل إشعار ورسالة يصلان إلى قُربى دائمًا. التنبيه على الجهاز يخبرك به حين يحدث، ويقول فقط «لديك إشعار جديد»، دون أسماء أو تفاصيل.</p>
        {cfg && !cfg.enabled && <p className="note">التنبيهات على الأجهزة غير مفعّلة في قُربى بعد. تصلك الإشعارات داخل التطبيق.</p>}
        {state !== 'loading' && state !== 'server_off' && (
          <section className={`push-status ${state === 'on' ? 'on' : 'off'}`} aria-live="polite">
            <p><b>{state === 'on' ? 'التنبيهات مفعّلة على هذا الجهاز' : 'التنبيهات غير مفعّلة على هذا الجهاز'}</b></p>
            {state === 'on' ? <>
              <button type="button" className="btn quiet small" onClick={() => void sendTest()}>أرسل تنبيهًا تجريبيًا</button>
              {test && <p className="note" role="status">{test}</p>}
              <p className="hint">لكل جهاز تفعيله: فعّلها على هاتفك وحاسوبك إن كنت تستخدمهما.</p>
            </> : <>
              <p>بها تعرف أول بأول:</p>
              <ul className="push-gains">{PUSH_GAINS.map(g => <li key={g}>{g}</li>)}</ul>
              {state === 'denied' && (
                <p className="note">عضويتك وحسابك محفوظان، وتصل الإشعارات داخل قُربى العام دائمًا.</p>
              )}
              {state === 'off' ? <EnableButton onDone={s => setState(s)} /> : <PushSteps state={state} />}
            </>}
          </section>
        )}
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
