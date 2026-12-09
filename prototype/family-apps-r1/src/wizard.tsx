// «خصص تطبيقك»: one setup screen for the new founder (A), the existing moderator (B) and later edits (F). Everything is
// pre-filled from the family, so «انشر» works at once; each change shows in the live preview. After publishing,
// edits stay a draft until «انشر التعديلات» (a new version; rollback in the console).
import { useState } from 'react';
import { AppIcon, COVERS, contrast, Sim, SYMBOLS, brandVars } from './ui';
import { CORE_MODULES, get, go, note, OPTIONAL_MODULES, PALETTES, set, useStore, type AppConfig } from './store';

const TABS = ['الأساس', 'الشعار والألوان', 'الرسائل', 'الإعدادات'] as const;
const PREVIEWS = ['الشاشة الرئيسية', 'التحميل', 'الدخول', 'التطبيق', 'واتساب', 'الإشعار'] as const;
const TAKEN = ['alrashid', 'alsalem', 'family', 'admin', 'www'];

/** How the app will look, from the configuration given (used in the wizard and the console). */
export function Preview({ c, initial = 'الشاشة الرئيسية' }: { c: AppConfig; initial?: (typeof PREVIEWS)[number] }) {
  const [tab, setTab] = useState<(typeof PREVIEWS)[number]>(initial);
  const co = c.brand === 'co';
  return (
    <div className="pv" style={brandVars(c)}>
      <div className="chips pv-tabs" role="tablist">{PREVIEWS.map(p => <button key={p} type="button" role="tab" aria-selected={tab === p} onClick={() => setTab(p)}>{p}</button>)}</div>
      <div className="pv-phone" aria-label={`معاينة: ${tab}`}>
        {tab === 'الشاشة الرئيسية' && <div className="pv-home"><div className="pv-grid">
          {['#34C759', '#25D366', '#5856D6'].map(b => <span key={b} className="hs-plain" style={{ background: b }} />)}
          <span className="pv-app"><AppIcon c={c} size={52} /><small>{c.short}</small></span></div></div>}
        {tab === 'التحميل' && <div className="pv-splash" style={{ background: c.primary }}><AppIcon c={c} size={88} /><b>{c.name}</b>{co && <small>بدعم قُربى</small>}</div>}
        {tab === 'الدخول' && <div className="pv-signin"><div className="pv-cover" style={{ background: COVERS[c.cover] }} /><AppIcon c={c} size={60} /><b>{c.name}</b><p>{c.welcome}</p>
          <span className="pv-btn">المتابعة باستخدام Google</span><span className="pv-btn ghost">البريد الإلكتروني</span>{co && <small>بدعم قُربى · الخصوصية</small>}{!co && <small>الخصوصية · مشغّل الخدمة</small>}</div>}
        {tab === 'التطبيق' && <div className="pv-app-home"><div className="pv-top"><AppIcon c={c} size={28} /><b>{c.short}</b></div>
          <div className="pv-cover small" style={{ background: COVERS[c.cover] }}><span>{c.welcome}</span></div>
          <div className="pv-card"><b>شجرة العائلة</b><span>١٤٨ فردًا · ٧ أجيال</span></div><div className="pv-card"><b>أخبار الأقارب</b><span>تخرّج عبدالعزيز من كلية الطب</span></div>
          <div className="pv-nav">{['الرئيسية', 'الشجرة', ...OPTIONAL_MODULES.filter(m => (m.key === 'games' || m.key === 'ihsan') && !c.hidden.includes(m.key)).map(m => m.label.split(' ')[0])].map(x => <span key={x}>{x}</span>)}</div></div>}
        {tab === 'واتساب' && <div className="pv-wa"><div className="wa-bubble"><div className="wa-preview"><AppIcon c={c} size={48} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
          <p dir="ltr" className="wa-link">https://{c.slug}.qorbaa.com/f/{c.slug}</p></div><small className="hint">المعاينة لا تعرض أي اسم أو بيانات شخصية.</small></div>}
        {tab === 'الإشعار' && <div className="pv-notif"><div className="dev-banner static"><AppIcon c={c} size={36} /><div><b>{c.notifName}</b><span>لديك إشعار جديد</span></div></div>
          <small className="hint">نص الإشعار عام دائمًا، ويُفتح التفصيل داخل التطبيق.</small></div>}
      </div>
      <p className="hint">قد تتأخر أيقونة التطبيق واسمه على الجوالات المثبَّت عليها حتى يحدّثها النظام <Sim /></p>
    </div>
  );
}

export function Wizard() {
  const s = useStore();
  const c = s.draft;
  const [tab, setTab] = useState<(typeof TABS)[number]>('الأساس');
  const [confirm, setConfirm] = useState(false);
  const [slugMsg, setSlugMsg] = useState<string | null>(null);
  const up = (p: Partial<AppConfig>) => set(x => ({ draft: { ...x.draft, ...p } }));
  const first = !s.published;
  const changed = JSON.stringify(s.draft) !== JSON.stringify(s.live);
  const lowContrast = contrast(c.primary, '#FFFFFF') < 4.5;
  function publish() {
    const v = (get().versions[0]?.v ?? 0) + 1;
    set(x => ({ live: x.draft, published: true, versions: [{ v, at: 'اليوم', by: 'عبدالرحمن', note: first ? 'النشر الأول' : 'تعديل الهوية', config: x.draft }, ...x.versions] }));
    note(first ? `نُشر التطبيق على ${c.slug}.qorbaa.com (النسخة ${v})` : `نُشرت التعديلات (النسخة ${v})`);
    setConfirm(false);
    go(first ? 'published' : 'console');
  }
  return (
    <section className="r1 flow wizard">
      <h1 className="title">{first ? 'خصص تطبيقك' : 'تعديل هوية التطبيق'}</h1>
      {first && <p className="hint">كل شيء جاهز من اسم عائلتك. غيّر ما تريد أو انشر الآن.</p>}
      {!first && <p className="hint">التعديلات مسودة لا يراها أحد حتى تنشرها.</p>}
      <div className="chips" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>

      {tab === 'الأساس' && <div className="flow">
        <label className="field"><span>اسم التطبيق</span><input value={c.name} maxLength={30} onChange={e => up({ name: e.target.value })} /></label>
        <label className="field"><span>الاسم المختصر <small className="hint">(تحت الأيقونة، ١٢ حرفًا)</small></span><input value={c.short} maxLength={12} onChange={e => up({ short: e.target.value })} /></label>
        <label className="field"><span>عنوان التطبيق</span><div className="slug" dir="ltr"><input value={c.slug} onChange={e => { up({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }); setSlugMsg(null); }} /><span>.qorbaa.com</span></div></label>
        <button type="button" className="btn quiet small" onClick={() => setSlugMsg(TAKEN.includes(c.slug) || c.slug.length < 3 ? 'العنوان غير متاح. جرّب اسمًا آخر.' : 'العنوان متاح.')}>تحقق من توفر العنوان</button>
        {slugMsg && <p className={slugMsg.includes('غير') ? 'alert' : 'note'} role="status">{slugMsg}</p>}
        {!first && s.live.slug !== c.slug && <p className="note">تغيير العنوان بعد النشر: يبقى العنوان القديم محجوزًا ويحوّل إلى الجديد، وقد يحتاج المثبِّتون إلى إعادة التثبيت.</p>}
      </div>}

      {tab === 'الشعار والألوان' && <div className="flow">
        <div className="logo-row"><AppIcon c={c} size={72} /><div className="flow">
          <button type="button" className="btn quiet small" onClick={() => up({ logo: c.logo ? null : 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#F7F2E9"/><path d="M50 15 L85 50 L50 85 L15 50Z" fill="' + c.primary + '"/><circle cx="50" cy="50" r="14" fill="' + c.secondary + '"/></svg>') })}>{c.logo ? 'استعمل الأيقونة التلقائية' : 'ارفع شعار العائلة'}</button>
          {!c.logo && <small className="hint">بلا شعار: نولّد أيقونة من اسم العائلة وألوانها.</small>}{c.logo && <small className="hint">رُفع الشعار <Sim>منتقي الصور</Sim> · يُحوّل إلى أيقونات PNG بالمقاسات المطلوبة</small>}</div></div>
        {!c.logo && <fieldset className="choice"><legend>رمز الأيقونة</legend><div className="chips">{SYMBOLS.map((n, i) => <button key={n} type="button" aria-pressed={c.symbol === i} onClick={() => up({ symbol: i })}>{n}</button>)}</div></fieldset>}
        <fieldset className="choice"><legend>الألوان</legend><div className="palettes">{PALETTES.map(p => (
          <button key={p.name} type="button" aria-pressed={c.primary === p.primary && c.secondary === p.secondary} onClick={() => up({ primary: p.primary, secondary: p.secondary })}>
            <span style={{ background: p.primary }} /><span style={{ background: p.secondary }} /><small>{p.name}</small></button>))}</div></fieldset>
        <div className="row-actions"><label className="field"><span>اللون الأساسي</span><input type="color" value={c.primary} onChange={e => up({ primary: e.target.value })} /></label>
          <label className="field"><span>اللون الثانوي</span><input type="color" value={c.secondary} onChange={e => up({ secondary: e.target.value })} /></label></div>
        {lowContrast && <p className="alert" role="alert">اللون الأساسي فاتح، فلا يُقرأ النص الأبيض عليه. اختر لونًا أغمق.</p>}
        <fieldset className="choice"><legend>غلاف العائلة</legend><div className="chips">{COVERS.map((g, i) => <button key={i} type="button" aria-pressed={c.cover === i} aria-label={`غلاف ${i + 1}`} className="cover-chip" style={{ ...brandVars(c), background: g }} onClick={() => up({ cover: i })} />)}</div></fieldset>
      </div>}

      {tab === 'الرسائل' && <div className="flow">
        <label className="field"><span>رسالة الترحيب</span><textarea className="textarea" rows={2} maxLength={90} value={c.welcome} onChange={e => up({ welcome: e.target.value })} /></label>
        <label className="field"><span>نص الدعوة <small className="hint">(يظهر في رسالة واتساب ومعاينتها)</small></span><textarea className="textarea" rows={2} maxLength={120} value={c.invite} onChange={e => up({ invite: e.target.value })} /></label>
        <label className="field"><span>اسم المرسل في الإشعارات</span><input value={c.notifName} maxLength={24} onChange={e => up({ notifName: e.target.value })} /></label>
        <p className="hint">نص الإشعار نفسه عام دائمًا («لديك إشعار جديد») حفاظًا على الخصوصية.</p>
      </div>}

      {tab === 'الإعدادات' && <div className="flow">
        <fieldset className="choice"><legend>تفعيل الإشعارات عند الانضمام</legend>
          <label className="choice-item"><input type="radio" checked={c.policy === 'mandatory'} onChange={() => up({ policy: 'mandatory' })} /><span><b>مطلوب</b> <small className="muted">(الافتراضي)</small><br /><small className="hint">يكمل العضو الانضمام بعد تفعيل الإشعارات، إلا من لا يدعم جهازه ذلك.</small></span></label>
          <label className="choice-item"><input type="radio" checked={c.policy === 'optional'} onChange={() => up({ policy: 'optional' })} /><span><b>اختياري</b><br /><small className="hint">يستطيع العضو التخطي والتفعيل لاحقًا.</small></span></label></fieldset>
        <fieldset className="choice"><legend>أقسام تظهر في التطبيق</legend>
          {OPTIONAL_MODULES.map(m => <label key={m.key} className="choice-item"><input type="checkbox" checked={!c.hidden.includes(m.key)} onChange={e => up({ hidden: e.target.checked ? c.hidden.filter(h => h !== m.key) : [...c.hidden, m.key] })} />{m.label}</label>)}
          <small className="hint">الإخفاء يزيل القسم من قائمة التطبيق فقط، ولا يغيّر صلاحيات أحد. وتبقى دائمًا: {CORE_MODULES.join('، ')}.</small></fieldset>
        <fieldset className="choice"><legend>الهوية</legend>
          <label className="choice-item"><input type="radio" checked={c.brand === 'co'} onChange={() => up({ brand: 'co' })} /><span><b>مع قُربى</b><br /><small className="hint">تظهر «بدعم قُربى» في شاشة التحميل والدخول.</small></span></label>
          <label className="choice-item"><input type="radio" checked={c.brand === 'white'} onChange={() => up({ brand: 'white' })} /><span><b>هوية العائلة وحدها</b> <small className="muted">(حسب الاشتراك)</small><br /><small className="hint">تختفي علامة قُربى من رحلة الأعضاء، وتبقى صفحات الخصوصية ومشغّل الخدمة متاحة.</small></span></label></fieldset>
      </div>}

      <h2 className="subtitle">المعاينة</h2>
      <Preview c={c} />
      <button type="button" className="btn quiet" onClick={() => { set({ previewing: true, host: 'family', chrome: 'standalone' }); go('real:/tree'); }}>جرّب التطبيق بهذه الهوية</button>
      <div className="r1-next sticky">
        {first ? <button type="button" className="btn primary" disabled={lowContrast} onClick={() => setConfirm(true)}>انشر التطبيق</button>
          : <button type="button" className="btn primary" disabled={!changed || lowContrast} onClick={() => setConfirm(true)}>{changed ? 'انشر التعديلات' : 'لا تعديلات بعد'}</button>}
        {!first && changed && <button type="button" className="btn quiet small" onClick={() => set(x => ({ draft: x.live }))}>تجاهل المسودة</button>}
        {!first && <button type="button" className="btn quiet small" onClick={() => go('console')}>رجوع إلى لوحة التطبيق</button>}
      </div>
      {confirm && <div className="dev-scrim" role="dialog" aria-modal="true" aria-labelledby="pub-h"><div className="os-sheet">
        <h2 id="pub-h" className="subtitle">{first ? 'نشر التطبيق' : 'نشر التعديلات'}</h2>
        <div className="os-app"><AppIcon c={c} size={56} /><div><b>{c.name}</b><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
        <p className="hint">{first ? 'يصبح التطبيق متاحًا على عنوانه فورًا، وتبقى شجرتكم وأعضاؤكم وبياناتكم كما هي في قُربى.' : 'تُحفظ نسخة جديدة، ويمكنك التراجع إلى أي نسخة سابقة.'}</p>
        <div className="os-actions"><button type="button" onClick={() => setConfirm(false)}>رجوع</button><button type="button" className="os-primary" onClick={publish}>{first ? 'انشر' : 'انشر التعديلات'}</button></div>
      </div></div>}
    </section>
  );
}
