import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../frame/Icon';
import { isStoreBuild } from '../platform/buildTarget';
import { hasAndroidPushBridge } from '../platform/androidPush';
import { androidPushSignal } from '../platform/androidPushSession';
import { askPush, enablePush, isAndroid, isIos, markAsked, mayAsk, pushState, takePending, type PushState } from './push';

// D-131: the places that invite a member to turn on notifications. Each one says what he gains, in the words of the
// moment (a reply to his post, a relative who joined, a challenge answered), and each one can be put off.

/** What he gains, said once and the same everywhere. */
export const PUSH_GAINS = [
  'حين يعلّق قريب على ما نشرت، أو يرد على رسالتك',
  'حين ينضم قريب دعوته، أو يحتاج تأكيدك',
  'خبر مرض أو عزاء أو مناسبة في عائلتك، أول بأول',
  'حين يتحداك قريب، أو يحتاج قريب مساعدة',
];

/** How to get there from where the device stands; null when one tap is enough. */
export function PushSteps({ state }: { state: PushState }) {
  if (state === 'ios_install') return (
    <ol className="push-steps">
      <li>افتح قُربى في Safari.</li>
      <li>اضغط زر المشاركة <span aria-hidden="true">⬆︎</span> في أسفل الشاشة.</li>
      <li>اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة».</li>
      <li>افتح قُربى من أيقونته الجديدة، ثم فعّل التنبيهات من هنا.</li>
    </ol>
  );
  if (state === 'in_app') return <p className="hint">أنت داخل واتساب أو تطبيق آخر. افتح الرابط في المتصفح (من القائمة ⋮ أو زر المشاركة: «افتح في المتصفح»)، ثم فعّل التنبيهات.</p>;
  if (state === 'denied') return (
    <ol className="push-steps">
      {isStoreBuild ? <><li>افتح «الإعدادات»، ثم «التطبيقات»، واختر «قُربى».</li><li>فعّل «الإشعارات»، ثم عد إلى قُربى.</li></>
        : isIos() ? <><li>افتح «الإعدادات» في الآيفون، ثم «الإشعارات».</li><li>اختر «قُربى» وفعّل «السماح بالإشعارات».</li></>
        : isAndroid() ? <><li>اضغط القفل 🔒 أو ⓘ بجانب العنوان في أعلى المتصفح، أو افتح «الإعدادات» ثم «التطبيقات» ثم «قُربى» إن كان مثبّتًا.</li><li>اختر «الإشعارات» أو «الأذونات» واجعلها «السماح».</li></>
        : <><li>اضغط القفل 🔒 بجانب عنوان الموقع في أعلى المتصفح.</li><li>اجعل «الإشعارات» «السماح».</li></>}
      <li>عد إلى هذه الصفحة وحدّثها.</li>
    </ol>
  );
  if (state === 'unsupported') return <p className="hint">هذا المتصفح لا يدعم التنبيهات. جرّب Chrome أو Safari الحديث.</p>;
  return null;
}

/** The one button, with its result said aloud. */
export function EnableButton({ onDone, small }: { onDone?: (s: PushState) => void; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return <>
    <button type="button" className={`btn primary${small ? ' small' : ''}`} disabled={busy} onClick={async () => {
      setBusy(true); setMsg(null);
      const r = await enablePush();
      setBusy(false);
      setMsg(r === 'on' ? 'فُعّلت التنبيهات على هذا الجهاز.' : r === 'denied' ? 'لم يُسمح بالتنبيهات. يمكنك السماح بها من إعدادات الجهاز.' : 'تعذّر التفعيل. حاول مرة أخرى.');
      onDone?.(r === 'on' ? 'on' : r === 'denied' ? 'denied' : 'off');
    }}>{busy ? 'لحظة…' : 'فعّل التنبيهات'}</button>
    {msg && <p className="note" role="status">{msg}</p>}
  </>;
}

const ANDROID_FIRST_OFFER = 'qurba.push.android-first-open.v1';
let firstOfferShownInPage = false;

function firstOfferShown(): boolean {
  try { return firstOfferShownInPage || localStorage.getItem(ANDROID_FIRST_OFFER) === '1'; }
  catch { return firstOfferShownInPage; }
}

/** On the first eligible Android member screen, offer notifications without opening OS permission until the member taps. */
export function FirstAndroidPushOffer({ onPendingChange }: { onPendingChange: (pending: boolean) => void }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!hasAndroidPushBridge() || firstOfferShown() || !mayAsk()) { onPendingChange(false); return; }
    let live = true;
    const signal = androidPushSignal();
    const onAbort = () => { setVisible(false); onPendingChange(false); };
    signal.addEventListener('abort', onAbort, { once: true });
    void pushState().then(s => {
      if (!live || signal.aborted) return;
      if (s !== 'off' || firstOfferShown() || !mayAsk()) { onPendingChange(false); return; }
      firstOfferShownInPage = true;
      try { localStorage.setItem(ANDROID_FIRST_OFFER, '1'); } catch { /* this WebView page */ }
      markAsked('shown');
      setVisible(true);
    }, () => { if (live && !signal.aborted) onPendingChange(false); });
    return () => { live = false; signal.removeEventListener('abort', onAbort); };
  }, [onPendingChange]);

  if (!visible) return null;
  const finish = () => { setVisible(false); onPendingChange(false); };
  return (
    <aside className="note push-card" aria-labelledby="android-first-push-title">
      <p id="android-first-push-title"><b>ابقَ على تواصل مع قرابتك</b></p>
      <p>فعّل التنبيهات عشان توصلك أخبار العائلة والمناسبات والردود الجديدة.</p>
      <EnableButton small onDone={state => { if (state === 'on') { markAsked('on'); finish(); } if (state === 'denied') finish(); }} />
      <button type="button" className="btn quiet small" onClick={() => { markAsked('later'); finish(); }}>لاحقًا</button>
    </aside>
  );
}

const askable = (s: PushState) => s === 'off' || s === 'ios_install';

/**
 * Mounted once in the app frame. A screen calls askPush(reason) after an action worth hearing back about; the sheet
 * then shows that reason, if this device can be helped and the member has not put it off (push.ts, mayAsk).
 */
export function PushAskSheet() {
  const [reason, setReason] = useState<string | null>(null);
  const [state, setState] = useState<PushState>('loading');
  useEffect(() => {
    const show = (why: string) => {
      if (!mayAsk()) return;
      void pushState().then(s => { if (!askable(s) || !mayAsk()) return; markAsked('shown'); setState(s); setReason(why); });
    };
    const on = (e: Event) => { takePending(); show((e as CustomEvent<string>).detail); };
    const left = takePending(); if (left) show(left);
    window.addEventListener('qurba:ask-push', on);
    return () => window.removeEventListener('qurba:ask-push', on);
  }, []);
  if (!reason) return null;
  const later = () => { markAsked('later'); setReason(null); };
  return createPortal(
    <div className="app-layer">
      <div className="scrim" onClick={later} aria-hidden="true" />
      <div className="sheet push-ask" role="dialog" aria-modal="true" aria-labelledby="push-ask-h" onKeyDown={e => e.key === 'Escape' && later()}>
        <div className="sheet-head"><h2 id="push-ask-h" className="subtitle sheet-title">{reason}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={later}><Icon name="close" /></button></div>
        <div className="res flow">
          <p>فعّل التنبيهات على جهازك لتعرف ذلك حين يحدث، دون أن تفتح قُربى لتبحث.</p>
          <ul className="push-gains">{PUSH_GAINS.map(g => <li key={g}>{g}</li>)}</ul>
          <p className="hint">يقول التنبيه «لديك إشعار جديد» فقط، دون أسماء أو تفاصيل، ويصل حين يحدث الجديد. تختار أنواعه من «التنبيهات».</p>
          {state === 'off' ? <EnableButton onDone={s => { if (s === 'on') setTimeout(() => setReason(null), 1200); }} /> : <PushSteps state={state} />}
          <button type="button" className="btn quiet" onClick={later}>لاحقًا</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A short card for the inbox and other pages: shown while this device can still be helped. */
export function PushCard({ lead }: { lead: string }) {
  const [state, setState] = useState<PushState>('loading');
  useEffect(() => {
    void pushState().then(setState);
    const on = () => void pushState().then(setState);
    window.addEventListener('qurba:push', on);
    return () => window.removeEventListener('qurba:push', on);
  }, []);
  if (!['off', 'ios_install', 'denied', 'in_app'].includes(state)) return null;
  return (
    <aside className="note push-card" aria-labelledby="push-card-h">
      <p id="push-card-h"><b>{lead}</b></p>
      {state === 'off' ? <EnableButton small /> : <><PushSteps state={state} /><a className="btn quiet small" href="/notifications">التفاصيل</a></>}
    </aside>
  );
}

export { askPush };
