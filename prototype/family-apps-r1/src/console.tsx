// U05 (manage) and journey F: the family app's console. Activation first (aggregate examples) with the gather-more CTA,
// then announcements (no numeric limit; preview and confirm; the central timing policy), identity (through the
// wizard), modules and notifications (aggregate statistics with small-cell suppression), and settings (address lock,
// versions with confirmed rollback, invite-link revoke, entitlement with an unspecified grace period, suspension).
import { useState } from 'react';
import { AppIcon, Confirm, Sim, ar, brandVars } from './ui';
import { Preview, slugLocked, slugLockReason } from './wizard';
import { banner } from './device';
import { get, go, note, set, start, useStore, OPTIONAL_MODULES, CORE_MODULES, type Entitlement } from './store';
import { enterApp } from './founder';
import { SetupSteps } from './completion';

const TABS = ['نظرة عامة', 'الإعلانات', 'الهوية', 'الأقسام والإشعارات', 'الإعدادات'] as const;
type Tab = (typeof TABS)[number];

const ENT: Record<Entitlement, { label: string; text: string; tone: string }> = {
  trial: { label: 'فترة تجريبية', text: 'يعمل التطبيق بكل مزاياه، ومنها الهوية المستقلة.', tone: 'ok' },
  active: { label: 'مفعّل', text: 'الاشتراك مفعّل.', tone: 'ok' },
  grace: { label: 'فترة سماح', text: 'انتهى الاشتراك، والتطبيق يعمل خلال فترة السماح التي تحددها قُربى مركزيًا. جدّده ليستمر.', tone: 'warn' },
  expired: { label: 'منتهٍ', text: 'توقف التطبيق المستقل وإشعاراته. بيانات العائلة محفوظة، والأعضاء يصلون إليها في قُربى العام.', tone: 'bad' },
  suspended: { label: 'موقوف', text: 'أُوقف التطبيق وإشعاراته. البيانات محفوظة، وقُربى العام متاح للأعضاء بحسب صلاحياتهم.', tone: 'bad' },
};

export function Console() {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('نظرة عامة');
  const c = s.live;
  return (
    <section className="r1 flow console" style={brandVars(c)}>
      <div className="con-head"><AppIcon c={c} size={48} /><div><h1 className="title">{c.name}</h1><small className="hint" dir="ltr">{c.slug}.qorbaa.com</small></div></div>
      <div className="chips con-tabs" role="tablist" aria-label="أقسام لوحة التطبيق">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'نظرة عامة' && <Overview />}
      {tab === 'الإعلانات' && <Announcements />}
      {tab === 'الهوية' && <Identity />}
      {tab === 'الأقسام والإشعارات' && <Modules />}
      {tab === 'الإعدادات' && <Settings />}
      <div className="r1-next"><button type="button" className="btn primary" onClick={enterApp}>ادخل إلى تطبيق عائلتكم</button></div>
    </section>
  );
}

function Overview() {
  const s = useStore();
  const e = ENT[s.entitlement];
  const stats: [number, string][] = [[248, 'في شجرة العائلة'], [86, 'انضموا إلى التطبيق'], [64, 'نشطون هذا الأسبوع'], [73, 'فعّلوا الإشعارات']];
  return (
    <div className="flow">
      {(s.entitlement === 'expired' || s.entitlement === 'suspended') && <div className={`con-card tone-${e.tone}`}><b>{e.label}</b><p>{e.text}</p></div>}
      <div className="con-grid">{stats.map(([v, k]) => <div key={k} className="con-stat"><b>{ar(v)}</b><span>{k}</span></div>)}</div>
      <p className="hint">أعداد إجمالية توضيحية في النموذج. لا أسماء ولا نشاط أفراد.</p>
      <div className="card flow"><b>ساهم في جمع المزيد من أفراد العائلة</b><p className="hint">{ar(162)} من أفراد الشجرة لم ينضموا بعد (مثال).</p>
        <button type="button" className="btn primary" onClick={() => go('invite-kit')}>ادعُ المزيد من الأقارب</button>
        <button type="button" className="btn quiet small" onClick={() => go('invite-list')}>دعوات شخصية لأقارب محددين</button>
        <button type="button" className="btn quiet small" onClick={() => start('C')}>شاهد انضمام قريب</button></div>
      <SetupSteps compact />
    </div>
  );
}

function Announcements() {
  const s = useStore();
  const [t, setT] = useState('');
  const [step, setStep] = useState<'write' | 'preview' | 'done'>('write');
  const send = () => {
    set(x => ({ announcements: [{ at: 'اليوم', text: t }, ...x.announcements] }));
    note('أُرسل إعلان بعد المعاينة والتأكيد؛ الإشعار عام ويصل وفق سياسة التوقيت المركزية');
    setStep('done');
  };
  return (
    <div className="flow">
      {step === 'write' && <>
        <label className="field"><span>إعلان للعائلة</span><textarea className="textarea" rows={3} maxLength={280} value={t} onChange={e => setT(e.target.value)} placeholder="مثال: لقاء العائلة السنوي يوم الجمعة بعد العصر" /></label>
        <button type="button" className="btn primary" disabled={!t.trim()} onClick={() => setStep('preview')}>عاين الإعلان</button>
      </>}
      {step === 'preview' && <>
        <p className="lead">هكذا يصل:</p>
        <div className="m-lock"><div className="dev-banner static"><AppIcon c={s.live} size={32} /><div><b>{s.live.notifName}</b><span>لديك إشعار جديد</span></div></div><small>على شاشة القفل: نص عام دائمًا.</small></div>
        <div className="con-card"><b>داخل التطبيق</b><p>{t}</p></div>
        <p className="hint">يُرسل وفق سياسة التوقيت المركزية في قُربى، فقد يتأخر وصوله عن وقت الإرسال (لا إرسال في أوقات الراحة).</p>
        <button type="button" className="btn primary" onClick={send}>تأكيد الإرسال</button>
        <button type="button" className="btn quiet" onClick={() => setStep('write')}>عدّل النص</button>
      </>}
      {step === 'done' && <>
        <p className="note" role="status">أُرسل الإعلان، ويصل أفراد العائلة وفق سياسة التوقيت.</p>
        <button type="button" className="btn quiet" onClick={() => { setT(''); setStep('write'); }}>إعلان جديد</button>
      </>}
      {s.announcements.length > 0 && <><h2 className="subtitle">الإعلانات المرسلة</h2><ul className="con-list">{s.announcements.map((a, i) => <li key={i}><b>{a.at}:</b> {a.text}</li>)}</ul></>}
    </div>
  );
}

function Identity() {
  const s = useStore();
  return (
    <div className="flow">
      <Preview c={s.live} />
      <p className="hint">الهوية الحالية: {s.live.brand === 'co' ? 'مشتركة مع قُربى (الافتراضي)' : 'هوية العائلة المستقلة'}. صفحات الخصوصية ومشغّل الخدمة ظاهرة في الحالتين.</p>
      <button type="button" className="btn primary" onClick={() => { set(x => ({ draft: { ...x.live } })); go('wizard'); }}>عدّل الهوية</button>
      <p className="hint">التعديل مسودة تعاينها قبل نشرها، وكل نشر نسخة يمكن الرجوع إليها.</p>
    </div>
  );
}

function Modules() {
  const s = useStore();
  const toggle = (k: string, on: boolean) => {
    set(x => { const hidden = on ? x.live.hidden.filter(h => h !== k) : [...x.live.hidden, k]; return { live: { ...x.live, hidden }, draft: { ...x.draft, hidden } }; });
    note(`${on ? 'أُظهر' : 'أُخفي'} قسم «${OPTIONAL_MODULES.find(m => m.key === k)!.label}» من قائمة التطبيق (العرض فقط)`);
  };
  const setPolicy = (p: 'mandatory' | 'optional') => { set(x => ({ live: { ...x.live, policy: p }, draft: { ...x.draft, policy: p } })); note(`سياسة الإشعارات: ${p === 'mandatory' ? 'مطلوبة' : 'اختيارية'} (للمنضمين الجدد)`); };
  return (
    <div className="flow">
      <fieldset className="choice"><legend>أقسام اختيارية</legend>
        {OPTIONAL_MODULES.map(m => <label key={m.key} className="choice-item"><input type="checkbox" checked={!s.live.hidden.includes(m.key)} onChange={e => toggle(m.key, e.target.checked)} />{m.label}</label>)}</fieldset>
      <p className="hint">الإخفاء يخص قائمة التطبيق فقط، ولا يغيّر صلاحيات أحد ولا يحذف بيانات. أساسية دائمًا: {CORE_MODULES.join('، ')}.</p>
      <fieldset className="choice"><legend>تفعيل الإشعارات عند الانضمام</legend>
        <label className="choice-item"><input type="radio" checked={s.live.policy === 'mandatory'} onChange={() => setPolicy('mandatory')} />مطلوب (الافتراضي)</label>
        <label className="choice-item"><input type="radio" checked={s.live.policy === 'optional'} onChange={() => setPolicy('optional')} />اختياري</label></fieldset>
      <div className="con-card"><b>إحصاءات الإشعارات</b>
        <ul className="con-list"><li>مفعّلة: {ar(73)}</li><li>غير مفعّلة: {ar(13)}</li><li>استثناءات تقنية موثّقة: أقل من ٥ (يُخفى العدد الدقيق)</li></ul>
        <small className="hint">أعداد إجمالية فقط: لا أسماء ولا أسباب فردية، وتُخفى الأعداد الصغيرة حفاظًا على الخصوصية.</small><Sim>أرقام توضيحية</Sim></div>
    </div>
  );
}

function Settings() {
  const s = useStore();
  const [ask, setAsk] = useState<null | { kind: 'rollback'; v: number } | { kind: 'revoke' }>(null);
  const cur = s.versions[0]?.v ?? 1;
  const e = ENT[s.entitlement];
  const rollback = (v: number) => {
    const ver = get().versions.find(x => x.v === v)!;
    set(x => { const n = (x.versions[0]?.v ?? 0) + 1; return { live: { ...ver.config, slug: x.live.slug }, draft: { ...ver.config, slug: x.live.slug }, versions: [{ v: n, at: 'الآن', by: 'عبدالرحمن', note: `رجوع إلى النسخة ${v}`, config: { ...ver.config, slug: x.live.slug } }, ...x.versions] }; });
    note(`رجوع إلى النسخة ${v} بعد التأكيد (نُشرت نسخة جديدة مطابقة لها)`); banner('تم الرجوع', `صارت هوية النسخة ${v} هي المنشورة`);
  };
  return (
    <div className="flow">
      <div className="con-card"><b>عنوان التطبيق</b><p dir="ltr">{s.live.slug}.qorbaa.com</p>
        <small className={slugLocked(s) ? 'hint' : 'warn'}>{slugLocked(s) ? `ثابت: ${slugLockReason(s)}` : 'يمكن تغييره ما دام لم يثبّت أحد التطبيق.'}</small>
        {!slugLocked(s) && <button type="button" className="btn quiet small" onClick={() => { set(x => ({ draft: { ...x.live } })); go('wizard'); }}>غيّر العنوان</button>}</div>

      <h2 className="subtitle">النسخ</h2>
      <p className="hint">كل نشر يحفظ نسخة. الرجوع إلى نسخة سابقة ينشرها من جديد، ولا يحذف شيئًا.</p>
      <ul className="con-versions">{s.versions.map(v => (
        <li key={v.v}><AppIcon c={v.config} size={36} /><div><b>النسخة {v.v}{v.v === cur ? ' · المنشورة' : ''}</b><small>{v.note} · {v.at} · {v.by}</small></div>
          {v.v !== cur && <button type="button" className="btn quiet small" onClick={() => setAsk({ kind: 'rollback', v: v.v })}>ارجع إليها</button>}</li>))}</ul>
      {s.versions.length < 2 && <p className="hint">عدّل الهوية وانشرها لتظهر نسخة جديدة هنا.</p>}

      <h2 className="subtitle">رابط دعوة العائلة</h2>
      <p className="hint">إن انتشر الرابط خارج العائلة، أبطله وأنشئ غيره. من انضم من قبل لا يتأثر، والتحقق من كل منضم يبقى كما هو.</p>
      <button type="button" className="btn quiet small" onClick={() => setAsk({ kind: 'revoke' })}>أبطل الرابط الحالي وأنشئ غيره</button>

      <details className="r1-adv"><summary>حالة التطبيق</summary>
      <div className={`con-card tone-${e.tone}`}><b>{e.label}</b><p>{e.text}</p>
        {(s.entitlement === 'expired' || s.entitlement === 'suspended') && <button type="button" className="btn primary small" onClick={() => { set({ entitlement: 'active' }); note('أُعيد تفعيل التطبيق (محاكاة)؛ عادت الإشعارات والهوية كما كانت'); banner('أُعيد التفعيل', 'عاد التطبيق وإشعاراته'); }}>اطلب إعادة التفعيل <Sim /></button>}</div>
      <p className="hint">الدفع والفوترة خارج نطاق هذا الإصدار.</p></details>

      {ask?.kind === 'rollback' && <Confirm title={`الرجوع إلى النسخة ${ask.v}؟`} yes="ارجع إليها" onNo={() => setAsk(null)} onYes={() => { rollback(ask.v); setAsk(null); }}>
        <p className="hint">تُنشر نسخة جديدة مطابقة لها، ويبقى العنوان كما هو. تستطيع العودة مرة أخرى.</p></Confirm>}
      {ask?.kind === 'revoke' && <Confirm title="إبطال رابط دعوة العائلة؟" yes="أبطله" danger onNo={() => setAsk(null)} onYes={() => { note('أُبطل رابط العائلة بعد التأكيد، وأُنشئ رابط جديد'); banner('رابط جديد', 'لم يعد الرابط السابق صالحًا'); setAsk(null); }}>
        <p className="hint">من يفتح الرابط القديم لن يستطيع الانضمام به. المنضمون من قبل لا يتأثرون.</p></Confirm>}
    </div>
  );
}
