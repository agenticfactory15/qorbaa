import { getAppEligibility, selectPrimaryFamilyApp } from '../family-apps/api';
import { syncPush } from '../notifications/push';
import { getHostBranding } from '../family-apps/branding';
import { signInFromGeneral } from './family-handoff';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { getTheme, setTheme, type Theme } from '../frame/theme';
import { useInFrame } from '../frame/AppFrame';
import { LogoMark } from '../Logo';
import { BrandHeader, useHostBranding } from '../family-apps/branding';
import { Avatar, PhotoPicker } from '../photo/Photo';
import { replayTour } from '../frame/Tour';
import { toArabicDigits } from '@qurba/calendar';
import { PushCard } from '../notifications/PushPrompts';
import { AppResumeBanner } from '../family-apps/AppResumeBanner';
import { GoogleButton } from './GoogleButton';
import {
  addPassword, ApiError, changePassword, deviceName, endSession, errorText, forgot, getMe, getMethods, getSessions, googleHref, googleText, inviteReturnPath,
  isInAppBrowser, login, logout, resendVerify, resetPassword, verifyEmail, type Me, type Methods, type SessionRow,
} from './api';

// Sign-in after family verification (UX-SPEC §8.1 step 3d, D-080, D-084, D-088, ADR-0021).
// Only methods that work on this server are shown (GET /api/auth/methods): no Google button without an OAuth client,
// no «نسيت كلمة المرور» without a mail provider (D-027).

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

export function Shell({ children, busy = false }: { children: ReactNode; busy?: boolean }) {
  // Inside the app frame the logo is already in the top bar.
  const framed = useInFrame();
  const { app: hostApp } = useHostBranding();
  return (
    <main className="screen invite" aria-busy={busy}>
      {!framed && (
        hostApp ? (
          <BrandHeader />
        ) : (
          <header className="brand brand-sm">
            <LogoMark size={40} />
            <span className="wordmark-sm">قُربى</span>
          </header>
        )
      )}
      {children}
    </main>
  );
}

/** المظهر: فاتح (الافتراضي) أو داكن. */
function ThemeChoice() {
  const [t, setT] = useState<Theme>(getTheme());
  return (
    <fieldset className="choice chips">
      <legend>المظهر</legend>
      {([['light', 'فاتح'], ['dark', 'داكن']] as const).map(([k, l]) => (
        <label key={k} className="chip-item"><input type="radio" name="theme" checked={t === k} onChange={() => { setTheme(k); setT(k); }} />{l}</label>
      ))}
    </fieldset>
  );
}

function Heading({ children }: { children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, []);
  return <h1 ref={h} tabIndex={-1} className="title">{children}</h1>;
}

function useMethods(): Methods | null | 'offline' {
  const [m, setM] = useState<Methods | null | 'offline'>(null);
  useEffect(() => { getMethods().then(setM, () => setM('offline')); }, []);
  return m;
}

function PasswordField({ label, value, onChange, autoComplete, invalid, describedBy }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean; describedBy?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="field-wrap">
      <label className="field">
        <span>{label}</span>
        <input type={shown ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)} autoComplete={autoComplete} dir="ltr" aria-invalid={invalid} aria-describedby={describedBy} />
      </label>
      <button type="button" className="link-btn" aria-pressed={shown} onClick={() => setShown(s => !s)}>{shown ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}</button>
    </div>
  );
}

/** Email and password form used by step 3d and the account page. */
export function AddPasswordForm({ onDone }: { onDone: (r: { email: string; emailSent: boolean }) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password !== again) { setError('كلمتا المرور غير متطابقتين. اكتبها مرة أخرى.'); return; }
    setBusy(true); setError(null);
    try { onDone(await addPassword(email, password)); } catch (err) { setError(errorText(codeOf(err))); } finally { setBusy(false); }
  }
  const ready = email.trim() !== '' && password !== '';
  return (
    <form className="flow" onSubmit={submit} noValidate>
      <label className="field">
        <span>بريدك الإلكتروني</span>
        <input type="email" value={email} onChange={e => { setEmail(e.target.value); setError(null); }} autoComplete="email" inputMode="email" dir="ltr" aria-invalid={!!error} aria-describedby={error ? 'pw-error' : 'pw-hint'} />
      </label>
      <PasswordField label="كلمة مرور جديدة" value={password} onChange={v => { setPassword(v); setError(null); }} autoComplete="new-password" invalid={!!error} describedBy={error ? 'pw-error' : 'pw-hint'} />
      <PasswordField label="أعد كتابة كلمة المرور" value={again} onChange={v => { setAgain(v); setError(null); }} autoComplete="new-password" invalid={!!error} describedBy={error ? 'pw-error' : 'pw-hint'} />
      <p id="pw-hint" className="hint">ثمانية أحرف على الأقل. اختر عبارة تتذكرها ولا يعرفها غيرك.</p>
      {error && <p id="pw-error" className="alert" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !ready || !again}>{busy ? 'جارٍ الحفظ…' : ready ? 'احفظ' : 'اكتب البريد وكلمة المرور أولًا'}</button>
    </form>
  );
}

function EmailSentNote({ email, emailSent }: { email: string; emailSent: boolean }) {
  return emailSent
    ? <p className="note" role="status">أرسلنا رابط تأكيد إلى <bdi dir="ltr">{email}</bdi>. افتحه ليصلك رابط الاسترجاع إن نسيت كلمة المرور.</p>
    : <p className="note" role="status">حُفظ بريدك <bdi dir="ltr">{email}</bdi>. إرسال البريد لم يُفعَّل في قُربى بعد، فلم يصلك رابط تأكيد. تستطيع الدخول ببريدك وكلمة المرور من أي جهاز الآن.</p>;
}

function InAppNote({ google }: { google: boolean }) {
  if (!google || typeof navigator === 'undefined' || !isInAppBrowser(navigator.userAgent)) return null;
  return (
    <p className="note">
      فتحت قُربى من داخل تطبيق مثل واتساب، وقد يرفض Google الدخول من هنا. البريد وكلمة المرور يعملان هنا دائمًا.
      للدخول مع Google: افتح القائمة (⋮ أو زر المشاركة) واختر «افتح في المتصفح».
    </p>
  );
}

/** Step 3d «احفظ دخولك»: right after the father's-name check, while the first session is open. */
/** `later`: the invitation flow lets him go straight in; the home screen keeps reminding him to save it (D-092). */
/**
 * `onSaved` (D-308, founding steps): the sign-in is one step of a longer path. Once the email is saved the path goes on in
 * place (no «أكمل بياناتك» that leaves it), and Google comes back to `returnTo` (`/family-app/start`) instead of «حسابي».
 */
export function ChooseSignIn({ later = false, onSaved, returnTo }: { later?: boolean; onSaved?: (email: string, emailSent: boolean) => void; returnTo?: '/family-app/start' } = {}) {
  const methods = useMethods();
  const [mode, setMode] = useState<'choose' | 'email'>('choose');
  const [done, setDone] = useState<{ email: string; emailSent: boolean } | null>(null);
  if (done && onSaved) return <EmailSentNote {...done} />;
  if (done) {
    return (
      <section className="flow" aria-labelledby="sv-title">
        <h2 id="sv-title" className="subtitle">حُفظت طريقة دخولك</h2>
        <EmailSentNote {...done} />
        <a className="btn primary" href={later ? '/' : '/profile/complete'}>{later ? 'ادخل إلى قُربى' : 'أكمل بياناتك'}</a>
      </section>
    );
  }
  if (methods === null) return <p className="muted" role="status">لحظة…</p>;
  if (methods === 'offline') return <p className="alert" role="alert">{errorText('offline')}</p>;
  return (
    <section className="flow" aria-labelledby="sv-title">
      <h2 id="sv-title" className="subtitle">احفظ دخولك</h2>
      <p className="lead">اختر طريقة دخولك لتفتح قُربى من أي جهاز.</p>
      {mode === 'choose' && (
        <>
          {methods.google && <GoogleButton href={returnTo ? `/api/auth/google/start?mode=link&returnTo=${encodeURIComponent(returnTo)}` : googleHref('link')} />}
          <button type="button" className={methods.google ? 'btn quiet' : 'btn primary'} onClick={() => setMode('email')}>البريد الإلكتروني وكلمة المرور</button>
          <InAppNote google={methods.google} />
        </>
      )}
      {mode === 'email' && (
        <>
          <AddPasswordForm onDone={d => { setDone(d); onSaved?.(d.email, d.emailSent); }} />
          <button type="button" className="btn quiet" onClick={() => setMode('choose')}>رجوع</button>
        </>
      )}
      <p className="hint">طريقة الدخول لا تغيّر تحققك من نسبك.</p>
      {later && <a className="btn quiet" href="/">لاحقًا، ادخل إلى قُربى الآن</a>}
      {/* D-295 item 21: what «لاحقًا» means. */}
      {later && <p className="hint">إن اخترت «لاحقًا» يبقى حسابك على هذا الجهاز وحده حتى تحفظ دخولك.</p>}
    </section>
  );
}

/** /sign-in: a member on a new device. Accounts are never created here: they come only from the family check (D-051). */
export function SignIn({ search = '' }: { search?: string }) {
  const methods = useMethods();
  const params = new URLSearchParams(search);
  const returnTo = inviteReturnPath(params.get('returnTo'));
  const g = googleText(params.get('google') ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'form' | 'forgot' | 'forgot-sent'>('form');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await login(email, password); window.location.assign(returnTo ?? '/'); /* D-309 */ } catch (err) { setError(errorText(codeOf(err))); setPassword(''); } finally { setBusy(false); }
  }
  async function sendReset(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await forgot(email); setView('forgot-sent'); } catch (err) { setError(errorText(codeOf(err))); } finally { setBusy(false); }
  }

  if (view === 'forgot-sent') {
    return (
      <Shell>
        <section className="flow">
          <Heading>تحقق من بريدك</Heading>
          <p className="lead">إن كان <bdi dir="ltr">{email.trim()}</bdi> بريدًا مؤكَّدًا في قُربى فسيصله رابط لتعيين كلمة مرور جديدة، صالح ساعة واحدة.</p>
          <button type="button" className="btn quiet" onClick={() => setView('form')}>رجوع إلى الدخول</button>
        </section>
      </Shell>
    );
  }
  if (view === 'forgot') {
    return (
      <Shell>
        <form className="flow" onSubmit={sendReset} noValidate>
          <Heading>نسيت كلمة المرور</Heading>
          <p className="lead">اكتب بريدك المؤكَّد وسنرسل إليه رابطًا لتعيين كلمة مرور جديدة.</p>
          <label className="field">
            <span>بريدك الإلكتروني</span>
            <input type="email" value={email} onChange={e => { setEmail(e.target.value); setError(null); }} autoComplete="email" inputMode="email" dir="ltr" aria-invalid={!!error} aria-describedby={error ? 'fg-error' : undefined} />
          </label>
          {error && <p id="fg-error" className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={busy || !email.trim()}>{busy ? 'جارٍ الإرسال…' : email.trim() ? 'أرسل الرابط' : 'اكتب بريدك أولًا'}</button>
          <button type="button" className="btn quiet" onClick={() => setView('form')}>رجوع</button>
        </form>
      </Shell>
    );
  }
  const m = methods && methods !== 'offline' ? methods : null;
  const ready = email.trim() !== '' && password !== '';
  return (
    <Shell busy={methods === null}>
      <section className="flow">
        <Heading>تسجيل الدخول</Heading>
        {g && <p className={g.ok ? 'note' : 'alert'} role={g.ok ? 'status' : 'alert'}>{g.text}</p>}
        {methods === 'offline' && <p className="alert" role="alert">{errorText('offline')}</p>}
        {m?.google && <GoogleButton href={googleHref('signin', returnTo)} kind="signin" />}
        {getHostBranding()?.centralOrigin && (
          <button type="button" className="btn quiet" onClick={() => {
            const central = getHostBranding()?.centralOrigin;
            if (central) void signInFromGeneral(central, returnTo).catch(() => setError(errorText('offline')));
          }}>تابع بجلسة قُربى العامة</button>
        )}
        {m && <InAppNote google={m.google} />}
      </section>
      <form className="flow" onSubmit={submit} noValidate>
        <label className="field">
          <span>بريدك الإلكتروني</span>
          <input type="email" value={email} onChange={e => { setEmail(e.target.value); setError(null); }} autoComplete="username" inputMode="email" dir="ltr" aria-invalid={!!error} aria-describedby={error ? 'si-error' : undefined} />
        </label>
        <PasswordField label="كلمة المرور" value={password} onChange={v => { setPassword(v); setError(null); }} autoComplete="current-password" invalid={!!error} describedBy={error ? 'si-error' : undefined} />
        {error && <p id="si-error" className="alert" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !ready}>{busy ? 'جارٍ الدخول…' : ready ? 'ادخل' : 'اكتب البريد وكلمة المرور أولًا'}</button>
        {m?.mail && <button type="button" className="link-btn" onClick={() => { setView('forgot'); setError(null); }}>نسيت كلمة المرور</button>}
        {m && !m.mail && <p className="hint">نسيت كلمة المرور؟ استرجاعها بالبريد غير مفعّل في قُربى الآن.{m.google ? ' إن ربطت حساب Google فادخل به.' : ''}</p>}
      </form>
      {/* #68-6: the same ways in as the welcome page. */}
      <section className="card flow">
        <b>ليس لديك حساب؟</b>
        <a className="btn quiet" href="/join">حساب جديد: أنشئ شجرة عائلتك أو انضم إليها</a>
        <p className="hint">وصلتك دعوة من قريب؟ افتح رابطها بدلًا من ذلك، فهو يضعك في مكانك الصحيح من شجرة عائلتك مباشرة.</p>
      </section>
      {/* D-148: a member who never saved an e-mail comes back by his own invitation link. */}
      <section className="card flow">
        <b>دخلت من قبل برابط دعوة ولم تحفظ بريدًا؟</b>
        <p className="hint">افتح رابط دعوتك نفسه من رسالة واتساب، واكتب اسم والدك، فتعود إلى حسابك. ولتدخل بلا رابط بعد ذلك احفظ بريدك من «حسابي».</p>
      </section>
    </Shell>
  );
}

/** /reset/<token>: new password from the emailed link (one hour, single use). */
export function ResetPassword({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password !== again) { setError('كلمتا المرور غير متطابقتين. اكتبها مرة أخرى.'); return; }
    setBusy(true); setError(null);
    try { await resetPassword(token, password); setDone(true); } catch (err) { setError(errorText(codeOf(err))); } finally { setBusy(false); }
  }
  if (done) {
    return (
      <Shell>
        <section className="flow">
          <Heading>تغيّرت كلمة المرور</Heading>
          <p className="lead">دخلت الآن بكلمة المرور الجديدة، وخرجنا من أجهزتك الأخرى احتياطًا.</p>
          <a className="btn primary" href="/account">حسابي</a>
        </section>
      </Shell>
    );
  }
  return (
    <Shell>
      <form className="flow" onSubmit={submit} noValidate>
        <Heading>كلمة مرور جديدة</Heading>
        <PasswordField label="كلمة مرور جديدة" value={password} onChange={v => { setPassword(v); setError(null); }} autoComplete="new-password" invalid={!!error} describedBy={error ? 'rs-error' : 'rs-hint'} />
        <PasswordField label="أعد كتابة كلمة المرور" value={again} onChange={v => { setAgain(v); setError(null); }} autoComplete="new-password" invalid={!!error} describedBy={error ? 'rs-error' : 'rs-hint'} />
        <p id="rs-hint" className="hint">ثمانية أحرف على الأقل.</p>
        {error && <p id="rs-error" className="alert" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !password || !again}>{busy ? 'جارٍ الحفظ…' : password ? 'احفظ' : 'اكتب كلمة المرور أولًا'}</button>
      </form>
    </Shell>
  );
}

/** /verify-email/<token>: confirms the address. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<'loading' | 'ok' | 'bad' | 'offline'>('loading');
  // The link is single use: send it once even if the effect runs twice (React StrictMode in development).
  const sent = useRef<Promise<unknown> | null>(null);
  useEffect(() => {
    sent.current ??= verifyEmail(token);
    sent.current.then(() => setState('ok'), e => setState(codeOf(e) === 'offline' ? 'offline' : 'bad'));
  }, [token]);
  return (
    <Shell busy={state === 'loading'}>
      {state === 'loading' && <p className="muted" role="status">لحظة…</p>}
      {state === 'ok' && (
        <section className="flow">
          <Heading>تأكّد بريدك</Heading>
          <p className="lead">تم تأكيد بريدك الإلكتروني.</p>
          <a className="btn primary" href="/account">حسابي</a>
        </section>
      )}
      {state === 'bad' && (
        <section className="flow">
          <Heading>الرابط غير صالح</Heading>
          <p className="lead">قد يكون استُخدم من قبل أو انتهت صلاحيته. اطلب رابطًا جديدًا من صفحة حسابك.</p>
          <a className="btn quiet" href="/account">حسابي</a>
        </section>
      )}
      {state === 'offline' && (
        <section className="flow">
          <Heading>تعذّر الاتصال</Heading>
          <p className="lead">تحقق من اتصالك بالإنترنت ثم أعد فتح الرابط.</p>
        </section>
      )}
    </Shell>
  );
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button type="button" className="btn quiet" onClick={() => setOpen(true)}>غيّر كلمة المرور</button>;
  const ready = !!current && !!password && !!again;
  return (
    <form className="flow card" onSubmit={async e => {
      e.preventDefault(); if (busy || !ready) return;
      if (password !== again) { setMsg({ ok: false, text: 'كلمتا المرور الجديدتان غير متطابقتين.' }); return; }
      setBusy(true); setMsg(null);
      try { await changePassword(password, current); setMsg({ ok: true, text: 'تغيّرت كلمة المرور، وخرجنا من أجهزتك الأخرى.' }); setPassword(''); setAgain(''); setCurrent(''); }
      catch (err) { setMsg({ ok: false, text: errorText(codeOf(err)) }); } finally { setBusy(false); }
    }} noValidate>
      <PasswordField label="كلمة المرور الحالية" value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField label="كلمة مرور جديدة" value={password} onChange={setPassword} autoComplete="new-password" />
      <PasswordField label="أعد كتابة كلمة المرور الجديدة" value={again} onChange={setAgain} autoComplete="new-password" />
      {msg && <p className={msg.ok ? 'note' : 'alert'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      <button type="submit" className="btn primary" disabled={busy || !ready}>{ready ? 'احفظ' : 'اكتب كلمتي المرور أولًا'}</button>
    </form>
  );
}

/** D-118: a short card on top of «حسابي»: his photo and name; changing the photo opens on demand. */
function MyPhoto() {
  const [me, setMe] = useState<{ id: string; name: string; family: string | null } | null>(null);
  const [edit, setEdit] = useState(false);
  useEffect(() => { fetch('/api/tree/focus/me', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(v => setMe(v?.me && v?.person?.name ? { id: v.me, name: v.person.name, family: v.person.family ?? null } : null), () => setMe(null)); }, []);
  if (!me) return null;
  return (
    <section className="card me-card">
      <div className="me-row">
        <Avatar personId={me.id} name={me.name} size={52} />
        <span className="grow"><b>{me.name}</b>{me.family && <small>عائلة {me.family}</small>}</span>
        <button type="button" className="btn quiet small" aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'إغلاق' : 'صورتك'}</button>
      </div>
      {edit && <PhotoPicker personId={me.id} name={me.name} />}
    </section>
  );
}

/** D-118: «تأكيدات بانتظارك» stands out, with its count, only when there are some. */
function PendingConfirmations() {
  const [n, setN] = useState(0);
  useEffect(() => { fetch('/api/changes/pending', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : [])).then(v => setN(Array.isArray(v) ? v.length : 0), () => setN(0)); }, []);
  if (!n) return null;
  return <a className="card pending-card" href="/confirmations"><span className="badge-n">{toArabicDigits(n)}</span><span className="grow"><b>تأكيدات بانتظارك</b><small>أقاربك ينتظرون جوابك على صلة أو تصحيح</small></span><span aria-hidden="true">←</span></a>;
}

/**
 * D-298: «عائلتي» here is one link to the family hub (the tree's «عائلتي» tab), plus what lives only here. The import
 * is offered only when the server says he may import (`canImport` on his own tree view, the same flag as the hub).
 */
function FamilyLinks() {
  const [canImport, setCanImport] = useState(false);
  useEffect(() => { fetch('/api/tree/focus/me', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(v => setCanImport(v?.canImport === true), () => setCanImport(false)); }, []);
  return (
    <ul className="menu-list">
      <li><a href="/tree#family">عائلتي: صفحة العائلة وكبارها وتعديلاتها والدعوة</a></li>
      <li><a href="/gatherings">لقاءات العائلة</a></li>
      <li><a href="/inbox#messages">الرسائل</a></li>
      {canImport && <li><a href="/import">استيراد ملف شجرة (GEDCOM)</a></li>}
    </ul>
  );
}

/** Links shown only to the roles the server confirms (FR-091). */
function RoleLinks() {
  const [r, setR] = useState<{ moderator: boolean; superAdmin: boolean } | null>(null);
  useEffect(() => { fetch('/api/me/roles', { credentials: 'same-origin' }).then(x => (x.ok ? x.json() : null)).then(setR, () => setR(null)); }, []);
  if (!r) return null;
  if (!r.moderator && !r.superAdmin) return null;
  return <ul className="menu-list">{r.moderator && <li><a href="/moderation">الإشراف على محتوى العائلة</a></li>}{r.superAdmin && <li><a href="/admin">لوحة مشرف المنصة</a></li>}</ul>;
}

/** FR-004: sessions listed with «إنهاء». */
function Sessions() {
  const [list, setList] = useState<SessionRow[] | null>(null);
  useEffect(() => { getSessions().then(l => setList(Array.isArray(l) ? l : null), () => setList(null)); }, []);
  if (!list || list.length === 0) return null;
  return (
    <section className="card flow" aria-labelledby="ses-h">
      <h2 id="ses-h" className="subtitle">الأجهزة الداخلة إلى حسابك</h2>
      {list.map(s => (
        <div key={s.id} className="invite-row">
          <span className="nm">{deviceName(s.device)}<small>{s.current ? 'هذا الجهاز' : `آخر استخدام ${new Date(s.lastSeen).toLocaleDateString('ar-SA-u-ca-islamic-umalqura')}`}</small></span>
          {!s.current && <button type="button" className="btn quiet small" onClick={() => endSession(s.id).then(() => setList(list.filter(x => x.id !== s.id)), () => undefined)}>إنهاء</button>}
        </div>
      ))}
    </section>
  );
}

/** /account: how this member signs in. The rest of the app arrives in later updates. */
function PrimaryFamilyApp() {
  const { app } = useHostBranding();
  const appId = app?.id;
  const [available, setAvailable] = useState(false);
  const [selected, setSelected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!appId) return;
    void getAppEligibility().then(result => {
      setAvailable(result.apps.some(candidate => candidate.id === appId));
      setSelected(result.primaryAppId === appId);
    }).catch(() => undefined);
  }, [appId]);
  if (!appId || !available) return null;
  return (
    <section className="flow">
      {selected ? <p className="note" role="status">هذا تطبيق العائلة الأساسي لحسابك.</p> : (
        <button type="button" className="btn quiet" disabled={busy} onClick={() => {
          setBusy(true);
          setError(false);
          void selectPrimaryFamilyApp(appId).then(() => {
            setSelected(true);
            return syncPush(appId);
          }).catch(() => setError(true)).finally(() => setBusy(false));
        }}>اختر هذا التطبيق تطبيقًا أساسيًا</button>
      )}
      {error && <p className="alert" role="alert">تعذّر اختيار التطبيق. أعد المحاولة.</p>}
    </section>
  );
}

export function Account({ search = '' }: { search?: string }) {
  const [me, setMe] = useState<Me | null | 'out' | 'offline'>(null);
  const methods = useMethods();
  const [added, setAdded] = useState<{ email: string; emailSent: boolean } | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [warnOut, setWarnOut] = useState(false);
  const g = googleText(new URLSearchParams(search).get('google') ?? '');
  const load = () => getMe().then(setMe, e => setMe(e instanceof ApiError && e.status === 401 ? 'out' : 'offline'));
  useEffect(() => { void load(); }, []);

  async function onLogout() {
    setBusy(true);
    try { await logout(); setMe('out'); } catch (e) { setResent(errorText(codeOf(e))); } finally { setBusy(false); }
  }
  async function onResend() {
    setBusy(true);
    try { const r = await resendVerify(); setResent(r.emailSent ? 'أرسلنا رابط تأكيد جديدًا.' : 'لم يُرسل البريد.'); } catch (e) { setResent(errorText(codeOf(e))); } finally { setBusy(false); }
  }

  if (me === null) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  if (me === 'offline') return <Shell><section className="flow"><Heading>تعذّر الاتصال</Heading><p className="lead">{errorText('offline')}</p></section></Shell>;
  if (me === 'out') {
    return (
      <Shell>
        <section className="flow">
          <Heading>لست داخلًا</Heading>
          <p className="lead">ادخل ببريدك وكلمة المرور أو بحساب Google المرتبط بك.</p>
          <a className="btn primary" href="/sign-in">الدخول</a>
        </section>
      </Shell>
    );
  }
  const m = methods && methods !== 'offline' ? methods : null;
  const pw = me.password;
  return (
    <Shell>
      <section className="flow">
        <Heading>حسابي</Heading>
      </section>
      <AppResumeBanner />
      <PrimaryFamilyApp />
      <MyPhoto />
      <PendingConfirmations />
      <PushCard lead="التنبيهات غير مفعّلة على هذا الجهاز" />
      <a className="btn primary" href="/invite">ادعُ أقاربك إلى قُربى</a>
      <section className="flow">
        <h2 className="subtitle">طرق دخولك</h2>
        {!pw && !me.google && <p className="note">احفظ دخولك {m?.google ? 'بالبريد أو بحساب Google' : 'ببريدك وكلمة مرور'}: تدخل من أي جهاز، ولا يستطيع غيرك الدخول باسمك.{m?.mail ? ' وإن نسيت كلمة المرور يصلك رابط استرجاع على بريدك بعد تأكيده.' : ' استرجاع كلمة المرور بالبريد غير مفعّل في قُربى الآن، فاحفظها في جهازك.'}</p>}
        {pw && !m?.mail && !me.google && <p className="hint">استرجاع كلمة المرور بالبريد غير مفعّل في قُربى الآن. احفظ كلمة مرورك في جهازك{m?.google ? '، أو اربط حساب Google ليكون طريق دخول ثانيًا' : ''}.</p>}
        {pw && m?.mail && !pw.emailVerified && <p className="hint">أكّد بريدك ليصلك رابط الاسترجاع إن نسيت كلمة المرور.</p>}
        {g && <p className={g.ok ? 'note' : 'alert'} role={g.ok ? 'status' : 'alert'}>{g.text}</p>}
        <ul className="benefits" aria-label="طرق الدخول">
          <li><span className="dot-mk" aria-hidden="true" /><span>حساب <bdi>Google</bdi>: {me.google ? 'مرتبط' : 'غير مرتبط'}</span></li>
          <li>
            <span className="dot-mk" aria-hidden="true" />
            {pw ? <span>البريد: <bdi dir="ltr">{pw.email}</bdi> ({pw.emailVerified ? 'مؤكَّد' : 'غير مؤكَّد'})</span> : 'البريد وكلمة المرور: غير مضافين'}
          </li>
        </ul>
        {pw && !pw.emailVerified && m?.mail && <button type="button" className="btn quiet" onClick={onResend} disabled={busy}>أرسل رابط التأكيد من جديد</button>}
        {resent && <p className="note" role="status">{resent}</p>}
        {!me.google && m?.google && <GoogleButton href={googleHref('link')} />}
      </section>
      {!pw && !added && (
        <section className="flow" aria-labelledby="acc-pw">
          <h2 id="acc-pw" className="subtitle">أضف البريد وكلمة المرور</h2>
          <AddPasswordForm onDone={r => { setAdded(r); void load(); }} />
        </section>
      )}
      {added && <EmailSentNote {...added} />}
      {pw && <ChangePassword />}
      <nav className="flow" aria-labelledby="acc-family">
        <h2 id="acc-family" className="subtitle">عائلتي</h2>
        <FamilyLinks />
      </nav>
      <nav className="flow" aria-labelledby="acc-settings">
        <h2 id="acc-settings" className="subtitle">الإعدادات</h2>
        <ul className="menu-list">
          <li><a href="/profile/complete?summary=1">عدّل بياناتك</a></li>
          <li><a href="/privacy">خصوصيتي</a></li>
          <li><a href="/notifications">التنبيهات</a></li>
        </ul>
        <ThemeChoice />
      </nav>
      <nav className="flow" aria-labelledby="acc-help">
        <h2 id="acc-help" className="subtitle">المساعدة</h2>
        <ul className="menu-list">
          <li><button type="button" className="menu-btn" onClick={replayTour}>جولة تعريفية بأقسام قُربى</button></li>
          <li><a href="/feedback">ملاحظة أو مشكلة أو طلب</a></li>
        </ul>
        <RoleLinks />
      </nav>
      <Sessions />
      {/* D-295 item 21: an account with no sign-in method is warned before it signs out, and offered to save first. */}
      {warnOut ? (
        <section className="card flow" role="alertdialog" aria-labelledby="acc-out-h">
          <h2 id="acc-out-h" className="subtitle">لم تحفظ دخولك بعد</h2>
          <p className="lead">حسابك محفوظ على هذا الجهاز وحده. إن خرجت الآن فقد لا تستطيع العودة إليه.</p>
          <button type="button" className="btn primary" onClick={() => { setWarnOut(false); const f = document.getElementById('acc-pw')?.parentElement?.querySelector('input'); f?.scrollIntoView?.({ block: 'center' }); f?.focus(); }}>احفظ دخولك أولًا</button>
          <button type="button" className="btn quiet" onClick={() => { setWarnOut(false); void onLogout(); }} disabled={busy}>اخرج على أي حال</button>
        </section>
      ) : (
        <button type="button" className="btn quiet" onClick={() => (!pw && !me.google ? setWarnOut(true) : void onLogout())} disabled={busy}>خروج من هذا الجهاز</button>
      )}
    </Shell>
  );
}
