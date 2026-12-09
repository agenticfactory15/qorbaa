// Journeys C and D (new member, existing Qorbaa member) and their exceptions (handover §2 C–E, R13, SA1, SA8):
// WhatsApp → supported browser → download-oriented invite → install → first launch → notification benefit → local
// subscription → verification (real InviteFlow / family page) or account handoff → eligibility → binding → welcome.
import { useEffect, useRef, useState } from 'react';
import { AppIcon, COVERS, Sim, brandVars } from './ui';
import { openSheet, banner } from './device';
import { get, go, note, set, useStore } from './store';

const Brand = ({ small }: { small?: boolean }) => { const c = useStore().live; return <div className="m-brand"><AppIcon c={c} size={small ? 44 : 84} /><b>{c.name}</b></div>; };
const blocked = () => { const e = get().entitlement; return e === 'suspended' || e === 'expired'; };

/** After notifications: verification (new member) or the existing account (journey D). */
export function verify() {
  const s = get();
  if (s.journey === 'D') return go('handoff');
  set({ host: 'family' });
  go(s.inviteKind === 'personal' ? 'real:/i/inv-faisal' : 'real:/f/alwadi');
}

export function WhatsApp() {
  const s = useStore();
  const c = s.live;
  const path = s.inviteKind === 'personal' ? '/i/inv-faisal' : `/f/${c.slug}`;
  const open = () => {
    note(`فُتح رابط الدعوة من واتساب (${s.entry === 'whatsapp' ? 'متصفح واتساب الداخلي' : 'المتصفح'})`);
    set({ host: 'family', chrome: s.entry === 'whatsapp' ? 'wa' : 'browser' });
    go(blocked() ? 'suspended' : s.entry === 'whatsapp' ? 'wa-open' : 'landing');
  };
  return (
    <div className="wa-chat">
      <div className="wa-head"><span className="wa-avatar">ع</span><div><b>{s.journey === 'D' ? 'خالد (عمك)' : 'عبدالرحمن (أبوك)'}</b><small>متصل الآن</small></div><Sim>واتساب</Sim></div>
      <div className="wa-body">
        <div className="wa-bubble">
          <div className="wa-preview"><AppIcon c={c} size={52} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
          <p>{s.inviteKind === 'personal' ? 'يا فيصل، هذا تطبيق عائلتنا، ثبّته وأكمل مكانك في الشجرة:' : 'السلام عليكم، هذا تطبيق عائلتنا الجديد:'}</p>
          <button type="button" className="wa-link" dir="ltr" onClick={open}>https://{c.slug}.qorbaa.com{path}</button>
        </div>
        <p className="hint m-hint">المعاينة تعرض اسم التطبيق وشعاره فقط، دون اسم المدعو أو أي بيانات.</p>
      </div>
    </div>
  );
}

export function WaOpen() {
  const s = useStore();
  const android = s.device === 'android';
  return (
    <section className="r1 flow m-center">
      <Brand />
      <h1 className="title">افتح الرابط في {android ? 'Chrome' : 'سفاري'}</h1>
      <p className="lead">متصفح واتساب لا يستطيع تثبيت التطبيق.</p>
      <ol className="m-steps"><li>اضغط <b>{android ? '⋮' : '⋯'}</b> أعلى الشاشة</li><li>اختر <b>«فتح في {android ? 'Chrome' : 'سفاري'}»</b></li></ol>
      <button type="button" className="btn primary" onClick={() => { note('انتقل من متصفح واتساب إلى المتصفح، وبقيت الدعوة في الرابط'); set({ chrome: 'browser' }); go('landing'); }}>فتحته في {android ? 'Chrome' : 'سفاري'} <Sim /></button>
    </section>
  );
}

export function Landing() {
  const s = useStore();
  const c = s.live;
  const installed = () => { set({ installed: true }); note(s.device === 'android' ? 'ثُبّت التطبيق (WebAPK بأيقونة العائلة، دون شارة كروم)' : 'أُضيف التطبيق إلى الشاشة الرئيسية'); set({ chrome: 'none' }); go('homescreen'); };
  const inBrowser = () => {
    if (s.device === 'iphone_old') { set({ push: 'exception' }); note('استثناء مسجَّل: الجهاز لا يدعم إشعارات الويب (iOS أقدم من 16.4)'); return verify(); }
    if (s.device === 'iphone' && c.policy === 'mandatory') return go('push'); // the push screen explains Add to Home Screen first
    go('push');
  };
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <div className="pv-cover small" style={{ background: COVERS[c.cover] }} />
      <Brand />
      <p className="lead">{c.invite}</p>
      {s.device === 'android' && <>
        <button type="button" className="btn primary" onClick={() => openSheet('android-install', a => a === 'install' && installed())}>ثبّت التطبيق</button>
        <p className="hint">إن لم تظهر نافذة التثبيت: من قائمة <b>⋮</b> اختر <b>«تثبيت التطبيق»</b> وليس «إنشاء اختصار».</p>
      </>}
      {s.device === 'iphone' && <>
        <button type="button" className="btn primary" onClick={() => openSheet('ios-share', a => a === 'added' && installed())}>أضفه إلى الشاشة الرئيسية</button>
        <p className="hint">في الآيفون تصل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية وفتحه منها.</p>
      </>}
      {s.device === 'iphone_old' && <p className="note">جهازك لا يدعم تثبيت التطبيق وإشعاراته (يتطلب iOS 16.4 أو أحدث). تستطيع المتابعة في المتصفح.</p>}
      <button type="button" className={s.device === 'iphone_old' || s.device === 'desktop' ? 'btn primary' : 'btn quiet'} onClick={inBrowser}>تابع في المتصفح{s.device === 'android' || s.device === 'iphone' ? ' دون تثبيت' : ''}</button>
      {c.brand === 'co' && <small className="hint">بدعم قُربى</small>}
    </section>
  );
}

export function Launch() {
  const s = useStore();
  useEffect(() => {
    const t = setTimeout(() => {
      const x = get();
      if (blocked()) return go('suspended');
      if (x.lostContext && x.device === 'iphone') return go('lost-context');
      if (x.push === 'local' || x.push === 'bound') return verify(); // R13.3: completed steps are skipped
      go('push');
    }, 1300);
    return () => clearTimeout(t);
  }, []);
  return <div className="pv-splash full" style={{ background: s.live.primary }}><AppIcon c={s.live} size={104} /><b>{s.live.name}</b>{s.live.brand === 'co' && <small>بدعم قُربى</small>}</div>;
}

export function LostContext() {
  const [v, setV] = useState('');
  const go2 = () => { set({ lostContext: false }); note('استُعيد سياق الدعوة دون استهلاكها (لم تُستعمل الدعوة بعد)'); go('push'); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">أكمل من رابط دعوتك</h1>
      <p className="lead">الآيفون يفصل التطبيق المثبّت عن سفاري، فلم يصل رابط دعوتك إلى التطبيق. دعوتك محفوظة ولم تُستعمل.</p>
      <button type="button" className="btn primary" onClick={go2}>افتح رابط الدعوة مرة أخرى من واتساب <Sim /></button>
      <label className="field"><span>أو الصق الرابط هنا</span><input dir="ltr" value={v} onChange={e => setV(e.target.value)} placeholder="https://alwadi.qorbaa.com/…" /></label>
      <button type="button" className="btn quiet" disabled={!v.trim()} onClick={go2}>متابعة</button>
    </section>
  );
}

export function Push() {
  const s = useStore();
  const c = s.live;
  const iosTab = s.device === 'iphone' && !s.installed;
  const ask = () => openSheet('permission', a => {
    if (a === 'deny') { set({ push: 'denied' }); note('رفض المستخدم إذن الإشعارات من نافذة النظام'); return go('push-denied'); }
    if (get().providerFail) { note('أذن المستخدم، وتعذّر إنشاء الاشتراك لدى مزود الإشعارات'); return go('push-fail'); }
    set({ push: 'local' }); note('أُنشئ اشتراك إشعارات محلي على الجهاز؛ لا يمنح عضوية ولا يُربط قبل التحقق (SA1)'); verify();
  });
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <Brand small />
      <div className="m-bell" aria-hidden="true">🔔</div>
      <h1 className="title">لا تفوتك أخبار عائلتك</h1>
      <p className="lead">تصلك المناسبات والأخبار ورسائل أقاربك فور حدوثها. لا يظهر في الإشعار إلا «لديك إشعار جديد».</p>
      {iosTab ? <>
        <p className="note">في الآيفون تعمل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية.</p>
        <button type="button" className="btn primary" onClick={() => openSheet('ios-share', a => { if (a === 'added') { set({ installed: true, chrome: 'none' }); note('أُضيف التطبيق إلى الشاشة الرئيسية'); go('homescreen'); } })}>أضفه إلى الشاشة الرئيسية</button>
        {c.policy === 'optional' && <button type="button" className="btn quiet" onClick={verify}>تابع دون إشعارات</button>}
      </> : <>
        {c.policy === 'mandatory' && <p className="hint">عائلتك جعلت تفعيل الإشعارات خطوة من الانضمام، ليصلك ما يهمك منها.</p>}
        <button type="button" className="btn primary" onClick={ask}>فعّل الإشعارات</button>
        {c.policy === 'optional' && <button type="button" className="btn quiet" onClick={() => { note('تخطى العضو الإشعارات (السياسة اختيارية)'); verify(); }}>لاحقًا</button>}
      </>}
    </section>
  );
}

export function PushDenied() {
  const s = useStore();
  const mandatory = s.live.policy === 'mandatory';
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">الإشعارات متوقفة</h1>
      <p className="lead">{mandatory ? 'عائلتك جعلت الإشعارات شرطًا للانضمام إلى تطبيقها. فعّلها من إعدادات جوالك، ثم أعد المحاولة.' : 'تستطيع تفعيلها لاحقًا من إعدادات جوالك.'}</p>
      <button type="button" className="btn quiet" onClick={() => openSheet('settings-help')}>كيف أفعّلها؟</button>
      <button type="button" className="btn primary" onClick={() => { set({ push: 'local' }); note('فعّل المستخدم الإذن من الإعدادات، وأُنشئ الاشتراك المحلي'); verify(); }}>فعّلتها، أعد المحاولة <Sim /></button>
      {mandatory ? <button type="button" className="btn quiet small" onClick={() => go('barrier')}>لدي عائق يمنعني من تفعيلها</button>
        : <button type="button" className="btn quiet" onClick={verify}>تابع دون إشعارات</button>}
      <p className="hint">قُربى العام يبقى متاحًا لك بحسب صلاحياتك.</p>
    </section>
  );
}

let tries = 0;
export function PushFail() {
  const [busy, setBusy] = useState(false);
  const retry = () => { setBusy(true); setTimeout(() => { setBusy(false); tries++; if (!get().providerFail) { tries = 0; set({ push: 'local' }); note('نجح إنشاء الاشتراك بعد إعادة المحاولة'); verify(); } else note(`أُعيدت المحاولة (${tries}) وتعذّرت`); }, 900); };
  const giveUp = () => { tries = 0; set({ push: 'exception' }); note('استثناء مسجَّل: تعطل تقني لدى المزود بعد محاولات محدودة؛ يُعرض التفعيل عند الفتح القادم'); verify(); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">تعذّر تفعيل الإشعارات الآن</h1>
      <p className="lead">المشكلة مؤقتة من جهة خدمة الإشعارات، وليست منك.</p>
      <button type="button" className="btn primary" disabled={busy} onClick={retry}>{busy ? 'نحاول…' : 'أعد المحاولة'}</button>
      {tries >= 2 && <button type="button" className="btn quiet" onClick={giveUp}>تابع الآن، ونعيد التفعيل لاحقًا</button>}
      <p className="hint">بعد محاولتين تستطيع المتابعة، ونطلب التفعيل مرة أخرى عند فتح التطبيق.</p>
    </section>
  );
}

const REASONS = ['إعاقة تمنعني من الوصول إلى إعدادات الإشعارات', 'جهاز تديره جهة عملي ويمنع الإشعارات', 'سبب تقني آخر في الجهاز'];
export function Barrier() {
  const [r, setR] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [txt, setTxt] = useState('');
  return (
    <section className="r1 flow">
      <h1 className="title">ما الذي يمنعك من تفعيل الإشعارات؟</h1>
      <p className="hint">نسجّل سببك ليُراجع، ثم تكمل الانضمام. لن تصلك إشعارات حتى تُفعّلها.</p>
      <fieldset className="choice"><legend className="sr">السبب</legend>{REASONS.map(x => <label key={x} className="choice-item"><input type="radio" name="why" checked={r === x} onChange={() => setR(x)} />{x}</label>)}</fieldset>
      <label className="field"><span>توضيح <small className="hint">(اختياري)</small></span><textarea className="textarea" rows={2} value={txt} onChange={e => setTxt(e.target.value)} /></label>
      <label className="choice-item"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />أؤكد أن السبب صحيح، وأعلم أن الطلب يُسجَّل</label>
      <button type="button" className="btn primary" disabled={!r || !ok} onClick={() => { set({ push: 'exception' }); note(`استثناء مسجَّل بسبب محدد: «${r}»`); verify(); }}>تأكيد ومتابعة</button>
      <button type="button" className="btn quiet" onClick={() => go('push-denied')}>رجوع</button>
    </section>
  );
}

/** Journey D: the member already has a Qorbaa account; it is reused (secure one-time handoff), never duplicated. */
export function Handoff() {
  const [busy, setBusy] = useState<string | null>(null);
  const go2 = (how: string) => { setBusy(how); setTimeout(() => { set({ signedIn: true }); note(how === 'qurba' ? 'نُقل الدخول من قربى بتذكرة لمرة واحدة بين النطاقين، دون حساب جديد' : `دخل بحسابه الحالي (${how})`); go('eligibility'); }, 1000); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">لك حساب في قُربى</h1>
      <p className="lead">ادخل به، فتبقى بياناتك وعلاقاتك وإعداداتك كما هي.</p>
      {busy ? <p className="note" role="status">نتحقق من دخولك… <Sim /></p> : <>
        <button type="button" className="btn primary" onClick={() => go2('qurba')}>المتابعة بحسابي في قُربى</button>
        <button type="button" className="btn quiet" onClick={() => go2('Google')}>المتابعة باستخدام Google</button>
        <button type="button" className="btn quiet" onClick={() => go2('البريد')}>البريد الإلكتروني وكلمة المرور</button>
      </>}
    </section>
  );
}

export function Eligibility() {
  const s = useStore();
  useEffect(() => {
    const t = setTimeout(() => {
      const x = get();
      if (x.eligibility === 'secondary') { if (x.push === 'local') { set({ push: 'none' }); note('أُلغي الاشتراك المحلي لهذا التطبيق، وبقيت الدعوة صالحة'); } return go('not-eligible'); }
      if (x.eligibility === 'unverified') return go('fallback');
      if (x.eligibility === 'multi') return go('choose-app');
      bind();
    }, 1200);
    return () => clearTimeout(t);
  }, []);
  return <section className="r1 flow m-center"><Brand small /><p className="lead" role="status">نتحقق من انتمائك لعائلة {s.live.short}…</p><Sim>تحقق الخادم</Sim></section>;
}
function bind() {
  const x = get();
  if (x.push === 'local') { set({ push: 'bound' }); note('رُبط اشتراك الإشعارات بالحساب وبتطبيق العائلة بعد التحقق'); }
  go('welcome');
}

export function NotEligible() {
  const s = useStore();
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">تطبيقك الأساسي تطبيق عائلة أبيك</h1>
      <p className="lead">نسبك مسجّل في عائلة الراشد، وهذا تطبيق عائلة {s.live.short}. ستجد أقاربك من الوادي في قُربى بحسب صلاحياتك المعتادة.</p>
      <button type="button" className="btn primary" onClick={() => banner('تطبيق عائلة الراشد', 'يُفتح رابط تطبيق عائلتك لتثبيته (محاكاة)')}>تطبيق عائلة الراشد</button>
      <button type="button" className="btn quiet" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); go('real:/tree'); }}>تابع في قُربى</button>
      <p className="hint">دعوتك باقية، ولم يُنشأ لك حساب ثانٍ.</p>
    </section>
  );
}

export function Fallback() {
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">لم نؤكد انتماءك للعائلة بعد</h1>
      <p className="lead">تستطيع استعمال قُربى الآن. حين يتأكد مكانك في الشجرة يصبح التطبيق تطبيقك.</p>
      <button type="button" className="btn primary" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); go('real:/tree'); }}>تابع في قُربى</button>
      <p className="hint">دعوتك محفوظة، ولا تضيع بياناتك.</p>
    </section>
  );
}

export function ChooseApp() {
  const [pick, setPick] = useState<string | null>(null);
  const apps = ['تطبيق عائلة الوادي', 'تطبيق فخذ آل سليمان'];
  return (
    <section className="r1 flow">
      <h1 className="title">اختر تطبيقك الأساسي</h1>
      <p className="hint">نسبك يجعلك من أهل أكثر من تطبيق. اختر واحدًا تصلك إشعاراته، وتبقى أقاربك في الجهتين متاحين لك.</p>
      <fieldset className="choice"><legend className="sr">التطبيق</legend>{apps.map(a => <label key={a} className="choice-item"><input type="radio" name="app" checked={pick === a} onChange={() => setPick(a)} />{a}</label>)}</fieldset>
      <button type="button" className="btn primary" disabled={!pick} onClick={() => { note(`اختار العضو «${pick}» تطبيقًا أساسيًا`); bind(); }}>اعتمد اختياري</button>
      <p className="hint">تستطيع التغيير لاحقًا بالانضمام من التطبيق الآخر.</p>
    </section>
  );
}

export function Welcome() {
  const s = useStore();
  const c = s.live;
  const sent = useRef(false);
  useEffect(() => { if (sent.current || s.push !== 'bound') return; sent.current = true; const t = setTimeout(() => banner(c.notifName, 'مرحبًا بك في تطبيق العائلة. تم تفعيل الإشعارات'), 1600); return () => clearTimeout(t); }, []);
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <div className="pv-cover" style={{ background: COVERS[c.cover] }}><span>{c.welcome}</span></div>
      <Brand />
      {s.journey === 'D' ? <p className="lead">حسابك وبياناتك وعلاقاتك كما هي، والآن في تطبيق عائلتك.</p> : <p className="lead">أهلًا فيصل، مكانك في الشجرة محفوظ.</p>}
      <p className="hint">{s.push === 'bound' ? '✓ الإشعارات مفعّلة' : s.push === 'exception' ? 'الإشعارات غير مفعّلة على هذا الجهاز (سُجّل السبب)' : 'الإشعارات غير مفعّلة'}</p>
      <button type="button" className="btn primary" onClick={() => go('real:/tree')}>ابدأ</button>
    </section>
  );
}

export function Suspended() {
  const s = useStore();
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">تطبيق {s.live.short} متوقف حاليًا</h1>
      <p className="lead">بيانات العائلة محفوظة كلها، وتستطيع الوصول إليها في قُربى بحسب صلاحياتك.</p>
      <button type="button" className="btn primary" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); go('real:/tree'); }}>افتح قُربى</button>
    </section>
  );
}

export function Offline() {
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">أنت دون اتصال</h1>
      <p className="lead">تظهر أخبار العائلة وبياناتها حين يعود الاتصال. لا نحفظ بيانات العائلة الخاصة على الجهاز.</p>
      <button type="button" className="btn primary" onClick={() => set({ offline: false })}>أعد المحاولة</button>
    </section>
  );
}

/** MF6.6: changing the primary app happens by joining from the other eligible app; the old app's alerts stop. */
export function SwitchApp() {
  const [done, setDone] = useState(false);
  return (
    <section className="r1 flow m-center">
      <h1 className="title">الانتقال إلى تطبيق فخذ آل سليمان</h1>
      {done ? <><p className="lead">صار تطبيق فخذ آل سليمان تطبيقك الأساسي. توقفت إشعارات تطبيق الوادي على هذا الجهاز، وبقي أقاربك كما هم.</p>
        <button type="button" className="btn quiet" onClick={() => go('real:/tree')}>رجوع</button></>
        : <><p className="lead">تنضم من التطبيق الآخر كما انضممت هنا. بعد دخولك فيه يصبح تطبيقك الأساسي، وتتوقف إشعارات هذا التطبيق.</p>
          <button type="button" className="btn primary" onClick={() => { setDone(true); set({ push: 'none' }); note('غيّر العضو تطبيقه الأساسي؛ أُلغي ربط إشعارات التطبيق السابق'); }}>دخلت من التطبيق الآخر <Sim /></button></>}
    </section>
  );
}
