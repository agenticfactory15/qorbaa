// U05: «تطبيق عائلتكم أصبح جاهزًا للمعاينة!» — a ready default (name, icon, address from the family), the preview
// first, advanced customization collapsed. Checks before publishing: name, address (format, availability, and the
// owner's lock: changeable only before anyone installs; unknown install state counts as installed), contrast and the
// entitlement. Publishing may be pending (not success) or fail. After publishing, edits are a draft and a new version.
import { useState } from 'react';
import { AppIcon, COVERS, contrast, Sim, SYMBOLS, brandVars } from './ui';
import { publishNow } from './founder';
import { banner } from './device';
import { CORE_MODULES, go, note, OPTIONAL_MODULES, THEMES, set, themeOf, useStore, type AppConfig, type State } from './store';

const PREVIEWS = ['الشاشة الرئيسية', 'التحميل', 'الدخول', 'التطبيق', 'واتساب', 'الإشعار'] as const;
const PV_LABEL: Record<(typeof PREVIEWS)[number], string> = { 'الشاشة الرئيسية': 'على شاشة الجوال', 'التحميل': 'عند فتحه', 'الدخول': 'شاشة الدخول', 'التطبيق': 'داخل التطبيق', 'واتساب': 'رابط واتساب', 'الإشعار': 'الإشعار' };
const TAKEN = ['alrashid', 'alsalem', 'family', 'admin', 'www'];
export const SLUG_WARNING = 'اختر عنوان تطبيق عائلتكم بعناية. لا يمكن تغييره بعد أن يثبّت أحد أفراد العائلة التطبيق، لأن العنوان مرتبط بتطبيقات أفراد العائلة على جوالاتهم.';
/** The owner's decision 2: locked once anyone installed (admin included); an unknown state is treated as installed. */
export const slugLocked = (s: State) => s.published && s.installState !== 'none';
export const slugLockReason = (s: State) => s.installState === 'unknown'
  ? 'لا نستطيع التأكد الآن من أن أحدًا لم يثبّت التطبيق، فيبقى العنوان ثابتًا احتياطًا.'
  : 'ثبّت أفراد من العائلة التطبيق، والعنوان مرتبط بتطبيقاتهم على جوالاتهم، فلا يمكن تغييره.';

/** How the app will look; the news card and the navigation follow the modules shown. */
export function Preview({ c, initial = 'الشاشة الرئيسية' }: { c: AppConfig; initial?: (typeof PREVIEWS)[number] }) {
  const [tab, setTab] = useState<(typeof PREVIEWS)[number]>(initial);
  const co = c.brand === 'co';
  const on = (k: string) => !c.hidden.includes(k);
  return (
    <div className="pv" style={brandVars(c)}>
      <h2 className="subtitle">شاهد كيف سيظهر تطبيق عائلتكم</h2>
      <div className="pv-tabs seg" role="tablist" aria-label="أماكن ظهور التطبيق">{PREVIEWS.map(p => <button key={p} type="button" role="tab" aria-selected={tab === p} onClick={() => setTab(p)}><span aria-hidden="true">👁 </span>{PV_LABEL[p]}</button>)}</div>
      <div className="pv-phone" aria-label={`معاينة: ${tab}`}>
        {tab === 'الشاشة الرئيسية' && <div className="pv-home"><div className="pv-grid">
          {['#34C759', '#25D366', '#5856D6'].map(b => <span key={b} className="hs-plain" style={{ background: b }} />)}
          <span className="pv-app"><AppIcon c={c} size={52} /><small>{c.short}</small></span></div></div>}
        {tab === 'التحميل' && <div className="pv-splash" style={{ background: c.primary }}><AppIcon c={c} size={88} /><b>{c.name}</b>{co && <small>بدعم قُربى</small>}</div>}
        {tab === 'الدخول' && <div className="pv-signin"><div className="pv-cover" style={{ background: COVERS[c.cover] }} /><AppIcon c={c} size={60} /><b>{c.name}</b><p>{c.welcome}</p>
          <span className="pv-btn">المتابعة باستخدام Google</span><span className="pv-btn ghost">البريد الإلكتروني</span>
          <small>{co ? 'بدعم قُربى · ' : ''}الخصوصية · مشغّل الخدمة</small></div>}
        {tab === 'التطبيق' && <div className="pv-app-home"><div className="pv-top"><AppIcon c={c} size={28} /><b>{c.short}</b></div>
          <div className="pv-cover small" style={{ background: COVERS[c.cover] }}><span>{c.welcome}</span></div>
          <div className="pv-cards"><div className="pv-card"><b>شجرة العائلة</b><span>٢٤٨ فردًا · ٧ أجيال</span></div>
            {on('feed') && <div className="pv-card"><b>أخبار الأقارب</b><span>تخرّج عبدالعزيز من كلية الطب</span></div>}
            {on('gatherings') && <div className="pv-card"><b>لقاء العائلة</b><span>الجمعة بعد العصر</span></div>}</div>
          <div className="pv-nav">{['الرئيسية', 'الشجرة', ...OPTIONAL_MODULES.filter(m => ['feed', 'games', 'ihsan'].includes(m.key) && on(m.key)).map(m => m.label.split(' ')[0])].map(x => <span key={x}>{x}</span>)}</div></div>}
        {tab === 'واتساب' && <div className="pv-wa"><div className="wa-bubble"><div className="wa-preview"><AppIcon c={c} size={48} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
          <p dir="ltr" className="wa-link">https://{c.slug}.qorbaa.com/f/{c.slug}</p></div><small className="hint">المعاينة لا تعرض أي اسم أو بيانات شخصية.</small></div>}
        {tab === 'الإشعار' && <div className="pv-notif"><div className="dev-banner static"><AppIcon c={c} size={36} /><div><b>{c.notifName}</b><span>لديك إشعار جديد</span></div></div>
          <small className="hint">نص الإشعار عام دائمًا، ويُفتح التفصيل داخل التطبيق.</small></div>}
      </div>
      <p className="hint">معاينة فقط: لا تثبّت شيئًا ولا تنشر. يمكنك تعديل الاسم والسمة والشعار والغلاف والرسائل الظاهرة فيها من الأسفل.</p>
      <p className="hint">قد تتأخر أيقونة التطبيق واسمه على الجوالات المثبَّت عليها حتى يحدّثها النظام <Sim /></p>
    </div>
  );
}

/** Everything that blocks publishing, in plain words. */
function problems(s: State, slugOk: boolean | null) {
  const c = s.draft, p: string[] = [];
  if (!c.name.trim()) p.push('اكتب اسم التطبيق.');
  if (!c.short.trim()) p.push('اكتب الاسم المختصر الذي يظهر تحت الأيقونة.');
  if (!/^[a-z][a-z0-9-]{2,29}$/.test(c.slug)) p.push('العنوان من ٣ أحرف إنجليزية صغيرة أو أرقام على الأقل، يبدأ بحرف.');
  else if (slugOk === false) p.push('العنوان محجوز. جرّب عنوانًا آخر.');
  if (contrast(c.primary, '#FFFFFF') < 4.5) p.push('اللون الأساسي فاتح، فلا يُقرأ النص الأبيض عليه. اختر لونًا أغمق.');
  if (s.entitlement === 'expired' || s.entitlement === 'suspended') p.push('اشتراك العائلة لا يسمح بالنشر الآن. راجع حالة الاشتراك في لوحة التطبيق.');
  return p;
}

/** «ساعدني في تصميم شعار»: a ready prompt to paste into any AI image tool (no paid integration). */
export const logoPrompt = (c: AppConfig) => `صمّم شعارًا لتطبيق عائلة سعودية اسمه «${c.short}».
- مربع بمقاس 1024×1024 بكسل، بخلفية بلون ${c.primary} وعناصر بلون ${c.secondary}.
- اكتب اسم العائلة «${c.short}» بخط عربي واضح، يبقى مقروءًا حين تصغر الأيقونة على شاشة الجوال (48 بكسل).
- اترك مساحة آمنة فارغة حول العناصر لا تقل عن ١٠٪ من كل جهة، لأن الجوال قد يقص الحواف أو يدوّرها.
- بسيط ومحترم، دون صور أشخاص أو وجوه، ودون نصوص أخرى.`;

/** Where the cover appears, before choosing one. */
const CoverWhere = ({ c }: { c: AppConfig }) => (
  <div className="cover-where" style={brandVars(c)} aria-label="مكان الغلاف: أعلى شاشة الدخول وأعلى الصفحة الرئيسية للتطبيق">
    <div className="cw-phone"><div className="cw-cover" style={{ background: COVERS[c.cover] }}><span>الغلاف</span></div><i /><i /><i /></div>
    <div className="cw-phone"><div className="cw-top" /><div className="cw-cover small" style={{ background: COVERS[c.cover] }}><span>الغلاف</span></div><i /><i /></div>
    <p className="hint">يظهر الغلاف أعلى شاشة الدخول، وأعلى الصفحة الرئيسية للتطبيق خلف رسالة الترحيب، ليعطي التطبيق طابع عائلتكم.</p>
  </div>
);

/** Each message with where it appears and a preview in its place. */
function MessageField({ label, where, value, rows, max, onChange, preview }: { label: string; where: string; value: string; rows: number; max: number; onChange: (v: string) => void; preview: JSX.Element }) {
  return (
    <div className="msg-field">
      <label className="field"><span>{label}</span><small className="hint">{where}</small><textarea className="textarea" rows={rows} maxLength={max} value={value} onChange={e => onChange(e.target.value)} /></label>
      <div className="msg-pv" aria-label={`معاينة: ${label}`}>{preview}</div>
    </div>
  );
}

export function Wizard() {
  const s = useStore();
  const c = s.draft;
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState(false);
  const [ai, setAi] = useState(false);
  const up = (p: Partial<AppConfig>) => set(x => ({ draft: { ...x.draft, ...p } }));
  const first = !s.published;
  const changed = JSON.stringify(s.draft) !== JSON.stringify(s.live);
  const locked = slugLocked(s);
  const slugOk = c.slug === s.live.slug && s.published ? true : TAKEN.includes(c.slug) ? false : null;
  const blockers = problems(s, slugOk);
  const theme = themeOf(c);
  function publish() {
    setConfirm(false);
    if (s.publishResult === 'error') { setErr(true); note('تعذّر النشر (خطأ من الخادم)؛ لم يتغير شيء'); return; }
    if (s.publishResult === 'pending' && first) { note('طلب النشر قيد المعالجة'); return go('publish-pending'); }
    publishNow();
  }
  return (
    <section className="r1 flow wizard">
      <h1 className="title">{first ? 'تطبيق عائلتكم أصبح جاهزًا للمعاينة!' : 'تعديل هوية التطبيق'}</h1>
      <p className="lead">{first ? 'جهّزناه بإعدادات مناسبة من اسم عائلتكم. يمكنك اعتماده كما هو، أو تخصيصه.' : 'التعديلات مسودة لا يراها أحد حتى تنشرها.'}</p>
      <div className="wz-summary"><AppIcon c={c} size={64} /><div><b>{c.name}</b><small dir="ltr">{c.slug}.qorbaa.com</small><small>السمة: {theme.name} · {c.brand === 'co' ? 'هوية مشتركة مع قُربى' : 'هوية العائلة المستقلة'}</small></div></div>
      <Preview c={c} />
      <button type="button" className="btn quiet" onClick={() => { set({ previewing: true, host: 'family', chrome: 'standalone' }); note('فتح معاينة تطبيق عائلته (المسودة)'); go('real:/feed'); }}>معاينة تطبيق عائلتكم</button>

      <section className="flow" aria-labelledby="theme-h">
        <h2 className="subtitle" id="theme-h">سمة التطبيق</h2>
        <p className="hint">تغيّر السمة المظهر كله: الخلفية والبطاقات والأزرار والنصوص والقائمة. تتغير المعاينة أعلاه مباشرة.</p>
        <div className="themes" role="radiogroup" aria-label="السمات الجاهزة">{THEMES.map((t, i) => (
          <button key={t.name} type="button" role="radio" aria-checked={c.theme === i} className="theme-opt" onClick={() => { up({ theme: i, primary: t.primary, secondary: t.secondary }); note(`اختار سمة «${t.name}»`); }}>
            <span className="th-mini" style={{ background: t.paper, borderColor: t.line }}><i style={{ background: t.primary }} /><em style={{ background: t.surface, borderColor: t.line }}><u style={{ background: t.secondary }} /></em><i className="th-nav" style={{ background: t.surface, borderColor: t.line, color: t.primary }} /></span>
            <small>{t.name}</small></button>))}</div>
      </section>

      <section className="flow" aria-labelledby="logo-h">
        <h2 className="subtitle" id="logo-h">الشعار</h2>
        <div className="logo-row"><AppIcon c={c} size={72} /><div className="pv-home mini"><span className="pv-app"><AppIcon c={c} size={44} /><small>{c.short}</small></span></div></div>
        <div className="seg" role="radiogroup" aria-label="نوع الشعار">
          {([['name', 'اسم العائلة فقط'], ['symbol', 'الاسم مع رمز'], ['upload', 'شعار العائلة الخاص']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={c.logoMode === k} onClick={() => up(k === 'upload' && !c.logo ? { logoMode: k, logo: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#F7F2E9"/><path d="M50 15 L85 50 L50 85 L15 50Z" fill="' + c.primary + '"/><circle cx="50" cy="50" r="14" fill="' + c.secondary + '"/></svg>') } : { logoMode: k })}>{l}</button>))}</div>
        {c.logoMode === 'name' && <p className="hint">لا يلزم رمز: يُكتب اسم العائلة بألوان السمة، ويبقى مقروءًا على شاشة الجوال.</p>}
        {c.logoMode === 'symbol' && <fieldset className="choice"><legend>الرمز</legend><div className="chips">{SYMBOLS.map((n, i) => <button key={n} type="button" aria-pressed={c.symbol === i} onClick={() => up({ symbol: i })}>{n}</button>)}</div></fieldset>}
        {c.logoMode === 'upload' && <p className="hint">رُفع شعار العائلة <Sim>منتقي الصور</Sim>. يُفضّل مربعًا بمقاس ١٠٢٤×١٠٢٤ بخلفية غير شفافة.</p>}
        <button type="button" className="btn quiet small" aria-expanded={ai} onClick={() => setAi(!ai)}>ساعدني في تصميم شعار</button>
        {ai && <div className="card flow"><p className="hint">انسخ هذا الوصف والصقه في أي أداة ذكاء اصطناعي لتوليد الصور، ثم ارفع الشعار هنا. لا نرسل شيئًا إلى أي أداة.</p>
          <pre className="ai-prompt" dir="rtl">{logoPrompt(c)}</pre>
          <button type="button" className="btn quiet small" onClick={() => { try { void navigator.clipboard?.writeText(logoPrompt(c)).catch(() => {}); } catch { /* blocked */ } note('نُسخ وصف الشعار'); banner('نُسخ', 'الصق الوصف في أداة الذكاء الاصطناعي'); }}>انسخ الوصف</button></div>}
      </section>

      <section className="flow" aria-label="الأساس">
        <label className="field"><span>اسم التطبيق</span><input value={c.name} maxLength={30} onChange={e => up({ name: e.target.value })} /></label>
        <label className="field"><span>الاسم المختصر <small className="hint">(تحت الأيقونة، ١٢ حرفًا)</small></span><input value={c.short} maxLength={12} onChange={e => up({ short: e.target.value })} /></label>
        <label className="field"><span>عنوان التطبيق</span>
          <div className="slug" dir="ltr"><input value={c.slug} readOnly={locked} aria-readonly={locked} aria-describedby="slug-note" onChange={e => up({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /><span>.qorbaa.com</span></div></label>
        <ol className="lock-path" aria-label="متى يُقفل العنوان"><li className={!locked ? 'on' : ''}><span aria-hidden="true">🔓</span> قبل أول تثبيت: يمكن تغييره</li><li className={locked ? 'on' : ''}><span aria-hidden="true">🔒</span> بعد أول تثبيت: ثابت نهائيًا</li></ol>
        {locked ? <p id="slug-note" className="note">العنوان ثابت: {slugLockReason(s)}</p> : <p id="slug-note" className="warn">{SLUG_WARNING}</p>}
        {!locked && slugOk === false && <p className="alert" role="alert">العنوان محجوز. جرّب عنوانًا آخر.</p>}
      </section>

      <details className="r1-adv"><summary>تخصيص متقدم: الألوان والغلاف والرسائل والإعدادات</summary><div className="flow">
        <fieldset className="choice"><legend>ألوان مخصصة</legend>
          <p className="hint">لمن يريد لونين بعينهما بدل السمات الجاهزة. نتحقق من وضوح النص على اللون الأساسي.</p>
          <div className="row-actions"><label className="field"><span>اللون الأساسي</span><input type="color" value={c.primary} onChange={e => up({ primary: e.target.value, theme: -1 })} /></label>
            <label className="field"><span>اللون الثانوي</span><input type="color" value={c.secondary} onChange={e => up({ secondary: e.target.value, theme: -1 })} /></label></div>
          <small className={contrast(c.primary, '#FFFFFF') < 4.5 ? 'alert' : 'hint'}>وضوح النص الأبيض على اللون الأساسي: {contrast(c.primary, '#FFFFFF') < 4.5 ? 'ضعيف، اختر لونًا أغمق' : 'جيد'}</small></fieldset>
        <fieldset className="choice"><legend>غلاف العائلة</legend>
          <CoverWhere c={c} />
          <div className="chips">{COVERS.map((g, i) => <button key={i} type="button" aria-pressed={c.cover === i} aria-label={`غلاف ${i + 1}`} className="cover-chip" style={{ ...brandVars(c), background: g }} onClick={() => up({ cover: i })} />)}</div></fieldset>
        <fieldset className="choice"><legend>الرسائل</legend>
          <MessageField label="رسالة الترحيب" where="تظهر لكل فرد عند دخوله التطبيق." value={c.welcome} rows={2} max={90} onChange={v => up({ welcome: v })}
            preview={<div className="pv-signin mini" style={brandVars(c)}><div className="pv-cover" style={{ background: COVERS[c.cover] }} /><AppIcon c={c} size={32} /><b>{c.name}</b><p>{c.welcome}</p></div>} />
          <MessageField label="نص معاينة الرابط" where="يظهر تحت اسم التطبيق حين يُشارك رابطه في واتساب." value={c.invite} rows={2} max={120} onChange={v => up({ invite: v })}
            preview={<div className="wa-preview"><AppIcon c={c} size={40} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>} />
          <MessageField label="نص الدعوة" where="النص الذي ترسله أنت (أو أي مشرف) مع الرابط إلى أفراد العائلة. يمكن تعديله عند كل مشاركة." value={c.message} rows={4} max={600} onChange={v => up({ message: v })}
            preview={<div className="wa-bubble out"><p>{c.message}</p><p dir="ltr" className="wa-link">https://{c.slug}.qorbaa.com/f/{c.slug}</p></div>} />
          <label className="field"><span>اسم المرسل في الإشعارات</span><small className="hint">يظهر أعلى كل إشعار على شاشة الجوال.</small><input value={c.notifName} maxLength={24} onChange={e => up({ notifName: e.target.value })} /></label>
        </fieldset>
        <fieldset className="choice"><legend>هل تشترط على أفراد العائلة تفعيل الإشعارات عند انضمامهم إلى تطبيق العائلة؟</legend>
          <label className="choice-item"><input type="radio" checked={c.policy === 'mandatory'} onChange={() => up({ policy: 'mandatory' })} /><span><b>مطلوب</b> <small className="muted">(الافتراضي)</small><br /><small className="hint">تفعيل الإشعارات جزء من الانضمام إلى التطبيق المستقل، فتصل أخبار العائلة ومناسباتها للجميع. تبقى الاستثناءات المعتمدة: الأجهزة التي لا تدعم الإشعارات، ومن رفضها يتابع عبر قُربى العام.</small></span></label>
          <label className="choice-item"><input type="radio" checked={c.policy === 'optional'} onChange={() => up({ policy: 'optional' })} /><span><b>اختياري</b><br /><small className="hint">ينضم الفرد ويؤجل تفعيل الإشعارات إن شاء.</small></span></label></fieldset>
        <fieldset className="choice"><legend>أقسام تظهر في التطبيق</legend>
          {OPTIONAL_MODULES.map(m => <label key={m.key} className="choice-item"><input type="checkbox" checked={!c.hidden.includes(m.key)} onChange={e => up({ hidden: e.target.checked ? c.hidden.filter(h => h !== m.key) : [...c.hidden, m.key] })} />{m.label}</label>)}
          <small className="hint">الإخفاء يزيل القسم من قائمة التطبيق فقط، ولا يغيّر صلاحيات أحد. وتبقى دائمًا: {CORE_MODULES.join('، ')}.</small></fieldset>
        <fieldset className="choice"><legend>الهوية</legend>
          <label className="choice-item"><input type="radio" checked={c.brand === 'co'} onChange={() => up({ brand: 'co' })} /><span><b>مشتركة مع قُربى</b> <small className="muted">(الافتراضي)</small><br /><small className="hint">تظهر «بدعم قُربى» في شاشة التحميل والدخول.</small></span></label>
          <label className="choice-item"><input type="radio" checked={c.brand === 'white'} onChange={() => up({ brand: 'white' })} /><span><b>هوية العائلة المستقلة</b><br /><small className="hint">لا تظهر «بدعم قُربى». تبقى صفحات الخصوصية ومشغّل الخدمة ظاهرة دائمًا.</small></span></label></fieldset>
      </div></details>
      {blockers.length > 0 && <ul className="alert wz-block" role="alert">{blockers.map(b => <li key={b}>{b}</li>)}</ul>}
      {err && <p className="alert" role="alert">تعذّر النشر الآن، ولم يتغير شيء. <button type="button" className="btn quiet small" onClick={() => { setErr(false); set({ publishResult: 'ok' }); }}>أعد المحاولة</button></p>}
      <div className="r1-next sticky">
        {first ? <button type="button" className="btn primary" disabled={blockers.length > 0} onClick={() => setConfirm(true)}>انشر التطبيق</button>
          : <button type="button" className="btn primary" disabled={!changed || blockers.length > 0} onClick={() => setConfirm(true)}>{changed ? 'انشر التعديلات' : 'لا تعديلات بعد'}</button>}
        {!first && changed && <button type="button" className="btn quiet small" onClick={() => set(x => ({ draft: x.live }))}>تجاهل المسودة</button>}
        {!first && <button type="button" className="btn quiet small" onClick={() => go('console')}>رجوع إلى لوحة التطبيق</button>}
      </div>
      {confirm && <div className="dev-scrim" role="dialog" aria-modal="true" aria-labelledby="pub-h"><div className="os-sheet">
        <h2 id="pub-h" className="subtitle">{first ? 'نشر التطبيق' : 'نشر التعديلات'}</h2>
        <div className="os-app"><AppIcon c={c} size={56} /><div><b>{c.name}</b><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
        <p className="hint">{first ? 'يصبح التطبيق متاحًا على عنوانه، وتبقى شجرتكم وأعضاؤكم وبياناتكم كما هي في قُربى.' : 'تُحفظ نسخة جديدة، ويمكنك التراجع إلى أي نسخة سابقة.'}</p>
        {first && <p className="warn">{SLUG_WARNING}</p>}
        <div className="os-actions"><button type="button" onClick={() => setConfirm(false)}>رجوع</button><button type="button" className="os-primary" onClick={publish}>{first ? 'انشر' : 'انشر التعديلات'}</button></div>
      </div></div>}
    </section>
  );
}
