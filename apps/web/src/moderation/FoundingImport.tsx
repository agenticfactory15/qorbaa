import { useEffect, useState, type FormEvent } from 'react';
import { importFileProblem } from '../imports/importFile';
import { toArabicDigits } from '@qurba/calendar';
import { suggestFamilySlug, validFamilySlug } from '@qurba/arabic';
import { ApiError } from '../auth/api';
import { TribePicker } from '../join/TribePicker';
import { checkNewFamilyInvite, joinErrorText } from '../join/api';
import { importErrorText } from '../imports/api';
import { FamilyChoices, FindInFile, InFileSame, NamesList } from '../imports/ImportScreen';
import { FamilyPrivacyFields, platformPrivacyDefaults } from './FamilyPrivacy';
import {
  discardFounding, planFounding, runFounding, searchFoundingPeople, stageFounding,
  type FamilyPrivacyDefaults, type FoundingChoices, type FoundingPlan, type FoundingPreview, type FoundingStage,
} from './api';

// D-159 with the owner's note of 2026-11-24: the platform admin's import offers what a member's import offers. The file
// is read and kept (nothing written); he sees what will happen (the main tree, other trees, left out), answers «هو نفسه»
// for people listed twice, leaves people out, says who belongs to the family, and searches the file; then the trial
// (written, reconciled 100 %, rolled back) and the commit.

const num = (n: number) => toArabicDigits(n);

export function FoundingImport({ onImported }: { onImported: () => void }) {
  const [family, setFamily] = useState('');
  const [customSlug, setCustomSlug] = useState<string>();
  const [slugCheck, setSlugCheck] = useState<{ slug: string; available: boolean }>();
  const [tribe, setTribe] = useState('');
  const [noTribe, setNoTribe] = useState(false);
  const [privacy, setPrivacy] = useState<FamilyPrivacyDefaults>();
  const [file, setFile] = useState<File>();
  const [stage, setStage] = useState<FoundingStage>();
  const [plan, setPlan] = useState<FoundingPlan>();
  const [choices, setChoices] = useState<FoundingChoices>({ skip: [], sameInFile: [], families: {}, spousesOwn: true });
  const [review, setReview] = useState(false);
  const [report, setReport] = useState<FoundingPreview>();
  const [encodingConfirmed, setEncodingConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const canCommit = report?.state === 'trial' && report.reconciliation?.ok === true;
  const inviteSlug = (customSlug ?? (family.trim() ? suggestFamilySlug(family) : '')).trim();
  const slugTaken = slugCheck?.slug === inviteSlug && !slugCheck.available;
  const detailsOk = !!family.trim() && validFamilySlug(inviteSlug) && !slugTaken && (noTribe || !!tribe.trim());

  // What the import will do, again after each answer (nothing is written).
  const choiceKey = JSON.stringify([choices, family]);
  useEffect(() => {
    if (!stage) { setPlan(undefined); return; }
    let live = true;
    const t = setTimeout(() => { planFounding(stage.id, { ...choices, family }).then(v => { if (live) setPlan(v); }, () => { if (live) setPlan(undefined); }); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [stage?.id, choiceKey]);

  const messageOf = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : '';
    const messages: Record<string, string> = {
      family_exists: 'هذه العائلة موجودة بالاسم والقبيلة نفسيهما.',
      family_slug_invalid: joinErrorText('family_slug_invalid'),
      family_slug_taken: joinErrorText('family_slug_taken'),
      step_up_required: 'انتهت مدة تأكيد دخول المشرف. افتح لوحة المشرف مجددًا ثم أعد المحاولة.',
      too_many: 'بلغت حد محاولات الاستيراد لهذه الساعة. حاول لاحقًا.',
      not_in_preview: 'انتهت معاينة هذا الملف. ارفعه من جديد.',
    };
    return messages[code] ?? importErrorText(code, e instanceof ApiError ? e.detail : undefined);
  };

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }

  function change(next: Partial<FoundingChoices>) { setChoices(c => ({ ...c, ...next })); setReport(undefined); }

  function resetAll() {
    setReport(undefined); setStage(undefined); setPlan(undefined); setReview(false);
    setChoices({ skip: [], sameInFile: [], families: {}, spousesOwn: true }); setError('');
  }

  async function checkSlug() {
    await run(async () => setSlugCheck({ slug: inviteSlug, available: (await checkNewFamilyInvite(inviteSlug)).available }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file || !detailsOk) return;
    if (!stage) { await run(async () => setStage(await stageFounding(file))); return; }
    const body = { ...choices, family, tribe: noTribe ? '' : tribe, noTribe, encodingConfirmed, privacy, inviteSlug };
    await run(async () => {
      const next = await runFounding(stage.id, canCommit ? 'commit' : 'trial', body);
      setReport(next);
      if (next.state === 'committed') onImported();
    });
  }

  if (report?.invitation) {
    const { link, expiresInDays } = report.invitation;
    return <div className="card flow">
      <h2 className="subtitle">تم استيراد عائلة {family}</h2>
      <p className="hint">{expiresInDays ? 'رابط دعوة العائلة صالح لمدة ' + toArabicDigits(expiresInDays) + ' يومًا.' : 'رابط دعوة العائلة دائم.'}</p>
      <label className="field"><span>رابط دعوة العائلة</span><input dir="ltr" value={link} readOnly /></label>
      <button type="button" className="btn primary" onClick={() => void navigator.clipboard.writeText(link)
        .then(() => setCopied(true), () => setError('تعذّر النسخ. يمكنك تحديد الرابط ونسخه من الحقل.'))}>انسخ الرابط</button>
      {copied && <p role="status">نُسخ الرابط.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button type="button" className="btn quiet" onClick={() => {
        resetAll();
        setFamily(''); setCustomSlug(undefined); setSlugCheck(undefined); setTribe(''); setPrivacy(undefined); setNoTribe(false); setFile(undefined); setEncodingConfirmed(false); setCopied(false);
      }}>استورد عائلة أخرى</button>
    </div>;
  }

  const leftOut = new Set(choices.skip);
  return <form className="card flow" onSubmit={submit} aria-busy={busy}>
    <h2 className="subtitle">استورد عائلة جديدة</h2>
    <p className="hint">احصل على موافقة صاحب الشجرة خارج قُربى قبل رفع ملفه.</p>
    <label className="field"><span>اسم العائلة</span>
      <input required value={family} maxLength={40} disabled={busy} onChange={e => { setFamily(e.target.value); setReport(undefined); }} />
    </label>
    <label className="field"><span>اسم رابط العائلة</span>
      <input dir="ltr" value={customSlug ?? inviteSlug} maxLength={32} autoComplete="off" spellCheck={false} disabled={busy} onChange={e => { setCustomSlug(e.target.value); setError(''); }} />
    </label>
    <p className="hint">اختر اسمًا من ٣ إلى ٣٢ حرفًا إنجليزيًا أو رقمًا.</p>
    <button type="button" className="btn quiet" disabled={busy || !validFamilySlug(inviteSlug)} onClick={() => void checkSlug()}>تحقق من توفر الاسم</button>
    {slugCheck?.slug === inviteSlug && <p role="status" className={slugCheck.available ? 'note' : 'alert'}>{slugCheck.available ? 'اسم الرابط متاح.' : 'اسم الرابط مستخدم. اختر اسمًا آخر.'}</p>}
    <label className="choice-item"><input type="checkbox" checked={noTribe} disabled={busy} onChange={e => { setNoTribe(e.target.checked); setReport(undefined); }} />لم تُحدَّد قبيلة العائلة</label>
    {!noTribe && <TribePicker value={tribe} disabled={busy} onChange={name => { setTribe(name); setReport(undefined); }} />}
    <label className="choice-item"><input type="checkbox" disabled={busy} checked={!!privacy} onChange={e => {
      setPrivacy(e.target.checked ? platformPrivacyDefaults() : undefined); setReport(undefined);
    }} />خصّص افتراضيات الخصوصية للعائلة</label>
    {privacy && <FamilyPrivacyFields value={privacy} disabled={busy} onChange={value => { setPrivacy(value); setReport(undefined); }} />}
    <label className="field"><span>ملف العائلة (Excel أو GEDCOM)</span>
      <input type="file" disabled={busy} onChange={e => {
        if (stage) void discardFounding(stage.id).catch(() => undefined);
        const chosen = e.target.files?.[0];
        // No `accept`: phones grey out «.ged». The choice is checked here instead.
        const problem = chosen ? importFileProblem(chosen) : null;
        setFile(problem ? undefined : chosen); setEncodingConfirmed(false); resetAll();
        if (problem) { setError(problem); e.target.value = ''; }
      }} />
    </label>
    <a className="btn quiet small" href="/api/imports/template.xlsx" download>نزّل قالب Excel</a>

    {stage && <>
      <p>الأفراد {num(stage.counts.individuals)} · صلات الوالدين {num(stage.counts.parentLinks)} · الزيجات {num(stage.counts.spouseLinks)}</p>
      {stage.issues.length > 0 && <details className="card"><summary>ملاحظات على الملف ({num(stage.issues.length)})</summary>
        <ul className="issue-list">{stage.issues.map(issue => <li key={issue.code}>{issue.text} ({num(issue.count)})</li>)}</ul></details>}
      {stage.needsConfirmation && <>
        <p>{stage.sample.join(' · ')}</p>
        <label className="choice-item"><input type="checkbox" checked={encodingConfirmed} disabled={busy} onChange={e => { setEncodingConfirmed(e.target.checked); setReport(undefined); }} />العينة العربية مقروءة</label>
      </>}
      <InFileSame pairs={stage.inFileDuplicates} same={choices.sameInFile} setSame={sameInFile => change({ sameInFile })} />
    </>}

    {stage && plan && <section className="flow" aria-label="ما سيحدث عند الاستيراد">
      <h3 className="subtitle">ما سيحدث عند الاستيراد</h3>
      <div className="card count-grid">
        <p><b>{num(plan.newPeople.length)}</b> في الشجرة الرئيسية</p>
        {plan.unconnected.length > 0 && <p><b>{num(plan.unconnected.length)}</b> في أشجار غير متصلة بها</p>}
        {plan.sameInFile.length > 0 && <p><b>{num(plan.sameInFile.length)}</b> دُمجوا بـ«هو نفسه»</p>}
      </div>
      <label className="choice-item"><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)} /><span>أراجعهم اسمًا اسمًا (لترك من لا يُضاف)</span></label>
      {review && <ul className="imp-pick">{[...plan.newPeople, ...plan.unconnected, ...plan.left.map(x => ({ ...x, family: null, marriedIn: false }))].slice(0, 800).map(x => (
        <li key={x.xref}><label className="choice-item"><input type="checkbox" checked={!leftOut.has(x.xref)}
          onChange={e => change({ skip: e.target.checked ? choices.skip.filter(y => y !== x.xref) : [...choices.skip, x.xref] })} /><span>{x.nasab}</span></label></li>
      ))}</ul>}
      <FamilyChoices people={[...plan.newPeople, ...plan.unconnected]} family={plan.family || null} choices={choices.families}
        setChoices={families => change({ families })} spousesOwn={choices.spousesOwn} setSpousesOwn={spousesOwn => change({ spousesOwn })} />
      <NamesList n={plan.unconnected.length} label="في أشجار غير متصلة بالشجرة الرئيسية" people={plan.unconnected}
        hint="تُضاف إلى العائلة منفصلة عن شجرتها الرئيسية. اتركهم إن لم يكونوا منها." />
      <NamesList n={plan.left.length} label="اخترت ألا يُضافوا" people={plan.left} />
      <NamesList n={plan.skipped.length} label="لن يُستوردوا (بلا اسم أو بلا جنس)" people={plan.skipped} />
      <FindInFile id={stage.id} search={searchFoundingPeople} />
    </section>}

    {report && <>
      {report.reconciliation && <p>الأفراد القابلون للاستيراد {num(report.reconciliation.written.persons)} · الأشجار {num(report.reconciliation.trees)} · المتجاوزون {num(report.reconciliation.expected.skipped)}</p>}
      {report.refused && <p className="alert" role="alert">
        {report.refused === 'empty_import' ? 'لا يتضمن الملف أفرادًا قابلين للاستيراد.' : importErrorText(report.refused)}
      </p>}
    </>}
    {error && <p className="alert" role="alert">{error}</p>}
    <button type="submit" className="btn primary" disabled={busy || !file || !detailsOk || stage?.blocking || (!!stage?.needsConfirmation && !encodingConfirmed)}>
      {busy ? 'جارٍ فحص الملف…' : !stage ? 'اقرأ الملف' : canCommit ? 'اعتمد الاستيراد وأنشئ رابط الدعوة' : 'عاين الاستيراد'}
    </button>
    {stage && <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(async () => { await discardFounding(stage.id); resetAll(); })}>ألغِ ولا تستورد</button>}
  </form>;
}
