import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toArabicDigits } from '@qurba/calendar';
import { AppBrandIcon, type HostBrandingInput } from '../family-apps/branding';
import { Icon } from '../frame/Icon';
import { isAndroid, chromeIntentUrl, isAndroidOtherBrowser, isIos, isStandalone } from '../notifications/push';

// #265 P1: the shared pieces of the relative's journey in a family app (prototype member.tsx): the family's brand, the
// screen shell, a bottom sheet for help, and the little rules every screen uses (device, invite paths, the general site).

export const ar = (n: number) => toArabicDigits(n);
export const shortOf = (app: HostBrandingInput | null) => app?.branding?.shortName ?? app?.branding?.name ?? 'العائلة';
export const nameOf = (app: HostBrandingInput | null) => app?.branding?.name ?? `تطبيق عائلة ${shortOf(app)}`;

export function BrandIcon({ app, size }: { app: HostBrandingInput | null; size: number }) {
  const b = app?.branding;
  return <AppBrandIcon shortName={shortOf(app)} theme={b?.theme} primary={b?.themeColor} secondary={b?.secondaryColor}
    logoMode={b?.logoMode} symbol={b?.symbol} logoDataUrl={b?.logoDataUrl} size={size} />;
}

/** The family's icon and full app name (first screens), or the icon and the family's short name (the steps after). */
export function Brand({ app, full = false }: { app: HostBrandingInput | null; full?: boolean }) {
  return (
    <div className={`m-brand${full ? '' : ' small'}`}>
      <BrandIcon app={app} size={full ? 84 : 48} />
      <b className="m-brand-name">{full ? nameOf(app) : shortOf(app)}</b>
    </div>
  );
}

/** One full-height app screen; the heading takes focus when the screen changes (screen readers hear the new step). */
export function MScreen({ children, center = true, middle = false, label }: { children: ReactNode; center?: boolean; middle?: boolean; label?: string }) {
  return <main className={`screen member${center ? ' m-center' : ''}${middle ? ' m-middle' : ''}`} aria-label={label}>{children}</main>;
}
export function MTitle({ children }: { children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, [children]);
  return <h1 ref={h} tabIndex={-1} className="title">{children}</h1>;
}

/** A bottom sheet with one title, its content and «فهمت». */
export function HelpSheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return createPortal(
    <div className="app-layer">
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet push-ask m-sheet" role="dialog" aria-modal="true" aria-labelledby="m-sheet-h" onKeyDown={e => e.key === 'Escape' && onClose()}>
        <div className="sheet-head"><h2 id="m-sheet-h" className="subtitle sheet-title">{title}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
        <div className="res flow">
          {children}
          <button type="button" className="btn primary" onClick={onClose}>فهمت</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** How to turn notifications back on in the phone's settings. */
export function SettingsSteps() {
  if (isIos()) return (
    <ol className="m-steps">
      <li>افتح «الإعدادات» في الآيفون ثم «الإشعارات».</li>
      <li>اختر تطبيق العائلة وفعّل «السماح بالإشعارات».</li>
      <li>عد إلى التطبيق واضغط «فعّلتها».</li>
    </ol>
  );
  // Owner report 2026-12-17 (D-302): on Android a block kept in Chrome's site settings outlives removing the app, so the
  // steps name Chrome's setting too; in the browser (no app on the phone) they name only that one.
  // D-302 (Edge report): another browser on Android has no «⋮ > Chrome» menu; name the page's own settings and the browser
  // app's notifications, which Android can turn off for the whole browser.
  if (isAndroidOtherBrowser()) return (
    <ol className="m-steps">
      <li>افتح عنوان تطبيق العائلة في المتصفح الذي ثبّتّه منه، واضغط رمز القفل بجانب العنوان، ثم «الأذونات» أو «إعدادات الموقع»، واجعل «الإشعارات» «السماح».</li>
      <li>في إعدادات الجوال: «التطبيقات» ثم اسم المتصفح ثم «الإشعارات»، وتأكد أنها مفعّلة.</li>
      <li>عد إلى التطبيق واضغط «فعّلتها».</li>
    </ol>
  );
  if (isAndroid()) return isStandalone() ? (
    <ol className="m-steps">
      <li>اضغط مطولًا على أيقونة تطبيق العائلة، ثم اختر «معلومات التطبيق».</li>
      <li>افتح «الإشعارات» واجعلها «السماح».</li>
      <li>إن بقيت موقوفة: افتح Chrome، ثم <b>⋮</b> ثم «الإعدادات» ثم «إعدادات المواقع» ثم «الإشعارات»، واجعل عنوان تطبيق العائلة «السماح».</li>
      <li>عد إلى التطبيق واضغط «فعّلتها».</li>
    </ol>
  ) : (
    <ol className="m-steps">
      <li>اضغط <b>⋮</b> في أعلى Chrome، ثم «الإعدادات» ثم «إعدادات المواقع» ثم «الإشعارات».</li>
      <li>اختر عنوان هذه الصفحة واجعله «السماح».</li>
      <li>عد إلى هذه الصفحة واضغط «فعّلتها».</li>
    </ol>
  );
  return (
    <ol className="m-steps">
      <li>اضغط القفل بجانب عنوان الموقع في أعلى المتصفح.</li>
      <li>اجعل «الإشعارات» «السماح»، ثم عد إلى هذه الصفحة.</li>
    </ol>
  );
}

/** Same message everywhere for the attempts left (no enumeration of what was wrong). */
export const attemptsText = (left: number) => (left <= 1 ? 'بقيت محاولة واحدة.' : left === 2 ? 'بقيت محاولتان.' : `بقيت ${ar(left)} محاولات.`);

/** The general Qorbaa site, keeping the invite (family, path) so it can explain what was kept (prototype `qurba()`). */
export function generalHref(app: HostBrandingInput | null, invitePath: string | null) {
  const base = app?.centralOrigin && /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(app.centralOrigin) ? app.centralOrigin : '';
  return `${base}/general${invitePath ? `?returnTo=${encodeURIComponent(invitePath)}` : ''}`;
}
/** A path on the general Qorbaa site (founder and tree journeys live there). */
export function centralHref(app: HostBrandingInput | null, path: string) {
  const base = app?.centralOrigin && /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(app.centralOrigin) ? app.centralOrigin : '';
  return `${base}${path}`;
}

/** D-302 (owner report 2026-12-17, Edge): on Android with another browser, suggest installing the app from Chrome. */
export function ChromeAdvice() {
  if (!isAndroidOtherBrowser()) return null;
  return <>
    <p className="hint">إشعارات تطبيق العائلة مجرَّبة على Chrome في أندرويد. إن لم تعمل في متصفحك، افتح هذا الرابط في Chrome وثبّت التطبيق منه.</p>
    {/* D-302 (4), Samsung Internet: one tap opens the same family address in Chrome. */}
    <a className="btn quiet" href={chromeIntentUrl(window.location.href)}>افتح الرابط في Chrome</a>
  </>;
}
