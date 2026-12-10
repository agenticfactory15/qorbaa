// The prototype's frame: the device (starting on Qorbaa's public page) and the separate lab panel (not part of the
// product) with the scenario list and the conditions. Each screen id maps to a prototype screen or, for 'real', to
// the real app route in RealApp.
import { useState } from 'react';
import { Device, HomeScreen } from './device';
import { RealApp } from './shell';
import { go, start, reset, set, useStore, type Device as D, type Entitlement, type Journey, type Eligibility, type State } from './store';
import * as F from './founder';
import { Wizard } from './wizard';
import * as M from './member';
import * as R from './relatives';
import * as K from './completion';
import { Console } from './console';
import { Public, SignIn } from './landing';

const SCREENS: Record<string, () => JSX.Element> = {
  public: Public, signin: SignIn,
  family: F.Family, results: F.Results, existing: F.Existing, method: F.Method, account: F.Account, upload: F.Upload, anchor: F.Anchor,
  review: F.Review, draft: F.Draft, 'import-done': F.ImportDone, 'app-choice': F.AppChoice, photo: F.Photo, 'photo-pending': F.PhotoPending, manual: F.Manual,
  wizard: Wizard, 'publish-pending': F.PublishPending, published: F.Published, 'invite-kit': F.InviteKit,
  whatsapp: M.WhatsApp, 'wa-open': M.WaOpen, invite: M.Invite, homescreen: HomeScreen, launch: M.Launch, 'lost-context': M.LostContext,
  push: M.Push, 'push-denied': M.PushDenied, 'push-fail': M.PushFail, verify: M.Verify, grand: M.Grand, challenge: M.ChallengeScreen,
  personal: M.Personal, 'save-account': M.SaveAccount, handoff: M.Handoff, checking: M.Checking, pending: M.Pending, nonlineage: M.NonLineage,
  unmatched: M.Unmatched, 'choose-app': M.ChooseApp, 'inv-expired': M.InviteProblem, 'inv-used': M.InviteProblem, 'inv-notmine': M.InviteProblem,
  welcome: M.Welcome, general: M.General, 'push-revoked': M.PushRevoked, suspended: M.Suspended, offline: M.Offline,
  relatives: R.Relatives, 'rel-menu': R.RelMenu, 'rel-form': R.RelForm, 'rel-review': R.RelReview, 'rel-done': R.RelDone, 'person-card': R.PersonCard, requests: R.Requests,
  bulk: R.Bulk, 'bulk-review': R.BulkReview, 'bulk-done': R.BulkDone,
  completion: K.Completion, 'invite-list': K.InviteList, 'life-review': K.LifeReview, 'personal-data': K.PersonalData, setup: K.Setup,
  console: Console, real: RealApp,
};

export const JOURNEYS: { id: Journey; title: string }[] = [
  { id: 'P', title: 'الصفحة العامة (البداية)' },
  { id: 'A', title: 'مؤسس: تطبيق للعائلة' },
  { id: 'H', title: 'شجرة فقط: استيراد أو إنشاء' },
  { id: 'B', title: 'مشرف عائلة قائمة' },
  { id: 'C', title: 'قريب مدعو' },
  { id: 'D', title: 'عضو سابق في قُربى' },
  { id: 'F', title: 'إدارة التطبيق' },
  { id: 'G', title: 'إضافة الأقارب' },
  { id: 'I', title: 'اكتمال البيانات' },
  { id: 'J', title: 'أنت تجمع عائلتكم' },
];

const opt = <T extends string>(label: string, value: T, options: [T, string][], on: (v: T) => void) => (
  <label className="pp-field"><span>{label}</span><select value={value} onChange={e => on(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
);
const chk = (label: string, k: keyof State, s: State) => (
  <label className="pp-check"><input type="checkbox" checked={Boolean(s[k])} onChange={e => set({ [k]: e.target.checked } as Partial<State>)} /> {label}</label>
);

/** The lab panel: not part of the product. */
function Panel() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  return (
    <aside className={`proto-panel${open ? ' open' : ''}`} dir="rtl" aria-label="لوحة التجربة">
      <button type="button" className="pp-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'إخفاء لوحة التجربة' : 'لوحة التجربة'}</button>
      <div className="pp-body">
        <p className="pp-note">ليست جزءًا من التطبيق. اختر سيناريو أو غيّر الحالات. ما يخص نظام الجوال أو واتساب أو الخادم <span className="proto-sim">محاكاة</span>، والأرقام أمثلة.</p>
        <div className="pp-row"><button type="button" onClick={() => reset()}>ابدأ من جديد</button>{s.journey && <button type="button" onClick={() => start(s.journey!)}>أعد السيناريو</button>}</div>
        <h3>السيناريوهات</h3>
        <div className="pp-row wrap">{JOURNEYS.map(j => <button key={j.id} type="button" aria-pressed={s.journey === j.id} onClick={() => start(j.id)}>{j.id} · {j.title}</button>)}</div>
        <h3>الجهاز والدعوة</h3>
        {opt<D>('الجهاز', s.device, [['android', 'أندرويد (Chrome)'], ['iphone', 'آيفون (iOS 17، سفاري)'], ['iphone_old', 'آيفون قديم (iOS 15)'], ['desktop', 'حاسوب']], v => set({ device: v }))}
        {opt('فتح الرابط من', s.entry, [['whatsapp', 'متصفح واتساب الداخلي'], ['browser', 'المتصفح مباشرة']], v => set({ entry: v }))}
        {opt('نوع الدعوة', s.inviteKind, [['family', 'رابط العائلة (عامة)'], ['personal', 'دعوة شخصية']], v => set({ inviteKind: v }))}
        {opt('حالة الدعوة', s.inviteState, [['open', 'صالحة'], ['expired', 'منتهية'], ['used', 'مستعملة من قبل']], v => set({ inviteState: v }))}
        {opt('مجتمع العائلة', s.community, [['established', 'شجرة متوسطة (٢٤٨)'], ['large', 'شجرة كبيرة (١٢٦٤)'], ['new', 'شجرة صغيرة (لا يُعرض العدد)']], v => set({ community: v }))}
        {chk('ضياع سياق الدعوة بعد التثبيت (آيفون)', 'lostContext', s)}
        <h3>الإشعارات</h3>
        {opt('سياسة العائلة', s.live.policy, [['mandatory', 'مطلوبة (الافتراضي)'], ['optional', 'اختيارية']], v => set(x => ({ live: { ...x.live, policy: v }, draft: { ...x.draft, policy: v } })))}
        {chk('تعطل مؤقت لدى مزود الإشعارات', 'providerFail', s)}
        <h3>التحقق والأهلية</h3>
        {opt<Eligibility>('نتيجة التحقق', s.eligibility, [['eligible', 'من نسب العائلة'], ['pending', 'صلة تحت التأكيد (زوج/أبناء)'], ['nonlineage', 'قريب من غير النسب'], ['unmatched', 'لا تطابق'], ['multi', 'مؤهل لأكثر من تطبيق']], v => set({ eligibility: v }))}
        {chk('أسماء متشابهة (يحتاج اسم الجد)', 'similarNames', s)}
        <h3>التأسيس والاستيراد</h3>
        {opt('نتيجة البحث عن العائلة', s.searchResult, [['none', 'لا توجد'], ['one', 'عائلة واحدة (قبيلة عنزة)'], ['multi', 'عدة عائلات (قبائل وأسماء مختلفة)'], ['error', 'خطأ في الاتصال']], v => set({ searchResult: v }))}
        {opt('دورك في العائلة الموجودة', s.existingRole, [['moderator', 'مشرف'], ['member', 'عضو']], v => set({ existingRole: v }))}
        {opt('ترميز ملف GEDCOM', s.encoding, [['ok', 'UTF-8 سليم'], ['bad', 'Windows-1256']], v => set({ encoding: v }))}
        {opt('نتيجة النشر', s.publishResult, [['ok', 'ينجح'], ['pending', 'قيد المعالجة'], ['error', 'خطأ']], v => set({ publishResult: v }))}
        {opt('تثبيت التطبيق لدى الأعضاء', s.installState, [['none', 'لم يثبّته أحد'], ['installed', 'ثبّته أحدهم'], ['unknown', 'غير معروف']], v => set({ installState: v }))}
        <h3>إضافة الأقارب</h3>
        {opt('نتيجة المطابقة', s.relMatch, [['new', 'لا عائلة ولا شخص مطابق'], ['found', 'شخص مطابق'], ['ambiguous', 'عدة أشخاص محتملين'], ['multiFamily', 'عدة عائلات محتملة'], ['noRecord', 'العائلة موجودة دون سجل للشخص'], ['noFamily', 'العائلة غير موجودة'], ['duplicate', 'مسجل بالصلة نفسها']], v => set({ relMatch: v }))}
        {opt('قرار الحوكمة', s.relGov, [['saved', 'يُحفظ مباشرة'], ['pending', 'يحتاج موافقة'], ['rejected', 'مرفوض']], v => set({ relGov: v }))}
        <h3>الاشتراك والاتصال</h3>
        {opt<Entitlement>('حالة الاشتراك', s.entitlement, [['trial', 'تجريبي'], ['active', 'مفعّل'], ['grace', 'فترة سماح'], ['expired', 'منتهٍ'], ['suspended', 'موقوف']], v => set({ entitlement: v }))}
        {chk('بلا اتصال بالإنترنت', 'offline', s)}
        {s.push === 'bound' && <button type="button" onClick={() => { set({ push: 'revoked' }); go('push-revoked'); }}>اسحب إذن الإشعارات من الإعدادات</button>}
        <h3>ما حدث (محاكاة)</h3>
        <ul className="pp-log">{s.log.map((l, i) => <li key={i}>{l}</li>)}</ul>
      </div>
    </aside>
  );
}

export function Proto() {
  const s = useStore();
  const Screen = SCREENS[s.screen] ?? Public;
  return (
    <div className="proto" dir="rtl">
      <Device>
        <F.Stepper />
        <F.ModeratorOffer />
        {s.offline && s.screen !== 'public' ? <M.Offline /> : <Screen />}
      </Device>
      <Panel />
    </div>
  );
}
