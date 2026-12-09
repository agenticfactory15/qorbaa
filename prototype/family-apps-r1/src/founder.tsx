// Journey A (founder): the offer, the three-step bar over the reused #154 screens, the simulated file step, the
// published result and the invite kit (step 3). Steps 1's screens are the real JoinFlow, ImportScreen and tree.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { AppIcon, Sim, brandVars } from './ui';
import { get, go, note, start, set, useStore } from './store';

const STEPS = ['أنشئ شجرتك', 'خصص تطبيقك', 'ادعُ عائلتك'];
export function Stepper() {
  const s = useStore();
  const at = s.screen === 'offer' ? 0 : s.screen === 'wizard' ? 2 : s.screen === 'published' || s.screen === 'invite-kit' ? 3 : 1;
  if (s.screen === 'offer' || s.previewing) return null;
  return (
    <>
      <ol className="r1-steps" aria-label={`الخطوة ${at} من ٣`}>{STEPS.map((l, i) => (
        <li key={l} className={i + 1 < at ? 'done' : undefined} aria-current={i + 1 === at ? 'step' : undefined}><b>{'١٢٣'[i]}</b>{l}</li>
      ))}</ol>
      {at === 1 && s.signedIn && <div className="r1-next"><button type="button" className="btn primary" onClick={() => go('wizard')}>التالي: خصص تطبيقك</button>
        <button type="button" className="btn quiet small" onClick={() => { note('اختار المؤسس الاستمرار في قربى العام دون تطبيق مستقل'); go('real:/tree'); }}>لاحقًا، أكمل في قُربى</button></div>}
    </>
  );
}

export function Offer() {
  const s = useStore();
  const sample = [{ ...s.live }, { ...s.live, short: 'الراشد', primary: '#25406B', secondary: '#C9A227', symbol: 1 }, { ...s.live, short: 'السالم', primary: '#7A2E3A', secondary: '#C49A4A', symbol: 5 }];
  return (
    <section className="r1 flow">
      <div className="r1-hero">
        <div className="r1-icons">{sample.map((c, i) => <div key={i} className="r1-icon"><AppIcon c={c} size={64} /><small>{c.short}</small></div>)}</div>
        <h1 className="title">تطبيق باسم عائلتك على جوالات أهلك</h1>
        <p className="lead">شجرتكم وأخباركم ومناسباتكم في تطبيق يحمل اسم عائلتكم وشعارها، ويصل إشعاره لكل قريب.</p>
      </div>
      <ol className="r1-three">
        <li><b>١</b><div><strong>أنشئ شجرتك</strong><span>ابحث عن عائلتك أولًا، ثم أضف أفرادها بملف أو يدويًا.</span></div></li>
        <li><b>٢</b><div><strong>خصص تطبيقك</strong><span>الاسم والشعار والألوان جاهزة تلقائيًا، وتغيّرها متى شئت.</span></div></li>
        <li><b>٣</b><div><strong>ادعُ عائلتك</strong><span>رابط واحد ورمز QR يصلان بكل قريب إلى مكانه في الشجرة.</span></div></li>
      </ol>
      <button type="button" className="btn primary" onClick={() => go('real:/join')}>ابدأ: ابحث عن عائلتك</button>
      <button type="button" className="btn quiet" onClick={() => { note('اختار الاستمرار في قربى العام'); go('real:/join'); }}>أريد قُربى فقط، دون تطبيق مستقل</button>
      <p className="hint">التطبيق امتداد لقُربى: الحساب واحد، والبيانات واحدة، ولا يُنشأ شيء مرتين.</p>
    </section>
  );
}

/** Journey B: an existing moderator meets the offer inside his family's settings; the tree and members are already there,
 *  so he goes straight to customizing (the same wizard, preview and publish as journey A). */
export function ModeratorOffer() {
  const s = useStore();
  if (s.journey !== 'B' || s.published || s.screen !== 'real' || s.previewing) return null;
  return (
    <div className="r1 r1-offer" role="region" aria-label="تطبيق العائلة">
      <AppIcon c={s.draft} size={48} />
      <div><b>جديد: تطبيق باسم عائلة {s.draft.short}</b><span>شجرتكم وأعضاؤكم جاهزون. خصص التطبيق وانشره، ولا يُعاد شيء.</span></div>
      <button type="button" className="btn primary small" onClick={() => { note('بدأ المشرف تفعيل تطبيق العائلة من إعدادات العائلة'); go('wizard'); }}>فعّل تطبيق العائلة</button>
    </div>
  );
}

/** «ملف Excel» / «ملف GEDCOM»: the file chooser is the device's; the reading is the server's (simulated). */
export function ImportFile() {
  const [busy, setBusy] = useState<string | null>(null);
  const pick = (f: string) => { setBusy(f); note(`رُفع الملف «${f}» وقُرئ (محاكاة)`); setTimeout(() => go('real:/import/imp'), 900); };
  return (
    <section className="r1 flow">
      <h1 className="title">استورد ملف العائلة</h1>
      <p className="hint">اختيار الملف من جوالك <Sim>منتقي الملفات</Sim></p>
      {busy ? <p className="note" role="status">نقرأ «{busy}»… لحظة</p> : <>
        <button type="button" className="fam-opt" onClick={() => pick('الوادي.ged')}><b>الوادي.ged</b><span>ملف GEDCOM · ١٤٨ شخصًا</span></button>
        <button type="button" className="fam-opt" onClick={() => pick('شجرة الوادي.xlsx')}><b>شجرة الوادي.xlsx</b><span>جدول Excel</span></button>
      </>}
      <p className="hint">بعد القراءة تراجع النتيجة قبل اعتمادها (شاشة الاستيراد الحالية في قُربى).</p>
    </section>
  );
}

export function Published() {
  const s = useStore();
  const c = s.live;
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <div className="r1-done"><AppIcon c={c} size={96} /><h1 className="title">تطبيق {c.short} منشور</h1>
        <p className="lead" dir="ltr">{c.slug}.qorbaa.com</p>
        <p className="hint">الحالة: تجريبي · يفعّله فريق قُربى بالتنسيق معكم</p></div>
      {(get().journey === 'A' || get().journey === 'B') && <button type="button" className="btn primary" onClick={() => go('invite-kit')}>{get().journey === 'A' ? 'التالي: ادعُ عائلتك' : 'ادعُ عائلتك'}</button>}
      <button type="button" className="btn quiet" onClick={() => { set({ host: 'family', chrome: 'standalone' }); go('real:/tree'); }}>افتح التطبيق كما يراه أفراد العائلة</button>
      <button type="button" className="btn quiet" onClick={() => go('console')}>لوحة إدارة التطبيق</button>
    </section>
  );
}

export function InviteKit() {
  const s = useStore();
  const c = s.live;
  const link = `https://${c.slug}.qorbaa.com/f/${c.slug}`;
  const [qr, setQr] = useState('');
  useEffect(() => { void QRCode.toString(link, { type: 'svg', margin: 1, color: { dark: c.primary, light: '#FFFFFF' } }).then(setQr); }, [link, c.primary]);
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <h1 className="title">ادعُ عائلتك</h1>
      <p className="hint">رابط واحد للعائلة كلها: يفتحه القريب، فيثبّت التطبيق ويجد مكانه في الشجرة بعد التحقق.</p>
      <div className="wa-preview"><AppIcon c={c} size={56} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
      <p className="hint">هكذا تظهر المعاينة في واتساب: اسم التطبيق وشعاره فقط، دون أي اسم أو بيانات شخصية.</p>
      <button type="button" className="btn primary" onClick={() => set({ banner: { title: 'واتساب', body: 'تُفتح نافذة المشاركة بنص الدعوة (محاكاة)' } })}>شارك رابط العائلة عبر واتساب</button>
      <button type="button" className="btn quiet" onClick={() => set({ banner: { title: 'نُسخ', body: link } })}>انسخ الرابط</button>
      <div className="r1-qr" dangerouslySetInnerHTML={{ __html: qr }} role="img" aria-label="رمز QR لرابط العائلة" />
      <button type="button" className="btn quiet" onClick={() => set({ banner: { title: 'تنزيل', body: 'حُفظ رمز QR صورةً للطباعة (محاكاة)' } })}>نزّل رمز QR للطباعة</button>
      <button type="button" className="btn quiet" onClick={() => go('real:/invite')}>دعوات شخصية لأقارب محددين</button>
      <div className="card flow"><b>جرّب ما يراه القريب</b><p className="hint">تابع أول قريب يفتح الدعوة من واتساب حتى ينضم.</p>
        <button type="button" className="btn primary small" onClick={() => start('C')}>شاهد انضمام أول قريب</button></div>
    </section>
  );
}
