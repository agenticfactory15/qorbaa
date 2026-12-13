import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { AddRelativeSheet } from '../tree/TreeActions';
import { MilkMotherChoice } from '../tree/MilkMotherChoice';
import { getFocus, type RelationKind } from '../tree/api';
import { parentRelation, parentTarget } from '../tree/parentTarget';
type TargetNode = ComponentProps<typeof AddRelativeSheet>['node'];
import { addKin, declare, getProfile, getReminders, previewKin, profileErrorText, setReminderState, type CompletionItem, type NameParts, type Profile, type RemindersView } from './api';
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
      {([[true, female ? 'حيّة' : 'حيّ'], [false, female ? 'متوفاة رحمها الله' : 'متوفى رحمه الله'], [null, 'غير محدد']] as const).map(([v, l]) => (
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

export function ProfileCompletion({ search = typeof location !== 'undefined' ? location.search : '' }: { search?: string } = {}) {
  const [p, setP] = useState<Profile | null | 'out' | 'offline'>(null);
  const [step, setStep] = useState<Step>('birth');
  const [kinForm, setKinForm] = useState<KinKind | null>(null);
  const [newMilkMother, setNewMilkMother] = useState(false);
  const [milkLinked, setMilkLinked] = useState(false);
  const startMilkMother = () => { setNewMilkMother(false); setMilkLinked(false); setKinForm('milk_mother'); };

  // From the profile ring in the top bar: start on the summary with its checklist.
  const summary = new URLSearchParams(search).has('summary');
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

// ───────── D-119 / D-273(6) «اكتمال ملفك وعائلتك» ─────────
const FAMILY_LABEL = (k: string, g: 'm' | 'f') => ({
  father: 'أبوك', mother: 'أمك', brothers: 'إخوتك', sisters: 'أخواتك',
  spouse: g === 'm' ? 'زوجتك' : 'زوجك', children: 'أبناؤك وبناتك',
  paternal_uncles: 'أعمامك', paternal_aunts: 'عماتك',
  maternal_uncles: 'أخوالك', maternal_aunts: 'خالاتك',
} as Record<string, string>)[k] ?? k;
const NONE_LABEL = (k: string, g: 'm' | 'f') => ({ brothers: 'ليس لي إخوة', sisters: 'ليس لي أخوات', spouse: g === 'm' ? 'لم أتزوج' : 'لم أتزوج بعد', children: 'ليس لي أبناء' } as Record<string, string>)[k] ?? 'ليس لدي';
const SELF_LABEL: Record<string, [string, Step]> = { birth: ['سنة ميلادك', 'birth'], city: ['مدينتك', 'city'], phone: ['رقم جوالك', 'phone'] };
const ADD_AS = (k: string, g: 'm' | 'f'): RelationKind => (({
  father: 'father', mother: 'mother', brothers: 'brother', sisters: 'sister',
  spouse: g === 'm' ? 'wife' : 'husband', children: 'son',
  paternal_uncles: 'brother', paternal_aunts: 'sister',
  maternal_uncles: 'brother', maternal_aunts: 'sister',
} as Record<string, RelationKind>)[k] ?? 'son');

/** The question a partial category asks (prototype `Q`): one registered relative does not complete it. */
const ALL_Q = (k: string): string | null => ({
  brothers: 'هل جميع إخوتك مسجلون؟', sisters: 'هل جميع أخواتك مسجلات؟', children: 'هل جميع أبنائك وبناتك مسجلون؟',
  paternal_uncles: 'هل جميع أعمامك مسجلون؟', paternal_aunts: 'هل جميع عماتك مسجلات؟', maternal_uncles: 'هل جميع أخوالك مسجلون؟', maternal_aunts: 'هل جميع خالاتك مسجلات؟',
} as Record<string, string>)[k] ?? null;
/** The short noun of an item, as «نقترح الآن: …» names it. */
const NOUN = (k: string, g: 'm' | 'f') => ({
  father: 'الأب', mother: 'الأم', spouse: g === 'm' ? 'الزوجة' : 'الزوج', brothers: 'الإخوة', sisters: 'الأخوات', children: 'الأبناء والبنات',
  paternal_uncles: 'الأعمام', paternal_aunts: 'العمات', maternal_uncles: 'الأخوال', maternal_aunts: 'الخالات',
} as Record<string, string>)[k] ?? SELF_LABEL[k]?.[0] ?? k;
/** The reminder's call to action by its key (prototype `REMINDERS`). */
const REMINDER_CTA: Record<string, string> = { invite: 'ادعُهم', life: 'راجع', personal: 'حدّث' };
const itemWeight = (i: CompletionItem) => i.weight ?? (i.state === 'done' ? 1 : i.state === 'partial' ? 0.5 : 0);

function CompletionSummary({ p, onProfile, onStep, onResume, onMilk }: { p: Profile; onProfile: (p: Profile) => void; onStep: (s: Step) => void; onResume: () => void; onMilk: () => void }) {
  const c = p.completion;
  const items = c.items ?? [];
  const [adding, setAdding] = useState<{ relation: RelationKind; node: TargetNode } | null>(null);
  const [reminders, setReminders] = useState<RemindersView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const loadRem = () => void getReminders().then(r => { if (r && Array.isArray(r.active) && Array.isArray(r.closed)) setReminders(r); }, () => undefined);
  useEffect(() => { loadRem(); }, []);
  const reload = () => { void getProfile().then(v => { if (v?.completion) onProfile(v); }, () => undefined); loadRem(); };
  const selfTarget = (): TargetNode => ({
    id: p.personId!,
    name: p.givenName,
    gender: p.gender,
    hasFather: items.some(i => i.key === 'father' && i.state === 'done'),
    hasMother: items.some(i => i.key === 'mother' && i.state === 'done'),
  });
  const openAdd = async (key: string) => {
    if (!p.personId) return;
    if (key === 'paternal_uncles' || key === 'paternal_aunts' || key === 'maternal_uncles' || key === 'maternal_aunts') {
      const paternal = key === 'paternal_uncles' || key === 'paternal_aunts';
      const focus = await getFocus('me').catch(() => null);
      const target = parentTarget(focus, paternal ? 'father' : 'mother');
      if (target) {
        setAdding({ relation: parentRelation(key), node: target });
        return;
      }
      setAdding({ relation: paternal ? 'father' : 'mother', node: selfTarget() });
      return;
    }
    setAdding({ relation: ADD_AS(key, p.gender), node: selfTarget() });
  };
  const set = (k: string, st: 'none' | 'unknown' | 'complete' | null) => {
    setError(null);
    declare(k, st).then(v => { onProfile(v); loadRem(); }, e => setError(e instanceof ApiError && e.code === 'relatives_exist' ? 'لك أقارب مسجّلون في هذه الفئة، فلا تُعلَن «لا يوجد».' : profileErrorText(codeOf(e))));
  };
  const toggleRem = async (key: string, state: 'closed' | 'open') => {
    setError(null);
    try {
      const next = await setReminderState(key, state);
      if (next && Array.isArray(next.active) && Array.isArray(next.closed)) setReminders(next);
      const refreshed = await getProfile().catch(() => null);
      if (refreshed?.completion) onProfile(refreshed);
    } catch (e) { setError(profileErrorText(codeOf(e))); }
  };
  const appliesItems = items.filter(i => i.state !== 'none' && !i.closed);
  const applies = appliesItems.length;
  const allDone = c.allDone ?? (appliesItems.length > 0 ? appliesItems.every(i => i.state === 'done') : true);
  const nothingLeft = allDone && reminders !== null && !reminders.hasActive;
  const generalActive = reminders?.active.filter(r => r.kind === 'general') ?? [];
  // What finishing one item would add (the same arithmetic as the server's: finished items weigh 1, the percentage is rounded).
  const sum = appliesItems.reduce((t, i) => t + itemWeight(i), 0);
  const reach = (i: CompletionItem) => (applies > 0 ? Math.min(100, Math.round((100 * (sum - itemWeight(i) + 1)) / applies)) : c.percent);
  const gainOf = (i: CompletionItem) => Math.max(0, reach(i) - c.percent);
  const open = items.filter(i => i.state !== 'done' && i.state !== 'none' && !i.closed);
  const done = items.filter(i => i.state === 'done');
  const rec = open.find(i => i.key === c.next) ?? open[0] ?? null;
  const addButton = (i: CompletionItem) => i.group === 'self'
    ? <button type="button" className="btn quiet small" onClick={() => onStep(SELF_LABEL[i.key]![1])}>أضف</button>
    : <button type="button" className="btn quiet small" onClick={() => void openAdd(i.key)}>أضف</button>;
  const row = (i: CompletionItem) => {
    const partial = i.state === 'partial';
    const hasCount = (i.count ?? 0) > 0;
    const label = i.group === 'self' ? SELF_LABEL[i.key]![0] : FAMILY_LABEL(i.key, p.gender);
    const question = partial && i.group === 'family' ? ALL_Q(i.key) : null;
    return (
      <li key={i.key} className="cmp-item">
        <div className="cmp-row">
          <span className="grow">{label}{hasCount ? ` (${toArabicDigits(i.count!)})` : ''}
            <small>{partial ? ' · جزئي' : ' · ناقص'} · +{toArabicDigits(gainOf(i))}٪</small>
            {i.state === 'unknown' && <small> · لم تحدد بعد</small>}</span>
          {i.group === 'self' && addButton(i)}
          {i.group === 'family' && addButton(i)}
        </div>
        {question && (
          <div className="cmp-q">
            <span>{question}</span>
            <div className="chips">
              <button type="button" onClick={() => set(i.key, 'complete')}>نعم، جميعهم مسجلون</button>
              <button type="button" onClick={() => void openAdd(i.key)}>أضف المزيد</button>
              <button type="button" onClick={() => setLater(l => (l.includes(i.key) ? l : [...l, i.key]))}>لاحقًا</button>
            </div>
            {later.includes(i.key) && <small className="hint">أجّلناها، ولم يتغير شيء في بياناتك.</small>}
          </div>
        )}
        <div className="cmp-more">
          {i.declarable && i.state !== 'none' && (
            <button type="button" className="link-btn muted-link" disabled={hasCount} title={hasCount ? 'لديك أقارب مسجلون في هذه الفئة' : undefined} onClick={() => set(i.key, 'none')}>
              {NONE_LABEL(i.key, p.gender)}
            </button>
          )}
          {i.declarable && i.state === 'missing' && <button type="button" className="link-btn muted-link" onClick={() => set(i.key, 'unknown')}>لا أعرف</button>}
          {i.declarable && i.state === 'unknown' && <button type="button" className="link-btn muted-link" onClick={() => set(i.key, null)}>تراجع</button>}
          {reminders?.active.some(r => r.key === i.key) && (
            <button type="button" className="link-btn muted-link" onClick={() => void toggleRem(i.key, 'closed')}>انتهيت منها</button>
          )}
        </div>
      </li>
    );
  };
  const side = items.filter(i => i.state === 'none' || i.closed);
  const selfOpen = open.filter(i => i.group === 'self');
  const familyOpen = open.filter(i => i.group === 'family');
  return (
    <Card title="أصبحت أقرب إلى عائلتك">
      <p className="lead">اكتمال بياناتك وروابط أقاربك. تذكير خاص بك، لا يقارنك بأحد.</p>
      <div className="card completion">
        <p className="completion-num">اكتمال ملفك وعائلتك {toArabicDigits(c.percent)}٪</p>
        <div className="meter" role="progressbar" aria-label="اكتمال ملفك وعائلتك" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.percent}><span style={{ width: `${c.percent}%` }} /></div>
        {nothingLeft && <p className="note">أحسنت، لا توجد تذكيرات متبقية.</p>}
        {/* D-119: why this percentage. */}
        <p className="hint">اكتمل {toArabicDigits(c.done.length)} من {toArabicDigits(applies)} بندًا ينطبق عليك. ما قلت إنه لا يوجد أو أغلقت تذكيره لا يُحسب، و«لا أعرف» يبقى ناقصًا. لا يراه غيرك.</p>
      </div>
      {rec && (
        <section className="card flow cmp-rec" aria-label="الخطوة المقترحة">
          <b>نقترح الآن: {NOUN(rec.key, p.gender)}</b>
          <small className="hint">يرفع مؤشرك نحو {toArabicDigits(reach(rec))}٪</small>
          {addButton(rec)}
        </section>
      )}
      {selfOpen.length > 0 && <>
        {c.self && <h2 className="subtitle">بياناتك ({toArabicDigits(c.self.done)} من {toArabicDigits(c.self.total)})</h2>}
        <ul className="cmp-list">{selfOpen.map(row)}</ul>
      </>}
      {c.family && <h2 className="subtitle">أقاربك في الشجرة ({toArabicDigits(c.family.done)} من {toArabicDigits(c.family.total)})</h2>}
      {familyOpen.length > 0 && <>
        <p className="hint">تُحسب الصلات المعروفة من الشجرة: أخو أبيك عمك، وأخت أمك خالتك. من لم ينضم إلى قُربى يُحسب ما دام مسجّلًا في الشجرة.</p>
        <ul className="cmp-list">{familyOpen.map(row)}</ul>
      </>}
      {error && <p className="alert" role="alert">{error}</p>}
      {reminders && (generalActive.length > 0 || reminders.closed.length > 0) && (
        <section className="flow" aria-labelledby="reminders-h">
          <h2 id="reminders-h" className="subtitle">تذكيرات أخرى</h2>
          {generalActive.length > 0 && (
            <ul className="cmp-list">{generalActive.map(r => (
              <li key={r.key} className="cmp-item">
                <div className="cmp-row">
                  <span className="grow"><b>{r.title}</b>{r.detail && <small> · {r.detail}</small>}</span>
                  {r.href && <a className="btn quiet small" href={r.href}>{REMINDER_CTA[r.key] ?? 'افتح'}</a>}
                  <button type="button" className="btn quiet small" aria-label={`أغلق تذكير: ${r.title}`} onClick={() => void toggleRem(r.key, 'closed')}>أغلق</button>
                </div>
              </li>
            ))}</ul>
          )}
          {reminders.closed.length > 0 && (
            <details open>
              <summary>تذكيرات أغلقتها ({toArabicDigits(reminders.closed.length)})</summary>
              <ul className="cmp-list">{reminders.closed.map(r => (
                <li key={r.key} className="cmp-item">
                  <div className="cmp-row">
                    <span className="grow">{r.title}</span>
                    <button type="button" className="btn quiet small" onClick={() => void toggleRem(r.key, 'open')}>إعادة فتح</button>
                  </div>
                </li>
              ))}</ul>
            </details>
          )}
        </section>
      )}
      {(done.length > 0 || side.length > 0) && (
        <details className="card cmp-done">
          <summary>مكتمل ({toArabicDigits(done.length)})</summary>
          <ul className="con-list">
            {done.map(i => <li key={i.key}>{i.group === 'self' ? SELF_LABEL[i.key]![0] : FAMILY_LABEL(i.key, p.gender)}{(i.count ?? 0) > 0 ? ` (${toArabicDigits(i.count!)})` : ''} ✓</li>)}
            {side.map(i => <li key={i.key}>{i.group === 'self' ? SELF_LABEL[i.key]![0] : FAMILY_LABEL(i.key, p.gender)} · {i.closed ? 'أُغلق التذكير' : `${NONE_LABEL(i.key, p.gender)}، لا يُحسب`}</li>)}
          </ul>
        </details>
      )}
      <section className="card flow" aria-labelledby="my-details">
        <h2 id="my-details" className="subtitle">عدّل بياناتك</h2>
        <PersonalDetails profile={p} onSaved={updated => { onProfile(updated); loadRem(); }} />
      </section>
      {c.invites && c.invites.total > 0 && (
        <div className="card flow">
          <p className="subtitle">انضمام أقاربك: {toArabicDigits(c.invites.joined)} من {toArabicDigits(c.invites.total)}</p>
          <p className="hint">ليس جزءًا من النسبة. ادعُ من لم ينضم ليصلك بأخباره.</p>
          {c.invites.joined < c.invites.total && <a className="btn quiet small" href="/invite">ادعُ أقاربك</a>}
        </div>
      )}
      <button type="button" className="btn quiet" onClick={onMilk}>أضف أمك من الرضاع</button>
      <a className="btn quiet" href="/relatives">أقاربي</a>
      <a className="btn quiet" href="/tree">تصفّح الشجرة</a>
      {c.missing.some(k => SELF_LABEL[k]) && <button type="button" className="btn quiet" onClick={onResume}>أكمل ما تخطّيته</button>}
      {adding && <AddRelativeSheet initial={adding.relation} node={adding.node} onClose={() => { setAdding(null); reload(); }} onAdded={reload} />}
    </Card>
  );
}
