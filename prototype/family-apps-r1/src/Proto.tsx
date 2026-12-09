// The prototype's frame: the journey launcher, the device, and the separate demo control panel (not part of the
// product). Each screen id maps to a prototype screen or, for 'real', to the real app route in RealApp.
import { useState } from 'react';
import { Device, HomeScreen } from './device';
import { RealApp } from './shell';
import { start, reset, set, useStore, type Device as D, type Entitlement, type Journey, type Eligibility } from './store';
import { ImportFile, InviteKit, ModeratorOffer, Offer, Published, Stepper } from './founder';
import { Wizard } from './wizard';
import * as M from './member';
import { Console } from './console';

const SCREENS: Record<string, () => JSX.Element> = {
  offer: Offer, 'import-file': ImportFile, wizard: Wizard, published: Published, 'invite-kit': InviteKit,
  whatsapp: M.WhatsApp, 'wa-open': M.WaOpen, landing: M.Landing, homescreen: HomeScreen, launch: M.Launch, 'lost-context': M.LostContext,
  push: M.Push, 'push-denied': M.PushDenied, 'push-fail': M.PushFail, barrier: M.Barrier, handoff: M.Handoff, eligibility: M.Eligibility,
  'not-eligible': M.NotEligible, fallback: M.Fallback, 'choose-app': M.ChooseApp, welcome: M.Welcome, suspended: M.Suspended, offline: M.Offline,
  'switch-app': M.SwitchApp, console: Console, real: RealApp,
};

export const JOURNEYS: { id: Journey; title: string; who: string; text: string }[] = [
  { id: 'A', title: 'مؤسس عائلة جديدة', who: 'عبدالرحمن', text: 'أنشئ شجرتك ← خصص تطبيقك ← ادعُ عائلتك' },
  { id: 'B', title: 'مشرف عائلة قائمة', who: 'عبدالرحمن', text: 'فعّل تطبيق العائلة دون إعادة الشجرة أو الأعضاء' },
  { id: 'C', title: 'عضو جديد مدعو', who: 'فيصل', text: 'من رسالة واتساب إلى التثبيت والإشعارات والانضمام' },
  { id: 'D', title: 'عضو في قربى من قبل', who: 'تركي', text: 'ثبّت تطبيق عائلتك بحسابك الحالي وبياناتك كما هي' },
  { id: 'F', title: 'إدارة التطبيق بعد النشر', who: 'عبدالرحمن', text: 'الهوية، النسخ، العنوان، الوحدات، الدعوات، الإحصاءات، الإعلانات، الاشتراك' },
];

function Launcher() {
  return (
    <div className="launcher" dir="rtl">
      <h1>تطبيقات العائلات المستقلة · نموذج تفاعلي (R1)</h1>
      <p className="hint">اختر رحلة لتبدأها من أولها. لوحة التجربة تغيّر الجهاز والحالات، ويمكنك إعادة أي رحلة في أي وقت. كل ما يخص نظام الجوال أو واتساب أو الخادم <span className="proto-sim">محاكاة</span>.</p>
      <ul className="journeys">{JOURNEYS.map(j => (
        <li key={j.id}><button type="button" onClick={() => start(j.id)}><b>{j.title}</b><span>{j.text}</span><small>الشخصية: {j.who}</small></button></li>
      ))}</ul>
    </div>
  );
}

const opt = <T extends string>(label: string, value: T, options: [T, string][], on: (v: T) => void) => (
  <label className="pp-field"><span>{label}</span><select value={value} onChange={e => on(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
);

/** The demo control panel: not part of the product. */
function Panel() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  return (
    <aside className={`proto-panel${open ? ' open' : ''}`} dir="rtl" aria-label="لوحة التجربة">
      <button type="button" className="pp-toggle" onClick={() => setOpen(!open)}>{open ? 'إخفاء لوحة التجربة' : 'لوحة التجربة'}</button>
      <div className="pp-body">
        <p className="pp-note">ليست جزءًا من التطبيق. تغيّر الجهاز والحالات لتجربة كل مسار.</p>
        <div className="pp-row"><button type="button" onClick={() => reset()}>كل الرحلات</button>{s.journey && <button type="button" onClick={() => start(s.journey!)}>أعد الرحلة {s.journey}</button>}</div>
        <h3>الرحلات</h3>
        <div className="pp-row wrap">{JOURNEYS.map(j => <button key={j.id} type="button" aria-pressed={s.journey === j.id} onClick={() => start(j.id)}>{j.id} · {j.title}</button>)}</div>
        <h3>الجهاز والدخول</h3>
        {opt<D>('الجهاز', s.device, [['android', 'أندرويد (Chrome)'], ['iphone', 'آيفون (iOS 17، سفاري)'], ['iphone_old', 'آيفون قديم (iOS 15)'], ['desktop', 'حاسوب']], v => set({ device: v }))}
        {opt('فتح الرابط من', s.entry, [['whatsapp', 'متصفح واتساب الداخلي'], ['browser', 'المتصفح مباشرة']], v => set({ entry: v as 'whatsapp' | 'browser' }))}
        {opt('نوع الدعوة', s.inviteKind, [['family', 'رابط العائلة'], ['personal', 'دعوة شخصية']], v => set({ inviteKind: v as 'family' | 'personal' }))}
        {opt('حالة الدعوة', s.inviteState, [['open', 'صالحة'], ['expired', 'منتهية'], ['used', 'مستخدمة من قبل']], v => set({ inviteState: v as 'open' }))}
        <h3>الإشعارات</h3>
        {opt('سياسة العائلة', s.live.policy, [['mandatory', 'إلزامية (الافتراضي)'], ['optional', 'اختيارية']], v => set(x => ({ live: { ...x.live, policy: v as 'mandatory' }, draft: { ...x.draft, policy: v as 'mandatory' } })))}
        <label className="pp-check"><input type="checkbox" checked={s.providerFail} onChange={e => set({ providerFail: e.target.checked })} /> تعطل مؤقت لدى مزود الإشعارات</label>
        <label className="pp-check"><input type="checkbox" checked={s.lostContext} onChange={e => set({ lostContext: e.target.checked })} /> ضياع سياق الدعوة بعد التثبيت (آيفون)</label>
        {s.push === 'bound' && <button type="button" onClick={() => set({ push: 'revoked' })}>اسحب إذن الإشعارات من الإعدادات</button>}
        <h3>الأهلية والاشتراك</h3>
        {opt<Eligibility>('نتيجة الأهلية', s.eligibility, [['eligible', 'مؤهل لتطبيق العائلة'], ['secondary', 'من عائلة أخرى (أمه أو زوجته من الوادي)'], ['unverified', 'لم تثبت الأهلية'], ['multi', 'مؤهل لأكثر من تطبيق']], v => set({ eligibility: v }))}
        {opt<Entitlement>('حالة الاشتراك', s.entitlement, [['trial', 'تجريبي'], ['active', 'مفعّل'], ['grace', 'مهلة'], ['expired', 'منتهٍ'], ['suspended', 'معلّق']], v => set({ entitlement: v }))}
        <label className="pp-check"><input type="checkbox" checked={s.offline} onChange={e => set({ offline: e.target.checked })} /> بلا اتصال بالإنترنت</label>
        <h3>ما حدث (محاكاة)</h3>
        <ul className="pp-log">{s.log.map((l, i) => <li key={i}>{l}</li>)}</ul>
      </div>
    </aside>
  );
}

export function Proto() {
  const s = useStore();
  const Screen = SCREENS[s.screen];
  return (
    <div className="proto" dir="rtl">
      {s.screen === 'launcher' || !Screen ? <Launcher /> : (
        <Device>
          {(s.journey === 'A') && <Stepper />}
          <ModeratorOffer />
          {s.offline && s.screen === 'real' ? <M.Offline /> : <Screen />}
        </Device>
      )}
      <Panel />
    </div>
  );
}
