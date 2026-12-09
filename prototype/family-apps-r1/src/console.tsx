// Journey F: the family app's admin console after publishing (handover §2 F, R2.4–R2.7, SA2, SA6, SA7).
// Identity edits go through the shared wizard (draft → preview → publish a new version); everything else is here.
import { useState } from 'react';
import { AppIcon, Sim, brandVars } from './ui';
import { Preview } from './wizard';
import { banner } from './device';
import { get, go, note, set, start, useStore, OPTIONAL_MODULES, CORE_MODULES, type Entitlement } from './store';

const TABS = ['الحالة', 'الهوية', 'النسخ', 'العنوان', 'الأقسام', 'الدعوات', 'الإحصاءات', 'الإعلانات', 'الإشعارات'] as const;
type Tab = (typeof TABS)[number];

const ENT: Record<Entitlement, { label: string; text: string; tone: string }> = {
  trial: { label: 'فترة تجريبية', text: 'يعمل التطبيق بكل مزاياه. تنتهي التجربة بعد ٢١ يومًا.', tone: 'ok' },
  active: { label: 'مفعّل', text: 'الاشتراك مفعّل ويتجدد في ١ رجب ١٤٤٨.', tone: 'ok' },
  grace: { label: 'مهلة', text: 'انتهى الاشتراك، والتطبيق يعمل خلال مهلة ٧ أيام. جدّده ليستمر.', tone: 'warn' },
  expired: { label: 'منتهٍ', text: 'توقف التطبيق المستقل. يصل الأعضاء إلى بيانات العائلة في قُربى، ولا يُحذف شيء.', tone: 'bad' },
  suspended: { label: 'معلّق', text: 'علّقت إدارة قُربى التطبيق. البيانات محفوظة، وتواصل مع الدعم لمعرفة السبب.', tone: 'bad' },
};

export function Console() {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('الحالة');
  const c = s.live;
  return (
    <section className="r1 flow console" style={brandVars(c)}>
      <div className="con-head"><AppIcon c={c} size={48} /><div><h1 className="title">{c.name}</h1><small className="hint" dir="ltr">{c.slug}.qorbaa.com</small></div></div>
      <div className="chips con-tabs" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'الحالة' && <Status />}
      {tab === 'الهوية' && <Identity />}
      {tab === 'النسخ' && <Versions />}
      {tab === 'العنوان' && <Address />}
      {tab === 'الأقسام' && <Modules />}
      {tab === 'الدعوات' && <Invites />}
      {tab === 'الإحصاءات' && <Analytics />}
      {tab === 'الإعلانات' && <Announcements />}
      {tab === 'الإشعارات' && <PushPolicy />}
      <div className="r1-next"><button type="button" className="btn quiet" onClick={() => { set({ host: 'family', chrome: 'standalone' }); go('real:/tree'); }}>افتح التطبيق كما يراه الأعضاء</button></div>
    </section>
  );
}

function Status() {
  const s = useStore();
  const e = ENT[s.entitlement];
  return (
    <div className="flow">
      <div className={`con-card tone-${e.tone}`}><b>الاشتراك: {e.label}</b><p>{e.text}</p><Sim>حالة الاشتراك من لوحة التجربة</Sim></div>
      {(s.entitlement === 'grace' || s.entitlement === 'expired') && <p className="hint">الدفع والفوترة خارج نطاق هذا الإصدار؛ يتواصل المشرف مع قُربى للتجديد.</p>}
      <div className="con-card"><b>النسخة المنشورة</b><p>النسخة {s.versions[0]?.v ?? 1} · {s.versions[0]?.note ?? 'النشر الأول'}</p></div>
      <div className="con-card"><b>جاهزية التطبيق</b><ul className="con-list"><li>✓ الأيقونة والاسم والألوان</li><li>✓ العنوان {s.live.slug}.qorbaa.com</li><li>✓ رابط دعوة العائلة</li><li>{s.live.policy === 'mandatory' ? '✓ الإشعارات مطلوبة عند الانضمام' : '• الإشعارات اختيارية'}</li></ul></div>
    </div>
  );
}

function Identity() {
  const s = useStore();
  return (
    <div className="flow">
      <Preview c={s.live} />
      <button type="button" className="btn primary" onClick={() => { set(x => ({ draft: { ...x.live } })); go('wizard'); }}>عدّل الهوية</button>
      <p className="hint">التعديل مسودة تعاينها وتجربها قبل نشرها، وكل نشر نسخة يمكن الرجوع إليها.</p>
    </div>
  );
}

function Versions() {
  const s = useStore();
  const cur = s.versions[0]?.v ?? 1;
  const rollback = (v: number) => {
    const ver = get().versions.find(x => x.v === v)!;
    set(x => { const n = (x.versions[0]?.v ?? 0) + 1; return { live: { ...ver.config }, draft: { ...ver.config }, versions: [{ v: n, at: 'الآن', by: 'عبدالرحمن', note: `رجوع إلى النسخة ${v}`, config: { ...ver.config } }, ...x.versions] }; });
    note(`رجوع إلى النسخة ${v} (نُشرت نسخة جديدة مطابقة لها)`); banner('تم الرجوع', `صارت هوية النسخة ${v} هي المنشورة`);
  };
  return (
    <div className="flow">
      <ul className="con-versions">{s.versions.map(v => (
        <li key={v.v}><AppIcon c={v.config} size={36} /><div><b>النسخة {v.v}{v.v === cur ? ' · المنشورة' : ''}</b><small>{v.note} · {v.at} · {v.by}</small></div>
          {v.v !== cur && <button type="button" className="btn quiet small" onClick={() => rollback(v.v)}>ارجع إليها</button>}</li>))}</ul>
      {s.versions.length < 2 && <p className="hint">عدّل الهوية وانشرها لتظهر نسخة جديدة هنا، ثم جرّب الرجوع.</p>}
    </div>
  );
}

function Address() {
  const s = useStore();
  const [old] = useState(() => s.versions.map(v => v.config.slug).filter((x, i, a) => a.indexOf(x) === i && x !== s.live.slug));
  return (
    <div className="flow">
      <div className="con-card"><b>العنوان الحالي</b><p dir="ltr">{s.live.slug}.qorbaa.com</p></div>
      {old.length > 0 && <div className="con-card"><b>عناوين سابقة محجوزة</b>{old.map(o => <p key={o} dir="ltr">{o}.qorbaa.com → {s.live.slug}.qorbaa.com</p>)}<small className="hint">تحوّل تلقائيًا، ولا يأخذها أحد غيركم.</small></div>}
      <button type="button" className="btn quiet" onClick={() => { set(x => ({ draft: { ...x.live } })); go('wizard'); }}>غيّر العنوان</button>
      <p className="hint">النطاق الخاص (مثل alwadi.com) خارج نطاق هذا الإصدار.</p>
    </div>
  );
}

function Modules() {
  const s = useStore();
  const toggle = (k: string, on: boolean) => {
    set(x => { const hidden = on ? x.live.hidden.filter(h => h !== k) : [...x.live.hidden, k]; return { live: { ...x.live, hidden }, draft: { ...x.draft, hidden } }; });
    note(`${on ? 'أُظهر' : 'أُخفي'} قسم «${OPTIONAL_MODULES.find(m => m.key === k)!.label}» من قائمة التطبيق (العرض فقط)`);
  };
  return (
    <div className="flow">
      <fieldset className="choice"><legend>أقسام اختيارية</legend>
        {OPTIONAL_MODULES.map(m => <label key={m.key} className="choice-item"><input type="checkbox" checked={!s.live.hidden.includes(m.key)} onChange={e => toggle(m.key, e.target.checked)} />{m.label}</label>)}</fieldset>
      <p className="hint">الإخفاء يخص قائمة التطبيق فقط، ولا يغيّر صلاحيات أحد ولا يحذف بيانات. أساسية دائمًا: {CORE_MODULES.join('، ')}.</p>
    </div>
  );
}

function Invites() {
  return (
    <div className="flow">
      <button type="button" className="btn primary" onClick={() => go('invite-kit')}>أدوات الدعوة (واتساب، نسخ، QR)</button>
      <button type="button" className="btn quiet" onClick={() => go('real:/invite')}>دعوات شخصية للأقارب</button>
      <div className="con-card"><b>حالة الدعوات</b><ul className="con-list"><li>رابط العائلة: صالح</li><li>دعوات شخصية: ٤ مرسلة · ٢ قُبلت · ١ منتهية</li></ul><Sim>أرقام تجريبية</Sim></div>
      <button type="button" className="btn quiet small" onClick={() => { note('أُعيد إنشاء رابط العائلة؛ الرابط السابق لم يعد صالحًا'); banner('رابط جديد', 'أُبطل الرابط السابق'); }}>أبطل رابط العائلة وأنشئ غيره</button>
      <button type="button" className="btn quiet small" onClick={() => start('C')}>شاهد انضمام قريب</button>
    </div>
  );
}

function Analytics() {
  const rows: [string, string][] = [['ثبّتوا التطبيق', '٣٨'], ['أكملوا الانضمام', '٣١'], ['الإشعارات مفعّلة', '٢٩'], ['استثناءات الإشعارات', '٢'], ['نشطون هذا الأسبوع', '٢٤']];
  return (
    <div className="flow">
      <div className="con-grid">{rows.map(([k, v]) => <div key={k} className="con-stat"><b>{v}</b><span>{k}</span></div>)}</div>
      <p className="hint">أعداد إجمالية فقط، لا تُعرض أسماء ولا نشاط أفراد. تُخفى الأعداد الأقل من ٥.</p>
      <Sim>أرقام تجريبية</Sim>
    </div>
  );
}

function Announcements() {
  const s = useStore();
  const [t, setT] = useState('');
  const today = s.announcements.some(a => a.at === 'اليوم');
  const send = () => { set(x => ({ announcements: [{ at: 'اليوم', text: t }, ...x.announcements] })); note('أُرسل إعلان: الإشعار عام «لديك إشعار جديد»، والنص داخل التطبيق'); banner(s.live.notifName, 'لديك إشعار جديد'); setT(''); };
  return (
    <div className="flow">
      <label className="field"><span>إعلان للعائلة</span><textarea className="textarea" rows={3} maxLength={280} value={t} onChange={e => setT(e.target.value)} placeholder="مثال: لقاء العائلة السنوي يوم الجمعة بعد العصر" /></label>
      <button type="button" className="btn primary" disabled={!t.trim() || today} onClick={send}>أرسل</button>
      {today && <p className="note">أرسلت إعلان اليوم. إعلان واحد في اليوم كي لا تُزعج العائلة.</p>}
      <p className="hint">يصل الأعضاء إشعار عام «لديك إشعار جديد» باسم «{s.live.notifName}»، ويقرؤون النص داخل التطبيق.</p>
      {s.announcements.length > 0 && <ul className="con-list">{s.announcements.map((a, i) => <li key={i}><b>{a.at}:</b> {a.text}</li>)}</ul>}
    </div>
  );
}

function PushPolicy() {
  const s = useStore();
  const setPolicy = (p: 'mandatory' | 'optional') => { set(x => ({ live: { ...x.live, policy: p }, draft: { ...x.draft, policy: p } })); note(`صارت سياسة الإشعارات: ${p === 'mandatory' ? 'مطلوبة' : 'اختيارية'} (للمنضمين الجدد)`); };
  const ex = [['أحد الأعضاء', 'جهاز لا يدعم الإشعارات (iOS 15)', 'تلقائي'], ['أحد الأعضاء', 'جهاز تديره جهة عمله', 'بتأكيده']];
  return (
    <div className="flow">
      <fieldset className="choice"><legend>تفعيل الإشعارات عند الانضمام</legend>
        <label className="choice-item"><input type="radio" checked={s.live.policy === 'mandatory'} onChange={() => setPolicy('mandatory')} />مطلوب (الافتراضي)</label>
        <label className="choice-item"><input type="radio" checked={s.live.policy === 'optional'} onChange={() => setPolicy('optional')} />اختياري</label></fieldset>
      <div className="con-card"><b>الاستثناءات المسجلة</b><ul className="con-list">{ex.map(([w, r, h], i) => <li key={i}>{w}: {r} <small className="muted">({h})</small></li>)}</ul>
        <small className="hint">لا تظهر أسماء الأعضاء للمشرف هنا؛ الأعداد والأسباب فقط.</small></div>
    </div>
  );
}
