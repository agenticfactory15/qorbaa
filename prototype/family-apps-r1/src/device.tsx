// The simulated phone: what surrounds the page (browser tab, WhatsApp's browser, the installed app), the operating
// system's own sheets (install, Add to Home Screen, notification permission, settings) and its notification banner.
// Everything here is the device's or WhatsApp's behaviour, played for the prototype and marked «محاكاة».
import { useEffect, type ReactNode } from 'react';
import { AppIcon, Sim, brandVars } from './ui';
import { get, go, note, set, shown, useStore } from './store';

let sheetDone: ((answer: string) => void) | null = null;
/** Open an OS sheet; `done` receives the user's answer («install», «added», «allow», «deny», «cancel»). */
export function openSheet(sheet: NonNullable<ReturnType<typeof get>['sheet']>, done?: (answer: string) => void) { sheetDone = done ?? null; set({ sheet }); }
const close = (answer: string) => { set({ sheet: null }); const f = sheetDone; sheetDone = null; f?.(answer); };
export function banner(title: string, body: string) { set({ banner: { title, body } }); }

function Chrome() {
  const s = useStore();
  const host = s.host === 'family' ? `${s.live.slug}.qorbaa.com` : 'qorbaa.com';
  if (s.chrome === 'wa') return (
    <div className="dev-chrome wa"><span aria-hidden="true">✕</span><div><b>{host}</b><small>متصفح واتساب</small></div><span aria-hidden="true">⋮</span></div>
  );
  if (s.chrome === 'browser') return (
    <div className="dev-chrome browser"><span className="lock" aria-hidden="true">🔒</span><span dir="ltr">{host}</span>{s.device === 'android' ? <span aria-hidden="true">⋮</span> : <span aria-hidden="true">⬆︎</span>}</div>
  );
  return null;
}

function Banner() {
  const s = useStore();
  useEffect(() => { if (!s.banner) return; const t = setTimeout(() => set({ banner: null }), 4500); return () => clearTimeout(t); }, [s.banner]);
  if (!s.banner) return null;
  return (
    <div className="dev-banner" role="status" onClick={() => set({ banner: null })}>
      <AppIcon c={s.live} size={36} />
      <div><b>{s.banner.title}</b><span>{s.banner.body}</span></div>
      <Sim />
    </div>
  );
}

function Sheets() {
  const s = useStore();
  if (!s.sheet) return null;
  const c = s.live;
  const origin = `${c.slug}.qorbaa.com`;
  return (
    <div className="dev-scrim" role="dialog" aria-modal="true">
      {s.sheet === 'android-install' && <div className="os-sheet android">
        <Sim>نافذة نظام أندرويد</Sim>
        <div className="os-app"><AppIcon c={c} size={56} /><div><b>{c.name}</b><small dir="ltr">{origin}</small></div></div>
        <p>تثبيت التطبيق؟</p>
        <div className="os-actions"><button type="button" onClick={() => close('cancel')}>إلغاء</button><button type="button" className="os-primary" onClick={() => close('install')}>تثبيت</button></div>
      </div>}
      {s.sheet === 'ios-share' && <div className="os-sheet ios">
        <Sim>شريط مشاركة سفاري</Sim>
        <ol className="ios-steps">
          <li>اضغط زر المشاركة <b aria-hidden="true">⬆︎</b> أسفل الشاشة</li>
          <li>اختر <b>«إضافة إلى الشاشة الرئيسية»</b></li>
          <li>اضغط <b>«إضافة»</b> أعلى الشاشة</li>
        </ol>
        <div className="os-app"><AppIcon c={c} size={48} /><div><b>{c.short}</b><small dir="ltr">{origin}</small></div></div>
        <div className="os-actions"><button type="button" onClick={() => close('cancel')}>لاحقًا</button><button type="button" className="os-primary" onClick={() => close('added')}>أضفته (محاكاة)</button></div>
      </div>}
      {s.sheet === 'permission' && <div className="os-sheet alert">
        <Sim>طلب إذن من النظام</Sim>
        <p><b>«{c.short}» يريد أن يرسل لك إشعارات</b></p>
        <small>قد تتضمن الإشعارات تنبيهات وأصواتًا وشارات.</small>
        <div className="os-actions col"><button type="button" onClick={() => close('deny')}>عدم السماح</button><button type="button" className="os-primary" onClick={() => close('allow')}>السماح</button></div>
      </div>}
      {s.sheet === 'settings-help' && <div className="os-sheet">
        <Sim>إرشاد الإعدادات</Sim>
        <p><b>فعّل الإشعارات من إعدادات جوالك</b></p>
        {s.device === 'android'
          ? <ol className="ios-steps"><li>اضغط مطولًا على أيقونة «{c.short}»</li><li>اختر «معلومات التطبيق» ثم «الإشعارات»</li><li>فعّل «السماح بالإشعارات» ثم ارجع إلى التطبيق</li></ol>
          : <ol className="ios-steps"><li>افتح «الإعدادات» ثم «الإشعارات»</li><li>اختر «{c.short}»</li><li>فعّل «السماح بالإشعارات» ثم ارجع إلى التطبيق</li></ol>}
        <div className="os-actions"><button type="button" className="os-primary" onClick={() => close('done')}>فهمت</button></div>
      </div>}
    </div>
  );
}

/** The phone's home screen, with the family app once installed. */
export function HomeScreen() {
  const s = useStore();
  const tile = (label: string, icon: ReactNode, on?: () => void) => (
    <button type="button" className="hs-tile" onClick={on} disabled={!on}>{icon}<span>{label}</span></button>
  );
  const plain = (bg: string, t: string) => <span className="hs-plain" style={{ background: bg }}>{t}</span>;
  return (
    <div className="home-screen">
      <Sim>الشاشة الرئيسية للجوال</Sim>
      <div className="hs-grid">
        {tile('الهاتف', plain('#34C759', '☏'))}
        {tile('واتساب', plain('#25D366', '✆'), () => { set({ chrome: 'none' }); go('whatsapp'); })}
        {tile('الكاميرا', plain('#555', '◉'))}
        {s.installed && tile(s.live.short, <AppIcon c={s.live} size={60} />, () => { note('فُتح تطبيق العائلة من الشاشة الرئيسية (تشغيل مستقل)'); set({ chrome: 'standalone', host: 'family' }); go('launch'); })}
      </div>
      {s.installed && <p className="hs-hint">اضغط أيقونة «{s.live.short}» لفتح التطبيق</p>}
    </div>
  );
}

/** The device: a phone frame on large screens, the whole screen on a phone. The family's colours apply inside it. */
export function Device({ children }: { children: ReactNode }) {
  const s = useStore();
  return (
    <div className={`device ${s.device}`}>
      <div className="dev-status" aria-hidden="true"><span>٩:٤١</span><span>{s.offline ? 'بلا اتصال' : '٥G ▮▮▮'}</span></div>
      <Chrome />
      <div className="dev-screen" style={s.host === 'family' || s.chrome === 'standalone' ? brandVars(shown(s)) : undefined}>
        <div className="dev-scroll">{children}</div>
        <Banner />
        <Sheets />
      </div>
    </div>
  );
}
