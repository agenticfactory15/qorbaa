import { useState } from 'react';
import { useHostBranding } from '../family-apps/branding';
import { pushWasEnabled, syncPush } from '../notifications/push';
import { Brand, HelpSheet, MTitle, SettingsSteps } from './parts';

// #265 P1, prototype `push-revoked`: notifications were turned on, then refused later in the phone's settings. The
// membership is kept; the app says so once per session, how to turn them back on, and never blocks the member.
const DISMISSED = 'qurba.push.revoked.later';

/** Whether to show it now: a family app, notifications enabled before on this device, now denied, not put off this session. */
export function pushRevokedNow(): boolean {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'denied') return false;
    if (sessionStorage.getItem(DISMISSED)) return false;
  } catch { return false; }
  return pushWasEnabled();
}

export function PushRevoked({ onClose }: { onClose: () => void }) {
  const { app } = useHostBranding();
  const [help, setHelp] = useState(false);
  const [still, setStill] = useState(false);
  const later = () => { try { sessionStorage.setItem(DISMISSED, '1'); } catch { /* this page only */ } onClose(); };
  return (
    <section className="flow m-center m-revoked">
      <Brand app={app} />
      <MTitle>توقفت إشعارات العائلة على هذا الجوال</MTitle>
      <p className="lead">أُوقف الإذن من إعدادات الجوال. عضويتك وبياناتك كما هي، لكن لن تصلك أخبار العائلة ومناسباتها حتى تعيد تفعيلها.</p>
      {app?.mandatoryPush && <p className="note">اختارت عائلتك أن تكون الإشعارات جزءًا من الانضمام إلى تطبيقها.</p>}
      <div className="m-actions">
        <button type="button" className="btn primary" onClick={() => setHelp(true)}>كيف أعيد تفعيلها؟</button>
        {/* Owner report 2026-12-17 (D-302): the tap asks the browser again; it answers at once while still blocked. */}
        <button type="button" className="btn quiet" onClick={async () => {
          if (typeof Notification === 'undefined') { setStill(true); return; }
          const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission().catch(() => Notification.permission);
          if (perm === 'granted') { void syncPush(app?.id); onClose(); }
          else setStill(true);
        }}>فعّلتها</button>
        <button type="button" className="btn quiet small m-later" onClick={later}>لاحقًا</button>
      </div>
      {still && <p className="alert" role="alert">ما زالت الإشعارات موقوفة في إعدادات جوالك.</p>}
      {help && <HelpSheet title="فعّل الإشعارات من إعدادات جوالك" onClose={() => setHelp(false)}><SettingsSteps /></HelpSheet>}
    </section>
  );
}
