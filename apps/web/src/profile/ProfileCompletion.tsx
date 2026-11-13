import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AudienceHelp } from '../privacy/AudienceHelp';
import { toAsciiDigits } from '@qurba/arabic';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { addKin, AUDIENCE_LABEL, getProfile, profileErrorText, setBirth, setCity, setPhone, type Audience, type NameParts, type Profile } from './api';

// Profile completion after verification (UX-SPEC §8.1 steps 4–5, FR-007, D-063, D-064).
// One question per card, each with «تخطَّ»; each shows its audience and lets him change it. Then the private indicator.
// The iPhone notifications card arrives with Web Push (not built yet), so it is not shown (D-027).

type Step = 'birth' | 'city' | 'phone' | 'kin' | 'done';
const ORDER: Step[] = ['birth', 'city', 'phone', 'kin', 'done'];
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

function firstOpen(p: Profile): Step {
  if (!p.birth) return 'birth';
  if (!p.city) return 'city';
  if (!p.phone) return 'phone';
  return 'kin';
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, [title]);
  return <section className="flow"><h1 ref={h} tabIndex={-1} className="title">{title}</h1>{children}</section>;
}

function AudiencePicker({ value, options, onChange }: { value: Audience; options: Audience[]; onChange: (a: Audience) => void }) {
  return (
    <fieldset className="choice">
      <legend>من يراه؟</legend>
      {options.map(o => (
        <label key={o} className="choice-item">
          <input type="radio" name="audience" checked={value === o} onChange={() => onChange(o)} />
          <span>{AUDIENCE_LABEL[o]}</span>
        </label>
      ))}
      <AudienceHelp women={options.includes('mahrams_women')} />
    </fieldset>
  );
}

function Actions({ busy, ready, label, onSkip }: { busy: boolean; ready: boolean; label: string; onSkip: () => void }) {
  return (
    <>
      <button type="submit" className="btn primary" disabled={busy || !ready}>{busy ? 'جارٍ الحفظ…' : ready ? 'احفظ وتابع' : label}</button>
      <button type="button" className="btn quiet" onClick={onSkip} disabled={busy}>تخطَّ</button>
    </>
  );
}

function NameFields({ value, onChange, labels }: { value: NameParts; onChange: (v: NameParts) => void; labels: { given: string; father: string; family: string } }) {
  const field = (k: keyof NameParts, label: string, auto = 'off') => (
    <label className="field">
      <span>{label}</span>
      <input value={value[k] ?? ''} onChange={e => onChange({ ...value, [k]: e.target.value })} autoComplete={auto} />
    </label>
  );
  return <>{field('given', labels.given)}{field('father', labels.father)}{field('family', labels.family)}</>;
}

function LifeChoice({ value, onChange, female }: { value: boolean | null; onChange: (v: boolean | null) => void; female: boolean }) {
  return (
    <fieldset className="choice">
      <legend>{female ? 'هل هي على قيد الحياة؟' : 'هل هو على قيد الحياة؟'}</legend>
      {([[true, female ? 'حيّة' : 'حيّ'], [false, female ? 'متوفاة رحمها الله' : 'متوفى رحمه الله'], [null, 'لا أعرف']] as const).map(([v, l]) => (
        <label key={String(v)} className="choice-item">
          <input type="radio" name="alive" checked={value === v} onChange={() => onChange(v)} />
          <span>{l}</span>
        </label>
      ))}
    </fieldset>
  );
}

type KinKind = 'mother' | 'spouse' | 'milk_mother' | 'maternal_uncle';

function KinForm({ kind, gender, onSave, onCancel }: { kind: KinKind; gender: 'm' | 'f'; onSave: (name: NameParts, alive: boolean | null) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState<NameParts>({ given: '' });
  const [alive, setAlive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const female = kind !== 'maternal_uncle' && !(kind === 'spouse' && gender === 'f');
  const who = { mother: 'والدتك', spouse: gender === 'm' ? 'زوجتك' : 'زوجك', milk_mother: 'أمك من الرضاع', maternal_uncle: 'خالك' }[kind];
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try { await onSave(name, alive); } catch (err) { setError(profileErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  return (
    <form className="flow card" onSubmit={submit} noValidate aria-label={`إضافة ${who}`}>
      <NameFields value={name} onChange={v => { setName(v); setError(null); }} labels={{ given: `اسم ${who}`, father: female ? 'اسم أبيها' : 'اسم أبيه', family: 'العائلة' }} />
      <LifeChoice value={alive} onChange={setAlive} female={female} />
      {/* Owner's review: reassure, accurately (D-050): until she joins only her name and place in the tree show, to
          verified relatives, and she then chooses her own privacy. */}
      {female && kind !== 'milk_mother' && <p className="note">لا يظهر عن {who} إلا اسمها ومكانها في الشجرة، ولأقاربك الموثّقين فقط. لا رقم ولا مدينة ولا صورة، وحين تنضم تختار خصوصيتها بنفسها، ومنها «المحارم والنساء فقط».</p>}
      {kind === 'milk_mother' && <p className="hint">تُحسب قرابة الرضاع بعد تأكيدها هي (أو والدتها)، وحتى ذلك لا تمنح أحدًا اطّلاعًا على شيء.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !name.given.trim()}>{busy ? 'جارٍ الحفظ…' : name.given.trim() ? `أضف ${who}` : 'اكتب الاسم أولًا'}</button>
      <button type="button" className="btn quiet" onClick={onCancel} disabled={busy}>رجوع</button>
    </form>
  );
}

export function ProfileCompletion() {
  const [p, setP] = useState<Profile | null | 'out' | 'offline'>(null);
  const [step, setStep] = useState<Step>('birth');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calendar, setCalendar] = useState<'hijri_umq' | 'greg'>('hijri_umq');
  const [year, setYear] = useState('');
  const [city, setCityText] = useState('');
  const [phone, setPhoneText] = useState('');
  const [aud, setAud] = useState<Audience>('verified');
  const [kinForm, setKinForm] = useState<KinKind | null>(null);

  // From the profile ring in the top bar: start on the summary with its checklist.
  const summary = typeof location !== 'undefined' && new URLSearchParams(location.search).has('summary');
  useEffect(() => {
    getProfile().then(v => { setP(v); setStep(summary ? 'done' : firstOpen(v)); }, e => setP(e instanceof ApiError && e.status === 401 ? 'out' : 'offline'));
  }, []);
  useEffect(() => {
    setError(null);
    if (p && typeof p === 'object') setAud(step === 'phone' ? p.audiences.phone : p.audiences.city);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = () => setStep(ORDER[ORDER.indexOf(step) + 1] ?? 'done');
  async function save(fn: () => Promise<Profile>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { setP(await fn()); next(); } catch (e) { setError(profileErrorText(codeOf(e))); } finally { setBusy(false); }
  }

  if (p === null) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  if (p === 'offline') return <Shell><Card title="تعذّر الاتصال"><p className="lead">{profileErrorText('offline')}</p></Card></Shell>;
  if (p === 'out') return <Shell><Card title="لست داخلًا"><a className="btn primary" href="/sign-in">الدخول</a></Card></Shell>;

  const progress = <p className="hint" aria-live="polite">سؤال {toArabicDigits(ORDER.indexOf(step) + 1)} من {toArabicDigits(4)}</p>;

  return (
    <Shell>
      {step === 'birth' && (
        <form onSubmit={e => { e.preventDefault(); void save(() => setBirth(calendar, Number(toAsciiDigits(year.trim())))); }} noValidate>
          <Card title="سنة ميلادك">
            {progress}
            <fieldset className="choice">
              <legend>التقويم</legend>
              <label className="choice-item"><input type="radio" name="cal" checked={calendar === 'hijri_umq'} onChange={() => setCalendar('hijri_umq')} /><span>هجري</span></label>
              <label className="choice-item"><input type="radio" name="cal" checked={calendar === 'greg'} onChange={() => setCalendar('greg')} /><span>ميلادي</span></label>
            </fieldset>
            <label className="field">
              <span>السنة</span>
              <input value={year} onChange={e => { setYear(e.target.value); setError(null); }} inputMode="numeric" placeholder={calendar === 'hijri_umq' ? '١٤١٠' : '١٩٩٠'} aria-invalid={!!error} />
            </label>
            <p className="hint">تظهر سنة ميلادك لأقاربك الموثَّقين، ولا يُطلب اليوم والشهر.</p>
            {error && <p className="alert" role="alert">{error}</p>}
            <Actions busy={busy} ready={!!year.trim()} label="اكتب السنة أولًا" onSkip={next} />
          </Card>
        </form>
      )}

      {step === 'city' && (
        <form onSubmit={e => { e.preventDefault(); void save(() => setCity(city, aud)); }} noValidate>
          <Card title="مدينتك">
            {progress}
            <label className="field">
              <span>المدينة التي تسكنها</span>
              <input value={city} onChange={e => { setCityText(e.target.value); setError(null); }} autoComplete="address-level2" aria-invalid={!!error} />
            </label>
            <AudiencePicker value={aud} options={p.audienceOptions} onChange={setAud} />
            {error && <p className="alert" role="alert">{error}</p>}
            <Actions busy={busy} ready={!!city.trim()} label="اكتب المدينة أولًا" onSkip={next} />
          </Card>
        </form>
      )}

      {step === 'phone' && (
        <form onSubmit={e => { e.preventDefault(); void save(() => setPhone(phone, aud)); }} noValidate>
          <Card title="رقم جوالك">
            {progress}
            <label className="field">
              <span>رقم الجوال</span>
              <input value={phone} onChange={e => { setPhoneText(e.target.value); setError(null); }} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="05XXXXXXXX" aria-invalid={!!error} aria-describedby="phone-hint" />
            </label>
            <p id="phone-hint" className="hint">الأرقام السعودية تُحفظ بالصيغة الدولية (+966) تلقائيًا. للأرقام من خارج المملكة اكتب الرقم بادئًا بـ + ورمز الدولة. الرقم وسيلة تواصل، لا وسيلة دخول.</p>
            <AudiencePicker value={aud} options={p.audienceOptions} onChange={setAud} />
            {error && <p className="alert" role="alert">{error}</p>}
            <Actions busy={busy} ready={!!phone.trim()} label="اكتب الرقم أولًا" onSkip={next} />
          </Card>
        </form>
      )}

      {step === 'kin' && (
        <Card title="لتزداد صلتك بأخوالك وأنسابك">
          {progress}
          <p className="lead">هل تريد إضافة والدتك و{p.gender === 'm' ? 'زوجتك' : 'زوجك'}؟</p>
          {(p.mother || p.spouses.length > 0 || p.milkMothers.length > 0 || p.maternalUncles.length > 0) && (
            <ul className="benefits" aria-label="من أضفت">
              {p.mother && <li><span className="dot-mk" aria-hidden="true" />والدتك: {p.mother.given}</li>}
              {p.maternalUncles.map((u, i) => <li key={`u${i}`}><span className="dot-mk" aria-hidden="true" />خالك: {u.given}</li>)}
              {p.spouses.map((s, i) => <li key={`s${i}`}><span className="dot-mk" aria-hidden="true" />{p.gender === 'm' ? 'زوجتك' : 'زوجك'}: {s.given}</li>)}
              {p.milkMothers.map((m, i) => <li key={`m${i}`}><span className="dot-mk" aria-hidden="true" />أمك من الرضاع: {m.given} (بانتظار تأكيدها)</li>)}
            </ul>
          )}
          {kinForm ? (
            <KinForm kind={kinForm} gender={p.gender} onCancel={() => setKinForm(null)} onSave={async (n, a) => { setP(await addKin(kinForm, n, a)); setKinForm(null); }} />
          ) : (
            <>
              {!p.mother && <button type="button" className="btn quiet" onClick={() => setKinForm('mother')}>أضف والدتك</button>}
              {(p.mother?.alive !== false && p.mother) || p.spouses.length > 0 ? (
                <p className="note">ادعُ {p.mother && p.mother.alive !== false ? 'والدتك' : ''}{p.mother && p.mother.alive !== false && p.spouses.length ? ' و' : ''}{p.spouses.length ? (p.gender === 'm' ? 'زوجتك' : 'زوجك') : ''} {p.mother && p.mother.alive !== false && p.spouses.length ? 'ليبنيا شجرتي أهلهما' : p.gender === 'f' && !(p.mother && p.mother.alive !== false) ? 'ليبني شجرة أهله' : 'لتبني شجرة أهلها'}، فتبقى على صلة بأخوالك وأصهارك. <a href="/invite">ادعُ الآن</a></p>
              ) : null}
              {p.mother?.alive === false && (
                <>
                  <p className="note">رحم الله والدتك. أضف أحد أخوالك أو ابدأ شجرة أخوالك، لتبقى صلتك بهم.</p>
                  <button type="button" className="btn quiet" onClick={() => setKinForm('maternal_uncle')}>أضف أحد أخوالك</button>
                </>
              )}
              <button type="button" className="btn quiet" onClick={() => setKinForm('spouse')}>أضف {p.gender === 'm' ? 'زوجتك' : 'زوجك'}</button>
              <p className="hint">إخوتك من الرضاع: أضف أمك من الرضاع ليظهروا في شجرتك بعد تأكيدها.</p>
              <button type="button" className="btn quiet" onClick={() => setKinForm('milk_mother')}>أضف أمك من الرضاع</button>
              <button type="button" className="btn primary" onClick={next}>التالي</button>
            </>
          )}
        </Card>
      )}

      {step === 'done' && (
        <Card title="خطوتك الأولى">
          <div className="card completion">
            <p className="completion-num">اكتمال ملفك {toArabicDigits(p.completion.percent)}٪</p>
            <div className="meter" role="progressbar" aria-label="اكتمال ملفك" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.completion.percent}>
              <span style={{ width: `${p.completion.percent}%` }} />
            </div>
            {p.completion.relatives.total > 0 && (
              <p className="hint">من أقاربك الأحياء من الدرجة الأولى إلى الثالثة انضم {toArabicDigits(p.completion.relatives.joined)} من {toArabicDigits(p.completion.relatives.total)}.</p>
            )}
            <p className="hint">لا يراه غيرك.</p>
            {/* Owner's review: what raises the percentage, each with a way to do it. */}
            <ul className="checklist">
              {([['birth', 'سنة ميلادك', 'birth'], ['city', 'مدينتك', 'city'], ['phone', 'رقم جوالك', 'phone'], ['mother', 'والدتك', 'kin']] as const).map(([k, label, st]) => {
                const ok = p.completion.done.includes(k);
                return (
                  <li key={k} className={ok ? 'ok' : undefined}>
                    <span aria-hidden="true">{ok ? '✓' : '○'}</span>
                    <span>{label}</span>
                    {!ok && <button type="button" className="link-btn" onClick={() => setStep(st)}>أضف</button>}
                  </li>
                );
              })}
              {p.completion.relatives.total > 0 && (
                <li className={p.completion.relatives.joined === p.completion.relatives.total ? 'ok' : undefined}>
                  <span aria-hidden="true">{p.completion.relatives.joined === p.completion.relatives.total ? '✓' : '○'}</span>
                  <span>انضمام أقاربك المقرّبين ({toArabicDigits(p.completion.relatives.joined)} من {toArabicDigits(p.completion.relatives.total)})</span>
                  {p.completion.relatives.joined < p.completion.relatives.total && <a className="link-btn" href="/invite">ادعُهم</a>}
                </li>
              )}
            </ul>
          </div>
          <p className="lead">نقترح عليك تصفّح الشجرة كاملة: أضف من تراه مفقودًا، وغيّر حالة من تعرف وفاته، وادعُ من لم يسجّل.</p>
          <a className="btn primary" href="/tree">تصفّح الشجرة</a>
          <a className="btn quiet" href="/invite">ادعُ أقاربك</a>
          <a className="btn quiet" href="/account">حسابي</a>
          {p.completion.missing.length > 0 && <button type="button" className="btn quiet" onClick={() => setStep(firstOpen(p))}>أكمل ما تخطّيته</button>}
        </Card>
      )}
    </Shell>
  );
}
