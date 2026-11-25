import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LogoMark } from '../Logo';
import { PeopleCount } from '../frame/PeopleCount';
import { ChooseSignIn } from '../auth/AuthScreens';
import { getInvite, notMe, NotFound, verifyFather, type InviteView } from './api';

// Personal invitation, steps 1–3 and 3d («احفظ دخولك») of UX-SPEC §8.1. Step 4 (profile questions) and 5 (first step)
// come next; until they exist the verified screen shows no button that leads nowhere (no fake features).
type Screen = 'loading' | 'welcome' | 'check' | 'verified' | 'not-me' | 'closed' | 'invalid' | 'offline';

export function InviteFlow({ token }: { token: string }) {
  const [screen, setScreen] = useState<Screen>('loading');
  const [view, setView] = useState<InviteView | null>(null);
  const [father, setFather] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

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
    setBusy(true);
    try {
      const r = await verifyFather(token, father);
      if (r.verified) show(r, 'verified');
      else if (r.state === 'open') { setView(r); setMismatch(true); setFather(''); }
      else show(r);
    } catch (err) {
      setScreen(err instanceof NotFound ? 'invalid' : 'offline');
    } finally {
      setBusy(false);
    }
  }
  async function onNotMe() {
    setBusy(true);
    try { show(await notMe(token), 'not-me'); } catch (err) { setScreen(err instanceof NotFound ? 'invalid' : 'offline'); } finally { setBusy(false); }
  }

  const v = view;
  const askReview = v && `https://wa.me/?text=${encodeURIComponent(`السلام عليكم يا ${v.inviterName}، حاولت الدخول إلى قُربى برابط دعوتك ولم يتطابق اسم والدي مع ما في الشجرة. هل تراجع بياناتي؟`)}`;

  return (
    <main className="screen invite" aria-busy={screen === 'loading'}>
      <header className="brand brand-sm">
        <LogoMark size={40} />
        <span className="wordmark-sm">قُربى</span>
      </header>
      <PeopleCount />

      {screen === 'loading' && <p className="muted" role="status">لحظة…</p>}

      {screen === 'welcome' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">{v.returning ? `أهلًا بعودتك يا ${v.inviteeName}` : `أهلًا ${v.inviteeName}`}</h1>
          {v.returning
            ? <p className="lead">لم تحفظ دخولك في المرة السابقة. {v.checkWith === 'husband' ? 'تحقّق بالاسم الأول لزوجك لتعودي إلى حسابك.' : 'تحقّق بالاسم الأول لوالدك لتعود إلى حسابك.'}</p>
            : <p className="lead">دعاك <b>{v.inviterName}</b> إلى قُربى، لتصل أهلك وتتابع أخبار العائلة.</p>}
          {/* The server's deployment check still walks «لنبدأ» (ops/oracle/runtime/mvp/browser.mjs, refreshed by operations). */}
          <button type="button" className="btn primary" onClick={() => setScreen('check')}>لنبدأ</button>
        </section>
      )}

      {screen === 'check' && v && (
        <form className="flow" onSubmit={onVerify} noValidate>
          <h1 ref={heading} tabIndex={-1} className="title">هذا أنت؟</h1>
          <p className="lead"><b>{v.givenName}</b>{v.familyName ? <> من عائلة <b>{v.familyName}</b></> : null}</p>
          <label className="field">
            <span>{v.checkWith === 'husband' ? 'اكتب اسم زوجك للتحقق (الاسم الأول فقط)' : 'اكتب اسم والدك للتحقق (الاسم الأول فقط)'}</span>
            <input value={father} onChange={e => { setFather(e.target.value); setMismatch(false); }} autoComplete="off" autoCapitalize="off" enterKeyHint="done" aria-invalid={mismatch} aria-describedby={mismatch ? 'mismatch' : undefined} />
          </label>
          {mismatch && (
            <p id="mismatch" className="alert" role="alert">
              الاسم لا يطابق ما في الشجرة. {v.attemptsLeft === 1 ? 'بقيت محاولة واحدة.' : `بقيت ${v.attemptsLeft === 2 ? 'محاولتان' : `${v.attemptsLeft} محاولات`}.`}
            </p>
          )}
          <button type="submit" className="btn primary" disabled={busy || !father.trim()}>{busy ? 'جارٍ التحقق…' : 'تحقّق'}</button>
          <button type="button" className="btn quiet" onClick={onNotMe} disabled={busy}>لست {v.givenName}</button>
        </form>
      )}

      {screen === 'verified' && v && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">تم التحقق بنجاح</h1>
          <p className="lead">مرحبًا بك في شجرة {v.familyName ? <b>{v.familyName}</b> : 'عائلتك'}. أبلغنا <b>{v.inviterName}</b> بانضمامك.</p>
          {v.canStartFamily && <a className="btn quiet" href="/join?ownFamily=1">ابحث عن عائلتك أو ابدأ شجرتها</a>}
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
            {v.state === 'used' && <>انضم صاحب هذا الرابط وحفظ دخوله بالبريد أو Google. إن كنت هو فادخل من <a href="/sign-in">«لديك دخول؟ ادخل»</a>.</>}
            {v.state === 'expired' && <>روابط الدعوة صالحة أربعة عشر يومًا. اطلب من <b>{v.inviterName}</b> رابطًا جديدًا.</>}
            {v.state === 'locked' && <>انتهت المحاولات الثلاث. اطلب من <b>{v.inviterName}</b> مراجعة بياناتك في الشجرة.</>}
          </p>
          {v.state === 'locked' && askReview && <a className="btn primary" href={askReview} target="_blank" rel="noopener">اطلب من {v.inviterName} مراجعة بياناتك</a>}
        </section>
      )}

      {screen === 'invalid' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">الرابط غير صحيح</h1>
          <p className="lead">تأكد أنك فتحت الرابط كاملًا كما وصلك في الرسالة.</p>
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
