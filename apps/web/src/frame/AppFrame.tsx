import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { LogoMark } from '../Logo';
import { getMe } from '../auth/api';
import { getInbox } from '../feed/api';
import { getProfile } from '../profile/api';
import { Icon } from './Icon';
import { InstallNudge } from './InstallNudge';
import { SaveSignInNudge } from '../auth/SaveSignInNudge';

// One frame for every signed-in page (owner's review 2026-11-13): the same top bar (logo, profile ring, notifications)
// and the same bottom navigation everywhere, as in a phone app. Public pages (invitation, joining, sign-in) stay plain.

export type NavKey = 'home' | 'tree' | 'publish' | 'ihsan' | 'account' | null;
const InFrame = createContext(false);
/** True inside the app frame: page components then skip their own logo header. */
export const useInFrame = () => useContext(InFrame);

let meCache: Promise<boolean> | null = null;
/** Whether a session exists (asked once per page load; a sign-out reloads the page). */
export const signedIn = () => (meCache ??= getMe().then(() => true, () => false).then(v => { hint(v); return v; }));
const HINT = 'qurba.signed';
/** The last known answer, so the frame shows at once on the next page instead of after a round trip. */
function hint(v?: boolean): boolean {
  try { if (v !== undefined) localStorage.setItem(HINT, v ? '1' : '0'); return localStorage.getItem(HINT) === '1'; } catch { return false; }
}
/** Tests only: forget the cached session answer. */
export const resetSignedIn = () => { meCache = null; };

export function AppFrame({ current, children }: { current: NavKey; children: ReactNode }) {
  const [ok, setOk] = useState<boolean | null>(null);
  const [unread, setUnread] = useState(0);
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    // Page tests mock their own requests in order; the frame stays quiet there unless a test asks for it.
    if (import.meta.env.MODE === 'test' && !(globalThis as { __frameFetch?: boolean }).__frameFetch) return;
    void signedIn().then(v => {
      setOk(v);
      if (!v) return;
      getInbox().then(i => setUnread(i.unread), () => undefined);
      getProfile().then(p => setPercent(p.completion.percent), () => undefined);
    });
  }, []);
  // Signed out (or not known yet and not signed in last time): the page shows its own welcome or sign-in message,
  // without the app's chrome.
  if (ok === false || (ok === null && !hint())) return <>{children}</>;
  return (
    <InFrame.Provider value={true}>
      <div className="app">
        <header className="appbar app-top">
          <a className="brand brand-sm" href="/" aria-label="قُربى: الرئيسية"><LogoMark size={30} /><span className="wordmark-sm">قُربى</span></a>
          <nav className="appbar-end" aria-label="الحساب">
            {percent !== null && percent < 100 && <CompletionRing percent={percent} />}
            <a className="icon-btn" href="/inbox" aria-label={unread ? `الإشعارات، ${toArabicDigits(unread)} غير مقروءة` : 'الإشعارات'}>
              <Icon name="bell" />{unread > 0 && <span className="badge" aria-hidden="true">{toArabicDigits(unread)}</span>}
            </a>
          </nav>
        </header>
        <div className="app-body">
          {ok && <InstallNudge />}
          {/* D-092 and owner's review: keep reminding (home and tree) until a sign-in is saved, with the benefit. */}
          {ok && (current === 'home' || current === 'tree') && <div className="nudge-wrap"><SaveSignInNudge /></div>}
          {children}
        </div>
        <BottomNav current={current} />
      </div>
    </InFrame.Provider>
  );
}

/** «أكمل ملفك»: a small ring in the top bar, private to him (FR-009), until the profile is complete. */
function CompletionRing({ percent }: { percent: number }) {
  const r = 13, c = 2 * Math.PI * r;
  return (
    <a className="ring-link" href="/profile/complete?summary=1" aria-label={`ملفك مكتمل بنسبة ${toArabicDigits(percent)}٪، أكمله`}>
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
        <circle cx="17" cy="17" r={r} className="ring-track" />
        <circle cx="17" cy="17" r={r} className="ring-fill" strokeDasharray={`${(c * percent) / 100} ${c}`} transform="rotate(-90 17 17)" />
        <text x="17" y="21" textAnchor="middle" className="ring-text">{toArabicDigits(percent)}</text>
      </svg>
    </a>
  );
}

export function BottomNav({ current }: { current: NavKey }) {
  const item = (key: NonNullable<NavKey>, href: string, label: string, icon: Parameters<typeof Icon>[0]['name']) => (
    <a href={href} className={key === 'publish' ? 'nav-item publish' : 'nav-item'} aria-current={current === key ? 'page' : undefined}>
      <Icon name={icon} /><span>{label}</span>
    </a>
  );
  return (
    <nav className="bottom-nav" aria-label="التنقل الرئيسي">
      <div>
        {item('home', '/', 'الرئيسية', 'home')}
        {item('tree', '/tree', 'الشجرة', 'tree')}
        {item('publish', '/publish', 'انشر', 'plus')}
        {item('ihsan', '/ihsan', 'الإحسان', 'heart')}
        {item('account', '/account', 'حسابي', 'user')}
      </div>
    </nav>
  );
}
