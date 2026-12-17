import { signInHref } from '../auth/api';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LogoMark } from '../Logo';
import { PeopleCount } from '../frame/PeopleCount';
import { ChooseSignIn } from '../auth/AuthScreens';
import { BrandHeader, useHostBranding } from '../family-apps/branding';
import { getInvite, notMe, NotFound, relativesConfirm, verifyFather, type InviteView } from './api';
import { track } from '../frame/analytics';
import { markJustJoined } from '../member/WelcomeBody';
import { EDIT_TYPED, FIRST_NAME_ONLY, firstNameLabel, KEEP_TYPED, moreThanFirstName } from './firstName';

// Personal invitation, steps 1–3 and 3d («احفظ دخولك») of UX-SPEC §8.1. Step 4 (profile questions) and 5 (first step)
// come next; until they exist the verified screen shows no button that leads nowhere (no fake features).
/** GAP-R3, D-279: whose first name the check asks for. */
const CHECK_WORD = { father: 'والدك', grandfather: 'جدك لأبيك', mother: 'والدتك', husband: 'زوجك', child: 'أحد أبنائك أو بناتك', sibling: 'أحد إخوتك أو أخواتك', uncle: 'أحد أعمامك' } as const;
type Screen = 'loading' | 'welcome' | 'check' | 'verified' | 'pending_confirm' | 'not-me' | 'closed' | 'invalid' | 'offline';

/** D-295 item 23 (CX-06a): a link that cannot be used still leaves two ways on, not a dead end. */
function WaysOut() {
  return <>
    <a className="btn primary" href="/join">ابحث عن عائلتك</a>
    <a className="btn quiet" href="/">الرئيسية</a>
  </>;
}

export function InviteFlow({ token }: { token: string }) {
  const [screen, setScreen] = useState<Screen>('loading');
  // Journey funnel (UX batch 0): the step name only, never what was typed.
  useEffect(() => { track('invite_step', { step: screen.replace(/-/g, '_') }); }, [screen]);
  const [view, setView] = useState<InviteView | null>(null);
  const [father, setFather] = useState('');
  const [mismatch, setMismatch] = useState(false);
  /** D-303: he typed more than one word and is asked whether it is the first name only. */
  const [confirmWords, setConfirmWords] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLInputElement>(null);

  const show = (v: InviteView, next?: Screen) => {
    setView(v);
    setScreen(next ?? (v.state === 'open' ? 'welcome' : v.state === 'declined' ? 'not-me' : 'closed'));
  };
  useEffect(() => {
    getInvite(token).then(v => show(v), e => setScreen(e instanceof NotFound ? 'invalid' : 'offline'));
  }, [token]);
  useEffect(() => { heading.current?.focus(); }, [screen]);

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    if (!father.trim() || busy) return;
    if (moreThanFirstName(father) && !confirmWords) { setConfirmWords(true); return; }
    setConfirmWords(false);
    setBusy(true);
    try {
      const r = await verifyFather(token, father);
      if (r.verified) { markJustJoined(); show(r, 'verified'); }
      else if (r.state === 'open') { setView(r); setMismatch(true); setFather(''); }
      else show(r);
    } catch (err) {
      setScreen(err instanceof NotFound ? 'invalid' : 'offline');
    } finally {
      setBusy(false);
    }
  }
  async function onNotMe() {
    if (busy) return;
    setBusy(true);
    try { show(await notMe(token), 'not-me'); } catch (err) { setScreen(err instanceof NotFound ? 'invalid' : 'offline'); } finally { setBusy(false); }
  }
  async function onRelativesConfirm() {
    if (busy) return;
    setBusy(true);
    try { await relativesConfirm(token); setScreen('pending_confirm'); }
    catch (err) { setScreen(err instanceof NotFound ? 'invalid' : 'offline'); }
    finally { setBusy(false); }
  }

  const { app: hostApp } = useHostBranding();
  const v = view;
  const askReview = v && `https://wa.me/?text=${encodeURIComponent(`السلام عليكم يا ${v.inviterName}، حاولت الدخول إلى قُربى برابط دعوتك ولم يتطابق اسم والدي مع ما في الشجرة. هل تراجع بياناتي؟`)}`;

  return (
    <main className="screen invite" aria-busy={screen === 'loading'}>
      {hostApp ? (
        <BrandHeader />
      ) : (
        <header className="brand brand-sm">
          <LogoMark size={40} />
          <span className="wordmark-sm">قُربى</span>
        </header>
      )}
      <PeopleCount />

      {screen === 'loading' && <p className="muted" role="status">لحظة…</p>}

      {/* #154 §2: the question is on the welcome page itself; «هذه الدعوة ليست لي» stays. The deployment check
          (ops/oracle/runtime/mvp/browser.mjs) fills the father's-name field on this screen and taps «لنبدأ» only if shown. */}
      {(screen === 'welcome' || screen === 'check') && v && v.fallback === 'relatives_confirm' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">{`أهلًا ${v.inviteeName}`}</h1>
          <p className="lead">دعاك <b>{v.inviterName}</b> إلى قُربى، ولا يتوفر سؤال تحقق آمن لهذه الدعوة الآن.</p>
          <p className="hint">نرسل طلب تأكيد لأقاربك في الشجرة لتأكيد مكانك دون إضاعة أي محاولة.</p>
          <button type="button" className="btn primary" onClick={onRelativesConfirm} disabled={busy}>{busy ? 'جارٍ الإرسال…' : 'أرسل لتأكيد الأقارب'}</button>
          <button type="button" className="btn quiet" onClick={onNotMe} disabled={busy}>هذه الدعوة ليست لي</button>
        </section>
      )}

      {(screen === 'welcome' || screen === 'check') && v && v.fallback !== 'relatives_confirm' && (
        <form className="flow" onSubmit={onVerify} noValidate>
          <h1 ref={heading} tabIndex={-1} className="title">{v.returning ? `أهلًا بعودتك يا ${v.inviteeName}` : `أهلًا ${v.inviteeName}`}</h1>
          {v.returning
            ? <p className="lead">لم تحفظ دخولك في المرة السابقة. {v.checkWith === 'husband' ? 'تحقّقي بالاسم الأول لزوجك لتعودي إلى حسابك.' : `تحقّق بالاسم الأول ${CHECK_WORD[v.checkWith ?? 'father']} لتعود إلى حسابك.`}</p>
            : <p className="lead">دعاك <b>{v.inviterName}</b> إلى قُربى، لتصل أهلك وتتابع أخبار العائلة.</p>}
          <p>هذه الدعوة لـ<b>{v.givenName}</b>{v.familyName ? <> من عائلة <b>{v.familyName}</b></> : null}.</p>
          <label className="field">
            <span>{firstNameLabel(CHECK_WORD[v.checkWith ?? 'father'])}</span>
            <input ref={answer} value={father} onChange={e => { setFather(e.target.value); setMismatch(false); setConfirmWords(false); }} autoComplete="off" autoCapitalize="off" enterKeyHint="done" aria-invalid={mismatch} aria-describedby={mismatch ? 'mismatch' : undefined} />
          </label>
          {confirmWords && <p className="note" role="alert">{FIRST_NAME_ONLY}</p>}
          {mismatch && (
            <p id="mismatch" className="alert" role="alert">
              الاسم لا يطابق ما في الشجرة. {v.attemptsLeft === 1 ? 'بقيت محاولة واحدة.' : `بقيت ${v.attemptsLeft === 2 ? 'محاولتان' : `${v.attemptsLeft} محاولات`}.`}
            </p>
          )}
          <button type="submit" className="btn primary" disabled={busy || !father.trim()}>{busy ? 'جارٍ التحقق…' : confirmWords ? KEEP_TYPED : 'تحقّق'}</button>
          {confirmWords && <button type="button" className="btn quiet" onClick={() => { setConfirmWords(false); answer.current?.focus(); }}>{EDIT_TYPED}</button>}
          <button type="button" className="btn quiet" onClick={onNotMe} disabled={busy}>هذه الدعوة ليست لي</button>
        </form>
      )}

      {screen === 'pending_confirm' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">علاقتك بالعائلة تحت التأكيد</h1>
          <p className="lead">سألنا بعض أقاربك إن كانوا يعرفونك، وسنبلغك فور اكتمال التأكيد.</p>
          {/* #260 REC-18 (FB-AC08, D-272): while the claim is pending, only the spouse and children can be added, in the personal scope. */}
          <a className="btn primary" href="/tree">أضف زوجتك وأبناءك الآن</a>
          <p className="hint">حتى يكتمل التأكيد تضيف زوجتك وأبناءك فقط، ولا تظهر لك بقية الشجرة ولا خدمات العائلة.</p>
          <ChooseSignIn later />
          <button type="button" className="btn quiet" onClick={onNotMe} disabled={busy}>هذه الدعوة ليست لي</button>
        </section>
      )}

      {screen === 'verified' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">تم التحقق بنجاح</h1>
          <p className="lead">مرحبًا بك في شجرة {v.familyName ? <b>{v.familyName}</b> : 'عائلتك'}. أبلغنا <b>{v.inviterName}</b> بانضمامك.</p>
          {/* #260 REC-18 (FB-AC09, F4-02): a verified relative outside the lineage browses his relatives now and may start his own family. */}
          {v.canStartFamily && <>
            <a className="btn primary" href="/relatives">تصفح أقاربي الآن</a>
            <a className="btn quiet" href="/join?ownFamily=1&intent=tree">ابدأ شجرة عائلتك</a>
            <a className="btn quiet" href="/join?ownFamily=1&intent=app">أنشئ تطبيق عائلتك</a>
          </>}
          <ChooseSignIn later />
        </section>
      )}

      {screen === 'not-me' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">شكرًا لك</h1>
          <p className="lead">أبلغنا <b>{v.inviterName}</b> بلطف أن الرابط وصل إلى غير صاحبه. لم نحفظ عنك شيئًا.</p>
          <a className="btn quiet" href="/join">ابحث عن مكانك في عائلتك</a>
        </section>
      )}

      {screen === 'closed' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">
            {v.state === 'used' ? 'استُخدم هذا الرابط' : v.state === 'expired' ? 'انتهت صلاحية الرابط' : 'لم يتطابق الاسم'}
          </h1>
          <p className="lead">
            {v.state === 'used' && <>لا يمكن الدخول من هذا الرابط. إذا سبق أن حفظت طريقة دخولك، فاختر <a href={signInHref()}>«تسجيل الدخول»</a>. إذا لم تحفظ دخولك، اطلب دعوة جديدة ممن أرسل لك الرابط.</>}
            {v.state === 'expired' && <>روابط الدعوة صالحة أربعة عشر يومًا. اطلب من <b>{v.inviterName}</b> رابطًا جديدًا.</>}
            {v.state === 'locked' && <>انتهت محاولات التحقق. اطلب من <b>{v.inviterName}</b> مراجعة بياناتك في الشجرة.</>}
          </p>
          {v.state === 'locked' && askReview && <a className="btn primary" href={askReview} target="_blank" rel="noopener">اطلب من {v.inviterName} مراجعة بياناتك</a>}
          {v.state !== 'locked' && <WaysOut />}
        </section>
      )}

      {screen === 'invalid' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">الرابط غير صحيح</h1>
          <p className="lead">تأكد أنك فتحت الرابط كاملًا كما وصلك في الرسالة.</p>
          <WaysOut />
        </section>
      )}

      {screen === 'offline' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">تعذّر الاتصال</h1>
          <p className="lead">تحقق من اتصالك بالإنترنت ثم أعد فتح الرابط.</p>
        </section>
      )}
    </main>
  );
}
