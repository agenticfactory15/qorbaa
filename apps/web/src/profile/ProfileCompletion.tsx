import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { AddRelativeSheet } from '../tree/TreeActions';
import { MilkMotherChoice } from '../tree/MilkMotherChoice';
import type { RelationKind } from '../tree/api';
import { addKin, declare, type CompletionItem, getProfile, previewKin, profileErrorText, type NameParts, type Profile } from './api';
import type { AddPreview } from '../tree/api';
import { DETAIL_LABELS, PersonalDetails, PersonalDetailsForm } from './PersonalDetails';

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

function KinForm({ kind, gender, onSave, onCancel }: { kind: KinKind; gender: 'm' | 'f'; onSave: (name: NameParts, alive: boolean | null, fingerprint: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState<NameParts>({ given: '' });
  const [alive, setAlive] = useState<boolean | null>(null);
  const [review, setReview] = useState<{ name: NameParts; alive: boolean | null; preview: AddPreview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const female = kind !== 'maternal_uncle' && !(kind === 'spouse' && gender === 'f');
  const who = { mother: 'والدتك', spouse: gender === 'm' ? 'زوجتك' : 'زوجك', milk_mother: 'أمك من الرضاع', maternal_uncle: 'خالك' }[kind];
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const cleaned = Object.fromEntries(Object.entries(name).filter(([, v]) => typeof v === 'string' && v.trim() !== '')) as NameParts;
      const preview = await previewKin(kind, cleaned, alive);
      if (!preview.fingerprint) { setError(profileErrorText('unknown')); return; }
      setReview({ name: cleaned, alive, preview });
    } catch (err) { setError(profileErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  async function confirm() {
    if (!review?.preview.fingerprint || busy) return;
    setBusy(true); setError(null);
    try { await onSave(review.name, review.alive, review.preview.fingerprint); }
    catch (err) {
      if (codeOf(err) === 'gov_pending') { onCancel(); return; }
      if (codeOf(err) === 'stale_preview') { setReview(null); setError('تغيّرت البيانات منذ المراجعة. راجع الإضافة من جديد.'); }
      else setError(profileErrorText(codeOf(err)));
    } finally { setBusy(false); }
  }
  if (review) {
    return (
      <div className="flow card" aria-label={`مراجعة إضافة ${who}`}>
        <h2 className="subtitle">راجع الصلة قبل الحفظ</h2>
        <p className="note"><b>{review.name.given}</b> · {review.preview.relationText}</p>
        {review.preview.needsApproval && <p className="note">تحتاج هذه الإضافة موافقة وفق قواعد العائلة، فتُرسل للمراجعة بعد التأكيد.</p>}
        <p className="hint">لم يُحفظ شيء بعد. الحفظ بعد التأكيد فقط.</p>
        {error && <p className="alert" role="alert">{error}</p>}
        <div className="row-btns">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void confirm()}>{busy ? 'جارٍ الحفظ…' : 'أكّد الإضافة'}</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => { setReview(null); setError(null); }}>عدّل البيانات</button>
        </div>
      </div>
    );
  }
  return (
    <form className="flow card" onSubmit={submit} noValidate aria-label={`إضافة ${who}`}>
      <NameFields value={name} onChange={v => { setName(v); setError(null); }} labels={{ given: `اسم ${who}`, father: female ? 'اسم أبيها' : 'اسم أبيه', family: 'العائلة' }} />
      <LifeChoice value={alive} onChange={setAlive} female={female} />
      {female && <p className="note">يظهر اسم {who} لمن تسمح لهم إعدادات خصوصيتها. ويظهر سجلها باسم «كريمة» لبقية أقاربها الموثّقين ما دامت حية، وبعد وفاتها يظهر اسمها لهم جميعًا.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !name.given.trim()}>{busy ? 'جارٍ الحفظ…' : name.given.trim() ? `أضف ${who}` : 'اكتب الاسم أولًا'}</button>
      <button type="button" className="btn quiet" onClick={onCancel} disabled={busy}>رجوع</button>
    </form>
  );
}

export function ProfileCompletion() {
  const [p, setP] = useState<Profile | null | 'out' | 'offline'>(null);
  const [step, setStep] = useState<Step>('birth');
  const [kinForm, setKinForm] = useState<KinKind | null>(null);
  const [newMilkMother, setNewMilkMother] = useState(false);
  const [milkLinked, setMilkLinked] = useState(false);
  const startMilkMother = () => { setNewMilkMother(false); setMilkLinked(false); setKinForm('milk_mother'); };

  // From the profile ring in the top bar: start on the summary with its checklist.
  const summary = typeof location !== 'undefined' && new URLSearchParams(location.search).has('summary');
  useEffect(() => {
    getProfile().then(v => { setP(v); setStep(summary ? 'done' : firstOpen(v)); }, e => setP(e instanceof ApiError && e.status === 401 ? 'out' : 'offline'));
  }, []);
  const next = () => setStep(ORDER[ORDER.indexOf(step) + 1] ?? 'done');

  if (p === null) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  if (p === 'offline') return <Shell><Card title="تعذّر الاتصال"><p className="lead">{profileErrorText('offline')}</p></Card></Shell>;
  if (p === 'out') return <Shell><Card title="لست داخلًا"><a className="btn primary" href="/sign-in">الدخول</a></Card></Shell>;

  const milkMothers = p.milkMothers.filter(m => m.confirmed);
  const progress = <p className="hint" aria-live="polite">سؤال {toArabicDigits(ORDER.indexOf(step) + 1)} من {toArabicDigits(4)}</p>;

  return (
    <Shell>
      {(step === 'birth' || step === 'city' || step === 'phone') && (
        <Card title={DETAIL_LABELS[step]}>
          {progress}
          <PersonalDetailsForm key={step} field={step} profile={p} wizard onCancel={next} onSaved={updated => { setP(updated); next(); }} />
        </Card>
      )}

      {step === 'kin' && (
        <Card title="لتزداد صلتك بأخوالك وأنسابك">
          {progress}
          <p className="lead">هل تريد إضافة والدتك و{p.gender === 'm' ? 'زوجتك' : 'زوجك'}؟</p>
          {(p.mother || p.spouses.length > 0 || milkMothers.length > 0 || p.maternalUncles.length > 0) && (
            <ul className="benefits" aria-label="من أضفت">
              {p.mother && <li><span className="dot-mk" aria-hidden="true" />والدتك: {p.mother.given}</li>}
              {p.maternalUncles.map((u, i) => <li key={`u${i}`}><span className="dot-mk" aria-hidden="true" />خالك: {u.given}</li>)}
              {p.spouses.map((s, i) => <li key={`s${i}`}><span className="dot-mk" aria-hidden="true" />{p.gender === 'm' ? 'زوجتك' : 'زوجك'}: {s.given}</li>)}
              {milkMothers.map((m, i) => <li key={`m${i}`}><span className="dot-mk" aria-hidden="true" />أمك من الرضاع: {m.given}</li>)}
            </ul>
          )}
          {milkLinked && <p className="note" role="status">سُجّلت صلة الرضاع.</p>}
          {kinForm === 'milk_mother' ? (
            <>
              <MilkMotherChoice childId={p.personId} addingNew={newMilkMother} onNew={() => setNewMilkMother(true)} onLinked={() => {
                setMilkLinked(true); setKinForm(null); void getProfile().then(setP, () => undefined);
              }} />
              {newMilkMother
                ? <KinForm kind={kinForm} gender={p.gender} onCancel={() => setNewMilkMother(false)} onSave={async (n, a, fp) => {
                    setP(await addKin(kinForm, n, a, true, fp)); setMilkLinked(true); setKinForm(null);
                  }} />
                : <button type="button" className="link-btn" onClick={() => setKinForm(null)}>رجوع</button>}
            </>
          ) : kinForm ? (
            <KinForm kind={kinForm} gender={p.gender} onCancel={() => setKinForm(null)} onSave={async (n, a, fp) => { setP(await addKin(kinForm, n, a, true, fp)); setKinForm(null); }} />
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
              <p className="hint">أضف أمك من الرضاع لتسجيل صلة الرضاع في شجرتك.</p>
              <button type="button" className="btn quiet" onClick={startMilkMother}>أضف أمك من الرضاع</button>
              <button type="button" className="btn primary" onClick={next}>التالي</button>
            </>
          )}
        </Card>
      )}

      {step === 'done' && <CompletionSummary p={p} onProfile={setP} onStep={setStep} onResume={() => setStep(firstOpen(p))} onMilk={() => { startMilkMother(); setStep('kin'); }} />}
    </Shell>
  );
}

// ───────── D-119 «اكتمال ملفك وعائلتك» ─────────
const FAMILY_LABEL = (k: string, g: 'm' | 'f') => ({ father: 'أبوك', mother: 'أمك', brothers: 'إخوتك', sisters: 'أخواتك', spouse: g === 'm' ? 'زوجتك' : 'زوجك', children: 'أبناؤك وبناتك' } as Record<string, string>)[k] ?? k;
const NONE_LABEL = (k: string, g: 'm' | 'f') => ({ brothers: 'ليس لي إخوة', sisters: 'ليس لي أخوات', spouse: g === 'm' ? 'لم أتزوج' : 'لم أتزوج بعد', children: 'ليس لي أبناء' } as Record<string, string>)[k] ?? 'لا يوجد';
const SELF_LABEL: Record<string, [string, Step]> = { birth: ['سنة ميلادك', 'birth'], city: ['مدينتك', 'city'], phone: ['رقم جوالك', 'phone'] };
const ADD_AS = (k: string, g: 'm' | 'f'): RelationKind => (({ father: 'father', mother: 'mother', brothers: 'brother', sisters: 'sister', spouse: g === 'm' ? 'wife' : 'husband', children: 'son' } as Record<string, RelationKind>)[k] ?? 'son');

function CompletionSummary({ p, onProfile, onStep, onResume, onMilk }: { p: Profile; onProfile: (p: Profile) => void; onStep: (s: Step) => void; onResume: () => void; onMilk: () => void }) {
  const c = p.completion;
  const items = c.items ?? [];
  const [adding, setAdding] = useState<RelationKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => void getProfile().then(onProfile, () => undefined);
  const set = (k: string, st: 'none' | 'unknown' | null) => { setError(null); declare(k, st).then(onProfile, e => setError(e instanceof ApiError && e.code === 'relatives_exist' ? 'لك أقارب مسجّلون في هذه الفئة، فلا تُعلَن «لا يوجد».' : profileErrorText(codeOf(e)))); };
  const applies = items.filter(i => i.state !== 'none').length;
  const row = (i: CompletionItem) => {
    const ok = i.state === 'done';
    const label = i.group === 'self' ? SELF_LABEL[i.key]![0] : FAMILY_LABEL(i.key, p.gender);
    return (
      <li key={i.key} className={ok ? 'ok' : i.state === 'none' ? 'na' : undefined}>
        <span aria-hidden="true">{ok ? '✓' : i.state === 'none' ? '–' : '○'}</span>
        <span className="grow">{label}{ok && i.count ? ` (${toArabicDigits(i.count)})` : ''}
          {i.state === 'none' && <small> · {NONE_LABEL(i.key, p.gender)}، لا يُحسب</small>}
          {i.state === 'unknown' && <small> · لم تحدد بعد</small>}</span>
        {!ok && i.group === 'self' && <button type="button" className="link-btn" onClick={() => onStep(SELF_LABEL[i.key]![1])}>أضف</button>}
        {!ok && i.group === 'family' && i.state !== 'none' && <button type="button" className="link-btn" onClick={() => setAdding(ADD_AS(i.key, p.gender))}>أضف</button>}
        {i.declarable && !ok && i.state !== 'none' && <button type="button" className="link-btn muted-link" onClick={() => set(i.key, 'none')}>{NONE_LABEL(i.key, p.gender)}</button>}
        {i.declarable && !ok && i.state === 'missing' && <button type="button" className="link-btn muted-link" onClick={() => set(i.key, 'unknown')}>لا أعرف</button>}
        {i.declarable && (i.state === 'none' || i.state === 'unknown') && <button type="button" className="link-btn muted-link" onClick={() => set(i.key, null)}>تراجع</button>}
      </li>
    );
  };
  return (
    <Card title="خطوتك الأولى">
      <section className="card flow" aria-labelledby="my-details">
        <h2 id="my-details" className="subtitle">عدّل بياناتك</h2>
        <PersonalDetails profile={p} onSaved={onProfile} />
      </section>
      <div className="card completion">
        <p className="completion-num">اكتمال ملفك وعائلتك {toArabicDigits(c.percent)}٪</p>
        <div className="meter" role="progressbar" aria-label="اكتمال ملفك وعائلتك" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.percent}><span style={{ width: `${c.percent}%` }} /></div>
        {/* D-119: why this percentage. */}
        <p className="hint">اكتمل {toArabicDigits(c.done.length)} من {toArabicDigits(applies)} بندًا ينطبق عليك. ما قلت إنه لا يوجد لا يُحسب، و«لا أعرف» يبقى ناقصًا. لا يراه غيرك.</p>
        {c.self && <h2 className="subtitle">بياناتك ({toArabicDigits(c.self.done)} من {toArabicDigits(c.self.total)})</h2>}
        <ul className="checklist">{items.filter(i => i.group === 'self').map(row)}</ul>
        {c.family && <h2 className="subtitle">أقاربك الأقربون في الشجرة ({toArabicDigits(c.family.done)} من {toArabicDigits(c.family.total)})</h2>}
        <ul className="checklist">{items.filter(i => i.group === 'family').map(row)}</ul>
        <p className="hint">من لم ينضم إلى قُربى يُحسب ما دام مسجّلًا في الشجرة.</p>
        {error && <p className="alert" role="alert">{error}</p>}
      </div>
      {c.invites && c.invites.total > 0 && (
        <div className="card flow">
          <p className="subtitle">انضمام أقاربك: {toArabicDigits(c.invites.joined)} من {toArabicDigits(c.invites.total)}</p>
          <p className="hint">ليس جزءًا من النسبة. ادعُ من لم ينضم ليصلك بأخباره.</p>
          {c.invites.joined < c.invites.total && <a className="btn quiet small" href="/invite">ادعُ أقاربك</a>}
        </div>
      )}
      {c.next && SELF_LABEL[c.next] && <button type="button" className="btn primary" onClick={() => onStep(SELF_LABEL[c.next!]![1])}>الخطوة التالية: {SELF_LABEL[c.next]![0]}</button>}
      {c.next && !SELF_LABEL[c.next] && <button type="button" className="btn primary" onClick={() => setAdding(ADD_AS(c.next!, p.gender))}>الخطوة التالية: أضف {FAMILY_LABEL(c.next, p.gender)}</button>}
      <button type="button" className="btn quiet" onClick={onMilk}>أضف أمك من الرضاع</button>
      <a className="btn quiet" href="/tree">تصفّح الشجرة</a>
      {c.missing.some(k => SELF_LABEL[k]) && <button type="button" className="btn quiet" onClick={onResume}>أكمل ما تخطّيته</button>}
      {adding && p.personId && <AddRelativeSheet initial={adding} node={{ id: p.personId, name: p.givenName, gender: p.gender, hasFather: items.some(i => i.key === 'father' && i.state === 'done'), hasMother: items.some(i => i.key === 'mother' && i.state === 'done') }} onClose={() => { setAdding(null); reload(); }} onAdded={reload} />}
    </Card>
  );
}
