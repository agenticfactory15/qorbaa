import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ChooseSignIn, Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { claim, joinErrorText, joinStatus, linkInfo, match, startTree, type ClaimName, type JoinStatus } from './api';

// Public journey (UX-SPEC §8.2, FR-006, FR-008): a friend or visitor without a personal link. Names in separate fields
// (D-061). A possible place → his relatives are asked; he sees only «أكّد ١ من ٢», never who. No place → his own tree.

type Step = 'family' | 'name' | 'found' | 'many' | 'none' | 'status' | 'started';
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

function Title({ children }: { children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, [children]);
  return <h1 ref={h} tabIndex={-1} className="title">{children}</h1>;
}

export function JoinStatusView({ s }: { s: JoinStatus }) {
  return (
    <section className="flow">
      {s.state === 'open' && <>
        <Title>بانتظار تأكيد أقاربك</Title>
        <p className="lead">سألنا بعض أقارب <b>{s.name}</b> إن كانوا يعرفونك.</p>
        <p className="note" role="status">أكّد {toArabicDigits(s.yes)} من {toArabicDigits(s.required)}</p>
        {!s.asked && <p className="hint">لا يوجد بعدُ من أقاربك المسجّلين من نسأله. نسألهم حين ينضمون، أو اطلب من أحدهم رابط دعوة خاصًا.</p>}
        <p className="hint">لن يظهر لك شيء من بيانات العائلة الخاصة حتى يتم التحقق.</p>
      </>}
      {s.state === 'verified' && <>
        <Title>تم التحقق</Title>
        <p className="lead">أكّد أقاربك أنك <b>{s.name}</b>. مرحبًا بك في شجرتك.</p>
        <a className="btn primary" href="/tree">شجرتي</a>
      </>}
      {s.state === 'paused' && <>
        <Title>طلبك قيد المراجعة</Title>
        <p className="lead">يراجع مشرف قُربى طلبك، وسنبلغك بالنتيجة.</p>
      </>}
      {s.state === 'expired' && <>
        <Title>انتهت مدة الطلب</Title>
        <p className="lead">مرّت أربعة عشر يومًا دون تأكيد كافٍ.</p>
        {s.canRetry ? <a className="btn primary" href="/join">أعد المحاولة مرة واحدة</a> : <p className="hint">اطلب من أحد أقاربك رابط دعوة خاصًا.</p>}
      </>}
    </section>
  );
}

export function JoinFlow({ token }: { token?: string }) {
  const [step, setStep] = useState<Step>(token ? 'name' : 'family');
  const [info, setInfo] = useState<{ family: string | null; count: number } | null>(null);
  const [family, setFamily] = useState('');
  const [tribe, setTribe] = useState('');
  const [name, setName] = useState<ClaimName>({ given: '', father: '' });
  const [more, setMore] = useState<string[]>([]);
  const [gender, setGender] = useState<'m' | 'f' | null>(null);
  const [status, setStatus] = useState<JoinStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (token) linkInfo(token).then(i => { setInfo(i); if (i.family) setFamily(i.family); }, e => setError(joinErrorText(codeOf(e))));
    else joinStatus().then(s => { if (s.state !== 'none' && !(s.state === 'expired' && s.canRetry)) { setStatus(s); setStep('status'); } }, () => undefined);
  }, [token]);
  const scope = token ? { token } : { family };
  const full: ClaimName = { ...name, family: family || undefined };
  async function run<T>(fn: () => Promise<T>, then: (v: T) => void) {
    if (busy) return;
    setBusy(true); setError(null);
    try { then(await fn()); } catch (e) { setError(joinErrorText(codeOf(e))); } finally { setBusy(false); }
  }
  const err = error && <p className="alert" role="alert">{error}</p>;

  return (
    <Shell busy={busy}>
      {step === 'family' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); if (family.trim()) setStep('name'); }} noValidate>
          <Title>أنشئ عائلتك</Title>
          <p className="lead">اكتب اسم عائلتك. إن كانت في قُربى سنبحث عن مكانك فيها.</p>
          <label className="field"><span>العائلة</span><input value={family} onChange={e => setFamily(e.target.value)} /></label>
          <label className="field"><span>القبيلة (اختياري)</span><input value={tribe} onChange={e => setTribe(e.target.value)} /></label>
          <button type="submit" className="btn primary" disabled={!family.trim()}>{family.trim() ? 'التالي' : 'اكتب اسم العائلة أولًا'}</button>
          <p className="hint">وصلك رابط دعوة خاص من قريبك؟ افتحه، فهو أسرع.</p>
        </form>
      )}

      {step === 'name' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); void run(() => match(scope, full), r => setStep(r.match === 'one' ? 'found' : r.match === 'many' ? 'many' : 'none')); }} noValidate>
          <Title>{info?.family ? `شجرة آل ${info.family}` : 'اكتب اسمك'}</Title>
          {info && <p className="lead">فيها {toArabicDigits(info.count)} اسمًا. اكتب اسمك لنبحث عن مكانك.</p>}
          {!info && <p className="lead">قد تكون عائلة <b>{family}</b> في قُربى. اكتب اسمك لنبحث عن مكانك.</p>}
          <label className="field"><span>الاسم الأول</span><input value={name.given} onChange={e => setName({ ...name, given: e.target.value })} /></label>
          <label className="field"><span>اسم الأب</span><input value={name.father} onChange={e => setName({ ...name, father: e.target.value })} /></label>
          <label className="field"><span>اسم الجد</span><input value={name.grandfather ?? ''} onChange={e => setName({ ...name, grandfather: e.target.value || undefined })} /></label>
          {more.map((m, i) => (
            <label key={i} className="field"><span>جدّ أعلى {toArabicDigits(i + 1)}</span><input value={m} onChange={e => setMore(more.map((x, j) => (j === i ? e.target.value : x)))} /></label>
          ))}
          {more.length < 6 && <button type="button" className="link-btn" onClick={() => setMore([...more, ''])}>أضف جدًّا أعلى</button>}
          <label className="field"><span>العائلة</span><input value={family} onChange={e => setFamily(e.target.value)} readOnly={!!info?.family} /></label>
          {err}
          <button type="submit" className="btn primary" disabled={busy || !name.given.trim() || !name.father.trim() || !family.trim()}>
            {busy ? 'لحظة…' : name.given.trim() && name.father.trim() ? 'ابحث عن مكاني' : 'اكتب اسمك واسم أبيك أولًا'}
          </button>
        </form>
      )}

      {step === 'found' && (
        <section className="flow">
          <Title>وجدنا مكانًا محتملًا لك</Title>
          <p className="lead">سنسأل بعض أقاربك إن كانوا يعرفونك. إذا أكّد اثنان منهم أنك <b>{[name.given, name.father, name.grandfather].filter(Boolean).join(' بن ')}</b> صار هذا المكان لك.</p>
          {err}
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => claim(scope, full), s => { setStatus(s); setStep('status'); })}>{busy ? 'لحظة…' : 'اطلب التحقق'}</button>
          <button type="button" className="btn quiet" onClick={() => setStep('none')}>ليس أنا، ابدأ شجرتي</button>
        </section>
      )}

      {step === 'many' && (
        <section className="flow">
          <Title>وجدنا أكثر من شخص بهذا الاسم</Title>
          <p className="lead">أضف اسم جدك، وجدًّا أعلى إن احتجت، ليتضح مكانك.</p>
          <button type="button" className="btn primary" onClick={() => setStep('name')}>رجوع إلى الاسم</button>
        </section>
      )}

      {step === 'none' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); if (gender) void run(() => startTree({ family, tribe: tribe || undefined, gender, name: full, ancestors: more.filter(Boolean) }), () => setStep('started')); }} noValidate>
          <Title>ابدأ شجرتك الآن</Title>
          <p className="lead">لم نجد مكانك. تبدأ شجرتك أنت وأبوك {name.grandfather ? 'وجدك ' : ''}في عائلة <b>{family}</b>، ثم تضيف أقاربك وتدعوهم.</p>
          <fieldset className="choice">
            <legend>أنت</legend>
            <label className="choice-item"><input type="radio" name="g" checked={gender === 'm'} onChange={() => setGender('m')} /><span>ذكر</span></label>
            <label className="choice-item"><input type="radio" name="g" checked={gender === 'f'} onChange={() => setGender('f')} /><span>أنثى</span></label>
          </fieldset>
          <p className="hint">ربط شجرتك بشجرة عائلة أخرى في قُربى لا يتم تلقائيًا، ويصل في تحديث لاحق.</p>
          {err}
          <button type="submit" className="btn primary" disabled={busy || !gender}>{busy ? 'لحظة…' : gender ? 'ابدأ شجرتي' : 'اختر أولًا'}</button>
        </form>
      )}

      {step === 'status' && status && (
        <>
          <JoinStatusView s={status} />
          {status.state === 'open' && <ChooseSignIn />}
        </>
      )}

      {step === 'started' && (
        <section className="flow">
          <Title>بدأت شجرتك</Title>
          <ChooseSignIn />
          <a className="btn quiet" href="/tree">شجرتي</a>
        </section>
      )}
    </Shell>
  );
}
