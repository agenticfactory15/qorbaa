import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LogoMark } from '../Logo';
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

      {screen === 'loading' && <p className="muted" role="status">لحظة…</p>}

      {screen === 'welcome' && v && v.kind === 'recovery' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">استعادة دخولك يا {v.inviteeName}</h1>
          <p className="lead">أرسل لك <b>{v.inviterName}</b> هذا الرابط لتعود إلى حسابك في قُربى. سنسألك عن اسم والدك للتحقق.</p>
          <button type="button" className="btn primary" onClick={() => setScreen('check')}>لنبدأ</button>
        </section>
      )}

      {screen === 'welcome' && v && v.kind !== 'recovery' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">أهلًا {v.inviteeName}</h1>
          <p className="lead">دعاك <b>{v.inviterName}</b> إلى قُربى حرصًا منه على دوام الصلة بينكم.</p>
          <ul className="benefits">
            <li><span className="dot-mk" aria-hidden="true" />أخبار العائلة في مكان واحد</li>
            <li><span className="dot-mk" aria-hidden="true" />من تصل اليوم وكيف</li>
            <li><span className="dot-mk" aria-hidden="true" />شجرتك من جهة أبيك وأمك</li>
          </ul>
          <button type="button" className="btn primary" onClick={() => setScreen('check')}>لنبدأ</button>
        </section>
      )}

      {screen === 'check' && v && (
        <form className="flow" onSubmit={onVerify} noValidate>
          <h1 ref={heading} tabIndex={-1} className="title">هذا أنت؟</h1>
          <p className="lead"><b>{v.givenName}</b>{v.familyName ? <> من عائلة <b>{v.familyName}</b></> : null}</p>
          <label className="field">
            <span>اكتب اسم والدك للتحقق</span>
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

      {screen === 'verified' && v && v.kind === 'recovery' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">عاد دخولك</h1>
          <p className="lead">أنت الآن في حسابك نفسه، وخرجنا من أجهزتك الأخرى احتياطًا.</p>
          <p className="note">أضف طريقة دخول جديدة الآن (Google، أو «نسيت كلمة المرور» إن كان بريدك مؤكَّدًا) حتى لا تحتاج إلى هذا الرابط مرة أخرى.</p>
          <a className="btn primary" href="/account">حسابي وطرق الدخول</a>
        </section>
      )}

      {screen === 'verified' && v && v.kind !== 'recovery' && (
        <section className="flow">
          <h1 ref={heading} tabIndex={-1} className="title">تم التحقق بنجاح</h1>
          <p className="lead">مرحبًا بك في شجرة {v.familyName ? <b>{v.familyName}</b> : 'عائلتك'}. أبلغنا <b>{v.inviterName}</b> بانضمامك.</p>
          <ChooseSignIn />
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
            {v.state === 'used' && 'هذا الرابط لمرة واحدة، وقد استُخدم للدخول. إن كنت صاحبه فافتح قُربى من الجهاز الذي دخلت منه.'}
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
