import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, googleHref, isInAppBrowser, logout } from '../auth/api';
import { AddPasswordForm } from '../auth/AuthScreens';
import { GoogleButton } from '../auth/GoogleButton';
import { signInFromGeneral } from '../auth/family-handoff';
import { useHostBranding, type HostBrandingInput } from '../family-apps/branding';
import { getAppEligibility, recordAppSignal, selectPrimaryFamilyApp, type FamilyAppPublic } from '../family-apps/api';
import { session } from '../frame/AppFrame';
import { hasInstallPrompt, promptInstall } from '../frame/InstallNudge';
import { getInvite, notMe, NotFound, relativesConfirm, verifyFather, type InviteView } from '../invite/api';
import { EDIT_TYPED, FIRST_NAME_ONLY, firstNameLabel, KEEP_TYPED, moreThanFirstName } from '../invite/firstName';
import { answerClaim, claim, joinErrorText, joinStatus, linkInfo, match, type ClaimName, type JoinChallenge, type JoinStatus } from '../join/api';
import { bindPendingPush, dropPendingBind, enableDeviceLocalPush, flushPushException, androidBrowser, hasPendingBind, isAndroid, isIos, isStandalone, pushConfig, recordPushException } from '../notifications/push';
import { PROOF_MIN, WelcomeBody } from './WelcomeBody';
import { ar, attemptsText, Brand, BrandIcon, centralHref, ChromeAdvice, generalHref, HelpSheet, MScreen, MTitle, nameOf, SettingsSteps, shortOf } from './parts';
import { track } from '../frame/analytics';

// #265 P1: the relative's journey in a family app, as the approved prototype (member.tsx, U03/U04) shows it, built on the
// existing services only (D-268): the family link /f/<slug> and the personal invite /i/<token> on the family's own host →
// value and install (beforeinstallprompt / Add to Home Screen) → branded splash → notifications (asked only from a tap;
// a local subscription that binds only after eligibility, SA1; mandatory policy; documented technical exceptions, SA8)
// → verification (join/match + join/claim + join/answer, or the personal invite's own check) → optional account save →
// the server decides the outcome (join/status + join/eligibility) → welcome, choose-app, pending, non-lineage or unmatched.

export type Entry = { kind: 'family'; slug: string } | { kind: 'personal'; token: string } | { kind: 'root' };
type Screen =
  | 'splash' | 'loading' | 'invite' | 'wa-open' | 'lost-context'
  | 'push' | 'push-unsupported' | 'push-denied' | 'push-fail'
  | 'verify' | 'grand' | 'challenge' | 'personal' | 'save-account' | 'handoff' | 'checking'
  | 'welcome' | 'choose-app' | 'pending' | 'nonlineage' | 'unmatched'
  | 'inv-expired' | 'inv-used' | 'inv-notmine' | 'inv-locked' | 'inv-invalid' | 'offline' | 'home';

const WELCOMED = 'qurba.member.welcomed';
const PUSH_STEP = 'qurba.member.push';
const INVITE_CTX = 'qurba.member.invite';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* this page only */ } },
};
/** A member who already saw the welcome on this device opens the app on its home page. */
export const alreadyWelcomed = (appId: string) => store.get(WELCOMED) === appId;

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '');
const device = (): 'android' | 'iphone' | 'desktop' => (isAndroid() ? 'android' : isIos() ? 'iphone' : 'desktop');
/** Web push for apps added to the home screen needs iOS 16.4 or later. */
function iosTooOld(): boolean {
  const m = /OS (\d+)_(\d+)/.exec(ua());
  if (!isIos() || !m) return false;
  const major = Number(m[1]), minor = Number(m[2]);
  return major < 16 || (major === 16 && minor < 4);
}
const permission = () => (typeof Notification !== 'undefined' ? Notification.permission : 'default');
const VALUES = ['تعرّف على أقاربك', 'اكتشف صلة القرابة بينكم', 'تابع أخبارهم ومناسباتهم', 'تواصل معهم', 'شارك في التحديات والألعاب', 'ساهم في استكمال شجرة العائلة وصلة الرحم'];
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

function Proof({ total }: { total: number | null }) {
  return <>
    {total !== null && total >= PROOF_MIN && <p className="m-proof">{ar(total)} فردًا من عائلتك في شجرتها</p>}
    <ul className="m-values" aria-label="ما يجمعك بأقاربك في التطبيق">{VALUES.map(v => <li key={v}>{v}</li>)}</ul>
  </>;
}

/** iPhone: Share → «إضافة إلى الشاشة الرئيسية» → «إضافة». Android without the system dialog: the browser menu. */
function InstallSteps({ onClose }: { onClose: () => void }) {
  return (
    <HelpSheet title="أضف التطبيق إلى شاشتك" onClose={onClose}>
      {isIos() ? (
        <ol className="m-steps">
          <li>اضغط زر المشاركة <span aria-hidden="true">⬆︎</span> في أسفل سفاري.</li>
          <li>اختر «إضافة إلى الشاشة الرئيسية».</li>
          <li>اضغط <b>إضافة</b> في أعلى الشاشة، ثم افتح التطبيق من أيقونته.</li>
        </ol>
      ) : androidBrowser() === 'samsung' ? (
        // D-302 (4), owner report 2026-12-17: Samsung Internet's menu is at the bottom and may show no install window.
        <ol className="m-steps">
          <li>اضغط قائمة المتصفح <b>≡</b> في أسفل الشاشة.</li>
          <li>اختر «إضافة صفحة إلى» ثم «الشاشة الرئيسية». وإن ظهر رمز التثبيت في شريط العنوان فاضغطه.</li>
          <li>افتح التطبيق من أيقونته على شاشتك.</li>
        </ol>
      ) : androidBrowser() === 'edge' ? (
        <ol className="m-steps">
          <li>اضغط قائمة المتصفح <b>⋯</b> في أسفل الشاشة.</li>
          <li>اختر «إضافة إلى الهاتف» أو «إضافة إلى الشاشة الرئيسية».</li>
          <li>افتح التطبيق من أيقونته على شاشتك.</li>
        </ol>
      ) : androidBrowser() === 'other' ? (
        <ol className="m-steps">
          <li>افتح قائمة المتصفح.</li>
          <li>اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</li>
          <li>افتح التطبيق من أيقونته على شاشتك.</li>
        </ol>
      ) : (
        <ol className="m-steps">
          <li>اضغط قائمة المتصفح <b>⋮</b> في أعلى الشاشة.</li>
          <li>اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</li>
          <li>افتح التطبيق من أيقونته على شاشتك.</li>
        </ol>
      )}
    </HelpSheet>
  );
}

export function MemberJourney({ entry, fallback }: { entry: Entry; fallback?: ReactNode }) {
  const { app: hostApp } = useHostBranding();
  const app = hostApp as HostBrandingInput & { id: string };
  const installed = isStandalone();
  const inApp = isInAppBrowser(ua());
  const mandatory = !!app.mandatoryPush;
  const familySlug = entry.kind === 'family' ? entry.slug : app.inviteSlug || app.subdomainLabel || '';
  const [personalToken, setPersonalToken] = useState<string | null>(entry.kind === 'personal' ? entry.token : null);
  // D-292: on the app's host the family invitation is the app address itself (no /f/ shown); general Qurba keeps /f/<name>.
  const invitePath = personalToken ? `/i/${personalToken}` : '/';
  const generalPath = personalToken ? `/i/${personalToken}` : `/f/${familySlug}`;
  const short = shortOf(app);

  const [screen, setScreen] = useState<Screen>(() => (installed ? 'splash' : entry.kind === 'personal' ? 'loading' : inApp ? 'wa-open' : 'invite'));
  // Journey funnel (UX batch 0): the step name only, never what was typed.
  // D-302 (4): which Android browser reached each step, and whether it offered its install window yet.
  useEffect(() => { track('family_app_step', { step: screen.replace(/-/g, '_'), installed, browser: androidBrowser() ?? device(), install_prompt: hasInstallPrompt() }); }, [screen]);
  const [view, setView] = useState<InviteView | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [signed, setSigned] = useState(false);
  const [status, setStatus] = useState<JoinStatus | null>(null);
  const [choices, setChoices] = useState<FamilyAppPublic[]>([]);
  const [given, setGiven] = useState('');
  const [bound, setBound] = useState(false);
  const unmatched = useRef(false);

  const go = (s: Screen) => setScreen(s);

  useEffect(() => {
    if (familySlug) linkInfo(`family:${familySlug}`).then(i => setTotal(i.overview?.stats.total ?? i.count ?? null), () => undefined);
    if (entry.kind !== 'root') store.set(INVITE_CTX, invitePath);
    let alive = true;
    const started = Date.now();
    const settle = (s: Screen) => {
      const wait = installed ? Math.max(0, 700 - (Date.now() - started)) : 0;
      setTimeout(() => { if (alive) go(s); }, wait);
    };
    void (async () => {
      let invite: InviteView | null = null;
      if (entry.kind === 'personal') {
        try { invite = await getInvite(entry.token); setView(invite); } catch (e) { return settle(e instanceof NotFound ? 'inv-invalid' : 'offline'); }
        if (invite.state !== 'open') return settle(invite.state === 'expired' ? 'inv-expired' : invite.state === 'used' ? 'inv-used' : invite.state === 'declined' ? 'inv-notmine' : 'inv-locked');
      }
      const me = await session().catch(() => null);
      if (!alive) return;
      if (me) {
        setSigned(true);
        const next = await outcome(true);
        // Owner report 2026-12-17 (D-302): in the browser, a family that asks for the app keeps a signed-in member on the
        // install screen (also after he removed the app); only the installed app goes on to the welcome or the home page.
        if (!installed && mandatory && entry.kind !== 'personal' && (next === 'continue' || next === 'welcome')) return settle(inApp ? 'wa-open' : 'invite');
        if (next !== 'continue') return settle(next);
        // Owner report 2026-12-13 (slowness): a signed-in member on the app's home goes straight to it, now and on every
        // later page (no splash, no journey): the device counts as welcomed for this app.
        if (entry.kind === 'root' || fallback) { if (app.id) store.set(WELCOMED, app.id); return go('home'); }
      }
      if (!installed) { if (entry.kind === 'personal') settle(inApp ? 'wa-open' : 'invite'); return; }
      if (entry.kind === 'root' && device() === 'iphone') {
        // Owner report 2026-12-14: the installed iPhone app cannot read what Safari kept, so a family (public) invitation is
        // the app's own address (D-292) and needs nothing pasted; only a personal invitation is asked for again.
        const ctx = store.get(INVITE_CTX);
        if (ctx ? !acceptInvitePath(ctx) : !(app.inviteSlug && acceptInvitePath('/'))) return settle('lost-context');
      }
      settle(await pushStep());
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A pasted or remembered invite link of this app only: this host, its family link or a personal invite. */
  function acceptInvitePath(raw: string): boolean {
    let u: URL;
    try { u = new URL(raw.trim(), location.origin); } catch { return false; }
    const hosts = new Set<string>([location.host]);
    try { if (app.centralOrigin && app.subdomainLabel) hosts.add(`${app.subdomainLabel}.${new URL(app.centralOrigin).host}`); } catch { /* no central */ }
    if (!/^https?:$/.test(u.protocol) || !hosts.has(u.host) || u.search || u.hash) return false;
    const slugs = [app.inviteSlug, app.subdomainLabel].filter(Boolean).map(s => s!.toLowerCase());
    if (u.pathname === '/') { setPersonalToken(null); return true; } // the app address is the family invitation (D-292)
    const fam = /^\/f\/([a-z0-9-]{1,64})\/?$/i.exec(u.pathname);
    if (fam && slugs.includes(fam[1]!.toLowerCase())) { setPersonalToken(null); return true; }
    const per = /^\/i\/([A-Za-z0-9_-]{4,150})\/?$/.exec(u.pathname);
    if (per) { setPersonalToken(per[1]!); return true; }
    return false;
  }

  /** Where push stands for this journey: the next screen, or the verification when nothing is left to ask. */
  async function pushStep(): Promise<Screen> {
    const cfg = await pushConfig();
    if (!cfg.enabled || !cfg.publicKey) return afterPushScreen();
    const step = store.get(PUSH_STEP);
    // Done before on this device: a technical exception, or a local subscription (bound or still waiting, SA1).
    if (step === 'exception' || hasPendingBind() || permission() === 'granted') return afterPushScreen();
    if (installed && iosTooOld()) return 'push-unsupported';
    return 'push';
  }
  function afterPushScreen(): Screen { return personalToken ? 'personal' : 'verify'; }
  async function afterPush() {
    if (personalToken && !view) {
      try {
        const v = await getInvite(personalToken); setView(v);
        if (v.state !== 'open') return go(v.state === 'expired' ? 'inv-expired' : v.state === 'used' ? 'inv-used' : v.state === 'declined' ? 'inv-notmine' : 'inv-locked');
      } catch (e) { return go(e instanceof NotFound ? 'inv-invalid' : 'offline'); }
    }
    go(afterPushScreen());
  }
  async function toPush() { go(await pushStep()); }

  /**
   * The server decides (join/status, join/eligibility). `resume`: a member reopening the app; without a claim he simply
   * continues the journey. Eligible: the local subscription is bound to the account and this app now, and only now (SA1).
   */
  async function outcome(resume: boolean): Promise<Screen | 'continue'> {
    let s: JoinStatus | null = null;
    try { s = await joinStatus(); } catch { s = null; }
    setStatus(s);
    const noClaim = !s || s.state === 'none' || ((s.state === 'expired' || s.state === 'rejected' || s.state === 'expired_unlinked') && !s.hasPerson);
    if (noClaim) {
      if (resume) return 'continue';
      dropPendingBind();
      return 'unmatched';
    }
    if (s!.state !== 'verified') {
      if (s!.state === 'open' || s!.state === 'pending_confirm' || s!.state === 'disputed' || s!.state === 'paused') return 'pending';
      if (resume) return 'continue';
      dropPendingBind();
      return 'unmatched';
    }
    let apps: FamilyAppPublic[] = [];
    let primary: string | null = null;
    try {
      const e = await getAppEligibility() as { apps?: FamilyAppPublic[]; eligibleApps?: FamilyAppPublic[]; primaryAppId: string | null };
      apps = e.eligibleApps ?? e.apps ?? [];
      primary = e.primaryAppId;
    } catch { apps = []; }
    if (apps.length >= 2 && !(primary && apps.some(a => a.id === primary))) { setChoices(apps); return 'choose-app'; }
    if (apps.some(a => a.id === app.id)) { await welcomeBind(app.id); return 'welcome'; }
    if (resume && entry.kind === 'root') return 'continue';
    dropPendingBind();
    return 'nonlineage';
  }
  async function welcomeBind(appId: string | null) {
    if (appId === app.id) {
      if (hasPendingBind()) setBound(await bindPendingPush(app.id));
      void flushPushException();
    } else dropPendingBind();
  }
  async function check() {
    go('checking');
    const next = await outcome(false);
    go(next === 'continue' ? 'unmatched' : next);
  }

  // ── screens ──
  if (screen === 'home') return <>{fallback}</>;
  if (screen === 'splash') return (
    <div className="m-splash">
      <BrandIcon app={app} size={104} />
      <b>{nameOf(app)}</b>
      {app.coBranded && <small>بدعم قُربى</small>}
    </div>
  );
  if (screen === 'loading') return <MScreen middle><p className="hint" role="status">لحظة…</p></MScreen>;
  if (screen === 'invite') return <Invite app={app} total={total} mandatory={mandatory} general={generalHref(app, generalPath)} onBrowser={() => void toPush()} />;
  if (screen === 'wa-open') return <WaOpen app={app} total={total} path={invitePath} />;
  if (screen === 'lost-context') return <LostContext app={app} accept={acceptInvitePath} onOk={() => { history.replaceState(null, '', location.pathname); void toPush(); }} />;
  if (screen === 'push') return <Push app={app} mandatory={mandatory} installed={installed} onDone={r => {
    if (r === 'on') { store.set(PUSH_STEP, 'local'); void afterPush(); }
    else if (r === 'later') void afterPush();
    else go(r === 'denied' ? 'push-denied' : 'push-fail');
  }} />;
  if (screen === 'push-unsupported') return (
    <MScreen>
      <Brand app={app} />
      <MTitle>الإشعارات غير مدعومة على جهازك</MTitle>
      <p className="lead">إشعارات التطبيقات المثبّتة من الويب تتطلب iOS 16.4 أو أحدث. التطبيق مثبّت ويعمل، وتصلك الأخبار داخله.</p>
      <p className="hint">سجّلنا ذلك استثناءً تقنيًا موثّقًا، ونعرض التفعيل حين تحدّث جهازك.</p>
      <div className="m-actions"><button type="button" className="btn primary" onClick={async () => { await recordPushException(app.id, 'unsupported'); store.set(PUSH_STEP, 'exception'); void afterPush(); }}>متابعة</button></div>
    </MScreen>
  );
  if (screen === 'push-denied') return <PushDenied app={app} mandatory={mandatory} general={generalHref(app, generalPath)} onGranted={() => { store.set(PUSH_STEP, 'local'); void afterPush(); }} onSkip={() => void afterPush()} />;
  if (screen === 'push-fail') return <PushFail app={app} onOk={() => { store.set(PUSH_STEP, 'local'); void afterPush(); }} onGiveUp={async () => { await recordPushException(app.id, 'provider_error'); store.set(PUSH_STEP, 'exception'); void afterPush(); }} />;
  if (screen === 'verify' || screen === 'grand' || screen === 'challenge') return (
    <PublicVerify app={app} slug={familySlug} general={generalHref(app, generalPath)} step={screen} setStep={go}
      // Owner report 2026-12-16: a wrong name first, then the right one, still ended on «لم نجد مكانك»; a verified retry
      // clears the earlier miss.
      onGiven={setGiven} onVerified={() => { unmatched.current = false; setSigned(true); go('save-account'); }} onUnmatched={() => { unmatched.current = true; dropPendingBind(); go('unmatched'); }} onExisting={() => go('handoff')} />
  );
  if (screen === 'personal' && view && personalToken) return (
    <Personal app={app} token={personalToken} view={view} general={generalHref(app, generalPath)}
      onVerified={() => { unmatched.current = false; setSigned(true); go('save-account'); }} onPending={() => go('pending')} onNotMe={v => { setView(v); go('inv-notmine'); }} onLocked={() => go('inv-locked')} />
  );
  if (screen === 'save-account') return <SaveAccount app={app} signed={signed} path={invitePath} onNext={() => { if (unmatched.current) { dropPendingBind(); go('unmatched'); } else void check(); }} />;
  if (screen === 'handoff') return <Handoff app={app} path={invitePath} />;
  if (screen === 'checking') return <MScreen middle><Brand app={app} /><p className="lead" role="status">نتأكد من مكانك في عائلة {short}…</p><span className="m-spinner" aria-hidden="true" /></MScreen>;
  if (screen === 'welcome') return <Welcome app={app} first={(status?.name ?? given).trim().split(/\s+/)[0] ?? ''} bound={bound} total={total} />;
  if (screen === 'choose-app') return <ChooseApp apps={choices} onChosen={async id => { await welcomeBind(id); go('welcome'); }} />;
  if (screen === 'pending') return (
    <MScreen>
      <Brand app={app} />
      <MTitle>علاقتك بالعائلة تحت التأكيد</MTitle>
      <p className="lead">صلتك بالعائلة عن طريق الزواج أو الأبناء، فيؤكدها أقاربك قبل الربط.</p>
      <ul className="m-list"><li>نطلب التأكيد من ٣ أقارب كحد أقصى في كل دفعة.</li><li>دفعتان على الأكثر، خلال ٧ أيام.</li><li>أي اعتراض يوقف الربط، ونخبرك.</li></ul>
      <div className="m-actions">
        <a className="btn primary" href={generalHref(app, generalPath)}>تابع عبر قربى العام</a>
        <a className="btn quiet" href="/tree">أضف زوجتك وأبناءك الآن</a>
      </div>
      <p className="hint">تبقى إضافاتك في نطاقك الشخصي، ولا تتكرر بعد التأكيد. لا يُفعَّل تطبيق العائلة ولا إشعاراته قبل التأكيد.</p>
    </MScreen>
  );
  if (screen === 'nonlineage') return (
    <MScreen>
      <Brand app={app} />
      <MTitle>أهلًا بك بين أقاربك</MTitle>
      <p className="lead">تحققنا منك: لست من نسب عائلة {short}، لكنك قريب لها (بالمصاهرة أو من جهة الأم). تطبيق العائلة لأهل نسبها، وأقاربك كلهم حولك في قُربى العام.</p>
      <div className="m-actions"><a className="btn primary" href={generalHref(app, generalPath)}>تابع إلى أقاربك في قُربى العام</a></div>
      <p className="hint">ما الخطوة التالية؟ ترى أقاربك من جميع الجهات بحسب خصوصية كل منهم، وتستطيع إضافة أقاربك المباشرين.</p>
      <div className="card flow m-offer"><b>ولماذا لا تجمع أفراد عائلتك أيضًا؟</b><p className="hint">كن صاحب المبادرة في عائلتك.</p>
        <a className="btn gold" href={centralHref(app, '/join?ownFamily=1&intent=app')}>أنشئ تطبيق عائلتكم</a></div>
    </MScreen>
  );
  if (screen === 'unmatched') return <Unmatched app={app} onEdit={() => go('verify')} />;
  if (screen === 'inv-expired' || screen === 'inv-used' || screen === 'inv-notmine' || screen === 'inv-locked' || screen === 'inv-invalid' || screen === 'offline') {
    const [t, d] = PROBLEMS[screen];
    return (
      <MScreen>
        <Brand app={app} />
        <MTitle>{t}</MTitle>
        <p className="lead">{d}</p>
        <div className="m-actions">
          {screen === 'inv-used' && <button type="button" className="btn primary" onClick={() => go('handoff')}>ادخل بحسابك</button>}
          {screen === 'offline' && <button type="button" className="btn primary" onClick={() => location.reload()}>أعد المحاولة</button>}
          <a className={screen === 'inv-used' || screen === 'offline' ? 'btn quiet' : 'btn primary'} href={generalHref(app, generalPath)}>تابع عبر قربى العام</a>
        </div>
      </MScreen>
    );
  }
  return null;
}

const PROBLEMS: Record<'inv-expired' | 'inv-used' | 'inv-notmine' | 'inv-locked' | 'inv-invalid' | 'offline', [string, string]> = {
  'inv-expired': ['انتهت صلاحية هذه الدعوة', 'اطلب من قريبك رابطًا جديدًا. لم يُستعمل شيء من بياناتك.'],
  'inv-used': ['استُعملت هذه الدعوة من قبل', 'إن كنت أنت من استعملها فادخل بحسابك، وإلا فاطلب من قريبك دعوة جديدة.'],
  'inv-notmine': ['شكرًا لإبلاغنا', 'أخبرنا صاحب الدعوة أنها وصلت إلى غير صاحبها. لم يُربط بك شيء.'],
  'inv-locked': ['تعذّر التأكد من هويتك الآن', 'انتهت محاولات التحقق لهذه الدعوة. اطلب من قريبك مراجعة بياناتك أو دعوة جديدة. لم يُربط بك شيء.'],
  'inv-invalid': ['الرابط غير صحيح', 'تأكد أنك فتحت الرابط كاملًا كما وصلك في الرسالة.'],
  'offline': ['أنت دون اتصال', 'تكمل من حيث توقفت حين يعود الاتصال.'],
};

/** D-302 (4): the short "no install window?" line, in the words of the browser in hand. */
function installHint(): ReactNode {
  switch (androidBrowser()) {
    case 'samsung': return <>إن لم تظهر نافذة التثبيت: من القائمة <b>≡</b> أسفل الشاشة اختر <b>«إضافة صفحة إلى»</b> ثم <b>«الشاشة الرئيسية»</b>.</>;
    case 'edge': return <>إن لم تظهر نافذة التثبيت: من القائمة <b>⋯</b> أسفل الشاشة اختر <b>«إضافة إلى الهاتف»</b>.</>;
    case 'other': return <>إن لم تظهر نافذة التثبيت: من قائمة المتصفح اختر <b>«تثبيت التطبيق»</b> أو <b>«إضافة إلى الشاشة الرئيسية»</b>.</>;
    default: return <>إن لم تظهر نافذة التثبيت: من قائمة <b>⋮</b> اختر <b>«تثبيت التطبيق»</b>.</>;
  }
}

function Invite({ app, total, mandatory, general, onBrowser }: { app: HostBrandingInput; total: number | null; mandatory: boolean; general: string; onBrowser: () => void }) {
  const d = device();
  const [cancelled, setCancelled] = useState(false);
  const [done, setDone] = useState(false);
  const [steps, setSteps] = useState(false);
  const install = async () => {
    setCancelled(false);
    if (d === 'android' && hasInstallPrompt()) {
      const r = await promptInstall();
      if (r === 'accepted') { setDone(true); if (app.id) void recordAppSignal(app.id, 'install_accepted').catch(() => undefined); }
      else if (r === 'dismissed') setCancelled(true);
      return;
    }
    setSteps(true);
  };
  // Owner report 2026-12-13: after installing, the screen itself changes and says plainly what to do next (also when the
  // app was installed from the browser menu).
  useEffect(() => {
    const on = () => setDone(true);
    window.addEventListener('appinstalled', on);
    return () => window.removeEventListener('appinstalled', on);
  }, []);
  if (done) return (
    <MScreen>
      <Brand app={app} full />
      <MTitle>تم تثبيت التطبيق</MTitle>
      <p className="lead" role="status">افتح «{shortOf(app)}» من شاشتك الرئيسية لتكمل انضمامك لعائلتك.</p>
      <p className="hint">تستطيع إغلاق هذه الصفحة.</p>
    </MScreen>
  );
  return (
    <MScreen>
      <div className={`m-cover c${app.branding?.cover ?? 0}`} aria-hidden="true" />
      <Brand app={app} full />
      <MTitle>عائلتك على جوالك</MTitle>
      {app.branding?.welcome && <p className="lead">{app.branding.welcome}</p>}
      <Proof total={total} />
      {d !== 'desktop' ? <>
        <div className="m-actions"><button type="button" className="btn primary" onClick={() => void install()}>ثبّت تطبيق عائلتك وانضم إليهم</button></div>
        {cancelled && <p className="note" role="status">لم يُثبّت التطبيق. تستطيع تثبيته متى شئت من هذه الصفحة.</p>}
        {d === 'android' && <p className="hint">{installHint()}</p>}
        {d === 'android' && <ChromeAdvice />}
        {d === 'iphone' && <p className="hint">في الآيفون: زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».</p>}
        {!mandatory ? <button type="button" className="link-btn m-link" onClick={onBrowser}>أو تابع في المتصفح دون تثبيت</button>
          : <>
            {/* D-295 (2), item 26: the family's choice in soft words, and the browser way out as a visible button. */}
            <p className="hint">عائلتك تفضّل الانضمام من التطبيق لتصلك أخبارها.</p>
            <a className="btn quiet" href={general}>المتابعة عبر قُربى العام</a>
          </>}
      </> : <>
        <p className="hint">على الحاسوب تتابع في المتصفح، وتثبّت التطبيق لاحقًا من جوالك.</p>
        <div className="m-actions"><button type="button" className="btn primary" onClick={onBrowser}>تابع في المتصفح</button></div>
      </>}
      {app.coBranded && <small className="hint">بدعم قُربى</small>}
      {steps && <InstallSteps onClose={() => setSteps(false)} />}
    </MScreen>
  );
}

/** Inside WhatsApp's own browser: the value first, then how to open the link in the phone's browser. */
function WaOpen({ app, total, path }: { app: HostBrandingInput; total: number | null; path: string }) {
  const android = isAndroid();
  const name = android ? 'Chrome' : 'سفاري';
  const [copied, setCopied] = useState(false);
  const link = typeof location !== 'undefined' ? `${location.origin}${path}` : path;
  return (
    <MScreen>
      <Brand app={app} full />
      <p className="lead">حيّاك الله في تطبيق عائلة {shortOf(app)} — شجرة عائلتنا وأخبار أقاربنا ولقاءاتنا، أقرب إليك من أي وقت.</p>
      <Proof total={total} />
      <div className="card flow m-guide"><b>لتثبيت التطبيق افتح الرابط في {name}</b>
        <ol className="m-steps"><li>اضغط <b>{android ? '⋮' : '⋯'}</b> أعلى شاشة واتساب</li><li>اختر <b>«فتح في {name}»</b></li></ol>
        <button type="button" className="btn quiet small" onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => undefined); }}>{copied ? 'نُسخ الرابط' : 'انسخ الرابط'}</button>
      </div>
    </MScreen>
  );
}

/** iPhone: the installed app does not receive Safari's link; only a real invite link of this app continues. */
function LostContext({ app, accept, onOk }: { app: HostBrandingInput; accept: (raw: string) => boolean; onOk: () => void }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState(false);
  return (
    <MScreen>
      <Brand app={app} full />
      <MTitle>لم يبقَ سوى إكمال دعوتك</MTitle>
      <p className="lead">افتح رابطها مرة أخرى أو الصقه هنا.</p>
      <div className="m-actions"><a className="btn primary" href="whatsapp://">افتح رابط الدعوة من واتساب</a></div>
      <p className="hint">في واتساب اضغط مطولًا على الرابط، ثم «نسخ»، وعد إلى هنا والصقه.</p>
      <label className="field m-field"><span>الصق رابط الدعوة</span><input dir="ltr" inputMode="url" value={v} onChange={e => { setV(e.target.value); setErr(false); }} placeholder={`https://${app.subdomainLabel ?? ''}…`} aria-invalid={err} aria-describedby={err ? 'lc-err' : undefined} /></label>
      {err && <p id="lc-err" className="alert" role="alert">هذا ليس رابط دعوة لتطبيق عائلة {shortOf(app)}. انسخ الرابط كما وصلك في الرسالة.</p>}
      <div className="m-actions"><button type="button" className="btn quiet" disabled={!v.trim()} onClick={() => (accept(v) ? onOk() : setErr(true))}>متابعة</button></div>
      <a className="link-btn m-link" href="/sign-in">لديك حساب؟ ادخل به</a>
    </MScreen>
  );
}

function Push({ app, mandatory, installed, onDone }: { app: HostBrandingInput; mandatory: boolean; installed: boolean; onDone: (r: 'on' | 'denied' | 'error' | 'later') => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(false);
  const [steps, setSteps] = useState(false);
  const iosTab = isIos() && !installed;
  const ask = async () => {
    setBusy(true); setNote(false);
    const r = await enableDeviceLocalPush();
    setBusy(false);
    if (r === 'dismissed') { setNote(true); return; }
    onDone(r);
  };
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>لا تفوّتك أخبار من تحب</MTitle>
      <p className="lead">كن قريبًا من أهلك، وشاركهم أفراحهم ومناسباتهم، واطمئن عليهم.</p>
      <div className="m-lock" aria-label="مثال لإشعار على شاشة القفل" role="group">
        <div className="m-lock-banner"><BrandIcon app={app} size={32} /><div><b>{app.branding?.notifName ?? shortOf(app)}</b><span>لديك إشعار جديد</span></div></div>
        <small>هكذا يظهر على شاشة القفل: لا اسم ولا تفاصيل.</small>
      </div>
      {mandatory && <p className="note">اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها.</p>}
      {iosTab ? <>
        <p className="hint">في الآيفون تعمل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية وفتحه منها.</p>
        <div className="m-actions"><button type="button" className="btn primary" onClick={() => setSteps(true)}>أضفه إلى الشاشة الرئيسية</button>
          {!mandatory && <button type="button" className="btn quiet" onClick={() => onDone('later')}>لاحقًا</button>}</div>
      </> : (
        <div className="m-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void ask()}>{busy ? 'لحظة…' : 'فعّل الإشعارات'}</button>
          {!mandatory && <button type="button" className="btn quiet" onClick={() => onDone('later')}>لاحقًا</button>}
        </div>
      )}
      {note && <p className="note" role="status">لم يكتمل الإذن. اضغط «فعّل الإشعارات» واختر «السماح».</p>}
      {steps && <InstallSteps onClose={() => setSteps(false)} />}
    </MScreen>
  );
}

function PushDenied({ app, mandatory, general, onGranted, onSkip }: { app: HostBrandingInput; mandatory: boolean; general: string; onGranted: () => void; onSkip: () => void }) {
  const [help, setHelp] = useState(false);
  const [asked, setAsked] = useState(false);
  // D-302 (Edge report): «blocked» while the permission is refused; «failed» when it was allowed but this browser could
  // not register the phone for notifications (the screen said «still blocked» for both).
  const [still, setStill] = useState<false | 'blocked' | 'failed'>(false);
  const [busy, setBusy] = useState(false);
  // Owner report 2026-12-17 (D-302): every tap asks the browser again (it shows its question when the setting allows it,
  // and answers at once when notifications are still blocked in the phone's or the browser's settings).
  const retry = async () => {
    setStill(false);
    setBusy(true);
    const r = await enableDeviceLocalPush();
    setBusy(false);
    if (r === 'on') onGranted(); else setStill(r === 'error' ? 'failed' : 'blocked');
  };
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>لم يتم تفعيل إشعارات العائلة</MTitle>
      {mandatory ? <>
        <p className="lead">اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها. تستطيع تفعيلها من إعدادات جوالك، أو المتابعة عبر قُربى العام.</p>
        {/* Owner report 2026-12-17 (D-302): the way to turn them on comes first; general Qurba stays as the way out. */}
        <div className="m-actions">
          <button type="button" className="btn primary" onClick={() => setHelp(true)}>كيف أفعّلها؟</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => void retry()}>{busy ? 'لحظة…' : 'فعّلتها، أعد المحاولة'}</button>
          <a className="btn quiet" href={general}>تابع عبر قربى العام</a>
        </div>
        {still === 'blocked' && <p className="alert" role="alert">ما زالت الإشعارات موقوفة في إعدادات جوالك.</p>}
        {still === 'failed' && <p className="alert" role="alert">سمحتَ بالإشعارات، لكن تعذّر تسجيل جوالك لاستقبالها من هذا المتصفح.</p>}
        <ChromeAdvice />
        {!asked ? <button type="button" className="link-btn m-link" onClick={async () => { setAsked(true); await recordPushException(app.id!, 'accessibility_barrier'); }}>لدي عائق يمنعني من تفعيلها</button>
          : <p className="note" role="status">سجّلنا طلبك للمراجعة. الرفض لا يمنح استثناءً تلقائيًا، وقُربى العام متاح لك في الأثناء.</p>}
      </> : <>
        <p className="lead">تستطيع تفعيلها لاحقًا من إعدادات جوالك.</p>
        <ChromeAdvice />
        <div className="m-actions">
          <button type="button" className="btn primary" onClick={onSkip}>تابع دون إشعارات</button>
          <button type="button" className="btn quiet" onClick={() => setHelp(true)}>كيف أفعّلها؟</button>
        </div>
      </>}
      {help && <HelpSheet title="فعّل الإشعارات من إعدادات جوالك" onClose={() => setHelp(false)}><SettingsSteps /></HelpSheet>}
    </MScreen>
  );
}

/** Provider failure: two bounded retries, then a documented technical exception (SA8) and the journey goes on. */
function PushFail({ app, onOk, onGiveUp }: { app: HostBrandingInput; onOk: () => void; onGiveUp: () => void }) {
  const [busy, setBusy] = useState(false);
  const [tries, setTries] = useState(0);
  const retry = async () => {
    setBusy(true);
    const r = await enableDeviceLocalPush();
    setBusy(false);
    if (r === 'on') onOk(); else setTries(t => t + 1);
  };
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>تعذّر تفعيل الإشعارات الآن</MTitle>
      <p className="lead">المشكلة مؤقتة من جهة خدمة الإشعارات، وليست منك.</p>
      <ChromeAdvice />
      <div className="m-actions">
        {tries < 2 ? <button type="button" className="btn primary" disabled={busy} onClick={() => void retry()}>{busy ? 'نحاول…' : 'أعد المحاولة'}</button>
          : <button type="button" className="btn primary" onClick={onGiveUp}>تابع الآن، ونعيد التفعيل لاحقًا</button>}
      </div>
      <p className="hint">بعد محاولتين تكمل الانضمام، ويُسجَّل ذلك استثناءً تقنيًا ونطلب التفعيل عند فتح التطبيق مرة أخرى.</p>
    </MScreen>
  );
}

/** Public family link: first name and father (the family is the link's), the grandfather only when needed, one safe question. */
const UP_ORD = ['الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر', 'الحادي عشر'];
const UP_LABEL = (i: number) => `الاسم ${UP_ORD[i] ?? i + 4}${i === 0 ? ' (والد جدك)' : i === 1 ? ' (جد جدك)' : ''}`;

function PublicVerify({ app, slug, general, step, setStep, onGiven, onVerified, onUnmatched, onExisting }: {
  app: HostBrandingInput; slug: string; general: string; step: 'verify' | 'grand' | 'challenge'; setStep: (s: Screen) => void;
  onGiven: (g: string) => void; onVerified: () => void; onUnmatched: () => void; onExisting: () => void;
}) {
  const [first, setFirst] = useState('');
  const [father, setFather] = useState('');
  const [grand, setGrand] = useState('');
  // Owner report 2026-12-13: several matches keep asking for the next name up (4th, 5th…) on the same screen until one
  // person is left; the member may also add a higher name himself.
  const [ups, setUps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [many, setMany] = useState(false);
  const [challenge, setChallenge] = useState<Extract<JoinChallenge, { state: 'question' }> | null>(null);
  const [answer, setAnswer] = useState('');
  /** D-303: more than one word in the answer; he confirms it is the first name only before a try is spent. */
  const [answerWords, setAnswerWords] = useState(false);
  const answerField = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState(0);
  const [right, setRight] = useState(false);
  const [locked, setLocked] = useState(false);
  const scope = { token: `family:${slug}` };
  const upper = () => { const out: string[] = []; for (const u of ups) { if (!u.trim()) break; out.push(u.trim()); } return out; };
  const name = (): ClaimName => ({ given: first.trim(), father: father.trim(), ...(grand.trim() ? { grandfather: grand.trim(), ...(upper().length ? { ancestors: upper() } : {}) } : {}) });

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await fn(); } catch (e) {
      const c = codeOf(e);
      if (c === 'no_more_retries') setLocked(true); else setError(joinErrorText(c));
    } finally { setBusy(false); }
  }
  const onChallenge = (r: JoinChallenge) => {
    if (r.state === 'question') { setChallenge(r); setAnswer(''); setStep('challenge'); }
    else if (r.state === 'verified' || r.state === 'reopened' || r.state === 'pending_confirm') onVerified();
    else if (r.state === 'sign_in') onExisting();
    else { setLocked(true); setStep('challenge'); }
  };
  const doClaim = async (n: ClaimName) => {
    let r: JoinChallenge;
    try { r = await claim(scope, n); } catch (e) {
      if (codeOf(e) !== 'already_member') throw e;
      await logout(); r = await claim(scope, n);
    }
    onChallenge(r);
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    if (!first.trim() || !father.trim()) return;
    onGiven(first.trim());
    void run(async () => {
      const r = await match(scope, name());
      if (r.match === 'one') await doClaim(name());
      else if (r.match === 'many') {
        if (step !== 'grand') { setStep('grand'); return; }
        const typed = 3 + upper().length;
        // The next name up helps only when the server says so (ask); otherwise the names cannot tell them apart.
        if (r.ask && r.ask > typed && ups.length < 8) { setUps(u => [...u.slice(0, upper().length), '']); setMany(false); }
        else setMany(true);
      }
      else onUnmatched();
    });
  };
  const submitAnswer = (e: FormEvent) => {
    e.preventDefault();
    if (!challenge || !answer.trim()) return;
    if (moreThanFirstName(answer) && !answerWords) { setAnswerWords(true); return; }
    setAnswerWords(false);
    void run(async () => {
      const r = await answerClaim(challenge, answer.trim());
      if (r.state === 'question' && (r.passed ?? 0) > (challenge.passed ?? 0)) {
        // D-296: a right answer; one more question about a relative of another kind.
        setWrong(0); setRight(true); setAnswer(''); setChallenge(r); return;
      }
      setRight(false);
      if (r.state === 'question') {
        const n = wrong + 1;
        setWrong(n); setAnswer(''); setChallenge(r);
        if (n >= 3) setLocked(true);
      } else onChallenge(r);
    });
  };

  if (step === 'verify') return (
    <MScreen>
      <Brand app={app} />
      <form className="flow m-form" onSubmit={search} noValidate>
        <MTitle>لنتعرف عليك</MTitle>
        <p className="lead">اكتب اسمك واسم والدك لنعثر على مكانك بين أقاربك.</p>
        <label className="field"><span>اسمك الأول</span><input value={first} onChange={e => setFirst(e.target.value)} autoComplete="given-name" enterKeyHint="next" /></label>
        <label className="field"><span>اسم والدك</span><input value={father} onChange={e => setFather(e.target.value)} autoComplete="off" enterKeyHint="search" /></label>
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={!first.trim() || !father.trim() || busy}>{busy ? 'نبحث…' : 'ابحث عن مكاني'}</button>
        <p className="hint">العائلة معروفة من الدعوة، فلا نسألك عنها.</p>
      </form>
      <a className="link-btn m-link" href="/sign-in">لديك حساب؟ ادخل به</a>
    </MScreen>
  );
  if (step === 'grand') return (
    <MScreen>
      <Brand app={app} />
      <form className="flow m-form" onSubmit={search} noValidate>
        <MTitle>بقي اسم جدك</MTitle>
        <p className="lead">في العائلة أكثر من شخص بهذا الاسم واسم الأب.</p>
        <label className="field"><span>اسم جدك</span><input value={grand} onChange={e => { setGrand(e.target.value); setMany(false); }} autoComplete="off" /></label>
        {ups.map((u, i) => <label key={i} className="field"><span>{UP_LABEL(i)}</span><input value={u} autoFocus={i === ups.length - 1 && !u} onChange={e => { const v = e.target.value; setUps(list => list.map((x, j) => (j === i ? v : x))); setMany(false); }} autoComplete="off" /></label>)}
        {ups.length > 0 && !many && !ups[ups.length - 1]!.trim() && <p className="hint" role="status">ما زال أكثر من شخص بهذه الأسماء. أضف الاسم التالي في نسبك.</p>}
        {grand.trim() && ups.length < 8 && (ups.length === 0 || ups[ups.length - 1]!.trim()) && <button type="button" className="link-btn" onClick={() => setUps(u => [...u, ''])}>أضف اسمًا أعلى في نسبك</button>}
        {many && <p className="alert" role="alert">ما زال في العائلة أكثر من شخص بهذه الأسماء، ولا تكفي الأسماء المسجّلة للتمييز بينهم. اطلب من قريبك دعوة شخصية تضعك في مكانك.</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={!grand.trim() || busy}>{busy ? 'نبحث…' : 'متابعة'}</button>
      </form>
    </MScreen>
  );
  return (
    <MScreen>
      <Brand app={app} />
      <form className="flow m-form" onSubmit={submitAnswer} noValidate>
        <MTitle>وجدنا مكانًا مطابقًا لاسمك</MTitle>
        <p className="lead">بقيت خطوة بسيطة للتأكد من هويتك، حفاظًا على خصوصيتك وخصوصية أقاربك.</p>
        {locked ? <>
          <p className="alert" role="alert">تعذّر التأكد من هويتك الآن. اطلب من قريبك دعوة شخصية، أو حاول بعد ٢٤ ساعة.</p>
          <a className="btn quiet" href={general}>تابع عبر قربى العام</a>
        </> : challenge && <>
          <label className="field"><span>{challenge.prompt}</span><input ref={answerField} value={answer} onChange={e => { setAnswer(e.target.value); setAnswerWords(false); }} autoComplete="off" aria-invalid={wrong > 0} /></label>
          {answerWords && <p className="note" role="alert">{FIRST_NAME_ONLY}</p>}
          {right && wrong === 0 && <p className="note" role="status">إجابة صحيحة. بقي سؤال آخر عن قريب آخر.</p>}
          {wrong > 0 && <p className="alert" role="alert">الإجابة لا تطابق ما لدينا. {attemptsText(3 - wrong)}</p>}
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={!answer.trim() || busy}>{busy ? 'نتحقق…' : answerWords ? KEEP_TYPED : 'تأكيد'}</button>
          {answerWords && <button type="button" className="btn quiet" onClick={() => { setAnswerWords(false); answerField.current?.focus(); }}>{EDIT_TYPED}</button>}
        </>}
      </form>
    </MScreen>
  );
}

/** GAP-R3, D-279: whose first name the personal invite's check asks for (never a name the invite shows). */
const CHECK_WORD = { father: 'والدك', grandfather: 'جدك لأبيك', mother: 'والدتك', husband: 'زوجك', child: 'أحد أبنائك أو بناتك', sibling: 'أحد إخوتك أو أخواتك', uncle: 'أحد أعمامك' } as const;

/** Personal invite: the invite fixes the place; only the identity is checked (R2: the existing check, one field). */
function Personal({ app, token, view, general, onVerified, onPending, onNotMe, onLocked }: {
  app: HostBrandingInput; token: string; view: InviteView; general: string;
  onVerified: () => void; onPending: () => void; onNotMe: (v: InviteView) => void; onLocked: () => void;
}) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState(false);
  /** D-303: more than one word typed; he confirms it is the first name only before a try is spent. */
  const [confirmWords, setConfirmWords] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(false);
    try { await fn(); } catch { setError(true); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!v.trim()) return;
    if (moreThanFirstName(v) && !confirmWords) { setConfirmWords(true); return; }
    setConfirmWords(false);
    void act(async () => {
      const r = await verifyFather(token, v.trim());
      if (r.verified) onVerified();
      else if (r.state === 'open') { setLeft(r.attemptsLeft); setV(''); }
      else onLocked();
    });
  };
  return (
    <MScreen>
      <Brand app={app} />
      <form className="flow m-form" onSubmit={submit} noValidate>
        <MTitle>{view.returning ? `أهلًا بعودتك يا ${view.inviteeName}` : `أهلًا ${view.inviteeName}`}</MTitle>
        <p className="lead">دعوتك تحدد مكانك في الشجرة. نحتاج فقط إلى التحقق من هويتك.</p>
        {view.fallback === 'relatives_confirm' ? <>
          <p className="hint">لا يتوفر سؤال تحقق آمن لهذه الدعوة الآن، فنرسل طلب تأكيد لأقاربك في الشجرة دون إضاعة أي محاولة.</p>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void act(async () => { await relativesConfirm(token); onPending(); })}>{busy ? 'جارٍ الإرسال…' : 'أرسل لتأكيد الأقارب'}</button>
        </> : <>
          <label className="field"><span>{firstNameLabel(CHECK_WORD[view.checkWith ?? 'father'])}</span><input ref={field} value={v} onChange={e => { setV(e.target.value); setLeft(null); setConfirmWords(false); }} autoComplete="off" aria-invalid={left !== null} /></label>
          {confirmWords && <p className="note" role="alert">{FIRST_NAME_ONLY}</p>}
          {left !== null && <p className="alert" role="alert">الإجابة لا تطابق ما لدينا. {attemptsText(left)}</p>}
          {error && <p className="alert" role="alert">تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.</p>}
          <button type="submit" className="btn primary" disabled={busy || !v.trim()}>{busy ? 'نتحقق…' : confirmWords ? KEEP_TYPED : 'تأكيد'}</button>
          {confirmWords && <button type="button" className="btn quiet" onClick={() => { setConfirmWords(false); field.current?.focus(); }}>{EDIT_TYPED}</button>}
        </>}
      </form>
      <button type="button" className="link-btn m-link" disabled={busy} onClick={() => void act(async () => onNotMe(await notMe(token)))}>هذه الدعوة ليست لي</button>
    </MScreen>
  );
}

function SaveAccount({ app, signed, path, onNext }: { app: HostBrandingInput; signed: boolean; path: string; onNext: () => void }) {
  const [email, setEmail] = useState(false);
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>احفظ حسابك</MTitle>
      <p className="lead">احفظ حسابك لتعود إليه بسهولة من أي جوال، وتبقى أخبارك وعلاقاتك وبياناتك معك.</p>
      {email && signed ? <>
        <AddPasswordForm onDone={onNext} />
        <button type="button" className="btn quiet" onClick={() => setEmail(false)}>رجوع</button>
      </> : (
        <div className="m-actions">
          <GoogleButton href={googleHref(signed ? 'link' : 'signin', path)} />
          {signed ? <button type="button" className="btn quiet" onClick={() => setEmail(true)}>البريد الإلكتروني</button>
            : <a className="btn quiet" href={`/sign-in?returnTo=${encodeURIComponent(path)}`}>البريد الإلكتروني</a>}
          <button type="button" className="btn quiet small m-later" onClick={onNext}>لاحقًا</button>
          {/* D-295 item 21: what «لاحقًا» means. */}
          <p className="hint">إن اخترت «لاحقًا» يبقى حسابك على هذا الجهاز وحده حتى تحفظه.</p>
        </div>
      )}
    </MScreen>
  );
}

/** An existing Qorbaa member: his account is reused through the one-time handoff between the two addresses. */
function Handoff({ app, path }: { app: HostBrandingInput; path: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>لك حساب في قُربى</MTitle>
      <p className="lead">ادخل به، فتبقى بياناتك وعلاقاتك وإعداداتك كما هي.</p>
      {busy ? <p className="note" role="status">نتحقق من دخولك…</p> : (
        <div className="m-actions">
          {app.centralOrigin && <button type="button" className="btn primary" onClick={() => {
            setBusy(true); setFailed(false);
            void signInFromGeneral(app.centralOrigin!, path).catch(() => { setBusy(false); setFailed(true); });
          }}>المتابعة بحسابي في قُربى</button>}
          <GoogleButton href={googleHref('signin', path)} />
        </div>
      )}
      {failed && <p className="alert" role="alert">تعذّر الاتصال. أعد المحاولة.</p>}
    </MScreen>
  );
}

function Welcome({ app, first, bound, total }: { app: HostBrandingInput; first: string; bound: boolean; total: number | null }) {
  const news = !(app.hiddenModules ?? []).includes('feed');
  useEffect(() => {
    if (app.id) store.set(WELCOMED, app.id);
  }, [app.id]);
  const step = store.get(PUSH_STEP);
  const pushLine = bound || (step === 'local' && permission() === 'granted') ? '✓ إشعارات العائلة مفعّلة'
    : step === 'exception' ? 'الإشعارات غير مفعّلة على هذا الجهاز (استثناء موثّق)' : 'الإشعارات غير مفعّلة';
  return (
    <MScreen>
      <div className={`m-cover c${app.branding?.cover ?? 0}`}>{app.branding?.welcome && <span>{app.branding.welcome}</span>}</div>
      <Brand app={app} />
      <WelcomeBody first={first} total={total} pushLine={pushLine} news={news} />
    </MScreen>
  );
}

function ChooseApp({ apps, onChosen }: { apps: FamilyAppPublic[]; onChosen: (id: string) => Promise<void> }) {
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <MScreen center={false}>
      <MTitle>اختر تطبيقك الأساسي</MTitle>
      <p className="lead">أنت من أهل أكثر من تطبيق عائلة. اختر واحدًا تصلك إشعاراته، ويبقى أقاربك في الجهتين متاحين لك في قُربى.</p>
      <fieldset className="choice m-choice"><legend className="sr">التطبيق</legend>
        {apps.map(a => (
          <label key={a.id} className="choice-item"><input type="radio" name="app" checked={pick === a.id} onChange={() => setPick(a.id)} />
            <span aria-hidden="true" className="m-choice-icon"><BrandIcon app={a} size={36} /></span><span>{a.branding.name}</span></label>
        ))}
      </fieldset>
      {error && <p className="alert" role="alert">تعذّر حفظ اختيارك. أعد المحاولة.</p>}
      <div className="m-actions"><button type="button" className="btn primary" disabled={!pick || busy} onClick={async () => {
        setBusy(true); setError(false);
        try { await selectPrimaryFamilyApp(pick!); await onChosen(pick!); } catch { setError(true); } finally { setBusy(false); }
      }}>اعتمد اختياري</button></div>
    </MScreen>
  );
}

/** No place found: nothing was linked; the invite stays valid. Asking the inviter goes through the member's own WhatsApp. */
function Unmatched({ app, onEdit }: { app: HostBrandingInput; onEdit: () => void }) {
  const [sent, setSent] = useState(false);
  const text = `السلام عليكم، فتحت دعوة تطبيق عائلة ${shortOf(app)} ولم أجد مكاني في الشجرة. أرجو أن تضيفني في مكاني ليكتمل انضمامي.`;
  return (
    <MScreen>
      <Brand app={app} />
      <MTitle>رحلتك مع قُربى تبدأ هنا</MTitle>
      <p className="lead">لم نجد مكانك في شجرة هذه العائلة. لم يُربط بك شيء، ودعوتك ما زالت صالحة إن أضافك أحد أقاربك لاحقًا.</p>
      <div className="m-actions">
        {/* Owner report 2026-12-14: a name typed wrongly had no way back to correct it. */}
        <button type="button" className="btn primary" onClick={onEdit}>عدّل اسمك وابحث مجددًا</button>
        <a className="btn quiet" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener" onClick={() => setSent(true)}>اطلب من صاحب الدعوة إضافتك</a>
        {sent && <p className="note" role="status">أُرسل الطلب إلى واتساب: اختر صاحب الدعوة واضغط «إرسال» ليضيفك في مكانك.</p>}
        <a className="btn quiet" href={centralHref(app, '/join?intent=tree')}>استورد أو أنشئ شجرة عائلتك</a>
        <a className="btn quiet" href={centralHref(app, '/join?intent=join')}>ابحث عن عائلتك وانضم إليها</a>
      </div>
    </MScreen>
  );
}
