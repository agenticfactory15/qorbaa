import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { FamilyInviteOption } from '../tree/FamilyInviteOption';
import { ApiError } from '../auth/api';
import { isStoreBuild } from '../platform/buildTarget';
import { Capacitor } from '@capacitor/core';
import { importFileProblem } from './importFile';
import { searchTree, type SearchHit } from '../tree/api';
import { pendingClaims, voteClaim, type ClaimAsk } from '../join/api';
import {
  type TableProblem,
  answerPending, commitImport, confirmEncoding, discardImport, getImport, getPending, importErrorText, listImports, planImport, rollbackImport, searchFilePeople, uploadGedcom, type FilePerson,
  type Pending, type Plan, type Preview, type FamilyChoice,
} from './api';

// GEDCOM import journey (UX-SPEC §8.4, FR-093, GEDCOM-IMPORT.md §3). Nothing is added before the member confirms;
// «هو نفسه» and the anchor wait for a relative's confirmation (FR-026). No «ادمج الكل».

const num = (n: number) => toArabicDigits(n);
const formatDay = (iso: string) => new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
const problemsOf = (e: unknown): TableProblem[] => (e instanceof ApiError ? ((e as ApiError & { body?: { problems?: TableProblem[] } }).body?.problems ?? []) : []);

/** #82: what is wrong in the table, row by row, folded under the summary line. */
function TableProblems({ list }: { list: TableProblem[] }) {
  return (
    <details className="card flow imp-problems" open={list.length <= 3}>
      <summary className="subtitle">تفاصيل الأخطاء ({num(list.length)})</summary>
      <ul className="imp-problem-list">
        {list.map((x, i) => <li key={i}><b>السطر {num(x.row)}{x.column ? ` · ${x.column}` : ''}</b> {x.message}</li>)}
      </ul>
    </details>
  );
}
const errOf = (e: unknown) => (e instanceof ApiError ? importErrorText(e.code, (e as ApiError & { body?: { message?: string; count?: number } }).body) : importErrorText('unknown'));
const NOT_IMPORTED_LABEL: Record<string, string> = { PHON: 'أرقام هواتف', EMAIL: 'بريد إلكتروني', ADDR: 'عناوين', NOTE: 'ملاحظات', OBJE: 'صور وملفات', RESI: 'أماكن سكن', OCCU: 'مهن', RELI: 'ديانة', WWW: 'مواقع', FAX: 'فاكس', SUBM: 'بيانات المُرسِل', _custom: 'حقول خاصة ببرنامج الشجرة' };

function Title({ children }: { children: ReactNode }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, [children]);
  return <h1 ref={h} tabIndex={-1} className="title">{children}</h1>;
}

const STATUS_LABEL: Record<NonNullable<FilePerson['status']>, string> = {
  added: 'أُضيف إلى الشجرة',
  linked: 'كان في الشجرة من قبل، فرُبط به ولم يُكرَّر',
  pending: 'ينتظر تأكيد الربط بالشجرة',
  apart: 'أُضيف منفصلًا: لا يتصل بك في الملف، فلا يظهر في الشجرة',
  excluded: 'لم يُستورد: لا يرتبط بالعائلة في الملف',
  skipped: 'لم يُستورد: جنسه غير محدد في الملف',
};

/** A count with the names behind it, folded (D-106). */
export function NamesList({ n, label, people, hint }: { n: number; label: string; people: { xref: string; nasab: string }[]; hint?: string }) {
  if (n === 0) return null;
  return (
    <details className="card">
      <summary><span><b>{num(n)}</b> {label}</span></summary>
      {hint && <p className="hint">{hint}</p>}
      <ul className="issue-list">{people.slice(0, 300).map(x => <li key={x.xref}>{x.nasab}</li>)}</ul>
      {people.length > 300 && <p className="hint">وغيرهم {num(people.length - 300)}.</p>}
    </details>
  );
}

/** D-149: one new person of the file: add him or not, and correct his name or birth year before he is added. */
function NewPerson({ x, on, edit, setOn, setEdit }: { x: { xref: string; nasab: string }; on: boolean; edit?: { given?: string; birthYear?: number | null }; setOn: (v: boolean) => void; setEdit: (e: { given?: string; birthYear?: number | null }) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="flow">
      <div className="imp-row">
        <label className="choice-item"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} /><span>{edit?.given ? <><b>{edit.given}</b> <s className="hint">{x.nasab.split(' ')[0]}</s> {x.nasab.split(' ').slice(1).join(' ')}</> : x.nasab}{edit?.birthYear ? <small className="hint"> · {num(edit.birthYear)}</small> : null}</span></label>
        {on && <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'تم' : 'عدّل'}</button>}
      </div>
      {open && on && (
        <div className="imp-edit">
          <label className="field"><span>الاسم</span><input value={edit?.given ?? x.nasab.split(' ')[0]} onChange={e => setEdit({ ...edit, given: e.target.value })} /></label>
          <label className="field"><span>سنة الميلاد (اختياري)</span><input inputMode="numeric" value={edit?.birthYear ?? ''} onChange={e => { const v = e.target.value.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, ''); setEdit({ ...edit, birthYear: v ? Number(v) : null }); }} /></label>
        </div>
      )}
    </li>
  );
}

/** «هل فلان في الملف؟ وأين ذهب؟» (owner's report, D-106): his names in order, searched in the whole file. */
export function FindInFile({ id, search = searchFilePeople }: { id: string; search?: (id: string, q: string) => Promise<FilePerson[]> }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<FilePerson[] | 'error' | null>(null);
  useEffect(() => {
    if (!q.trim()) { setList(null); return; }
    const t = setTimeout(() => { search(id, q.trim()).then(setList, () => setList('error')); }, 250);
    return () => clearTimeout(t);
  }, [id, q, search]);
  return (
    <div className="card flow">
      <label className="field"><span>ابحث عن شخص في الملف</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="اسمه ثم اسم أبيه ثم جده" /></label>
      {list === 'error' && <p className="alert" role="alert">تعذّر البحث الآن. أعد المحاولة.</p>}
      {list && list !== 'error' && list.length === 0 && <p className="hint" role="status">لا أحد في الملف بهذه الأسماء بهذا الترتيب. قد يكون غير موجود في الملف، أو مكتوبًا بطريقة أخرى.</p>}
      {list && list !== 'error' && list.length > 0 && (
        <ul className="issue-list">
          {list.map(x => <li key={x.xref}><b>{x.nasab}</b>{x.status ? <><br /><span className="hint">{STATUS_LABEL[x.status]}</span></> : null}</li>)}
        </ul>
      )}
    </div>
  );
}

/**
 * Owner's note of 2026-11-24: who joins which family. Those who married into the family keep their own family by default
 * (linked later from their editor); he may say otherwise for anyone. Shared with the platform admin's import.
 */
export function FamilyChoices({ people, family, choices, setChoices, spousesOwn, setSpousesOwn }: {
  people: { xref: string; nasab: string; family?: string | null; marriedIn?: boolean }[]; family: string | null;
  choices: Record<string, FamilyChoice>; setChoices: (c: Record<string, FamilyChoice>) => void; spousesOwn: boolean; setSpousesOwn: (v: boolean) => void;
}) {
  if (!family) return null;
  const list = people.filter(x => x.marriedIn || x.family !== family || choices[x.xref]);
  return (
    <fieldset className="card choice flow">
      <legend>عائلة كل شخص</legend>
      <label className="choice-item"><input type="checkbox" checked={spousesOwn} onChange={e => setSpousesOwn(e.target.checked)} />
        <span>الأزواج والزوجات من خارج العائلة يبقون في عائلاتهم <small className="hint">(تُربط عائلة كل منهم بعدُ من صفحته)</small></span></label>
      {list.length === 0 ? <p className="hint">كلهم من عائلة {family}.</p> : (
        <ul className="imp-pick">{list.slice(0, 500).map(x => (
          <li key={x.xref}><label className="choice-item"><input type="checkbox" checked={x.family === family}
            onChange={e => setChoices({ ...choices, [x.xref]: e.target.checked ? 'family' : 'none' })} />
            <span>{x.nasab}<small className="hint" style={{ display: 'block' }}>{x.family === family ? `من عائلة ${family}` : x.family ? `عائلة ${x.family}` : 'بلا عائلة الآن'}{x.marriedIn ? ' · تزوّج من العائلة' : ''}</small></span></label></li>
        ))}</ul>
      )}
    </fieldset>
  );
}

/** «هو نفسه» for two people the file lists twice with the same full lineage (D-097); never automatic (D-042). */
export function InFileSame({ pairs, same, setSame }: { pairs: { a: { xref: string; name: string }; b: { xref: string; name: string } }[]; same: { a: string; b: string }[]; setSame: (v: { a: string; b: string }[]) => void }) {
  if (!pairs.length) return null;
  const on = (a: string, b: string) => same.some(x => x.a === a && x.b === b);
  return (
    <div className="card flow">
      <p className="subtitle">أسماء متشابهة داخل الملف</p>
      <p className="hint">لهما النسب نفسه. «هو نفسه» يجعلهما شخصًا واحدًا قبل الاستيراد، وتنتقل روابط الثاني إلى الأول.</p>
      {pairs.slice(0, 50).map(d => (
        <fieldset key={`${d.a.xref}${d.b.xref}`} className="choice">
          <legend>{d.a.name} ({d.a.xref}) و{d.b.name} ({d.b.xref})</legend>
          <label className="choice-item"><input type="radio" name={`s${d.a.xref}${d.b.xref}`} checked={on(d.a.xref, d.b.xref)} onChange={() => setSame([...same, { a: d.a.xref, b: d.b.xref }])} /><span>هو نفسه</span></label>
          <label className="choice-item"><input type="radio" name={`s${d.a.xref}${d.b.xref}`} checked={!on(d.a.xref, d.b.xref)} onChange={() => setSame(same.filter(x => !(x.a === d.a.xref && x.b === d.b.xref)))} /><span>شخصان مختلفان</span></label>
        </fieldset>
      ))}
    </div>
  );
}

/** His names in order (D-094): name, father, grandfather, then the 4th, 5th… when the file has several with the same names. */
const PART_LABEL = ['اسمك', 'اسم أبيك', 'اسم جدك', 'الاسم الرابع (والد جدك)', 'الاسم الخامس (جد جدك)', 'الاسم السادس', 'الاسم السابع', 'الاسم الثامن', 'الاسم التاسع', 'الاسم العاشر', 'الاسم الحادي عشر'];
const STATE_LABEL: Record<string, string> = { preview: 'بانتظار موافقتك', committed: 'مستورد', rolled_back: 'تراجعت عنه', failed: 'لم يكتمل' };

export function ImportScreen({ id: startId }: { id?: string }) {
  const [p, setP] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const androidTemplate = isStoreBuild && Capacitor.getPlatform() === 'android';
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  const [problems, setProblems] = useState<TableProblem[]>([]);
  async function saveTemplate() {
    setTemplateSaving(true);
    setTemplateMessage(null);
    try {
      const { previewApi } = await import('../platform/previewApi');
      const { status } = await previewApi.saveImportTemplate();
      if (status === 'saved') setTemplateMessage('تم حفظ قالب Excel.');
      else if (status === 'cancelled') setTemplateMessage('أُلغيت عملية الحفظ.');
      else if (status === 'sign_in' || status === 'session_changed') setTemplateMessage('سجّل الدخول مرة أخرى ثم حاول تنزيل القالب.');
      else if (status === 'busy') setTemplateMessage('انتظر حتى تنتهي العملية الحالية ثم أعد المحاولة.');
      else setTemplateMessage('تعذّر تنزيل القالب. تحقق من الاتصال ثم أعد المحاولة.');
    } catch {
      setTemplateMessage('تعذّر تنزيل القالب. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      setTemplateSaving(false);
    }
  }
  const [anchorXref, setAnchorXref] = useState('');
  const [parts, setParts] = useState<string[]>(['', '', '']);
  const [found, setFound] = useState<{ q: string; list: FilePerson[] }>({ q: '', list: [] });
  const filePeople = found.list;
  const [anchorPick, setAnchorPick] = useState<FilePerson | null>(null);
  const [past, setPast] = useState<Awaited<ReturnType<typeof listImports>>>([]);
  useEffect(() => { if (!startId) listImports().then(setPast, () => setPast([])); }, [startId]);
  const [target, setTarget] = useState<'me' | SearchHit>('me');
  const [targetQ, setTargetQ] = useState('');
  const [targetHits, setTargetHits] = useState<SearchHit[]>([]);
  const [same, setSame] = useState<Record<string, string>>({});
  // Owner, 2026-11-17: «لا تضفه» leaves a person of the file out of the import.
  const [skip, setSkip] = useState<string[]>([]);
  /** #154 §3: unsettled records he chose to add as new (the others are deferred by default). */
  const [keptNew, setKeptNew] = useState<string[]>([]);
  const [askRollback, setAskRollback] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  // D-149: the root pairing (null: as the server suggests), found people (keep or complete), new people (all, none, or
  // one by one with corrections). The new people's choice is applied at the commit, so the plan keeps listing them.
  const [rootPick, setRootPick] = useState('');
  const [fillMode, setFillMode] = useState<'none' | 'all' | 'pick'>('none');
  const [fillPick, setFillPick] = useState<string[]>([]);
  const [newMode, setNewMode] = useState<'all' | 'none' | 'pick'>('all');
  const [leaveOut, setLeaveOut] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, { given?: string; birthYear?: number | null }>>({});
  // Owner's note of 2026-11-24: each person's family, and «هو نفسه» inside the file.
  const [families, setFamilies] = useState<Record<string, FamilyChoice>>({});
  const [spousesOwn, setSpousesOwn] = useState(true);
  const [sameInFile, setSameInFile] = useState<{ a: string; b: string }[]>([]);

  useEffect(() => { if (startId) getImport(startId).then(setP, e => setError(errOf(e))); }, [startId]);
  useEffect(() => { fetch('/api/tree/focus/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(v => setMe(v?.me ?? null), () => setMe(null)); }, []);
  // The whole file is searched on the server, with each person's lineage (owner's report: two people with the same
  // three-part name could not be told apart).
  const pid = p?.state === 'preview' ? p.id : null;
  const typed = parts.slice(0, (parts.findIndex(x => !x.trim()) + 1 || parts.length + 1) - 1).map(x => x.trim());
  useEffect(() => {
    if (!pid) return;
    const t = setTimeout(() => { const q = typed.join(' '); searchFilePeople(pid, q).then(list => setFound({ q, list }), () => setFound({ q, list: [] })); }, 200);
    return () => clearTimeout(t);
  }, [pid, typed.join(' ')]);
  // D-094: while every name typed is shared by more than one person, ask for the next one (the 4th, the 5th…).
  // Only results for exactly these names count (not the previous search still on screen).
  const ambiguous = typed.length === parts.length && typed.length >= 3 && found.q === typed.join(' ') && filePeople.length > 1;
  useEffect(() => { if (ambiguous && parts.length < 11) setParts(ps => [...ps, '']); }, [ambiguous]);
  useEffect(() => {
    if (!targetQ.trim()) { setTargetHits([]); return; }
    const t = setTimeout(() => { searchTree(targetQ).then(setTargetHits, () => setTargetHits([])); }, 200);
    return () => clearTimeout(t);
  }, [targetQ]);

  // D-106: once the anchor and its match are chosen, the server says what the import will do.
  const planTarget = target === 'me' ? me : target.id;
  const sameKey = JSON.stringify([same, skip, rootPick, families, spousesOwn, sameInFile]);
  const familyExtras = { families, spousesOwn, sameInFile };
  useEffect(() => {
    if (!pid || !anchorXref || !planTarget) { setPlan(null); return; }
    let live = true;
    const t = setTimeout(() => {
      planImport(pid, anchorXref, planTarget, Object.entries(same).map(([xref, personId]) => ({ xref, personId })), skip, { ...(rootPick ? { rootPersonId: rootPick } : {}), ...familyExtras }).then(v => { if (live) setPlan(v); }, () => { if (live) setPlan(null); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [pid, anchorXref, planTarget, sameKey]);
  // #154 §3: a record the walk could not settle is deferred («أجّل هذا السجل») until he decides otherwise.
  useEffect(() => {
    if (!plan) return;
    const fresh = [...new Set(plan.ask.map(a => a.xref))].filter(x => !same[x] && !keptNew.includes(x) && !skip.includes(x));
    if (fresh.length) setSkip(k => [...k, ...fresh]);
  }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run<T>(fn: () => Promise<T>, then: (v: T) => void) {
    if (busy) return;
    setBusy(true); setError(null);
    setProblems([]);
    try { then(await fn()); } catch (e) { setError(errOf(e)); setProblems(problemsOf(e)); if (e instanceof ApiError && e.code === 'confirm_needed') setAskRollback(errOf(e)); } finally { setBusy(false); }
  }

  // Step 1: choose the file.
  if (!p) {
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Title>استورد شجرتك من ملف</Title>
          <p className="lead">ملف ‎.ged‎ من برنامج شجرة العائلة، أو جدول Excel على قالب قُربى.</p>
          <div className="card flow">
            <p className="subtitle">ما يُستورد</p>
            <p className="hint">الأسماء، والآباء والأمهات، والزواج والطلاق، وتواريخ الميلاد والوفاة.</p>
            <p className="subtitle">ما لا يُستورد أبدًا</p>
            <p className="hint">الهواتف والعناوين والبريد والملاحظات والصور. الأحياء المستوردون يظهرون باسمهم ونسبهم فقط.</p>
          </div>
          <p className="note">نقرأ الملف ونفحصه، ولن يُضاف شيء إلى الشجرة قبل موافقتك.</p>
          <label className="btn primary file-btn">
            {busy ? 'جارٍ القراءة والفحص…' : 'اختر الملف'}
            <input type="file" disabled={busy} onChange={e => {
              const f = e.target.files?.[0];
              // No `accept`: phones grey out «.ged» (no known MIME type), so the file is checked after it is chosen.
              const problem = f ? importFileProblem(f) : null;
              if (f && problem) { setError(problem); setProblems([]); } else if (f) void run(() => uploadGedcom(f, f.name), v => setP(v));
              e.target.value = '';
            }} />
          </label>
          {/* #82: the table way, folded: most families come with a .ged file. */}
          <details className="card flow imp-table">
            <summary className="subtitle">ليست عندك إلا قائمة في Excel؟</summary>
            <p className="hint">نزّل القالب، واكتب سطرًا لكل شخص مع معرّف لا يتكرر، ثم اكتب معرّف أبيه وأمه وزوجه. احفظه وارفعه بزر «اختر الملف» أعلاه.</p>
            {androidTemplate
              ? <button type="button" className="btn quiet small" disabled={templateSaving} onClick={() => void saveTemplate()}>
                  {templateSaving ? 'جارٍ تنزيل القالب…' : 'نزّل قالب Excel'}
                </button>
              : <a className="btn quiet small" href="/api/imports/template.xlsx" download>نزّل قالب Excel</a>}
            {androidTemplate && templateMessage && <p className="note" role="status">{templateMessage}</p>}
            <p className="hint">في القالب ورقة «طريقة التعبئة» وأمثلة مصطنعة تحذفها. يُقبل أيضًا ملف ‎.csv‎ محفوظ من Excel.</p>
          </details>
          {error && <p className="alert" role="alert">{error}</p>}
          {problems.length > 0 && <TableProblems list={problems} />}
          {past.length > 0 && (
            <div className="card flow">
              <p className="subtitle">استيراداتك السابقة</p>
              <p className="hint">افتح استيرادًا لترى ما أُضيف به، أو لتتراجع عنه كله إن ربطك بالشخص الخطأ.</p>
              <ul className="kids">
                {past.map(x => (
                  <li key={x.id}><a href={`/import/${x.id}`}><span className="nm">{x.fileName ?? 'ملف GEDCOM'}<small>{STATE_LABEL[x.state] ?? x.state} · {num(x.individuals)} شخصًا</small></span></a></li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </Shell>
    );
  }

  // Step 2b: Windows-1256 files need the uploader to confirm the names read correctly.
  if (p.state === 'preview' && p.needsConfirmation && !p.encodingConfirmed) {
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Title>هل تقرأ هذه الأسماء صحيحة؟</Title>
          <ul className="benefits">{p.sample.map((s, i) => <li key={i}><span className="dot-mk" aria-hidden="true" />{s}</li>)}</ul>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => confirmEncoding(p.id, true), setP)}>نعم، الأسماء صحيحة</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => confirmEncoding(p.id, false).catch(() => null), () => { setP(null); setError('لم نستورد الملف. احفظه من برنامج الشجرة بترميز UTF-8 ثم أعد رفعه.'); })}>لا، الأسماء غير مفهومة</button>
          {error && <p className="alert" role="alert">{error}</p>}
        </section>
      </Shell>
    );
  }

  // A cancelled import (opened again with «رجوع», for example) no longer has its file: say so, never show it as a preview.
  if (p.state === 'discarded' || (p.state === 'preview' && p.staged === false)) {
    return (
      <Shell>
        <section className="flow">
          <Title>أُلغي هذا الاستيراد</Title>
          <p className="lead">لم يُستورد منه شيء، ولم يعد الملف محفوظًا عندنا. ارفع الملف من جديد لتبدأ.</p>
          <a className="btn primary" href="/import">ارفع الملف من جديد</a>
        </section>
      </Shell>
    );
  }

  const c = p.counts;
  const countsCard = (
    <div className="card count-grid" aria-label="ما في الملف">
      {([[c.individuals, 'شخصًا'], [c.families, 'أسرة'], [c.generations, 'أجيال'], [c.men, 'رجلًا'], [c.women, 'امرأة'], [c.deceased, 'متوفى'], [c.parentLinks, 'رابط أبوة وأمومة'], [c.maternalLinks, 'منها من جهة الأم'], [c.spouseLinks, 'زواجًا']] as [number, string][])
        .map(([n, l]) => <p key={l}><b>{num(n)}</b> {l}</p>)}
    </div>
  );

  // Step 6: result, with undo.
  if (p.state === 'committed' || p.state === 'rolled_back') {
    const r = p.result!;
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Title>{p.state === 'committed' ? ((r.matched ?? 0) > 0 ? 'مبارك! حدّثت شجرة العائلة' : 'مبارك! أنشأت شجرة العائلة') : 'تراجعت عن الاستيراد'}</Title>
          {p.state === 'committed' ? (
            <>
              <div className="card count-grid">
                {/* Owner's review: an import updates what exists; people already in the tree are linked, not added. */}
                <p><b>{num(r.persons - (r.matched ?? 0) - 1)}</b> شخصًا جديدًا</p>
                <p><b>{num((r.matched ?? 0) + 1)}</b> {r.pendingLinks ? 'موجودون في الشجرة، يُربطون بها بعد التأكيد' : 'موجودون في الشجرة ورُبطوا بها'}</p>
                {p.counts.generations > 0 && <p><b>{num(p.counts.generations)}</b> {p.counts.generations === 1 ? 'جيل' : 'أجيال'}</p>}
                <p><b>{num(r.relations)}</b> رابطًا</p>
                {r.pendingLinks > 0 && <p><b>{num(r.pendingLinks)}</b> ربطًا بانتظار تأكيد</p>}
                {r.skipped > 0 && <p><b>{num(r.skipped)}</b> تُركوا لنقص الاسم أو الجنس</p>}
              </div>
              {/* Owner, 2026-12-01: his choice of «من أنت» confirmed his own links; only links others must confirm wait. */}
              {r.pendingLinks > 0 && <>
                <p className="note">بعض الروابط تخص أقارب مسجّلين، فتبقى حتى يؤكدوها.</p>
                <a className="btn quiet" href="/confirmations">التأكيدات المنتظرة</a>
              </>}
              <h2 className="subtitle">ادعُ أقاربك إليها بهذا الرابط</h2>
              <FamilyInviteOption autoOpen />
              <a className="btn primary" href="/tree">اذهب إلى الشجرة</a>
              {askRollback ? (
                <>
                  <p className="alert" role="alert">{askRollback}</p>
                  {/* D-152: always possible after this confirmation. */}
                  <button type="button" className="btn danger" disabled={busy} onClick={() => void run(() => rollbackImport(p.id, true), v => { setAskRollback(null); setP(v); })}>تراجع رغم ذلك</button>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => setAskRollback(null)}>رجوع</button>
                </>
              ) : (
                <>
                  <p className="hint">التراجع يحذف كل من أُضيف بهذا الملف وروابطه، ويلغي الربط بالشجرة. يبقى من انضم منهم إلى قُربى وآباؤه.</p>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => rollbackImport(p.id, false), setP)}>تراجع عن هذا الاستيراد</button>
                </>
              )}
            </>
          ) : <p className="lead">عادت الشجرة كما كانت قبل الاستيراد.</p>}
          {p.state === 'committed' && <FindInFile id={p.id} />}
          {error && !askRollback && <p className="alert" role="alert">{error}</p>}
          {p.state !== 'committed' && <a className="btn quiet" href="/tree">الشجرة</a>}
        </section>
      </Shell>
    );
  }

  // Steps 3–5: preview, anchor, duplicates, confirm.
  const notImported = Object.entries(p.notImported);
  const targetId = target === 'me' ? me : target.id;
  // Owner's rule: once he is matched, his fathers upwards and his mother are matched with him; never asked separately.
  const ready = !!anchorXref && !!targetId && !p.blocking;
  // The walk settles most people (D-106): only what it could not settle is asked, plus the answers already given.
  // Owner's report: the long list came before he chose who he is. It now waits for the plan (D-106).
  const fillable = (plan?.matchedPeople ?? []).filter(m => m.fills.length > 0);
  const allNew = plan ? plan.newPeople.map(x => x.xref) : []; // D-152: those with no tie to the family are never added
  const newSkip = newMode === 'none' ? allNew : newMode === 'pick' ? leaveOut.filter(x => allNew.includes(x)) : [];
  const asked = plan ? [...plan.ask, ...p.candidates.filter(x => same[x.xref] === x.personId && !plan.ask.some(a => a.xref === x.xref && a.personId === x.personId))] : [];
  return (
    <Shell busy={busy}>
      <section className="flow">
        <Title>ما في الملف</Title>
        <p className="hint">{p.fileName} · GEDCOM {p.version}</p>
        {countsCard}
        {p.issues.length > 0 && (
          <details className="card" open={p.blocking}>
            <summary>ملاحظات على الملف ({num(p.issues.length)})</summary>
            <ul className="issue-list">{p.issues.slice(0, 100).map((i, k) => <li key={k}>{i.text}{i.name ? `: ${i.name}` : ''}{i.xref ? <span className="hint"> ({i.xref})</span> : null}</li>)}</ul>
          </details>
        )}
        {notImported.length > 0 && (
          <div className="card">
            <p className="subtitle">لن يُستورد</p>
            <p className="hint">{notImported.map(([k, n]) => `${NOT_IMPORTED_LABEL[k] ?? k} (${num(n)})`).join('، ')}</p>
          </div>
        )}
        <InFileSame pairs={p.inFileDuplicates} same={sameInFile} setSame={setSameInFile} />
      </section>

      <section className="flow" aria-labelledby="anchor-h">
        <h2 id="anchor-h" className="subtitle">من أنت في هذا الملف؟</h2>
        <p className="hint">اختر الشخص الذي يربط الملف بشجرتنا، غالبًا أنت أو أبوك.</p>
        {parts.map((v, i) => (
          <label key={i} className="field"><span>{PART_LABEL[i] ?? `الاسم ${num(i + 1)}`}</span><input value={v} onChange={e => setParts(parts.map((x, j) => (j === i ? e.target.value : x)))} /></label>
        ))}
        {parts.length > 3 && typed.length < parts.length && filePeople.length > 1 && (
          <p className="note" role="status">في الملف أكثر من شخص بهذه الأسماء. اكتب {PART_LABEL[parts.length - 1] ?? 'الاسم التالي'} ليتضح من أنت.</p>
        )}
        <fieldset className="choice">
          <legend className="sr">الشخص في الملف</legend>
          {filePeople.map(x => (
            <label key={x.xref} className="choice-item">
              <input type="radio" name="anchor" checked={anchorXref === x.xref} onChange={() => { setAnchorXref(x.xref); setAnchorPick(x); }} />
              <span>
                {x.nasab}{x.birthYear ? <span className="hint"> · {num(x.birthYear)}</span> : null}{x.deceased ? <span className="hint"> · متوفى</span> : null}
                {x.sameName > 0 && <span className="hint warn-text"> · في الملف {x.sameName === 1 ? 'شخص آخر' : `${num(x.sameName)} أشخاص آخرون`} بالاسم الثلاثي نفسه</span>}
              </span>
            </label>
          ))}
          {filePeople.length === 0 && typed.length > 0 && <p className="hint">لا أحد في الملف بهذه الأسماء.</p>}
        </fieldset>
        {anchorPick && (
          <p className={anchorPick.sameName > 0 ? 'alert' : 'note'} role="status">
            اخترت: <b>{anchorPick.nasab}</b>{anchorPick.birthYear ? ` (${num(anchorPick.birthYear)})` : ''}.
            {anchorPick.sameName > 0 ? ' انتبه: في الملف من يشاركه الاسم والأب والجد. تأكد من الجد الرابع وسنة الميلاد قبل المتابعة.' : ''}
            {' '}ويُربط معه أبوه وأجداده وأمه في الشجرة تلقائيًا ما دامت أسماؤهم متطابقة.
          </p>
        )}
        <fieldset className="choice">
          <legend>ومن يقابله في شجرتنا؟</legend>
          <label className="choice-item"><input type="radio" name="target" checked={target === 'me'} onChange={() => setTarget('me')} /><span>أنا</span></label>
          {target !== 'me' && <label className="choice-item"><input type="radio" name="target" checked readOnly /><span>{target.nasab} · {target.title}</span></label>}
        </fieldset>
        <label className="field"><span>أو ابحث عن قريب في الشجرة</span><input value={targetQ} onChange={e => setTargetQ(e.target.value)} /></label>
        {targetHits.length > 0 && (
          <ul className="kids">
            {targetHits.slice(0, 8).map(h => (
              <li key={h.id}><button type="button" onClick={() => { setTarget(h); setTargetQ(''); }}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>
            ))}
          </ul>
        )}
      </section>

      {plan && (
        <section className="flow" aria-labelledby="plan-h">
          <h2 id="plan-h" className="subtitle">ما سيحدث عند الاستيراد</h2>
          {plan.earlierPending && <p className="alert" role="alert">استيرادك السابق ما زال ينتظر تأكيد ربطه بالشجرة، فمن فيه لا يُعدّون في الشجرة بعد وسيُضافون مكررين. أكّده أولًا من <a href="/confirmations">التأكيدات المنتظرة</a> ثم عُد.</p>}
          {/* D-152: optional, for accuracy: who the file's root is in the tree; then only full lineages up to it match. */}
          {plan.root && (
            <label className="card field flow">
              <span>جذر الملف <b>{plan.root.fileNasab}</b> هو في الشجرة (اختياري):</span>
              <select value={rootPick} onChange={e => setRootPick(e.target.value)}>
                <option value="">لا أحدد</option>
                {plan.root.choices.map(x => <option key={x.personId} value={x.personId}>{x.name}{x.agree ? ' (الاسم نفسه)' : ''}</option>)}
              </select>
              <small className="hint">إن حدّدته لم يُطابَق أحد إلا إذا اتفق اسمه واسم آبائه كاملًا حتى الجذر، فتزيد الدقة.</small>
            </label>
          )}
          {/* #154 §3: the plan at a glance, as tiles; each section below has its own review. */}
          <ul className="stat-tiles" aria-label="خلاصة الملف">
            <li><span>جدد</span><b>{num(plan.newPeople.length)}</b></li>
            <li><span>في الشجرة</span><b>{num(plan.matched)}</b></li>
            {plan.unconnected.length > 0 && <li><span>بلا صلة بالعائلة</span><b>{num(plan.unconnected.length)}</b></li>}
            {asked.length > 0 && <li><span>ملتبسون</span><b>{num(new Set(asked.map(a => a.xref)).size)}</b></li>}
            {(plan.awaiting ?? 0) > 0 && <li><span>ينتظر تأكيدًا</span><b>{num(plan.awaiting!)}</b></li>}
            {plan.skipped.length > 0 && <li><span>لن يُستوردوا</span><b>{num(plan.skipped.length)}</b></li>}
          </ul>
          {(plan.auto ?? 0) > 0 && <p className="hint">منهم {num(plan.auto!)} رُبطوا دون سؤال: تطابق الاسم وثلاثة آباء على الأقل، ولا يقابلهم غيرهم.</p>}
          {(plan.left?.length ?? 0) > 0 && <NamesList n={plan.left!.length} label="مؤجّلون: لا يُضافون الآن" people={plan.left!} />}

          <fieldset className="card choice flow">
            <legend>الموجودون في الشجرة ({num(plan.matched)})</legend>
            <label className="choice-item"><input type="radio" name="fill" checked={fillMode === 'none'} onChange={() => setFillMode('none')} /><span>أبقِ ما في الشجرة كما هو، وأهمل بياناتهم في الملف</span></label>
            <label className="choice-item"><input type="radio" name="fill" checked={fillMode === 'all'} onChange={() => setFillMode('all')} /><span>أكمل من الملف ما ينقص الشجرة فقط <small className="hint">({num(fillable.length)} يُكمَل لهم شيء)</small></span></label>
            <label className="choice-item"><input type="radio" name="fill" checked={fillMode === 'pick'} onChange={() => setFillMode('pick')} /><span>أختار لكل اسم</span></label>
            {fillMode === 'pick' && (fillable.length ? (
              <ul className="imp-pick">{fillable.map(m => (
                <li key={m.xref}><label className="choice-item"><input type="checkbox" checked={fillPick.includes(m.xref)} onChange={e => setFillPick(l => e.target.checked ? [...l, m.xref] : l.filter(x => x !== m.xref))} />
                  <span>{m.nasab}<small className="hint" style={{ display: 'block' }}>يُكمَل: {m.fills.join('، ')}</small></span></label></li>
              ))}</ul>
            ) : <p className="hint">لا ينقص الشجرةَ شيءٌ مما في الملف لهؤلاء.</p>)}
            <p className="hint">لا يُغيَّر ما في الشجرة أبدًا، ولا بيانات من انضم إلى قُربى. ويُطبَّق بعد تأكيد الربط.</p>
            <NamesList n={plan.matchedPeople?.length ?? 0} label="اعرض أسماءهم" people={plan.matchedPeople ?? []} />
          </fieldset>

          <fieldset className="card choice flow">
            <legend>غير الموجودين في الشجرة ({num(plan.newPeople.length)})</legend>
            <label className="choice-item"><input type="radio" name="new" checked={newMode === 'all'} onChange={() => setNewMode('all')} /><span>أضفهم جميعًا</span></label>
            <label className="choice-item"><input type="radio" name="new" checked={newMode === 'none'} onChange={() => setNewMode('none')} /><span>لا تضف أحدًا منهم</span></label>
            <label className="choice-item"><input type="radio" name="new" checked={newMode === 'pick'} onChange={() => setNewMode('pick')} /><span>أراجعهم اسمًا اسمًا</span></label>
            {newMode === 'all' && <NamesList n={plan.newPeople.length} label="اعرض الأسماء" people={plan.newPeople} />}
            {newMode === 'pick' && <ul className="imp-pick">{plan.newPeople.slice(0, 500).map(x => <NewPerson key={x.xref} x={x} on={!leaveOut.includes(x.xref)} edit={edits[x.xref]}
              setOn={v => setLeaveOut(l => v ? l.filter(y => y !== x.xref) : [...l, x.xref])} setEdit={e => setEdits(m => ({ ...m, [x.xref]: e }))} />)}</ul>}
            {newMode === 'pick' && plan.newPeople.length > 500 && <p className="hint">يظهر أول ٥٠٠ اسم. الباقون يُضافون.</p>}
          </fieldset>
          <FamilyChoices people={plan.newPeople.filter(x => !newSkip.includes(x.xref))} family={plan.family ?? null} choices={families} setChoices={setFamilies} spousesOwn={spousesOwn} setSpousesOwn={setSpousesOwn} />
          <NamesList n={plan.unconnected.length} label="مستبعدون لعدم ارتباطهم بالعائلة" people={plan.unconnected}
            hint="لا يصل بينهم وبين أحد من العائلة في الملف أب أو أم أو زواج، فلا يُستوردون. حدّد جذر الملف في الشجرة أعلاه، أو صحّح الرابط في برنامج الشجرة ثم استورد الملف من جديد." />
          <NamesList n={plan.skipped.length} label="لن يُستوردوا (بلا اسم أو بلا جنس)" people={plan.skipped}
            hint="حدّد جنسهم في برنامج الشجرة ثم استورد الملف من جديد. من كان زوجًا أو زوجة في أسرة أُخذ جنسه منها." />
        </section>
      )}

      {asked.length > 0 && (
        <section className="flow" aria-labelledby="dup-h">
          <h2 id="dup-h" className="subtitle">أشخاص قد يكونون في الشجرة من قبل</h2>
          <p className="hint">{plan ? 'لم نستطع الجزم فيهم: تتفق أسماؤهم في أقل من أربعة أسماء، أو يقابلهم أكثر من شخص.' : ''} «هو نفسه» يربطه بمن في الشجرة مع أبيه وأبنائه وزوجاته المتطابقين، بعد تأكيد صاحب الشأن أو قريبين.</p>
          {asked.map(x => (
            <fieldset key={`${x.xref}${x.personId}`} className="choice">
              <legend>في الملف: <b>{x.fileNasab ?? x.xref}</b><br />في الشجرة: <b>{x.nasab}</b> ({x.title})</legend>
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={same[x.xref] === x.personId} onChange={() => { setSkip(k => k.filter(y => y !== x.xref)); setSame(s => ({ ...s, [x.xref]: x.personId })); }} /><span>هو نفسه</span></label>
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={same[x.xref] !== x.personId && !skip.includes(x.xref)} onChange={() => { setKeptNew(k => [...k, x.xref]); setSkip(k => k.filter(y => y !== x.xref)); setSame(s => { const n = { ...s }; delete n[x.xref]; return n; }); }} /><span>شخص جديد</span></label>
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={skip.includes(x.xref)} onChange={() => { setSame(s => { const n = { ...s }; delete n[x.xref]; return n; }); setSkip(k => [...k.filter(y => y !== x.xref), x.xref]); }} /><span>أجّل هذا السجل <small className="hint">(لا يُضاف الآن، ويمكن إضافته لاحقًا)</small></span></label>
            </fieldset>
          ))}
        </section>
      )}

      <section className="flow">
        <p className="note">{plan ? `سيُضاف ${num(allNew.length - newSkip.length)} شخصًا جديدًا، ويُربط ${num(plan.matched)} بمن في الشجرة${fillMode === 'none' ? ' دون تغيير ما فيها' : ' مع إكمال ما ينقصها'}.` : `في الملف ${num(c.individuals)} شخصًا.`} يتم كله دفعة واحدة، وإن تعذّر شيء لم يُستورد شيء.</p>
        <FindInFile id={p.id} />
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="button" className="btn primary" disabled={busy || !ready} onClick={() => void run(() => commitImport(p.id, anchorXref, targetId!, Object.entries(same).map(([xref, personId]) => ({ xref, personId })), [...skip, ...newSkip], {
          ...(rootPick ? { rootPersonId: rootPick } : {}), ...(fillMode === 'all' ? { fill: 'all' as const } : fillMode === 'pick' ? { fill: fillPick } : {}),
          ...(newMode === 'pick' ? { edits } : {}), ...familyExtras }), setP)}>
          {busy ? 'جارٍ الاستيراد…' : p.blocking ? 'صحّح الملف أولًا' : ready ? 'استورد' : 'اختر من أنت في الملف أولًا'}
        </button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => discardImport(p.id), () => setP(null))}>ألغِ ولا تستورد</button>
      </section>
    </Shell>
  );
}

/** Sensitive edits waiting for this member's answer (FR-026). */
export function Confirmations() {
  const [list, setList] = useState<Pending[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [claims, setClaims] = useState<ClaimAsk[]>([]);
  useEffect(() => { getPending().then(setList, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); }, []);
  useEffect(() => { pendingClaims().then(setClaims, () => setClaims([])); }, []);
  const answer = (id: string, a: 'yes' | 'dont_know' | 'not_him') => voteClaim(id, a).then(
    r => setDone(d => ({ ...d, [id]: a === 'not_him' ? 'شكرًا. سيراجع المشرف الطلب.' : r.state === 'verified' ? 'تم التحقق. شكرًا لك.' : 'سُجّل جوابك. شكرًا لك.' })),
    () => setDone(d => ({ ...d, [id]: 'تعذّر الإرسال.' })));
  if (error === 'out') return <Shell><section className="flow"><Title>لست داخلًا</Title><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  return (
    <Shell busy={!list && !error}>
      <section className="flow">
        <Title>تأكيدات بانتظارك</Title>
        {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال.</p>}
        {list && list.length === 0 && claims.length === 0 && <p className="lead">لا شيء ينتظر تأكيدك الآن.</p>}
        {claims.map(c => (
          <article key={c.id} className="card flow">
            <p className="lead">{c.asChild
              ? <>{c.gender === 'f' ? 'تقول' : 'يقول'} <b>{c.nasab}</b> إن{c.gender === 'f' ? 'ها ابنة' : 'ه ابن'} {c.targetId ? <a href={`/tree/${c.targetId}`}>{c.father}</a> : c.father}، {c.gender === 'f' ? 'وليست' : 'وليس'} في الشجرة بعد. هل هذا صحيح؟</>
              : <>هل تعرف <b>{c.targetId ? <a href={`/tree/${c.targetId}`}>{c.nasab}</a> : c.nasab}</b>؟ يقول إنه ابن {c.father}.</>}</p>
            {c.targetId && <p className="hint">اضغط الاسم لترى مكانه في الشجرة.</p>}
            {done[c.id] ? <p className="note" role="status">{done[c.id]}</p> : (
              <>
                <button type="button" className="btn primary" onClick={() => void answer(c.id, 'yes')}>نعم، أعرفه</button>
                <button type="button" className="btn quiet" onClick={() => void answer(c.id, 'dont_know')}>لا أعرفه</button>
                <button type="button" className="btn quiet" onClick={() => void answer(c.id, 'not_him')}>ليس هو</button>
              </>
            )}
          </article>
        ))}
        {list?.map(x => (
          <article key={x.id} className="card flow">
            {/* Owner's review: who asked, from where, and each pair with its full lineage. */}
            {x.kind === 'remove_person' ? <>
              <p className="lead">حذف <b>{x.targetNasab}</b> من الشجرة</p>
              <p className="hint">طلبه: <b>{x.authorNasab ?? x.author ?? 'أحد أقاربك'}</b> · {x.detail.replace(/^حذف من الشجرة: /, 'السبب: ')}</p>
            </> : <>
            <p className="lead">{x.source ? 'ربط أشخاص من ملف شجرة مستورد بمن يقابلهم في شجرتنا' : 'ربط شخص بآخر في الشجرة'}</p>
            <p className="hint">
              طلبه: <b>{x.authorNasab ?? x.author ?? 'أحد أقاربك'}</b>
              {x.source && <> · الملف: <bdi>{x.source.file ?? 'GEDCOM'}</bdi> ({formatDay(x.source.at)})</>}
            </p>
            <ul className="link-pairs">
              {(x.links?.length ? x.links : [{ file: x.targetName, tree: x.targetNasab ?? x.targetName, reason: null }]).map((l, i) => (
                <li key={i}>
                  <span><small>في الملف</small><b>{l.file}</b></span>
                  <span aria-hidden="true">=</span>
                  <span><small>في الشجرة</small><b>{l.tree}</b></span>
                </li>
              ))}
            </ul>
            {(x.links?.length ?? 0) > 1 && <p className="hint">يُربطون معًا بتأكيد واحد، و«لا» ترفضهم كلهم.</p>}
            </>}
            <p className="hint">{x.required > 1 ? `يحتاج تأكيد قريبين (${num(x.yes)} من ${num(x.required)}).` : 'يحتاج تأكيدك أنت.'}</p>
            {done[x.id] ? <p className="note" role="status">{done[x.id]}</p> : (
              <>
                <button type="button" className="btn primary" onClick={() => answerPending(x.id, 'yes').then(r => setDone(d => ({ ...d, [x.id]: r.state === 'applied' ? (x.kind === 'remove_person' ? 'حُذف. شكرًا لك.' : 'تم الربط. شكرًا لك.') : 'سُجّل تأكيدك، وننتظر تأكيد قريب آخر.' })), () => setDone(d => ({ ...d, [x.id]: 'تعذّر الإرسال.' })))}>{x.kind === 'remove_person' ? 'نعم، احذفه' : (x.links?.length ?? 0) > 1 ? 'نعم، هم أنفسهم' : 'نعم، هو نفسه'}</button>
                <button type="button" className="btn quiet" onClick={() => answerPending(x.id, 'no').then(() => setDone(d => ({ ...d, [x.id]: x.kind === 'remove_person' ? 'لن يُحذف. شكرًا لك.' : 'لن يُربط. شكرًا لك.' })), () => setDone(d => ({ ...d, [x.id]: 'تعذّر الإرسال.' })))}>{x.kind === 'remove_person' ? 'لا، أبقِه' : 'لا، ليس هو'}</button>
              </>
            )}
          </article>
        ))}
        <a className="btn quiet" href="/tree">الشجرة</a>
      </section>
    </Shell>
  );
}
