// U03 and U04: the invited relative (C) and the existing Qorbaa member (D). WhatsApp → value first, then the
// browser guidance → install (Android / Add to Home Screen; install support is separate from push support) → first
// launch → notifications (benefit, mandatory note, deny → general Qorbaa, provider failure → bounded retry then a
// documented exception) → verification (public: name + father, grandfather if needed, a safe question; personal:
// identity only) → optional account save → outcome (eligible, pending, non-lineage, unmatched, several apps) → welcome.
import { useEffect, useRef, useState } from 'react';
import { AppIcon, COVERS, Ring, Sim, ar, brandVars } from './ui';
import { openSheet, banner } from './device';
import { completion, get, go, note, set, start, useStore } from './store';
import { beginIntent } from './landing';
import { addFor } from './relatives';

const Brand = ({ small }: { small?: boolean }) => { const c = useStore().live; return <div className="m-brand"><AppIcon c={c} size={small ? 44 : 84} /><b>{c.name}</b></div>; };
const blocked = () => { const e = get().entitlement; return e === 'suspended' || e === 'expired'; };
/** To general Qorbaa: the invite context is kept (family, inviter, kind), and identity/membership checks still apply. */
const qurba = () => { const x = get(); set({ host: 'qorbaa', chrome: 'browser', inviteCtx: `دعوة إلى ${x.live.name}${x.inviteKind === 'personal' ? ' (شخصية)' : ''} من ${x.journey === 'D' ? 'خالد' : 'عبدالرحمن'}` }); note('انتقل إلى قُربى العام مع حفظ سياق الدعوة'); go('general'); };
const PERSONAL = 'هلا فيصل، حياك الله 🌹 أصبح لعائلتنا تطبيق خاص يجمعنا ويقرّبنا من بعض. أرسلت لك دعوتك الخاصة لتدخل مباشرة إلى مكانك في شجرة العائلة، وتتواصل مع أقاربك وتشاركهم أخبارك.';
const PUBLIC = 'السلام عليكم ورحمة الله وبركاته 🌹 أبشركم، أصبح لعائلتنا تطبيق خاص باسمها، يجمع شجرة العائلة وأخبارنا ومناسباتنا ولقاءاتنا. لكل واحد منكم حسابه الخاص، يشارك من خلاله أخباره، ويتواصل مع أقاربه ويساهم في استكمال شجرة العائلة. حياكم الله جميعًا.';

const VALUES = ['تعرّف على أقاربك', 'اكتشف صلة القرابة بينكم', 'تابع أخبارهم ومناسباتهم', 'تواصل معهم', 'شارك في التحديات والألعاب', 'ساهم في استكمال شجرة العائلة وصلة الرحم'];
/** Motivation: the size of the family's tree (when it is large enough to say), never how many joined; then the value. */
export function Proof() {
  const s = useStore();
  const tree = s.community === 'new' ? null : s.community === 'large' ? 1264 : 248;
  return <>
    {tree && <p className="m-proof">{ar(tree)} فردًا من عائلتك في شجرتها</p>}
    <ul className="m-values" aria-label="ما يجمعك بأقاربك في التطبيق">{VALUES.map(v => <li key={v}>{v}</li>)}</ul>
  </>;
}

/** After notifications: the existing account (D), the personal invite, or the public family link. */
export function verifyStart() {
  const s = get();
  if (s.verified) return go('welcome');
  if (s.journey === 'D') return go('handoff');
  go(s.inviteKind === 'personal' ? 'personal' : 'verify');
}

export function WhatsApp() {
  const s = useStore();
  const c = s.live;
  const path = s.inviteKind === 'personal' ? '/i/inv-faisal' : `/f/${c.slug}`;
  const open = () => {
    note(`فُتح رابط الدعوة (${s.entry === 'whatsapp' ? 'متصفح واتساب الداخلي' : 'المتصفح'})`);
    set({ host: 'family', chrome: s.entry === 'whatsapp' ? 'wa' : 'browser' });
    if (blocked()) return go('suspended');
    if (s.inviteState !== 'open') return go(s.inviteState === 'expired' ? 'inv-expired' : 'inv-used');
    go(s.entry === 'whatsapp' ? 'wa-open' : 'invite');
  };
  return (
    <div className="wa-chat">
      <div className="wa-head"><span className="wa-avatar">ع</span><div><b>{s.journey === 'D' ? 'خالد (عمك)' : 'عبدالرحمن (أبوك)'}</b><small>متصل الآن</small></div><Sim>واتساب</Sim></div>
      <div className="wa-body">
        <div className="wa-bubble">
          <div className="wa-preview"><AppIcon c={c} size={52} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
          <p>{s.inviteKind === 'personal' ? PERSONAL : PUBLIC}</p>
          <button type="button" className="wa-link" dir="ltr" onClick={open}>https://{c.slug}.qorbaa.com{path}</button>
        </div>
        <p className="hint m-hint">معاينة الرابط تعرض اسم التطبيق وشعاره فقط، دون اسم المدعو أو أي بيانات.</p>
      </div>
    </div>
  );
}

/** In WhatsApp's browser: the value first, then the device-specific way out. The way out is WhatsApp's own menu (simulated). */
export function WaOpen() {
  const s = useStore();
  const android = s.device === 'android';
  const name = android ? 'Chrome' : 'سفاري';
  const [menu, setMenu] = useState(false);
  return (
    <section className="r1 flow m-center" style={brandVars(s.live)}>
      <Brand />
      <p className="lead">حيّاك الله في تطبيق عائلة {s.live.short} — شجرة عائلتنا وأخبار أقاربنا ولقاءاتنا، أقرب إليك من أي وقت.</p>
      <Proof />
      <div className="card flow m-guide"><b>لتثبيت التطبيق افتح الرابط في {name}</b>
        <ol className="m-steps"><li>اضغط <b>{android ? '⋮' : '⋯'}</b> أعلى شاشة واتساب</li><li>اختر <b>«فتح في {name}»</b></li></ol></div>
      <div className="sim-zone"><Sim>قائمة متصفح واتساب</Sim>
        <button type="button" className="sim-menu" aria-label="قائمة واتساب" aria-expanded={menu} onClick={() => setMenu(!menu)}>{android ? '⋮' : '⋯'}</button>
        {menu && <button type="button" className="sim-item" onClick={() => { note(`انتقل من متصفح واتساب إلى ${name}، وبقيت الدعوة في الرابط`); set({ chrome: 'browser' }); go('invite'); }}>فتح في {name}</button>}
      </div>
    </section>
  );
}

/** The invite landing in the browser: value, social proof, one install action by device. */
export function Invite() {
  const s = useStore();
  const c = s.live;
  const [cancel, setCancel] = useState(false);
  const installed = () => { set({ installed: true, chrome: 'none' }); note(s.device === 'android' ? 'ثُبّت التطبيق بأيقونة العائلة' : 'أُضيف التطبيق إلى الشاشة الرئيسية'); go('homescreen'); };
  const sheet = s.device === 'android' ? 'android-install' : 'ios-share';
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <div className="pv-cover small" style={{ background: COVERS[c.cover] }} />
      <Brand />
      <h1 className="title">عائلتك على جوالك</h1>
      <p className="lead">{c.welcome}</p>
      <Proof />
      {s.device !== 'desktop' ? <>
        <button type="button" className="btn primary" onClick={() => { setCancel(false); openSheet(sheet, a => (a === 'install' || a === 'added' ? installed() : setCancel(true))); }}>ثبّت تطبيق عائلتك وانضم إليهم</button>
        {cancel && <p className="note" role="status">لم يُثبّت التطبيق. تستطيع تثبيته متى شئت من هذه الصفحة.</p>}
        {s.device === 'android' && <p className="hint">إن لم تظهر نافذة التثبيت: من قائمة <b>⋮</b> اختر <b>«تثبيت التطبيق»</b>.</p>}
        {s.device !== 'android' && <p className="hint">في الآيفون: زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».</p>}
        {c.policy === 'optional' ? <button type="button" className="link-btn" onClick={() => { note('تابع في المتصفح دون تثبيت (السياسة اختيارية)'); go('push'); }}>أو تابع في المتصفح دون تثبيت</button>
          : <p className="hint">اختارت عائلتك أن يكون الانضمام عبر التطبيق المثبّت مع الإشعارات. إن تعذّر عليك ذلك تستطيع <button type="button" className="link-btn inline" onClick={qurba}>المتابعة عبر قُربى العام</button>.</p>}
      </> : <>
        <p className="hint">على الحاسوب تتابع في المتصفح، وتثبّت التطبيق لاحقًا من جوالك.</p>
        <button type="button" className="btn primary" onClick={() => go('push')}>تابع في المتصفح</button>
      </>}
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
      if (x.lostContext && x.device !== 'android') return go('lost-context');
      if (x.verified) return go('welcome'); // resume: completed steps are not redone
      if (x.push !== 'none') return verifyStart();
      go('push');
    }, 1300);
    return () => clearTimeout(t);
  }, []);
  return <div className="pv-splash full" style={{ background: s.live.primary }}><AppIcon c={s.live} size={104} /><b>{s.live.name}</b>{s.live.brand === 'co' && <small>بدعم قُربى</small>}</div>;
}

/** iPhone: the installed app does not receive Safari's link; only a real invite link continues (never any text). */
export function LostContext() {
  const s = useStore();
  const [v, setV] = useState('');
  const [err, setErr] = useState(false);
  const ok = new RegExp(`^https?://${s.live.slug}\\.qorbaa\\.com/(f/${s.live.slug}|i/[a-z0-9-]{4,})/?$`);
  const go2 = () => { set({ lostContext: false }); note('استُعيد سياق الدعوة دون استهلاكها'); go('push'); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">لم يبقَ سوى إكمال دعوتك</h1>
      <p className="lead">افتح رابطها مرة أخرى أو الصقه هنا.</p>
      <button type="button" className="btn primary" onClick={go2}>افتح رابط الدعوة من واتساب <Sim /></button>
      <label className="field"><span>الصق رابط الدعوة</span><input dir="ltr" value={v} onChange={e => { setV(e.target.value); setErr(false); }} placeholder={`https://${s.live.slug}.qorbaa.com/…`} aria-invalid={err} /></label>
      {err && <p className="alert" role="alert">هذا ليس رابط دعوة لتطبيق عائلة {s.live.short}. انسخ الرابط كما وصلك في الرسالة.</p>}
      <button type="button" className="btn quiet" disabled={!v.trim()} onClick={() => (ok.test(v.trim()) ? go2() : setErr(true))}>متابعة</button>
    </section>
  );
}

export function Push() {
  const s = useStore();
  const c = s.live;
  const iosTab = s.device !== 'android' && s.device !== 'desktop' && !s.installed;
  if (s.device === 'iphone_old') return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <Brand small />
      <h1 className="title">الإشعارات غير مدعومة على جهازك</h1>
      <p className="lead">إشعارات التطبيقات المثبّتة من الويب تتطلب iOS 16.4 أو أحدث. التطبيق مثبّت ويعمل، وتصلك الأخبار داخله.</p>
      <p className="hint">سجّلنا ذلك استثناءً تقنيًا موثّقًا، ونعرض التفعيل حين تحدّث جهازك.</p>
      <button type="button" className="btn primary" onClick={() => { set({ push: 'exception' }); note('استثناء موثّق (SA8): الجهاز لا يدعم إشعارات الويب'); verifyStart(); }}>متابعة</button>
    </section>
  );
  const ask = () => openSheet('permission', a => {
    if (a === 'deny') { set({ push: 'denied' }); note('رفض إذن الإشعارات من نافذة النظام'); return go('push-denied'); }
    if (get().providerFail) { note('أذن، وتعذّر إنشاء الاشتراك لدى مزود الإشعارات'); return go('push-fail'); }
    set({ push: 'local' }); note('أُنشئ اشتراك إشعارات محلي؛ لا يمنح عضوية ولا يُربط قبل التحقق (SA1)'); verifyStart();
  });
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <Brand small />
      <h1 className="title">لا تفوّتك أخبار من تحب</h1>
      <p className="lead">كن قريبًا من أهلك، وشاركهم أفراحهم ومناسباتهم، واطمئن عليهم.</p>
      <div className="m-lock" aria-label="مثال لإشعار على شاشة القفل"><div className="dev-banner static"><AppIcon c={c} size={32} /><div><b>{c.notifName}</b><span>لديك إشعار جديد</span></div></div>
        <small>هكذا يظهر على شاشة القفل: لا اسم ولا تفاصيل.</small></div>
      {c.policy === 'mandatory' && <p className="note">اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها.</p>}
      {iosTab ? <>
        <p className="hint">في الآيفون تعمل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية وفتحه منها.</p>
        <button type="button" className="btn primary" onClick={() => openSheet('ios-share', a => { if (a === 'added') { set({ installed: true, chrome: 'none' }); note('أُضيف التطبيق إلى الشاشة الرئيسية'); go('homescreen'); } })}>أضفه إلى الشاشة الرئيسية</button>
      </> : <button type="button" className="btn primary" onClick={ask}>فعّل الإشعارات</button>}
      {c.policy === 'optional' && <button type="button" className="btn quiet" onClick={() => { note('أجّل الإشعارات (السياسة اختيارية)'); verifyStart(); }}>لاحقًا</button>}
    </section>
  );
}

export function PushDenied() {
  const s = useStore();
  const mandatory = s.live.policy === 'mandatory';
  const [asked, setAsked] = useState(false);
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">لم يتم تفعيل إشعارات العائلة</h1>
      {mandatory ? <>
        <p className="lead">اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها. تستطيع تفعيلها من إعدادات جوالك، أو المتابعة عبر قُربى العام.</p>
        <button type="button" className="btn primary" onClick={() => { note('اختار المتابعة عبر قربى العام بعد رفض الإشعارات'); qurba(); }}>تابع عبر قربى العام</button>
        <button type="button" className="btn quiet" onClick={() => openSheet('settings-help')}>كيف أفعّلها؟</button>
        <button type="button" className="btn quiet" onClick={() => { set({ push: 'local' }); note('فعّل الإذن من الإعدادات، وأُنشئ الاشتراك المحلي'); verifyStart(); }}>فعّلتها، أعد المحاولة <Sim /></button>
        {!asked ? <button type="button" className="btn quiet small" onClick={() => { setAsked(true); note('طلب مراجعة لعائق في تفعيل الإشعارات (لا يُمنح استثناء تلقائيًا)'); }}>لدي عائق يمنعني من تفعيلها</button>
          : <p className="note" role="status">سجّلنا طلبك للمراجعة. الرفض لا يمنح استثناءً تلقائيًا، وقُربى العام متاح لك في الأثناء.</p>}
      </> : <>
        <p className="lead">تستطيع تفعيلها لاحقًا من إعدادات جوالك.</p>
        <button type="button" className="btn primary" onClick={verifyStart}>تابع دون إشعارات</button>
        <button type="button" className="btn quiet" onClick={() => openSheet('settings-help')}>كيف أفعّلها؟</button>
      </>}
    </section>
  );
}

/** Provider failure: a bounded retry (per screen), then a documented SA8 exception. */
export function PushFail() {
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const retry = () => { setBusy(true); setTimeout(() => { setBusy(false); if (!get().providerFail) { set({ push: 'local' }); note('نجح إنشاء الاشتراك بعد إعادة المحاولة'); verifyStart(); } else { setTries(t => t + 1); note('أُعيدت المحاولة وتعذّرت'); } }, 800); };
  const giveUp = () => { set({ push: 'exception' }); note('استثناء موثّق (SA8): تعطل مزود الإشعارات بعد محاولتين؛ يُعرض التفعيل عند الفتح القادم'); verifyStart(); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">تعذّر تفعيل الإشعارات الآن</h1>
      <p className="lead">المشكلة مؤقتة من جهة خدمة الإشعارات، وليست منك.</p>
      {tries < 2 ? <button type="button" className="btn primary" disabled={busy} onClick={retry}>{busy ? 'نحاول…' : 'أعد المحاولة'}</button>
        : <button type="button" className="btn primary" onClick={giveUp}>تابع الآن، ونعيد التفعيل لاحقًا</button>}
      <p className="hint">بعد محاولتين تكمل الانضمام، ويُسجَّل ذلك استثناءً تقنيًا ونطلب التفعيل عند فتح التطبيق مرة أخرى.</p>
    </section>
  );
}

const ANSWER = 'منيرة';
/** The safe question (no enumeration: the same message for any wrong answer; three attempts). */
function Challenge({ onOk }: { onOk: () => void }) {
  const [v, setV] = useState('');
  const [left, setLeft] = useState(3);
  const [err, setErr] = useState(false);
  if (left === 0) return <><p className="alert" role="alert">تعذّر التأكد من هويتك الآن. اطلب من قريبك دعوة شخصية، أو حاول بعد ٢٤ ساعة.</p>
    <button type="button" className="btn quiet" onClick={qurba}>تابع عبر قربى العام</button></>;
  return <>
    <label className="field"><span>ما اسم جدتك لأبيك؟</span><input value={v} onChange={e => { setV(e.target.value); setErr(false); }} aria-invalid={err} /></label>
    {err && <p className="alert" role="alert">الإجابة لا تطابق ما لدينا. بقيت {left === 2 ? 'محاولتان' : 'محاولة واحدة'}.</p>}
    <button type="button" className="btn primary" disabled={!v.trim()} onClick={() => { if (v.trim() === ANSWER) { note('أجاب عن سؤال التحقق'); onOk(); } else { setLeft(l => l - 1); setErr(true); setV(''); note('إجابة تحقق غير مطابقة'); } }}>تأكيد</button>
  </>;
}

export function Verify() {
  const s = useStore();
  const [first, setFirst] = useState('');
  const [father, setFather] = useState('');
  const [busy, setBusy] = useState(false);
  const next = () => { setBusy(true); setTimeout(() => { setBusy(false); note('بحث عن مكانه في الشجرة بالاسم واسم الأب'); go(get().eligibility === 'unmatched' ? 'save-account' : get().similarNames ? 'grand' : 'challenge'); }, 800); };
  return (
    <section className="r1 flow" style={brandVars(s.live)}>
      <Brand small />
      <h1 className="title">لنتعرف عليك</h1>
      <p className="lead">اكتب اسمك واسم والدك لنعثر على مكانك بين أقاربك.</p>
      <label className="field"><span>اسمك الأول</span><input value={first} onChange={e => setFirst(e.target.value)} autoComplete="given-name" /></label>
      <label className="field"><span>اسم والدك</span><input value={father} onChange={e => setFather(e.target.value)} /></label>
      <button type="button" className="btn primary" disabled={!first.trim() || !father.trim() || busy} onClick={next}>{busy ? 'نبحث…' : 'ابحث عن مكاني'}</button>
      <p className="hint">العائلة معروفة من الدعوة، فلا نسألك عنها.</p>
    </section>
  );
}
export function Grand() {
  const [g, setG] = useState('');
  return (
    <section className="r1 flow">
      <Brand small />
      <h1 className="title">بقي اسم جدك</h1>
      <p className="lead">في العائلة أكثر من شخص بهذا الاسم واسم الأب.</p>
      <label className="field"><span>اسم جدك</span><input value={g} onChange={e => setG(e.target.value)} /></label>
      <button type="button" className="btn primary" disabled={!g.trim()} onClick={() => go('challenge')}>متابعة</button>
    </section>
  );
}
export function ChallengeScreen() {
  return (
    <section className="r1 flow">
      <Brand small />
      <h1 className="title">وجدنا مكانًا مطابقًا لاسمك</h1>
      <p className="lead">بقيت خطوة بسيطة للتأكد من هويتك، حفاظًا على خصوصيتك وخصوصية أقاربك.</p>
      <Challenge onOk={() => go('save-account')} />
    </section>
  );
}
export function Personal() {
  return (
    <section className="r1 flow">
      <Brand small />
      <h1 className="title">أهلًا فيصل بن عبدالرحمن</h1>
      <p className="lead">دعوتك تحدد مكانك في الشجرة. نحتاج فقط إلى التحقق من هويتك.</p>
      <Challenge onOk={() => go('save-account')} />
      <button type="button" className="btn quiet small" onClick={() => { note('أبلغ المدعو أن الدعوة ليست له'); go('inv-notmine'); }}>هذه الدعوة ليست لي</button>
    </section>
  );
}

export function SaveAccount() {
  const s = useStore();
  const done = (how: string | null) => { set(how ? { account: true, signedIn: true } : { signedIn: true }); note(how ? `حُفظ الحساب (${how}) — محاكاة` : 'أجّل حفظ الحساب (مسموح هنا)'); go('checking'); };
  return (
    <section className="r1 flow m-center" style={brandVars(s.live)}>
      <Brand small />
      <h1 className="title">احفظ حسابك</h1>
      <p className="lead">احفظ حسابك لتعود إليه بسهولة من أي جوال، وتبقى أخبارك وعلاقاتك وبياناتك معك.</p>
      <button type="button" className="btn primary" onClick={() => done('Google')}>المتابعة باستخدام Google</button>
      <button type="button" className="btn quiet" onClick={() => done('البريد')}>البريد الإلكتروني</button>
      <button type="button" className="btn quiet small" onClick={() => done(null)}>لاحقًا</button>
    </section>
  );
}

/** Journey D: the previous Qorbaa account is reused (one-time handoff between the two addresses), never duplicated. */
export function Handoff() {
  const [busy, setBusy] = useState(false);
  const go2 = (how: string) => { setBusy(true); setTimeout(() => { set({ signedIn: true, account: true }); note(how === 'qurba' ? 'نُقل الدخول من قربى بتذكرة لمرة واحدة، دون حساب جديد' : `دخل بحسابه السابق (${how})`); go('checking'); }, 900); };
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">لك حساب في قُربى</h1>
      <p className="lead">ادخل به، فتبقى بياناتك وعلاقاتك وإعداداتك كما هي.</p>
      {busy ? <p className="note" role="status">نتحقق من دخولك… <Sim /></p> : <>
        <button type="button" className="btn primary" onClick={() => go2('qurba')}>المتابعة بحسابي في قُربى</button>
        <button type="button" className="btn quiet" onClick={() => go2('Google')}>المتابعة باستخدام Google</button>
      </>}
    </section>
  );
}

export function Checking() {
  const s = useStore();
  useEffect(() => {
    const t = setTimeout(() => {
      const x = get();
      if (x.eligibility === 'eligible') return bind();
      if (x.eligibility === 'multi') return go('choose-app');
      if (x.push === 'local' && x.eligibility !== 'pending') { set({ push: 'none' }); note('أُلغي الاشتراك المحلي لهذا التطبيق (لم تثبت الأهلية)'); }
      go(x.eligibility);
    }, 1000);
    return () => clearTimeout(t);
  }, []);
  return <section className="r1 flow m-center"><Brand small /><p className="lead" role="status">نتأكد من مكانك في عائلة {s.live.short}…</p><Sim>تحقق الخادم</Sim></section>;
}
function bind() {
  const x = get();
  set({ verified: true, joined: x.joined + 1 });
  if (x.push === 'local') { set({ push: 'bound' }); note('رُبط اشتراك الإشعارات بالحساب وبتطبيق العائلة بعد التحقق'); }
  go('welcome');
}

export function Pending() {
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">علاقتك بالعائلة تحت التأكيد</h1>
      <p className="lead">صلتك بالعائلة عن طريق الزواج أو الأبناء، فيؤكدها أقاربك قبل الربط.</p>
      <ul className="con-list m-left"><li>نطلب التأكيد من ٣ أقارب كحد أقصى في كل دفعة.</li><li>دفعتان على الأكثر، خلال ٧ أيام.</li><li>أي اعتراض يوقف الربط، ونخبرك.</li></ul>
      <button type="button" className="btn primary" onClick={qurba}>تابع عبر قربى العام</button>
      <button type="button" className="btn quiet" onClick={() => { note('يضيف زوجته وأبناءه في نطاقه الشخصي أثناء التأكيد'); addFor('me'); }}>أضف زوجتك وأبناءك الآن</button>
      <p className="hint">تبقى إضافاتك في نطاقك الشخصي، ولا تتكرر بعد التأكيد. لا يُفعَّل تطبيق العائلة ولا إشعاراته قبل التأكيد.</p>
    </section>
  );
}
export function NonLineage() {
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">أهلًا بك بين أقاربك</h1>
      <p className="lead">تحققنا منك: لست من نسب عائلة {useStore().live.short}، لكنك قريب لها (بالمصاهرة أو من جهة الأم). تطبيق العائلة لأهل نسبها، وأقاربك كلهم حولك في قُربى العام.</p>
      <button type="button" className="btn primary" onClick={qurba}>تابع إلى أقاربك في قُربى العام</button>
      <p className="hint">ما الخطوة التالية؟ ترى أقاربك من جميع الجهات بحسب خصوصية كل منهم، وتستطيع إضافة أقاربك المباشرين.</p>
      <div className="card flow"><b>ولماذا لا تجمع أفراد عائلتك أيضًا؟</b><p className="hint">كن صاحب المبادرة في عائلتك.</p>
        <button type="button" className="btn gold small" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); beginIntent('app'); }}>أنشئ تطبيق عائلتكم</button></div>
    </section>
  );
}
export function Unmatched() {
  return (
    <section className="r1 flow m-center">
      <h1 className="title">رحلتك مع قُربى تبدأ هنا</h1>
      <p className="lead">لم نجد مكانك في شجرة هذه العائلة. لم يُربط بك شيء، ودعوتك ما زالت صالحة إن أضافك أحد أقاربك لاحقًا.</p>
      <button type="button" className="btn quiet" onClick={() => { note('طلب من صاحب الدعوة أن يضيفه في الشجرة'); banner('أُرسل الطلب', 'يصل إلى صاحب الدعوة ليضيفك في مكانك'); }}>اطلب من صاحب الدعوة إضافتك</button>
      <button type="button" className="btn primary" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); beginIntent('tree'); }}>استورد أو أنشئ شجرة عائلتك</button>
      <button type="button" className="btn quiet" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); beginIntent('join'); }}>ابحث عن عائلتك وانضم إليها</button>
    </section>
  );
}
export function ChooseApp() {
  const [pick, setPick] = useState<string | null>(null);
  const apps = ['تطبيق عائلة الوادي', 'تطبيق عائلة الراشد'];
  return (
    <section className="r1 flow">
      <h1 className="title">اختر تطبيقك الأساسي</h1>
      <p className="hint">أنت من أهل أكثر من تطبيق عائلة. اختر واحدًا تصلك إشعاراته، ويبقى أقاربك في الجهتين متاحين لك في قُربى.</p>
      <fieldset className="choice"><legend className="sr">التطبيق</legend>{apps.map(a => <label key={a} className="choice-item"><input type="radio" name="app" checked={pick === a} onChange={() => setPick(a)} />{a}</label>)}</fieldset>
      <button type="button" className="btn primary" disabled={!pick} onClick={() => { note(`اختار «${pick}» تطبيقًا أساسيًا`); bind(); }}>اعتمد اختياري</button>
    </section>
  );
}

const PROBLEMS: Record<string, [string, string]> = {
  'inv-expired': ['انتهت صلاحية هذه الدعوة', 'اطلب من قريبك رابطًا جديدًا. لم يُستعمل شيء من بياناتك.'],
  'inv-used': ['استُعملت هذه الدعوة من قبل', 'إن كنت أنت من استعملها فادخل بحسابك، وإلا فاطلب من قريبك دعوة جديدة.'],
  'inv-notmine': ['شكرًا لإبلاغنا', 'أخبرنا صاحب الدعوة أنها وصلت إلى غير صاحبها. لم يُربط بك شيء.'],
};
export function InviteProblem() {
  const s = useStore();
  const [t, d] = PROBLEMS[s.screen] ?? PROBLEMS['inv-expired']!;
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">{t}</h1>
      <p className="lead">{d}</p>
      {s.screen === 'inv-used' && <button type="button" className="btn primary" onClick={() => { set({ journey: 'D' }); go('handoff'); }}>ادخل بحسابك</button>}
      <button type="button" className={s.screen === 'inv-used' ? 'btn quiet' : 'btn primary'} onClick={qurba}>تابع عبر قربى العام</button>
    </section>
  );
}

export function Welcome() {
  const s = useStore();
  const c = s.live;
  const sent = useRef(false);
  const news = !c.hidden.includes('feed');
  useEffect(() => { if (sent.current || s.push !== 'bound') return; sent.current = true; const t = setTimeout(() => banner(c.notifName, 'لديك إشعار جديد'), 1600); return () => clearTimeout(t); }, []);
  const who = s.journey === 'D' ? 'تركي' : 'فيصل';
  return (
    <section className="r1 flow m-center" style={brandVars(c)}>
      <div className="pv-cover" style={{ background: COVERS[c.cover] }}><span>{c.welcome}</span></div>
      <Brand small />
      <h1 className="title">حيّاك الله يا {who}</h1>
      <p className="lead">أصبحت الآن أقرب إلى أهلك وأقاربك.</p>
      <p className="m-proof">{ar(42)} من أقاربك في شجرة العائلة، تعرّف عليهم واكتشف صلتك بهم</p>
      {s.journey === 'D' && <p className="hint">حسابك وبياناتك وعلاقاتك كما هي.</p>}
      <p className="hint">{s.push === 'bound' ? '✓ إشعارات العائلة مفعّلة' : s.push === 'exception' ? 'الإشعارات غير مفعّلة على هذا الجهاز (استثناء موثّق)' : 'الإشعارات غير مفعّلة'}</p>
      <button type="button" className="btn primary" onClick={() => go('relatives')}>تصفح أقاربي الآن</button>
      <button type="button" className="btn quiet" onClick={() => go('real:/tree')}>اعرض مكانك في الشجرة</button>
      {news && <button type="button" className="btn quiet" onClick={() => go('real:/feed')}>أخبار العائلة</button>}
      <button type="button" className="m-ring" onClick={() => go('completion')}><Ring value={completion(s)} size={48} /><span>أكمل بيانات عائلتك <small>(اختياري)</small></span></button>
    </section>
  );
}

export function Suspended() {
  const s = useStore();
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">تطبيق {s.live.short} متوقف حاليًا</h1>
      <p className="lead">بيانات العائلة محفوظة كلها، وتستطيع الوصول إليها في قُربى العام بحسب صلاحياتك. لا تصل إشعارات التطبيق أثناء التوقف.</p>
      <button type="button" className="btn primary" onClick={qurba}>تابع عبر قربى العام</button>
    </section>
  );
}

export function Offline() {
  return (
    <section className="r1 flow m-center">
      <Brand small />
      <h1 className="title">أنت دون اتصال</h1>
      <p className="lead">تظهر أخبار العائلة وبياناتها حين يعود الاتصال، وتكمل من حيث توقفت. لا نحفظ بيانات العائلة الخاصة على الجهاز.</p>
      <button type="button" className="btn primary" onClick={() => set({ offline: false })}>أعد المحاولة</button>
    </section>
  );
}

export const startC = () => start('C');

/** Notifications revoked later (in the phone's settings): membership is kept; the app says so and how to re-enable. */
export function PushRevoked() {
  const s = useStore();
  return (
    <section className="r1 flow m-center" style={brandVars(s.live)}>
      <Brand small />
      <h1 className="title">توقفت إشعارات العائلة على هذا الجوال</h1>
      <p className="lead">أُوقف الإذن من إعدادات الجوال. عضويتك وبياناتك كما هي، لكن لن تصلك أخبار العائلة ومناسباتها حتى تعيد تفعيلها.</p>
      {s.live.policy === 'mandatory' && <p className="note">اختارت عائلتك أن تكون الإشعارات جزءًا من الانضمام إلى تطبيقها.</p>}
      <button type="button" className="btn primary" onClick={() => openSheet('settings-help')}>كيف أعيد تفعيلها؟</button>
      <button type="button" className="btn quiet" onClick={() => { set({ push: 'bound' }); note('أعاد تفعيل الإشعارات من الإعدادات'); go('real:/feed'); }}>فعّلتها <Sim /></button>
      <button type="button" className="btn quiet small" onClick={() => go('real:/feed')}>لاحقًا</button>
    </section>
  );
}

/** General Qorbaa after leaving the family app's path: the invite context is kept and the next steps are explained. */
export function General() {
  const s = useStore();
  return (
    <section className="r1 flow">
      <p className="ctx-chip">محفوظ: {s.inviteCtx || 'دعوتك'}</p>
      <h1 className="title">أنت في قُربى العام</h1>
      <p className="lead">قُربى العام فيه شجرة عائلتك وأقاربك وخدماتها كلها. نبقي دعوتك محفوظة، فلا تحتاج أن تطلبها من جديد.</p>
      {!s.verified && s.eligibility === 'eligible' && <button type="button" className="btn primary" onClick={() => { note('يكمل التحقق من مكانه في قُربى العام'); go(s.inviteKind === 'personal' ? 'personal' : 'verify'); }}>أكمل التعرف على مكانك في الشجرة</button>}
      <button type="button" className={!s.verified && s.eligibility === 'eligible' ? 'btn quiet' : 'btn primary'} onClick={() => go('real:/tree')}>تصفح أقاربك</button>
      {!s.installed && s.live.policy && <p className="hint">التحقق من هويتك ومن انتمائك لا يتغير بالانتقال إلى قُربى العام.</p>}
      <div className="card flow"><b>ما الذي يمكنك فعله؟</b>
        <ul className="hint"><li>تعود إلى تطبيق العائلة متى شئت بفتح الدعوة نفسها.</li><li>إن لم تكن من نسب هذه العائلة: ابدأ شجرة عائلتك أو تطبيقها.</li></ul>
        <button type="button" className="btn quiet small" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); beginIntent('tree'); }}>ابدأ شجرة عائلتك</button>
        <button type="button" className="btn quiet small" onClick={() => { set({ host: 'qorbaa', chrome: 'browser' }); beginIntent('app'); }}>أنشئ تطبيق عائلتكم</button></div>
    </section>
  );
}
