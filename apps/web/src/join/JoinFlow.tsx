import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, Children } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ChooseSignIn, Shell } from '../auth/AuthScreens';
import { TribePicker } from './TribePicker';
import { PeopleCount } from '../frame/PeopleCount';
import { ApiError, getMe, googleHref, logout, signInHref } from '../auth/api';
import { keepAppIntent, pendingAppFamily, publishReadyApp, wizardHref } from '../family-apps/founding';
import { GoogleButton } from '../auth/GoogleButton';
import { listImports } from '../imports/api';
import { answerClaim, claim, claimChild, getFamilies, joinErrorText, joinStatus, linkInfo, match, startTree, type ClaimName, type JoinChallenge, type JoinStatus, type SameNameFamily } from './api';
import { count, NOUNS } from '../ui/count';
import { track } from '../frame/analytics';
import { markJustJoined } from '../member/WelcomeBody';
import { EDIT_TYPED, FIRST_NAME_ONLY, KEEP_TYPED, moreThanFirstName } from '../invite/firstName';

// Public journey (UX-SPEC §8.2, FR-006, FR-008): a friend or visitor without a personal link. Names in separate fields
// (D-061). A possible place leads to family questions. No place leads to starting a tree.

/** «الاسم الرابع (والد جدك)», «الاسم الخامس (جد جدك)», «الاسم السادس»… for the names above the grandfather. */
const ORD = ['الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر', 'الحادي عشر'];
const partLabel = (i: number) => `الاسم ${ORD[i] ?? toArabicDigits(i + 4)}${i === 0 ? ' (والد جدك)' : i === 1 ? ' (جد جدك)' : ''}`;

type Step = 'family' | 'failed' | 'families' | 'tribe' | 'name' | 'found' | 'child' | 'many' | 'none' | 'status' | 'challenge' | 'started';
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

function Title({ children }: { children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  // Owner report 2026-12-12: compare the title's text, not its children array (a new array each render stole the focus
  // from the field being typed in, e.g. the tribe name).
  const text = Children.toArray(children).join('');
  useEffect(() => { h.current?.focus(); }, [text]);
  return <h1 ref={h} tabIndex={-1} className="title">{children}</h1>;
}

function FamilyInviteAbout({ about }: { about: string }) {
  const id = useId();
  const text = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    const body = text.current!;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const lineHeight = Number.parseFloat(getComputedStyle(body).lineHeight);
      setHasMore(body.scrollHeight > lineHeight * 5 + 1);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(body);
    void document.fonts?.ready.then(measure);
    return () => { cancelled = true; observer?.disconnect(); };
  }, [about]);

  return <>
    <h2 className="subtitle">نبذة عن العائلة</h2>
    <p id={id} ref={text} className={expanded ? 'post-body' : 'post-body family-invite-about-preview'}>{about}</p>
    {hasMore && (
      <button type="button" className="link-btn" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'عرض أقل' : 'المزيد'}
      </button>
    )}
  </>;
}

const fmtClaimDay = (iso?: string) => iso ? new Date(iso).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { year: 'numeric', month: 'long', day: 'numeric' }) : null;

export function JoinStatusView({ s }: { s: JoinStatus }) {
  const waveText = s.wave ? `الموجة ${toArabicDigits(s.wave)}` : null;
  const expiryText = s.waveExpiresAt ? `تنتهي المهلة في ${fmtClaimDay(s.waveExpiresAt)}` : null;
  const inviteText = s.inviteContext?.via === 'family_link'
    ? 'عبر رابط العائلة'
    : s.inviteContext?.via === 'personal_invite'
      ? (s.inviteContext.inviterRelation ? `بدعوة من ${s.inviteContext.inviterRelation}` : 'عبر دعوة خاصة')
      : null;
  return (
    <section className="flow">
      {s.state === 'open' && <>
        <Title>بانتظار تأكيد أقاربك</Title>
        <p className="lead">سألنا بعض أقارب <b>{s.name}</b> إن كانوا يعرفونك.</p>
        <p className="note" role="status">أكّد {toArabicDigits(s.yes)} من {toArabicDigits(s.required)}</p>
        {!s.asked && <p className="hint">لا يوجد بعدُ من أقاربك المسجّلين من نسأله. نسألهم حين ينضمون، أو اطلب من أحدهم رابط دعوة خاصًا.</p>}
        <p className="hint">لن يظهر لك شيء من بيانات العائلة الخاصة حتى يتم التحقق.</p>
      </>}
      {(s.state === 'pending_confirm' || s.state === 'disputed' || s.state === 'expired_unlinked') && <>
        <Title>{s.label ?? 'علاقتك بالعائلة تحت التأكيد'}</Title>
        <p className="lead">{s.state === 'pending_confirm' ? <>سألنا بعض أقارب <b>{s.name}</b> إن كانوا يعرفونك.</> : 'ينظر مشرف العائلة في طلبك.'}</p>
        {s.state === 'pending_confirm' && <p className="note" role="status">أكّد {toArabicDigits(s.yes)} من {toArabicDigits(s.required)}</p>}
        {(waveText || expiryText || inviteText) && (
          <p className="hint">{[waveText, expiryText, inviteText].filter(Boolean).join(' · ')}</p>
        )}
        <p className="hint">حتى يتأكد انتسابك تضيف زوجتك أو زوجك وأبناءك فقط، وحسابك باقٍ لك.</p>
        <div className="row-btns">
          <a className="btn quiet" href="/tree">نطاقك الشخصي في الشجرة</a>
          <a className="btn quiet" href="/join?ownFamily=1">ابدأ شجرة عائلتك</a>
        </div>
      </>}
      {s.state === 'verified' && <>
        <Title>تم التحقق</Title>
        <p className="lead">مرحبًا بك في شجرتك، <b>{s.name}</b>.</p>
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

/**
 * #154 §6: «الخطوة س من ص» and the stage's name. Owner's study (D-295, item 6): one indicator whose four names never change
 * mid-flow, whether he ends up joining a family or founding one (it replaced a second, three-step list for the app intent).
 * Joining: family, name, the verification questions, the start. Founding: family and tribe, name, confirming the new tree, the start.
 */
const STEPS = ['العائلة', 'اسمك', 'التأكيد', 'البداية'] as const;
function Steps({ at }: { at: 1 | 2 | 3 | 4 }) {
  return <>
    <p className="hint join-step-now">الخطوة {toArabicDigits(at)} من {toArabicDigits(STEPS.length)} · <b>{STEPS[at - 1]}</b></p>
    <ol className="join-steps" aria-label={`الخطوة ${toArabicDigits(at)} من ${toArabicDigits(STEPS.length)}: ${STEPS[at - 1]}`}>{STEPS.map((l, i) => <li key={l} aria-current={i + 1 === at ? 'step' : undefined} className={i + 1 < at ? 'done' : ''}>{l}</li>)}</ol>
  </>;
}

/** Owner's study, items 4 and 11: a family name is letters and spaces only («آل سعد»); digits and symbols are refused at its own step. */
const FAMILY_NAME_RE = /^[\p{L}\p{M}\s]+$/u;
export const familyNameOk = (s: string) => !s.trim() || FAMILY_NAME_RE.test(s.trim());

export function JoinFlow({ token, preset, ownFamily = false, intent }: { token?: string; preset?: { family?: string; tribe?: string }; ownFamily?: boolean; intent?: 'app' | 'tree' | 'join' }) {
  // #34: a friend's invitation already names the family and its tribe, so it opens on his name (still changeable).
  const [step, setStep] = useState<Step>(token || (preset?.family && preset?.tribe) ? 'name' : 'family');
  // Journey funnel (UX batch 0): the step name only, never what was typed.
  useEffect(() => { track('join_step', { step: step.replace(/-/g, '_'), entry: token ? 'personal' : intent === 'app' ? 'app' : 'general' }); }, [step]);
  const [info, setInfo] = useState<Awaited<ReturnType<typeof linkInfo>> | null>(null);
  // #34: a friend's invitation names the family and tribe; they are only filled in, still checked like any other.
  const [family, setFamily] = useState(preset?.family?.slice(0, 40) ?? '');
  const [tribe, setTribe] = useState(preset?.tribe?.slice(0, 40) ?? '');
  const [noTribe, setNoTribe] = useState(false);
  // #68-23: «I don't know the tribe» and «the family has no tribe» are different answers (both start without one).
  const [tribeAnswer, setTribeAnswer] = useState<'named' | 'unknown' | 'none'>('named');
  // Owner's note (2026-11-17): the families of this name in Qurba, each with its tribe, to pick from.
  const [found, setFound] = useState<Awaited<ReturnType<typeof getFamilies>> | null>(null);
  const hasSuggestions = found?.some(f => f.suggested) ?? false;
  const [newFamily, setNewFamily] = useState<false | 'manual' | 'suggestion'>(false);
  const [name, setName] = useState<ClaimName>({ given: '', father: '' });
  const [more, setMore] = useState<string[]>([]);
  const [gender, setGender] = useState<'m' | 'f' | null>(null);
  const [status, setStatus] = useState<JoinStatus | null>(null);
  const [challenge, setChallenge] = useState<JoinChallenge | null>(null);
  const [answer, setAnswer] = useState('');
  const [feedback, setFeedback] = useState('');
  /** D-303: the answer has more than one word; he confirms it is the first name only before a try is spent. */
  const [confirmWords, setConfirmWords] = useState(false);
  const answerField = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notMine, setNotMine] = useState(false);
  const [notThem, setNotThem] = useState(false);
  const [adding, setAdding] = useState(false);
  // Prototype «method»: an import draft saved earlier, offered when he chooses where the family comes from.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [familyRef, setFamilyRef] = useState<string | null>(null);
  // #260 REC-06 (prototype UX02): leaving found families for a new tree is confirmed, naming how many were reviewed.
  const [sureNew, setSureNew] = useState(false);
  const [sameNameFamilies, setSameNameFamilies] = useState<SameNameFamily[] | null>(null);
  const [matchTier, setMatchTier] = useState<'exact' | 'possible' | 'none' | null>(null);
  useEffect(() => {
    if (token) linkInfo(token).then(i => { setInfo(i); if (i.family) setFamily(i.family); }, e => setError(codeOf(e)));
    else if (!ownFamily) joinStatus().then(s => { if (s.state !== 'none' && !(s.state === 'expired' && s.canRetry)) { setStatus(s); setStep('status'); } }, () => undefined);
  }, [token, ownFamily]);
  // D-102: a family is its name and its tribe.
  const scope = token ? { token } : { family, ...(tribe.trim() ? { tribe: tribe.trim() } : {}), exactTribe: !!found && !newFamily, ...(ownFamily ? { ownFamily: true } : {}), ...(familyRef ? { familyRef } : {}) };
  // Names above the grandfather, in order, up to the first empty one (D-094).
  const filled = more.slice(0, (more.findIndex(m => !m.trim()) + 1 || more.length + 1) - 1).map(m => m.trim());
  const full: ClaimName = { ...name, family: family || undefined, ...(name.grandfather && filled.length ? { ancestors: filled } : {}) };
  const [ask, setAsk] = useState<string | null>(null);
  /** D-094: several people share these names → ask for the next one (the grandfather, then the 4th, 5th…). */
  const onMatch = (r: { match: 'one' | 'many' | 'none' | 'parent'; tier?: 'exact' | 'possible' | 'none'; ask?: number | null }) => {
    setMatchTier(r.tier ?? null);
    if (r.match !== 'many') { setAsk(null); setStep(r.match === 'one' ? 'found' : r.match === 'parent' ? 'child' : 'none'); return; }
    if (!r.ask) { setAsk(null); setStep('many'); return; }
    if (r.ask === 3) { setAsk('يوجد في العائلة أكثر من شخص بهذا الاسم واسم الأب. اكتب اسم جدك.'); return; }
    const i = r.ask - 4;
    setMore(m => (m.length > i ? m : [...m, ...Array<string>(i + 1 - m.length).fill('')]));
    setAsk(`يوجد في العائلة أكثر من شخص بهذه الأسماء. اكتب ${partLabel(i).replace(/^الاسم/, 'اسمك')} ليتضح مكانك.`);
  };
  async function run<T>(fn: () => Promise<T>, then: (v: T) => void, onFail?: () => void) {
    if (busy) return;
    setBusy(true); setError(null);
    try { then(await fn()); } catch (e) {
      if (e instanceof ApiError && e.code === 'same_name_family_exists' && Array.isArray(e.detail.families) && e.detail.families.length > 0) {
        setSameNameFamilies(e.detail.families as SameNameFamily[]);
      } else if (onFail) {
        onFail();
      } else {
        setError(codeOf(e));
      }
    } finally { setBusy(false); }
  }
  const beginChallenge = (result: JoinChallenge) => {
    setChallenge(result);
    setAnswer('');
    setFeedback('');
    setStep('challenge');
  };
  const requestVerification = (request: () => Promise<JoinChallenge>) => run(async () => {
    try {
      return await request();
    } catch (e) {
      if (codeOf(e) !== 'already_member') throw e;
      await logout();
      return request();
    }
  }, beginChallenge);
  const submitAnswer = (e: FormEvent) => {
    e.preventDefault();
    if (challenge?.state !== 'question' || !answer.trim()) return;
    if (moreThanFirstName(answer) && !confirmWords) { setConfirmWords(true); return; }
    setConfirmWords(false);
    const previous = challenge;
    setFeedback('');
    void run(() => answerClaim(previous, answer), result => {
      if (result.state === 'verified') markJustJoined();
      setChallenge(result);
      setAnswer('');
      // D-296: a right answer leads to a second question about a relative of another kind.
      const right = result.state === 'question' && (result.passed ?? 0) > (previous.passed ?? 0);
      setFeedback(result.state !== 'question' ? '' : right ? 'إجابة صحيحة. بقي سؤال آخر عن قريب آخر.' : result.question === previous.question
        ? 'لم يتطابق الاسم. جرّب مرة أخرى.' : 'لم يتطابق الاسم. جرّب السؤال التالي.');
    });
  };
  // After the family is created: whether the account has a sign-in method, and the family whose app is the next step
  // (its moderator, apps enabled, not yet published). A founder who came for the app keeps that intent with the family.
  const [founded, setFounded] = useState<{ saved: boolean; groupId: string | null } | null>(null);
  const [appLater, setAppLater] = useState(false);
  const [publishError, setPublishError] = useState(false);
  const keeping = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (step !== 'started' || founded) return;
    let live = true;
    void Promise.all([getMe().catch(() => null), pendingAppFamily()]).then(([me, pending]) => {
      if (!live) return;
      setFounded({ saved: !!(me?.password || me?.google), groupId: pending?.groupId ?? null });
      if (intent === 'app' && pending && !pending.draft) keeping.current = keepAppIntent(pending.groupId, family);
    });
    return () => { live = false; };
  }, [step]);
  useEffect(() => {
    if (step !== 'started' || !adding) return;
    let live = true;
    listImports().then(r => { if (live) setDraftId(Array.isArray(r) ? r.find(x => x.state === 'preview')?.id ?? null : null); }, () => { if (live) setDraftId(null); });
    return () => { live = false; };
  }, [step, adding]);
  const searchFamilies = () => { if (!family.trim()) return; void run(() => getFamilies(family.trim()), r => { setFound(r); setNewFamily(false); setStep('families'); }, () => setStep('failed')); };
  const err = error && (
    <>
      <p className="alert" role="alert">{joinErrorText(error)}</p>
      {error === 'already_member' && (
        <>
          <a className="btn quiet" href="/tree">افتح شجرتك بالحساب الحالي</a>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(logout, () => {
            if (step === 'challenge') {
              setChallenge(null);
              setStep('name');
            }
          })}>سجّل الخروج للمتابعة لشخص آخر</button>
        </>
      )}
    </>
  );
  const familyPage = token?.startsWith('family:');
  if (familyPage && !info) return <Shell busy={!error}><section className="flow">
    <Title>{error ? 'تعذّر فتح رابط العائلة' : 'لحظة…'}</Title>
    {err}
    {error && <a className="btn quiet" href="/join">ابحث عن عائلتك</a>}
  </section></Shell>;

  return (
    <Shell busy={busy}>
      <PeopleCount />
      {step === 'family' && (
        <form className="flow" onSubmit={(e: FormEvent) => {
          e.preventDefault(); if (familyNameOk(family)) searchFamilies();
        }} noValidate>
          <Steps at={1} />
          <Title>ما اسم عائلتك؟</Title>
          <p className="lead">نبحث عنها في قُربى، ثم تختار قبيلتها إن وُجدت أكثر من عائلة بالاسم نفسه.</p>
          <label className="field"><span>اسم العائلة <small className="hint">(مطلوب)</small></span><input value={family} onChange={e => setFamily(e.target.value)} placeholder="مثل: آل سعد" aria-invalid={!familyNameOk(family)} aria-describedby={familyNameOk(family) ? 'fam-h' : 'fam-h fam-e'} /></label>
          <p id="fam-h" className="hint">اكتبه بالحروف كما يُكتب في النسب، بـ«آل» أو بدونها.</p>
          {!familyNameOk(family) && <p id="fam-e" className="alert" role="alert">{joinErrorText('family_name_invalid')}</p>}
          {err}
          <button type="submit" className="btn primary" disabled={busy || !family.trim() || !familyNameOk(family)}>التالي</button>
          <p className="hint">وصلك رابط دعوة من قريبك؟ افتحه بدلًا من هذا، فهو يضعك في مكانك الصحيح من الشجرة مباشرة.</p>
          {!ownFamily && <a className="btn quiet" href={signInHref()}>لدي حساب في قُربى</a>}
        </form>
      )}

      {step === 'failed' && (
        <section className="flow">
          <Title>تعذّر البحث الآن</Title>
          <p className="alert" role="alert">انقطع الاتصال بالخادم. لم يُحفظ شيء ولم يضع ما كتبته: عائلة {family}.</p>
          <button type="button" className="btn primary" disabled={busy} onClick={searchFamilies}>أعد المحاولة</button>
          <button type="button" className="btn quiet" onClick={() => setStep('family')}>عدّل البحث</button>
        </section>
      )}

      {step === 'families' && found && (
        <section className="flow">
          <Steps at={1} />
          <button type="button" className="back-link" onClick={() => { setFamilyRef(null); setSameNameFamilies(null); setStep('family'); }}>السابق</button>
          <Title>{hasSuggestions ? `لم نجد شجرة لعائلة ${family}` : !found.length ? `لم نجد عائلة ${family} في قُربى` : found.length === 1 ? `وجدنا عائلة ${family} في قُربى` : `في قُربى أكثر من عائلة باسم ${family}`}</Title>
          <p className="lead">{hasSuggestions ? 'وجدنا هذا الاسم في فهرس الأنساب. اختر عائلتك لتبدأ شجرة جديدة تحت قبيلتها.' : !found.length ? 'تستطيع أن تبدأ شجرتها الآن، ويكمل معك أقاربك. أو تحقق من كتابة الاسم.' : found.length === 1 ? 'هل هي عائلتك؟' : 'اختر عائلتك بقبيلتها. العوائل قد تتشابه أسماؤها وتختلف أنسابها.'}</p>
          {(() => {
            // Exact: the same name; possible: a similar name (prototype «results»).
            const split = !hasSuggestions && found.length > 0;
            const exact = split ? found.filter(f => (f.name ?? family) === family) : found;
            const possible = split ? found.filter(f => (f.name ?? family) !== family) : [];
            const list = (items: typeof found) => (
              <ul className="fam-pick">
                {items.map(f => (
                  <li key={JSON.stringify([f.name, f.tribe])}><button type="button" className="fam-opt" onClick={() => {
                    setTribe(f.tribe ?? '');
                    setTribeAnswer(f.tribe ? 'named' : 'unknown');
                    setNoTribe(!f.tribe);
                    setNewFamily(f.suggested ? 'suggestion' : false);
                    setStep('name');
                  }}>
                    <b>عائلة {f.name ?? family}</b><span>{f.tribe ? `من ${f.tribe.startsWith('قبيلة ') ? f.tribe : `قبيلة ${f.tribe}`}` : 'لم تُحدَّد قبيلتها بعد'}{f.trees > 1 ? ` · ${toArabicDigits(f.trees)} أشجار` : ''}</span>
                  </button></li>
                ))}
              </ul>
            );
            return <>
              {split && exact.length > 0 && <h2 className="subtitle">مطابقة لبحثك</h2>}
              {exact.length > 0 && list(exact)}
              {possible.length > 0 && <h2 className="subtitle">قد تكون عائلتك</h2>}
              {possible.length > 0 && list(possible)}
            </>;
          })()}
          {(() => {
            const startNew = () => { setSureNew(false); setFamilyRef(null); setSameNameFamilies(null); setNewFamily('manual'); setTribe(''); setTribeAnswer('named'); setNoTribe(false); setStep('tribe'); };
            const ask = found.length > 0 && !hasSuggestions;
            return <>
              <button type="button" className="btn quiet" onClick={() => (ask ? setSureNew(true) : startNew())}>{hasSuggestions ? 'إدخال بيانات العائلة يدويًا' : 'إنشاء عائلة جديدة'}</button>
              {ask && sureNew && (
                <div className="card flow" role="alertdialog" aria-label="إنشاء شجرة جديدة؟">
                  <p className="lead">إنشاء شجرة جديدة؟</p>
                  <p className="hint">راجعت {found.length === 1 ? 'عائلة واحدة' : found.length === 2 ? 'عائلتين' : `${toArabicDigits(found.length)} عائلات`} بهذا الاسم. إنشاء شجرة ثانية للعائلة نفسها يفرّق أفرادها، فتأكد أنها ليست عائلتك.</p>
                  <button type="button" className="btn primary" onClick={startNew}>{found.length === 1 ? 'نعم، ليست عائلتي' : 'نعم، ليست أيًّا منها'}</button>
                  <button type="button" className="btn quiet" onClick={() => setSureNew(false)}>رجوع</button>
                </div>
              )}
            </>;
          })()}
          <button type="button" className="btn quiet small" onClick={() => { setFamilyRef(null); setSameNameFamilies(null); setStep('family'); }}>عدّل البحث</button>
          {found.length > 0 && !hasSuggestions && <p className="hint">إذا تشابهت الأسماء في شجرتك، نطلب اسم جدك للتمييز بينها.</p>}
        </section>
      )}

      {step === 'tribe' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); setNoTribe(tribeAnswer !== 'named'); if (tribeAnswer !== 'named') setTribe(''); setStep('name'); }} noValidate>
          <Steps at={1} />
          <button type="button" className="back-link" onClick={() => setStep(found ? 'families' : 'family')}>السابق</button>
          <Title>قبيلة عائلة {family}</Title>
          <p className="lead">ابحث عن قبيلة عائلتك واخترها من النتائج. يمكنك إدخال قبيلة جديدة إذا لم تجدها.</p>
          <fieldset className="choice">
            <legend className="sr">القبيلة</legend>
            <label className="choice-item"><input type="radio" name="ta" checked={tribeAnswer === 'named'} onChange={() => setTribeAnswer('named')} /><span>أعرف قبيلتها</span></label>
            {tribeAnswer === 'named' && <TribePicker value={tribe} onChange={setTribe} />}
            <label className="choice-item"><input type="radio" name="ta" checked={tribeAnswer === 'unknown'} onChange={() => setTribeAnswer('unknown')} /><span>لا أعرف قبيلتها</span></label>
            <label className="choice-item"><input type="radio" name="ta" checked={tribeAnswer === 'none'} onChange={() => setTribeAnswer('none')} /><span>ليست لها قبيلة</span></label>
          </fieldset>
          <p className="hint">يمكن لمشرف العائلة إضافة القبيلة لاحقًا.</p>
          <button type="submit" className="btn primary" disabled={tribeAnswer === 'named' && !tribe.trim()}>التالي</button>
          {tribeAnswer === 'named' && !tribe.trim() && <p className="hint">اكتب القبيلة، أو اختر «لا أعرف».</p>}
        </form>
      )}

      {step === 'name' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); if (newFamily) setStep('none'); else void run(() => match(scope, full), onMatch); }} noValidate>
          {(!token || familyPage) && <Steps at={2} />}
          {!token && <button type="button" className="back-link" onClick={() => { setFamilyRef(null); setSameNameFamilies(null); setStep(newFamily === 'manual' ? 'tribe' : found ? 'families' : 'family'); }}>السابق</button>}
          {/* D-295 item 24: the family page opens with a welcome, before its numbers. */}
          <Title>{info?.family ? familyPage ? `حيّاك الله في عائلة ${info.family}` : `شجرة آل ${info.family}` : 'اكتب اسمك'}</Title>
          {info?.overview && <section className="card flow" aria-label="عن العائلة">
            {info.overview.tribe && <p className="lead">القبيلة <b>{info.overview.tribe}</b></p>}
            {info.overview.about && <FamilyInviteAbout key={token} about={info.overview.about} />}
            <h2 className="subtitle">أفراد العائلة في الشجرة</h2>
            <ul className="stat-tiles">
              <li><span>أفراد الشجرة</span><b>{toArabicDigits(info.overview.stats.total)}</b></li>
              <li><span>الذكور</span><b>{toArabicDigits(info.overview.stats.men)}</b></li>
              <li><span>الإناث</span><b>{toArabicDigits(info.overview.stats.women)}</b></li>
              <li><span>المتوفون</span><b>{toArabicDigits(info.overview.stats.deceased)}</b></li>
            </ul>
          </section>}
          {info && <p className="lead">{!info.overview && `فيها ${count(info.count, NOUNS.name)}. `}اكتب اسمك لنبحث عن مكانك.</p>}
          {!info && <p className="lead">في عائلة <b>{family}</b>{tribe ? ` من ${tribe}` : ''}. {newFamily ? 'اكتب اسمك لتبدأ شجرة العائلة.' : 'اكتب اسمك كما في النسب لنبحث عن مكانك.'}</p>}
          {!newFamily && <p className="hint">{familyPage ? 'تظهر تفاصيل الأفراد بعد التحقق من صلتك بالعائلة.' : 'نقارن الأسماء بالشجرة فقط، ولا يظهر لك شيء من بياناتها.'}</p>}
          <label className="field"><span>اسمك الأول <small className="hint">(مطلوب)</small></span><input value={name.given} onChange={e => setName({ ...name, given: e.target.value })} placeholder="مثل: محمد" /></label>
          <label className="field"><span>اسم أبيك <small className="hint">(مطلوب)</small></span><input value={name.father} onChange={e => setName({ ...name, father: e.target.value })} placeholder="مثل: سعد" /></label>
          <label className="field"><span>اسم جدك <small className="hint">(اختياري، ويُطلب إن تشابهت الأسماء)</small></span><input value={name.grandfather ?? ''} onChange={e => setName({ ...name, grandfather: e.target.value || undefined })} /></label>
          {more.map((m, i) => (
            <label key={i} className="field"><span>{partLabel(i)}</span><input value={m} onChange={e => setMore(more.map((x, j) => (j === i ? e.target.value : x)))} /></label>
          ))}
          {more.length < ORD.length && <button type="button" className="link-btn" onClick={() => setMore([...more, ''])}>أضف {partLabel(more.length).replace(/^الاسم /, 'الاسم ')}</button>}
          {ask && <p className="note" role="status">{ask}</p>}
          {token && <label className="field"><span>العائلة</span><input value={family} onChange={e => setFamily(e.target.value)} readOnly={!!info?.family} /></label>}
          {err}
          <button type="submit" className="btn primary" disabled={busy || !name.given.trim() || !name.father.trim() || !family.trim()}>{newFamily ? 'تابع إنشاء العائلة' : 'ابحث عن مكاني'}</button>
          {token && <a className="btn quiet" href={signInHref()}>لديك حساب في قُربى؟ سجّل الدخول</a>}
          {familyPage && (notMine
            ? <p className="note" role="status">إن كانت عائلتك غير هذه فابحث عنها من البداية. وإن كانت هذه عائلتك ولم تجد مكانك، فاطلب من أحد أقاربك فيها رابط دعوة شخصيًا. <a href="/join">ابحث عن عائلتك</a></p>
            : <button type="button" className="btn quiet" onClick={() => setNotMine(true)}>لست من هذه العائلة</button>)}
          {(!name.given.trim() || !name.father.trim()) && <p className="hint">اكتب اسمك واسم أبيك للبحث.</p>}
        </form>
      )}

      {step === 'found' && (
        <section className="flow">
          <Title>{matchTier === 'exact' ? 'وجدنا مكانك في الشجرة' : 'وجدنا مكانًا محتملًا لك'}</Title>
          {matchTier === 'possible' && <p className="note">هذا تطابق محتمل فقط (بالاسم واسم الأب)، ولا يُؤكَّد مكانك قبل التحقق.</p>}
          <p className="lead">للتأكد من أنك <b>{[name.given, name.father, name.grandfather, ...(full.ancestors ?? [])].filter(Boolean).join(' بن ')}</b>، سنسألك عن اسم قريب في الشجرة.</p>
          {err}
          <button type="button" className="btn primary" disabled={busy} onClick={() => void requestVerification(() => claim(scope, full))}>{busy ? 'لحظة…' : 'اطلب التحقق'}</button>
          {/* D-295 item 25: «ليس أنا» first offers a closer search (the grandfather's name); a new tree comes last. */}
          {!notThem ? <button type="button" className="btn quiet" onClick={() => setNotThem(true)}>ليس أنا</button> : (
            <div className="card flow" role="group" aria-label="ليس أنا">
              <button type="button" className="btn quiet" onClick={() => { setNotThem(false); setStep('name'); setAsk(name.grandfather ? 'أضف اسمًا أعلى (الاسم الرابع) ليتضح مكانك، ثم ابحث مرة أخرى.' : 'اكتب اسم جدك، ثم ابحث مرة أخرى.'); if (name.grandfather && !more.length) setMore(['']); }}>
                {name.grandfather ? 'أضف اسمًا أعلى لنبحث مرة أخرى' : 'أضف اسم جدك لنبحث مرة أخرى'}
              </button>
              <button type="button" className="btn quiet small" onClick={() => { setNotThem(false); setStep('none'); }}>ابدأ شجرتي</button>
            </div>
          )}
        </section>
      )}

      {step === 'child' && (
        <section className="flow">
          {/* Owner's report: she is not in the tree, but her father is. Only the names she typed are shown back. */}
          <Title>وجدنا أباك في الشجرة</Title>
          <p className="lead"><b>{[name.father, name.grandfather, ...(full.ancestors ?? [])].filter(Boolean).join(' بن ')}</b>{family ? ` من عائلة ${family}` : ''}. هل أنت من أبنائه؟</p>
          <p className="hint">سنسألك عن اسم قريب في الشجرة لنتحقق قبل إضافتك تحت أبيك.</p>
          {err}
          <button type="button" className="btn primary" disabled={busy} onClick={() => void requestVerification(() => claimChild(scope, full, 'f'))}>نعم، أنا ابنته</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void requestVerification(() => claimChild(scope, full, 'm'))}>نعم، أنا ابنه</button>
          <button type="button" className="btn quiet" onClick={() => setStep('none')}>ليس أبي، ابدأ شجرتي</button>
        </section>
      )}

      {step === 'many' && (
        <section className="flow">
          <Title>وجدنا أكثر من شخص بهذا الاسم</Title>
          <p className="lead">الأسماء المسجلة في الشجرة لا تكفي للتمييز بينهم. اطلب من أحد أقاربك رابط دعوة خاصًا لك، فهو يصل إلى مكانك مباشرة.</p>
          <button type="button" className="btn quiet" onClick={() => setStep('name')}>رجوع إلى الاسم</button>
        </section>
      )}

      {step === 'none' && (
        <form className="flow" onSubmit={(e: FormEvent) => { e.preventDefault(); if (gender) void run(() => startTree({ family, tribe: tribe.trim() || undefined, noTribe: noTribe || undefined, gender, newFamily: !!newFamily, name: full, ancestors: more.filter(Boolean), ...(ownFamily ? { ownFamily: true } : {}) }), () => setStep('started')); }} noValidate>
          {(!token || familyPage) && <Steps at={3} />}
          <Title>{newFamily ? 'أنشئ عائلتك' : 'لم نجد مكانك'}</Title>
          {newFamily && <button type="button" className="back-link" onClick={() => setStep('name')}>السابق</button>}
          {/* #68-4 and #68-5: change the search or ask for an invitation before a separate tree; what «separate» means. */}
          {!newFamily && <div className="card flow">
            <b>قبل أن تبدأ شجرة جديدة</b>
            <button type="button" className="btn quiet" onClick={() => setStep('name')}>عدّل الأسماء وابحث مجددًا</button>
            {!token && found && found.length > 0 && <button type="button" className="btn quiet" onClick={() => setStep('families')}>اختر عائلة أو قبيلة أخرى</button>}
            <p className="hint">إن كان أحد أقاربك في قُربى، فاطلب منه رابط دعوة شخصيًا: يضعك في مكانك الصحيح من شجرة عائلتك.</p>
          </div>}
          <p className="lead">{newFamily ? 'ابدأ' : 'أو ابدأ'} شجرتك أنت وأبوك {name.grandfather ? 'وجدك ' : ''}في عائلة <b>{family}</b>{tribe ? ` من ${tribe}` : ''}، ثم تضيف أقاربك وتدعوهم.</p>
          {/* Owner's study, item 12: plain words for what a separate tree means. */}
          <p className="hint">إن كانت لعائلتك شجرة أخرى في قُربى، تبقى شجرتك منفصلة، ويمكن ربطها لاحقًا بموافقتكم.</p>
          <fieldset className="choice">
            <legend>أنت</legend>
            <label className="choice-item"><input type="radio" name="g" checked={gender === 'm'} onChange={() => setGender('m')} /><span>ذكر</span></label>
            <label className="choice-item"><input type="radio" name="g" checked={gender === 'f'} onChange={() => setGender('f')} /><span>أنثى</span></label>
          </fieldset>
          {err}
          {sameNameFamilies && sameNameFamilies.length > 0 && (
            <section className="card flow" aria-label="عائلات بالاسم نفسه">
              <p className="lead">توجد عائلات في قُربى بهذا الاسم؛ اختر عائلتك للبحث فيها أو أنشئ عائلة مستقلة:</p>
              <ul className="fam-pick">
                {sameNameFamilies.map(f => (
                  <li key={f.ref} className="card flow">
                    <b>عائلة {f.name}{f.tribe ? ` من ${f.tribe}` : ''}</b>
                    {f.trees > 0 && <small className="hint">{toArabicDigits(f.trees)} أشجار</small>}
                    {f.card?.about && <p className="hint">{f.card.about}</p>}
                    {f.card?.stats?.total !== undefined && <small className="hint">أفراد الشجرة: {toArabicDigits(f.card.stats.total)}</small>}
                    <button type="button" className="btn quiet small" disabled={busy} onClick={() => {
                      setFamilyRef(f.ref); setFamily(f.name); setTribe(f.tribe ?? ''); setNoTribe(!f.tribe); setNewFamily(false); setSameNameFamilies(null);
                      void run(() => match({ family: f.name, ...(f.tribe ? { tribe: f.tribe } : {}), exactTribe: true, familyRef: f.ref }, full), onMatch);
                    }}>ابحث عن مكاني في عائلة {f.name}</button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn quiet" disabled={busy} onClick={() => {
                if (!gender) return;
                setSameNameFamilies(null);
                void run(() => startTree({ family, tribe: tribe.trim() || undefined, noTribe: noTribe || undefined, gender, newFamily: !!newFamily, differentFamily: true, name: full, ancestors: more.filter(Boolean), ...(ownFamily ? { ownFamily: true } : {}) }), () => setStep('started'));
              }}>ليست هذه عائلتي، أنشئ عائلة مستقلة</button>
            </section>
          )}
          <button type="submit" className="btn primary" disabled={busy || !gender}>ابدأ شجرتي</button>
          {!gender && <p className="hint">اختر «ذكر» أو «أنثى» أولًا.</p>}
        </form>
      )}

      {step === 'challenge' && challenge?.state === 'question' && (
        <form className="flow" onSubmit={submitAnswer} noValidate>
          <Steps at={3} />
          <button type="button" className="back-link" disabled={busy} onClick={() => setStep('name')}>العودة إلى البحث</button>
          <Title>التحقق من مكانك في الشجرة</Title>
          <p className="hint">السؤال {toArabicDigits(challenge.question)} من {toArabicDigits(challenge.total)}</p>
          <label className="field"><span>{challenge.prompt}</span><input ref={answerField} value={answer} onChange={e => { setAnswer(e.target.value); setConfirmWords(false); }} autoComplete="off" /></label>
          {confirmWords && <p className="note" role="alert">{FIRST_NAME_ONLY}</p>}
          {feedback && <p className={feedback.startsWith('إجابة صحيحة') ? 'note' : 'alert'} role="status">{feedback}</p>}
          {err}
          <button type="submit" className="btn primary" disabled={busy || !answer.trim()}>{confirmWords ? KEEP_TYPED : 'تحقّق'}</button>
          {confirmWords && <button type="button" className="btn quiet" onClick={() => { setConfirmWords(false); answerField.current?.focus(); }}>{EDIT_TYPED}</button>}
        </form>
      )}

      {step === 'challenge' && challenge?.state === 'invite' && (
        <section className="flow">
          <Steps at={3} />
          <Title>اطلب دعوة شخصية</Title>
          <p className="lead">{challenge.guide
            ? <>تواصل مع <b>{challenge.guide.relation} {challenge.guide.name}</b> واطلب منه إرسال دعوة شخصية لك على قُربى.</>
            : 'إذا كنت تعرف قريبًا لديه حساب في قُربى، تواصل معه واطلب منه إرسال دعوة شخصية لك.'}</p>
          <button type="button" className="btn quiet" onClick={() => setStep('name')}>العودة إلى البحث</button>
        </section>
      )}

      {step === 'challenge' && challenge?.state === 'sign_in' && (
        <section className="flow">
          <Title>لديك حساب في قُربى</Title>
          <p className="lead">تم التحقق. سجّل الدخول بالوسيلة التي حفظتها في حسابك.</p>
          {challenge.google && <GoogleButton href={googleHref('signin')} kind="signin" />}
          {challenge.password && <a className="btn quiet" href={signInHref()}>ادخل بالبريد الإلكتروني وكلمة المرور</a>}
          {!challenge.google && !challenge.password && <a className="btn primary" href={signInHref()}>سجّل الدخول</a>}
        </section>
      )}

      {step === 'challenge' && challenge?.state === 'reopened' && (
        <section className="flow">
          <Title>أهلًا بعودتك إلى قُربى</Title>
          <p className="lead">تم التحقق ودخلت إلى حسابك السابق.</p>
          <a className="btn primary" href="/">تابع إلى قُربى</a>
          <a className="btn quiet" href="/account">احفظ وسيلة دخولك</a>
        </section>
      )}

      {step === 'challenge' && challenge?.state === 'pending_confirm' && (
        <section className="flow">
          <Steps at={4} />
          <Title>علاقتك بالعائلة تحت التأكيد</Title>
          <p className="lead">سألنا بعض أقاربك إن كانوا يعرفونك، وسنبلغك حين يؤكدون.</p>
          <ChooseSignIn later />
        </section>
      )}

      {step === 'challenge' && challenge?.state === 'verified' && (
        <section className="flow">
          <Steps at={4} />
          <Title>تم التحقق</Title>
          <p className="lead">مرحبًا بك في شجرتك.</p>
          {ownFamily ? <a className="btn primary" href="/tree">افتح شجرتك</a> : <><a className="btn primary" href="/tree">اعرض مكانك في الشجرة</a><ChooseSignIn later /></>}
        </section>
      )}

      {step === 'status' && status && (
        <>
          <JoinStatusView s={status} />
          {status.state === 'open' && <ChooseSignIn />}
        </>
      )}

      {step === 'started' && !adding && (
        <section className="flow">
          <Steps at={4} />
          <Title>أُنشئت شجرة عائلتك</Title>
          <p className="lead">أنت مشرف عائلة <b>{family}</b>.</p>
          {/* Owner's study, items 3, 8 and 1 (D-295 (1)): saving the sign-in comes first when the account has none; then one
              primary action, the family app with the ready settings; «خصّصه أولًا» opens the wizard; «لاحقًا» is not forced. */}
          {!founded && <p className="hint" aria-busy="true">لحظة…</p>}
          {founded && !founded.saved && <div className="card flow"><ChooseSignIn /></div>}
          {founded?.groupId && !appLater && (
            <div className="flow" role="group" aria-label="تطبيق عائلتكم">
              <p className="lead">الخطوة التالية: تطبيق باسم عائلتكم وأيقونتها على جوالاتهم، جاهز بإعدادات مناسبة. تعدّله متى شئت.</p>
              <button type="button" className="btn primary" disabled={busy} onClick={() => {
                const gid = founded.groupId!;
                setPublishError(false);
                void run(async () => { await keeping.current; return publishReadyApp(gid); }, href => location.assign(href), () => setPublishError(true));
              }}>{busy ? 'لحظة…' : 'انشر تطبيق عائلتكم بالإعدادات الجاهزة'}</button>
              {publishError && <p className="alert" role="alert">تعذّر النشر الآن، ولم يُنشر شيء. افتح «خصّصه أولًا» لتراجع الإعدادات ثم تنشر.</p>}
              <a className="btn quiet" href={wizardHref(founded.groupId)}>خصّصه أولًا</a>
              <button type="button" className="link-btn" onClick={() => setAppLater(true)}>لاحقًا</button>
              <p className="hint">تدعو عائلتك برابط واحد، ويجد كل قريب مكانه في الشجرة.</p>
            </div>
          )}
          {founded && (!founded.groupId || appLater) && (
            <button type="button" className="btn primary" onClick={() => setAdding(true)}>أضف أفراد العائلة</button>
          )}
          {founded && (
            <nav className="row-actions" aria-label="خيارات أخرى">
              {founded.groupId && !appLater && <button type="button" className="link-btn" onClick={() => setAdding(true)}>أضف أفراد العائلة</button>}
              <a className="link-btn" href="/tree">افتح الشجرة</a>
              <a className="link-btn" href="/family-setup">أكمل تجهيز العائلة</a>
              <a className="link-btn" href="/feed">اكتفِ بقُربى العام الآن</a>
            </nav>
          )}
        </section>
      )}
      {step === 'started' && adding && (
        <section className="flow">
          <Steps at={4} />
          <button type="button" className="back-link" onClick={() => setAdding(false)}>السابق</button>
          <Title>انقل شجرة عائلتك إلى قُربى</Title>
          <p className="hint">عائلة {family}. اختر ما لديك:</p>
          <ul className="source-pick">
            <li><a className="fam-opt" href={intent === 'app' ? '/import?intent=app' : '/import'}><b>ملف GEDCOM</b><span>من برامج الأنساب. تُستورد الأسماء والصلات دون إعادة إدخال.</span></a></li>
            <li><a className="fam-opt" href={intent === 'app' ? '/import?intent=app' : '/import'}><b>ملف Excel</b><span>جدول بالأسماء والآباء. نزّل القالب إن لم يكن لديك ملف مرتب.</span></a></li>
            <li><a className="fam-opt" href="/help/tree-photo"><b>صورة لشجرة العائلة</b><span>لدي صورة للشجرة: نساعدك في تحويلها إلى شجرة رقمية. ليست استيرادًا تلقائيًا.</span></a></li>
            <li><a className="fam-opt" href="/tree"><b>ابدأ بنفسك</b><span>أضف نفسك وأباك وجدك، ثم أكملها مع أقاربك.</span></a></li>
          </ul>
          {draftId && <a className="btn quiet" href={`/import/${draftId}`}>لديك مسودة استيراد محفوظة</a>}
        </section>
      )}
    </Shell>
  );
}

