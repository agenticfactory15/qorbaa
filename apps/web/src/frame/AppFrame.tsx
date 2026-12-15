import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GovPendingSheet } from '../governance/Governance';
import { toArabicDigits } from '@qurba/calendar';
import { LogoMark } from '../Logo';
import { getMe, type Me } from '../auth/api';
import { getInbox } from '../feed/api';
import { unreadThreads } from '../messages/api';
import { getProfile } from '../profile/api';
import { Icon } from './Icon';
import { AppBrandIcon, appPreview, endAppPreview, getHostBranding, loadHostBranding, useHostBranding } from '../family-apps/branding';
import { InstallNudge } from './InstallNudge';
import { SaveSignInNudge } from '../auth/SaveSignInNudge';
import { BaderSheet } from './Bader';
import { Tour, tourState } from './Tour';
import { useBarHeight } from './useBarHeight';
import { softDepth, softNavigate } from './SoftNav';
import { removeBootFrame } from './launch';
import { PushAskSheet } from '../notifications/PushPrompts';
import { askPush, bindPendingPush, syncPush } from '../notifications/push';
import { PushRevoked, pushRevokedNow } from '../member/PushRevoked';

// One frame for every signed-in page (owner's review 2026-11-13): the same top bar (logo, profile ring, notifications)
// and the same bottom navigation everywhere, as in a phone app. Public pages (invitation, joining, sign-in) stay plain.

export type NavKey = 'home' | 'tree' | 'publish' | 'games' | 'ihsan' | 'account' | 'inbox' | null;
const InFrame = createContext(false);
/** True inside the app frame: page components then skip their own logo header. */
export const useInFrame = () => useContext(InFrame);

let meCache: Promise<Me | null> | null = null;
/** The session (asked once per page load; a sign-out reloads the page), or null when signed out. */
export const session = () => (meCache ??= getMe().then(m => m, () => null).then(m => { hint(!!m); lastAnswer = !!m; return m; }));
let lastAnswer: boolean | null = null;
/** D-295 (8): pages now change without a reload (SoftNav); a page reached after signing in asks again if the last
 *  answer was «signed out», so the frame appears without a reload. A signed-in answer stays (sign-out reloads). */
export const refreshSessionIfSignedOut = () => { if (lastAnswer === false) { meCache = null; lastAnswer = null; } };
/** Whether a session exists. */
export const signedIn = () => session().then(m => !!m);
const HINT = 'qurba.signed';
/** The last known answer, so the frame shows at once on the next page instead of after a round trip. */
function hint(v?: boolean): boolean {
  try { if (v !== undefined) localStorage.setItem(HINT, v ? '1' : '0'); return localStorage.getItem(HINT) === '1'; } catch { return false; }
}
/** Owner's note 11: «signed in last time», so the home page waits for the feed instead of flashing the welcome screen. */
export const knownMember = () => hint();
/** Tests only: forget the cached session answer. */
export const resetSignedIn = () => { meCache = null; lastAnswer = null; };

/** The bottom bar's own pages: nothing above them to go back to. */
const ROOTS = /^\/(tree|games|ihsan|family|bader)?\/?$/;
const isRoot = () => typeof location === 'undefined' || ROOTS.test(location.pathname);
/** Back to where the member came from inside Qurba; otherwise one level up (or home). */
export function goBack() {
  // D-295 (8): an earlier page of this app in this tab (SoftNav keeps its scroll position).
  if (softDepth() > 0) { history.back(); return; }
  let inside = false;
  try { inside = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1; } catch { /* no referrer */ }
  if (inside) { history.back(); return; }
  const up = location.pathname.replace(/\/+$/, '').replace(/\/[^/]*$/, '');
  if (!softNavigate(up || '/')) location.assign(up || '/');
}

export function AppFrame({ current, children }: { current: NavKey; children: ReactNode }) {
  const { app: familyApp } = useHostBranding();
  const familyName = familyApp?.branding?.name ?? 'تطبيق العائلة';
  // D-295 (8): the bar shows the short name (the one under the home-screen icon), so it fits beside the bar's icons at
  // 375 px; the full name stays the link's accessible name.
  const barName = familyApp?.branding?.shortName?.trim() || familyName;
  const topRef = useRef<HTMLElement>(null);
  useBarHeight(topRef, '--app-top-h');
  // D-295 (8): the bars index.html drew before the bundle give way to these, before this frame paints.
  useLayoutEffect(() => { removeBootFrame(); }, []);
  const [ok, setOk] = useState<boolean | null>(null);
  const [unread, setUnread] = useState(0);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [percent, setPercent] = useState<number | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);
  // Owner's notes 5 and 12: the first visit to the home page offers the tour (or «?tour=1» from «حسابي»).
  const [tour, setTour] = useState(false);
  // #265 P1 (prototype push-revoked): notifications refused later in the phone's settings, in a family app.
  const [revoked, setRevoked] = useState(false);
  useEffect(() => {
    // Page tests mock their own requests in order; the frame stays quiet there unless a test asks for it.
    if (import.meta.env.MODE === 'test' && !(globalThis as { __frameFetch?: boolean }).__frameFetch) return;
    void Promise.all([session(), loadHostBranding().catch(() => null)]).then(([me, loadedApp]) => {
      const v = !!me;
      setOk(v);
      if (!me) return;
      setSaved(!!(me.password || me.google));
      const appId = loadedApp?.id ?? getHostBranding()?.id;
      if (appId && pushRevokedNow()) setRevoked(true);
      // D-131: keep this device's subscription alive (never asks), bind pending pre-auth local sub, and offer push on unseen notices.
      void bindPendingPush(appId).then(bound => { if (!bound) void syncPush(appId); });
      getInbox().then(i => { setUnread(i.unread); if (current === 'home' && i.unread > 0 && tourState() !== null) setTimeout(() => askPush(`${i.unread === 1 ? 'لديك إشعار لم تعرف به' : i.unread === 2 ? 'لديك إشعاران لم تعرف بهما' : `لديك ${toArabicDigits(i.unread)} ${i.unread <= 10 ? 'إشعارات' : 'إشعارًا'} لم تعرف بها`} حين وصل`), 1500); }, () => undefined);
      unreadThreads().then(r => setUnreadMsgs(r?.unread ?? 0), () => undefined);
      getProfile().then(p => setPercent(p?.completion?.percent ?? null), () => undefined);
      const asked = typeof location !== 'undefined' && new URLSearchParams(location.search).has('tour');
      if (current === 'home' && (asked || tourState() === null)) setTimeout(() => setTour(true), 400);
    });
  }, []);
  // Signed out (or not known yet and not signed in last time): the page shows its own welcome or sign-in message,
  // without the app's chrome.
  if (ok === false || (ok === null && !hint())) return <>{children}</>;
  return (
    <InFrame.Provider value={true}>
      <div className="app">
        <header className="appbar app-top" ref={topRef}>
          {/* Owner's note (2026-11-18): every page below a main tab can go back, also where the page has no link of its own. */}
          {!isRoot() && <button type="button" className="icon-btn app-back" aria-label="رجوع" onClick={goBack}><Icon name="back" /></button>}
          {familyApp ? (
            <a className="brand brand-sm app-family-brand" href="/" aria-label={`${familyName}، الرئيسية`}>
              <AppBrandIcon shortName={familyApp.branding?.shortName ?? familyName} theme={familyApp.branding?.theme}
                primary={familyApp.branding?.themeColor} secondary={familyApp.branding?.secondaryColor}
                logoMode={familyApp.branding?.logoMode} symbol={familyApp.branding?.symbol}
                logoDataUrl={familyApp.branding?.logoDataUrl} size={30} />
              <span className="wordmark-sm" aria-hidden="true">{barName}</span>
            </a>
          ) : <a className="brand brand-sm" href="/" aria-label="قُربى: الرئيسية"><LogoMark size={30} /><span className="wordmark-sm">قُربى</span></a>}
          <nav className="appbar-end" aria-label="الحساب">
            {/* Owner's note 4 (2026-11-17): always shown, also at 100٪, so it is never «gone». */}
            {percent !== null && <CompletionRing percent={percent} />}
            {/* Owner, 2026-11-24: one icon for notifications and messages, opening a page with a tab for each; its badge
                counts both, and it opens on messages when only messages wait. */}
            <InboxLink notes={unread} msgs={unreadMsgs} current={current === 'inbox'} />
            {/* «حسابي» (moved here from the bottom bar, D-115) sits in the corner, where apps keep the profile. */}
            <a className="icon-btn app-profile" href="/account" aria-label="حسابي" aria-current={current === 'account' ? 'page' : undefined}><Icon name="user" /></a>
          </nav>
        </header>
        <div className="app-body">
          {(() => { const pv = appPreview(); return pv && (
            <p className="note" role="status">معاينة فقط: لم يُنشر شيء ولم يُحفظ. <a href={pv.returnTo} onClick={endAppPreview}>رجوع إلى التخصيص</a></p>
          ); })()}
          {/* One reminder at a time, on the home page only (D-092, owner's review): first «احفظ دخولك», then, once the
              sign-in is saved, «احفظ قُربى على شاشتك». */}
          {/* D-125: on the home page «احفظ دخولك» is the first line of «يحتاجك», not a banner above the tabs. */}
          {ok && current === 'home' && saved === true && <InstallNudge />}
          {revoked ? <PushRevoked onClose={() => setRevoked(false)} /> : children}
        </div>
        <BottomNav current={current} />
        {tour && <Tour onEnd={() => { setTour(false); askPush('آخر خطوة: لا يفوتك شيء من عائلتك'); }} />}
        <PushAskSheet />
        <GovPendingSheet />
      </div>
    </InFrame.Provider>
  );
}

function InboxLink({ notes, msgs, current }: { notes: number; msgs: number; current: boolean }) {
  const n = notes + msgs;
  const label = n ? `التنبيهات والرسائل، ${toArabicDigits(n)} ${n === 1 ? 'جديد' : 'جديدة'}` : 'التنبيهات والرسائل';
  return (
    <a className="icon-btn" href={!notes && msgs ? '/inbox#messages' : '/inbox'} aria-label={label} aria-current={current ? 'page' : undefined}>
      <Icon name="inbox" />{n > 0 && <span className="badge" aria-hidden="true">{toArabicDigits(n > 99 ? 99 : n)}</span>}
    </a>
  );
}

/** «اكتمال ملفك وعائلتك» (D-119): a small ring in the top bar, private to him (FR-009); a check once complete. */
function CompletionRing({ percent }: { percent: number }) {
  const r = 13, c = 2 * Math.PI * r;
  return (
    <a className={`ring-link${percent >= 100 ? ' full' : ''}`} href="/profile/complete?summary=1" aria-label={percent >= 100 ? 'ملفك وعائلتك مكتملان، راجعهما' : `اكتمال ملفك وعائلتك ${toArabicDigits(percent)}٪، أكمله`}>
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
        <circle cx="17" cy="17" r={r} className="ring-track" />
        <circle cx="17" cy="17" r={r} className="ring-fill" strokeDasharray={`${(c * percent) / 100} ${c}`} transform="rotate(-90 17 17)" />
        <text x="17" y="21" textAnchor="middle" className="ring-text">{percent >= 100 ? '✓' : toArabicDigits(percent)}</text>
      </svg>
    </a>
  );
}

export function BottomNav({ current }: { current: NavKey }) {
  const [bader, setBader] = useState(false);
  const { hiddenModules } = useHostBranding();
  const navRef = useRef<HTMLElement>(null);
  useBarHeight(navRef, '--app-bottom-h');
  const item = (key: NonNullable<NavKey>, href: string, label: string, icon: Parameters<typeof Icon>[0]['name']) => (
    <a href={href} className="nav-item" aria-current={current === key ? 'page' : undefined}>
      <Icon name={icon} /><span>{label}</span>
    </a>
  );
  return (
    <nav className="bottom-nav" aria-label="التنقل الرئيسي" ref={navRef}>
      <div>
        {item('home', '/', 'الرئيسية', 'home')}
        {item('tree', '/tree', 'الشجرة', 'tree')}
        {/* D-118: «بادر» opens the actions that exist (a menu, not a sixth tab). */}
        <button type="button" className="nav-item publish" aria-haspopup="dialog" aria-expanded={bader} aria-current={current === 'publish' ? 'page' : undefined} onClick={() => setBader(true)}>
          <Icon name="plus" /><span>بادر</span>
        </button>
        {!hiddenModules.includes('games') && item('games', '/games', 'الألعاب', 'games')}
        {!hiddenModules.includes('ihsan') && item('ihsan', '/ihsan', 'الإحسان', 'heart')}
      </div>
      {bader && <BaderSheet onClose={() => setBader(false)} />}
    </nav>
  );
}
