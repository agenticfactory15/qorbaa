import { useEffect, useRef, useState, type ReactNode, Children } from 'react';
import { getProfile } from '../profile/api';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { FamilyInviteOption } from '../tree/FamilyInviteOption';
import { ApiError } from '../auth/api';
import { importFileProblem } from './importFile';
import { answerLinkRequest, linkRequestsToVerify, searchTree, type LinkRequestToVerify, type SearchHit } from '../tree/api';
import { pendingClaims, voteClaim, type ClaimAsk } from '../join/api';
import {
  type TableProblem,
  answerPending, commitImport, confirmEncoding, decide, discardImport, getImport, getPending, importErrorText, listImports, listRows, planImport, previewDecision, rollbackImport, rollbackPreview, searchFilePeople,
  undoDecision, uploadGedcom, type BulkPreview, type Decision, type DecisionAction, type FilePerson, type ImportExtras,
  type Pending, type Plan, type Preview, type FamilyChoice, type ReviewRow, type RollbackPreview,
} from './api';
import { BulkBar, CommitResult, DecisionsList, DeferredItems, ReviewList, SameCompare, yearsOf, type Selection } from './ImportReview';
import { count, NOUNS } from '../ui/count';
import { AppNext } from '../family-apps/AppNext';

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
  // Compare the title's text, not its children array, so typing elsewhere never moves the focus (owner report 2026-12-12).
  const text = Children.toArray(children).join('');
  useEffect(() => { h.current?.focus(); }, [text]);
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

/**
 * #260 REC-11 (FB-AC15 «بحث وتصفية بلا سقف», FB-AC16 truthful counts): a review list never drops rows silently.
 * It shows a page at a time with «اعرض المزيد», and a search over the whole list when it is longer than one page.
 */
function usePaged<T>(items: T[], text: (x: T) => string, size = 100) {
  const [shown, setShown] = useState(size);
  const [q, setQ] = useState('');
  const needle = q.trim();
  const list = needle ? items.filter(x => text(x).includes(needle)) : items;
  const rest = list.length - Math.min(shown, list.length);
  const controls = (label: string) => items.length > size ? (
    <>
      <label className="field"><span>ابحث في {label}</span><input type="search" value={q} onChange={e => { setQ(e.target.value); setShown(size); }} /></label>
      {needle && <p className="hint" role="status">{list.length ? `${num(list.length)} من ${num(items.length)}` : 'لا أحد بهذا الاسم في هذه القائمة.'}</p>}
    </>
  ) : null;
  const more = rest > 0 ? <button type="button" className="btn quiet small" onClick={() => setShown(n => n + size)}>اعرض المزيد ({num(rest)})</button> : null;
  return { visible: list.slice(0, shown), controls, more };
}

/** A count with the names behind it, folded (D-106). */
export function NamesList({ n, label, people, hint }: { n: number; label: string; people: { xref: string; nasab: string }[]; hint?: string }) {
  const paged = usePaged(people, x => x.nasab, 300);
  if (n === 0) return null;
  return (
    <details className="card">
      <summary><span><b>{num(n)}</b> {label}</span></summary>
      {hint && <p className="hint">{hint}</p>}
      {paged.controls('هذه الأسماء')}
      <ul className="issue-list">{paged.visible.map(x => <li key={x.xref}>{x.nasab}</li>)}</ul>
      {paged.more}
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
  const list = people.filter(x => x.marriedIn || x.family !== family || choices[x.xref]);
  const paged = usePaged(list, x => x.nasab, 500);
  if (!family) return null;
  return (
    <fieldset className="card choice flow">
      <legend>عائلة كل شخص</legend>
      <label className="choice-item"><input type="checkbox" checked={spousesOwn} onChange={e => setSpousesOwn(e.target.checked)} />
        <span>الأزواج والزوجات من خارج العائلة يبقون في عائلاتهم <small className="hint">(تُربط عائلة كل منهم بعدُ من صفحته)</small></span></label>
      {list.length === 0 ? <p className="hint">كلهم من عائلة {family}.</p> : (
        <>{paged.controls('هذه الأسماء')}<ul className="imp-pick">{paged.visible.map(x => (
          <li key={x.xref}><label className="choice-item"><input type="checkbox" checked={x.family === family}
            onChange={e => setChoices({ ...choices, [x.xref]: e.target.checked ? 'family' : 'none' })} />
            <span>{x.nasab}<small className="hint" style={{ display: 'block' }}>{x.family === family ? `من عائلة ${family}` : x.family ? `عائلة ${x.family}` : 'بلا عائلة الآن'}{x.marriedIn ? ' · تزوّج من العائلة' : ''}</small></span></label></li>
        ))}</ul>{paged.more}</>
      )}
    </fieldset>
  );
}

/** «هو نفسه» for two people the file lists twice with the same full lineage (D-097); never automatic (D-042). */
export function InFileSame({ pairs, same, setSame, people = [] }: { pairs: { a: { xref: string; name: string }; b: { xref: string; name: string } }[]; same: { a: string; b: string }[]; setSame: (v: { a: string; b: string }[]) => void;
  /** The file's people, to tell two of the same name apart by birth year (the name already carries the father and grandfather). */
  people?: { xref: string; birthYear: number | null }[] }) {
  const paged = usePaged(pairs, d => `${d.a.name} ${d.b.name}`, 50);
  if (!pairs.length) return null;
  const on = (a: string, b: string) => same.some(x => x.a === a && x.b === b);
  // D-295 (item 13): never «@I7@». Two people of the same name are told apart by birth year, or else by «الأول / الثاني».
  const year = (x: string) => people.find(q => q.xref === x)?.birthYear ?? null;
  const tell = (d: { a: { xref: string; name: string }; b: { xref: string; name: string } }, side: 'a' | 'b') => {
    const ya = year(d.a.xref), yb = year(d.b.xref), y = side === 'a' ? ya : yb;
    const ord = side === 'a' ? 'الأول' : 'الثاني';
    return `${d[side].name} (${y && ya !== yb ? `مولود ${num(y)}` : y ? `مولود ${num(y)}، ${ord}` : ya || yb ? 'بلا سنة ميلاد' : ord})`;
  };
  return (
    <div className="card flow">
      <p className="subtitle">أسماء متشابهة داخل الملف</p>
      <p className="hint">لهما النسب نفسه. «هو نفسه» يجعلهما شخصًا واحدًا قبل الاستيراد، وتنتقل روابط الثاني إلى الأول.</p>
      {paged.controls('هذه الأسماء')}
      {paged.visible.map(d => (
        <fieldset key={`${d.a.xref}${d.b.xref}`} className="choice">
          <legend>{tell(d, 'a')} و{tell(d, 'b')}</legend>
          <label className="choice-item"><input type="radio" name={`s${d.a.xref}${d.b.xref}`} checked={on(d.a.xref, d.b.xref)} onChange={() => setSame([...same, { a: d.a.xref, b: d.b.xref }])} /><span>هو نفسه</span></label>
          <label className="choice-item"><input type="radio" name={`s${d.a.xref}${d.b.xref}`} checked={!on(d.a.xref, d.b.xref)} onChange={() => setSame(same.filter(x => !(x.a === d.a.xref && x.b === d.b.xref)))} /><span>شخصان مختلفان</span></label>
        </fieldset>
      ))}
      {paged.more}
    </div>
  );
}

/** «أراجعهم اسمًا اسمًا»: every new person is reachable (paging and search), none is added unseen without saying so. */
function PickNew({ people, item }: { people: { xref: string; nasab: string }[]; item: (x: { xref: string; nasab: string }) => ReactNode }) {
  const paged = usePaged(people, x => x.nasab, 500);
  return <>{paged.controls('الجدد')}<ul className="imp-pick">{paged.visible.map(item)}</ul>{paged.more}
    {paged.more && <p className="hint">من لم تصل إليه بعد يُضاف ما لم تزل علامته.</p>}</>;
}

/**
 * D-152 / D-295 (item 14): who the file's root is in the tree, asked as a plain question. «نعم» is the choice the old
 * list made (the root is that person: only full lineages up to him match); «لا أعرف» is «لا أحدد». With one likely
 * answer (the only one, or the only one of the same name) it is a yes-or-no; otherwise each possible person is an answer.
 */
export function RootQuestion({ root, pick, setPick }: { root: NonNullable<Plan['root']>; pick: string; setPick: (v: string) => void }) {
  const same = root.choices.filter(x => x.agree);
  const one = root.choices.length === 1 ? root.choices[0]! : same.length === 1 ? same[0]! : null;
  const name = root.fileNasab;
  const options = one ? [{ id: one.personId, text: 'نعم' }] : root.choices.map(x => ({ id: x.personId, text: `نعم، هو ${x.name}${x.agree ? ' (الاسم نفسه)' : ''}` }));
  return (
    <fieldset className="card choice flow">
      <legend>{one ? `هل جذر الملف (${name}) هو ${one.name} في شجرتكم؟` : `هل تعرف من هو جذر الملف (${name}) في شجرتكم؟`} (اختياري)</legend>
      {options.map(o => <label key={o.id} className="choice-item"><input type="radio" name="root" checked={pick === o.id} onChange={() => setPick(o.id)} /><span>{o.text}</span></label>)}
      <label className="choice-item"><input type="radio" name="root" checked={!pick} onChange={() => setPick('')} /><span>لا أعرف</span></label>
      <small className="hint">إن عرفته لم يُطابَق أحد إلا إذا اتفق اسمه واسم آبائه كاملًا حتى الجذر، فتزيد الدقة.</small>
    </fieldset>
  );
}

/** His names in order (D-094): name, father, grandfather, then the 4th, 5th… when the file has several with the same names. */
const PART_LABEL = ['اسمك', 'اسم أبيك', 'اسم جدك', 'الاسم الرابع (والد جدك)', 'الاسم الخامس (جد جدك)', 'الاسم السادس', 'الاسم السابع', 'الاسم الثامن', 'الاسم التاسع', 'الاسم العاشر', 'الاسم الحادي عشر'];
/** D07: rows shown at a time in a review list («اعرض المزيد» shows the next ones). */
const PAGE = 100;
const STATE_LABEL: Record<string, string> = { preview: 'بانتظار موافقتك', committed: 'مستورد', rolled_back: 'تراجعت عنه', failed: 'لم يكتمل', expired: 'انتهت مدته' };

/** Prototype «upload / anchor / review»: «المرحلة س من ٣», shown above the stage's own title. */
const Stage = ({ children }: { children: ReactNode }) => <p className="imp-stage">{children}</p>;

export function ImportScreen({ id: startId, intent }: { id?: string; intent?: 'app' }) {
  const [p, setP] = useState<Preview | null>(null);
  /** A file uploaded in this screen goes through its stages: check → anchor. A draft opened by its address keeps the anchor at once. */
  const [stage, setStage] = useState<'check' | 'anchor' | null>(null);
  const [relOpen, setRelOpen] = useState(false);
  const [draftView, setDraftView] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<TableProblem[]>([]);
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
  const [rbPreview, setRbPreview] = useState<RollbackPreview | null>(null);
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
  /** WP1 (F1-01…F1-04): the rows picked for one decision, what it would do (asked of the server first), and its error. */
  const [sel, setSel] = useState<Selection | null>(null);
  const [bulk, setBulk] = useState<(BulkPreview & { action: DecisionAction }) | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);
  /** The code of the last error, for the way out it needs (draft_expired: upload again). */
  const [errCode, setErrCode] = useState<string | null>(null);
  /** D07: how much of the new people's list is shown, and the pages fetched beyond the plan's own list. */
  const [newPage, setNewPage] = useState<{ limit: number; extra: ReviewRow[] }>({ limit: PAGE, extra: [] });

  useEffect(() => { if (startId) getImport(startId).then(setP, e => setError(errOf(e))); }, [startId]);
  useEffect(() => { fetch('/api/tree/focus/me', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(v => setMe(v?.me ?? null), () => setMe(null)); }, []);
  // The whole file is searched on the server, with each person's lineage (owner's report: two people with the same
  // three-part name could not be told apart).
  const pid = p?.state === 'preview' ? p.id : null;
  const typed = parts.slice(0, (parts.findIndex(x => !x.trim()) + 1 || parts.length + 1) - 1).map(x => x.trim());
  useEffect(() => {
    if (!pid) return;
    // Owner report 2026-12-14: when his full known names find nobody (the file may stop at his father), fewer names are tried,
    // down to his name and his father's, so he is shown rather than asked.
    const t = setTimeout(() => {
      const q = typed.join(' ');
      const look = async () => {
        for (let n = typed.length; n >= Math.min(2, typed.length); n--) {
          const list = await searchFilePeople(pid, typed.slice(0, n).join(' '));
          if (list.length || n <= 2) return list;
        }
        return [];
      };
      look().then(list => setFound({ q, list }), () => setFound({ q, list: [] }));
    }, 200);
    return () => clearTimeout(t);
  }, [pid, typed.join(' ')]);
  // Owner report 2026-12-13: Qurba already knows him, so his own name (with his father and grandfather) is filled in, and
  // when exactly one person in the file carries it, that person is chosen. He can still change either.
  const prefilled = useRef(false);
  useEffect(() => {
    if (!pid || prefilled.current) return;
    prefilled.current = true;
    getProfile().then(pr => {
      const own = [pr?.givenName, ...(pr?.ancestorNames ?? [])].filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 3);
      if (own.length) setParts(ps => (ps.some(x => x.trim()) ? ps : [...own, '', '', ''].slice(0, 3)));
    }, () => undefined);
  }, [pid]);
  const autoPicked = useRef(false);
  useEffect(() => {
    if (autoPicked.current || anchorXref || found.q !== typed.join(' ') || !typed.length || found.list.length !== 1) return;
    autoPicked.current = true;
    setAnchorXref(found.list[0]!.xref); setAnchorPick(found.list[0]!);
  }, [found]);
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
  /** D08: a commit refused as stale asks the server for the plan again. */
  const [planTick, setPlanTick] = useState(0);
  const familyExtras = { families, spousesOwn, sameInFile };
  // The plan is asked with exactly the choices the commit will send, so its hash covers them (D08). The new people he
  // leaves out go as `leaveNew`: applied at the commit, while the plan keeps listing them so the choice can be changed.
  const allNew = plan ? plan.newPeople.map(x => x.xref) : []; // D-152: those with no tie to the family are never added
  const newSkip = newMode === 'none' ? allNew : newMode === 'pick' ? leaveOut.filter(x => allNew.includes(x)) : [];
  const sameList = Object.entries(same).map(([xref, personId]) => ({ xref, personId }));
  const extras: ImportExtras = { ...(rootPick ? { rootPersonId: rootPick } : {}), ...(fillMode === 'all' ? { fill: 'all' as const } : fillMode === 'pick' ? { fill: fillPick } : {}),
    ...(newMode === 'pick' ? { edits } : {}), ...familyExtras };
  const choiceKey = JSON.stringify([pid, anchorXref, planTarget, sameList, skip, newSkip, extras]);
  /** The choices the plan on screen (and its hash) was made for. */
  const [planFor, setPlanFor] = useState('');
  useEffect(() => {
    if (!pid || !anchorXref || !planTarget) { setPlan(null); return; }
    let live = true;
    const key = choiceKey;
    const t = setTimeout(() => {
      planImport(pid, anchorXref, planTarget, sameList, skip, { ...extras, leaveNew: newSkip }).then(v => { if (live) { setPlan(v); setPlanFor(key); } }, () => { if (live) setPlan(null); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [choiceKey, planTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // #154 §3: a record the walk could not settle is deferred («أجّل هذا السجل») until he decides otherwise.
  // S4: when the plan's lists change (a decision, an undo, another choice that moves rows), the pages fetched, the
  // selection and its preview no longer describe the screen: they are cleared. A plan asked again with the same rows
  // (after each choice) keeps them, so a selection is not dropped in the middle of an action.
  const listKey = JSON.stringify([plan?.newPeople.map(x => x.xref) ?? [], plan?.ask.map(a => a.xref) ?? []]);
  useEffect(() => { setNewPage({ limit: PAGE, extra: [] }); setSel(null); setBulk(null); }, [listKey]);
  /** N2: raised after a decision or an undo, to move focus to «قراراتك». */
  const [decFocus, setDecFocus] = useState(0);
  useEffect(() => {
    if (!plan) return;
    const fresh = [...new Set(plan.ask.map(a => a.xref))].filter(x => !same[x] && !keptNew.includes(x) && !skip.includes(x));
    if (fresh.length) setSkip(k => [...k, ...fresh]);
  }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run<T>(fn: () => Promise<T>, then: (v: T) => void) {
    if (busy) return;
    setBusy(true); setError(null); setErrCode(null);
    setProblems([]);
    try { then(await fn()); } catch (e) { setError(errOf(e)); setErrCode(e instanceof ApiError ? e.code : null); setProblems(problemsOf(e)); if (e instanceof ApiError && e.code === 'stale_rollback_preview') setRbPreview(null); if (e instanceof ApiError && e.code === 'plan_changed') setPlanTick(n => n + 1); } finally { setBusy(false); }
  }

  // WP1 (F1-01…F1-04): decisions are stored on the server, with the anchor the plan was made for; after each one, the
  // view (its decisions) and the plan (its lists and hash, D08) are asked again.
  const pickRows = (s: Selection | null) => { setSel(s); setBulk(null); setReviewError(null); };
  const refresh = () => { pickRows(null); setDecFocus(n => n + 1); if (p) getImport(p.id).then(setP, () => undefined); setPlanTick(n => n + 1); };
  async function review<T>(fn: () => Promise<T>): Promise<T | null> {
    if (deciding) return null;
    setDeciding(true); setReviewError(null);
    try { return await fn(); } catch (e) {
      // GAP-R6: an expired draft is said once, with the way to upload again (below, by the import button).
      if (e instanceof ApiError && e.code === 'draft_expired') { setError(errOf(e)); setErrCode(e.code); } else setReviewError(errOf(e));
      return null;
    } finally { setDeciding(false); }
  }
  const decisionBody = (action: DecisionAction) => ({ action, anchorXref, anchorPersonId: planTarget ?? '' });
  const scopeOf = (x: Selection) => ({ xrefs: x.xrefs });
  const chooseBulk = (action: DecisionAction) => { if (p && sel) void review(() => previewDecision(p.id, { ...decisionBody(action), ...scopeOf(sel) })).then(v => { if (v) setBulk({ ...v, action }); }); };
  const confirmBulk = () => {
    if (!p || !sel || !bulk) return;
    void review(() => decide(p.id, { ...decisionBody(bulk.action), ...scopeOf(sel) })).then(v => { if (v) { pickRows(null); refresh(); } });
  };
  const deferOne = async (xref: string, reason: string) => {
    if (!p) return false;
    const v = await review(() => decide(p.id, { ...decisionBody('defer'), xrefs: [xref], ...(reason ? { reason } : {}) }));
    if (v) { pickRows(null); refresh(); }
    return !!v;
  };
  const undo = (d: Decision) => { if (p) void review(() => undoDecision(p.id, d.id)).then(v => { if (v) refresh(); }); };

  // Step 1: choose the file.
  if (!p) {
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Stage>المرحلة ١ من ٣ · ارفع الملف وافحصه</Stage>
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
              if (f && problem) { setError(problem); setProblems([]); } else if (f) void run(() => uploadGedcom(f, f.name), v => { setStage('check'); setRelOpen(false); setP(v); });
              e.target.value = '';
            }} />
          </label>
          {/* #82 / prototype «upload»: the table way, in the open: the template is one tap away. */}
          <div className="card flow imp-table">
            <a className="btn quiet" href="/api/imports/template.xlsx" download>نزّل قالب Excel</a>
            <details>
              <summary className="subtitle">ليست عندك إلا قائمة في Excel؟</summary>
              <p className="hint">اكتب سطرًا لكل شخص مع معرّف لا يتكرر، ثم معرّف أبيه وأمه وزوجه. احفظه وارفعه بزر «اختر الملف» أعلاه. في القالب ورقة «طريقة التعبئة» وأمثلة مصطنعة تحذفها. يُقبل أيضًا ملف ‎.csv‎ محفوظ من Excel.</p>
            </details>
          </div>
          {error && <p className="alert" role="alert">{error}</p>}
          {problems.length > 0 && <TableProblems list={problems} />}
          {past.length > 0 && (
            <div className="card flow">
              <p className="subtitle">استيراداتك السابقة</p>
              <p className="hint">افتح استيرادًا لترى ما أُضيف به، أو لتتراجع عنه كله إن ربطك بالشخص الخطأ.</p>
              <ul className="kids">
                {past.map(x => (
                  <li key={x.id}><a href={`/import/${x.id}`}><span className="nm">{x.fileName ?? 'ملف GEDCOM'}<small>{STATE_LABEL[x.state] ?? x.state} · {count(x.individuals, NOUNS.person)}</small></span></a></li>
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
          <Stage>المرحلة ١ من ٣ · ارفع الملف وافحصه</Stage>
          <Title>هل تقرأ هذه الأسماء صحيحة؟</Title>
          <ul className="benefits">{p.sample.map((s, i) => <li key={i}><span className="dot-mk" aria-hidden="true" />{s}</li>)}</ul>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => confirmEncoding(p.id, true), setP)}>نعم، الأسماء صحيحة الآن</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => confirmEncoding(p.id, false).catch(() => null), () => { setP(null); setError('لم نستورد الملف. احفظه من برنامج الشجرة بترميز UTF-8 ثم أعد رفعه.'); })}>لا، الأسماء غير مفهومة</button>
          {error && <p className="alert" role="alert">{error}</p>}
        </section>
      </Shell>
    );
  }

  // GAP-R6: a draft left 14 days without activity was deleted; say so and offer the way back (never a silent failure).
  if (p.state === 'expired') {
    return (
      <Shell>
        <section className="flow">
          <Title>انتهت مدة هذه المسودة</Title>
          <p className="lead">مضى عليها أربعة عشر يومًا دون نشاط، فحُذف الملف ولم يُستورد منه شيء. ارفعه من جديد لتبدأ.</p>
          <a className="btn primary" href="/import">ارفع الملف من جديد</a>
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
              {r.created !== undefined ? <CommitResult r={r} /> : <div className="card count-grid">
                {/* Owner's review: an import updates what exists; people already in the tree are linked, not added. */}
                <p><b>{num(r.persons - (r.matched ?? 0) - 1)}</b> شخصًا جديدًا</p>
                <p><b>{num((r.matched ?? 0) + 1)}</b> {r.pendingLinks ? 'موجودون في الشجرة، يُربطون بها بعد التأكيد' : 'موجودون في الشجرة ورُبطوا بها'}</p>
                {p.counts.generations > 0 && <p><b>{num(p.counts.generations)}</b> {p.counts.generations === 1 ? 'جيل' : 'أجيال'}</p>}
                <p><b>{num(r.relations)}</b> رابطًا</p>
                {r.pendingLinks > 0 && <p><b>{num(r.pendingLinks)}</b> ربطًا بانتظار تأكيد</p>}
                {r.skipped > 0 && <p><b>{num(r.skipped)}</b> تُركوا لنقص الاسم أو الجنس</p>}
              </div>}
              <DeferredItems items={p.deferred ?? []} />
              {/* Owner, 2026-12-01: his choice of «من أنت» confirmed his own links; only links others must confirm wait. */}
              {r.pendingLinks > 0 && <>
                <p className="note">بعض الروابط تخص أقارب مسجّلين، فتبقى حتى يؤكدوها.</p>
                <a className="btn quiet" href="/confirmations">التأكيدات المنتظرة</a>
              </>}
              {/* Owner report 2026-12-13: creating the family app, relatives are invited by the app itself (D-292), not by a link here.
                  Owner's study (D-295 (1), item 2): the app intent is kept with the family, so it holds after a detour through the tree. */}
              <AppNext intent={intent}>{app => <>
                {!app && <>
                  <h2 className="subtitle">ادعُ أقاربك إليها بهذا الرابط</h2>
                  <FamilyInviteOption autoOpen />
                </>}
                {app && <a className="btn primary" href="/family-setup?intent=app">التالي: تطبيق العائلة</a>}
                <a className={app ? 'btn quiet' : 'btn primary'} href="/tree">اذهب إلى الشجرة</a>
                {!app && <a className="btn quiet" href="/invite">دعوات شخصية لأقارب محددين</a>}
              </>}</AppNext>
              <a className="btn quiet" href="/relatives">أكمل أقاربك المباشرين</a>
              {rbPreview ? (
                <>
                  <div className="alert flow" role="alert">
                        <p>
                          سيُحذف <b>{num(rbPreview.removed)}</b> من الأشخاص المستوردين غير المنضمين
                          {rbPreview.kept > 0 ? <>، ويبقى <b>{num(rbPreview.kept)}</b> ممن لديهم روابط أو حقوق أو مساهمات تستوجب الاحتفاظ</> : null}
                          {rbPreview.transfers > 0 ? <>، وتُنقل <b>{num(rbPreview.transfers)}</b> صلات إلى السجل الأصلي</> : null}
                          {rbPreview.redundantRemoved > 0 ? <>، وتُحذف <b>{num(rbPreview.redundantRemoved)}</b> صلات مكررة</> : null}
                          {(rbPreview.ambiguous ?? []).length > 0 ? <>، وتُحال <b>{num((rbPreview.ambiguous ?? []).length)}</b> حالات ربط معلّقة للمراجعة دون دمج تلقائي</> : null}.
                        </p>
                  </div>
                  {/* D-152 / U-1: confirmed with preview fingerprint. */}
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy}
                    onClick={() => void run(() => rollbackImport(p.id, true, rbPreview.fingerprint), v => { setRbPreview(null); setP(v); })}
                  >
                    تراجع رغم ذلك
                  </button>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => { setRbPreview(null); }}>
                    رجوع
                  </button>
                </>
              ) : (
                <>
                  <p className="hint">اعرض ما سيُحذف وما سيبقى في الشجرة قبل تأكيد التراجع.</p>
                  <button
                    type="button"
                    className="btn quiet"
                    disabled={busy}
                    onClick={() => void run(() => rollbackPreview(p.id), setRbPreview)}
                  >
                    تراجع عن هذا الاستيراد
                  </button>
                </>
              )}
            </>
          ) : <p className="lead">اكتمل التراجع الانتقائي عن الاستيراد.</p>}
          {p.state === 'committed' && <FindInFile id={p.id} />}
          {error && <p className="alert" role="alert">{error}</p>}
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
  // D08: the import waits until the plan on screen is the plan of the current choices, with its hash.
  const planCurrent = !!plan?.planHash && planFor === choiceKey;
  // The walk settles most people (D-106): only what it could not settle is asked, plus the answers already given.
  // Owner's report: the long list came before he chose who he is. It now waits for the plan (D-106).
  const fillable = (plan?.matchedPeople ?? []).filter(m => m.fills.length > 0);
  const asked = plan ? [...plan.ask, ...p.candidates.filter(x => same[x.xref] === x.personId && !plan.ask.some(a => a.xref === x.xref && a.personId === x.personId))] : [];
  // D07: the new people a page at a time (the plan's own list, then pages from the server when the plan is a page).
  const newAll = plan ? [...plan.newPeople, ...newPage.extra] : [];
  const newShown = newAll.slice(0, newPage.limit);
  const newTotal = Math.max(plan?.totals?.newPeople ?? 0, plan?.newPeople.length ?? 0, newAll.length);
  const moreNew = () => {
    if (newAll.length > newPage.limit) { setNewPage(v => ({ ...v, limit: v.limit + PAGE })); return; }
    if (!p || !planTarget) return;
    void review(() => listRows(p.id, 'newPeople', newAll.length, anchorXref, planTarget)).then(v => {
      if (!v) return;
      // N1: a row already on screen (the list moved between pages) is not listed twice.
      setNewPage(x => {
        const have = new Set([...(plan?.newPeople ?? []), ...x.extra].map(r => r.xref));
        const fresh = v.rows.filter(r => !have.has(r.xref) && (have.add(r.xref), true));
        return { extra: [...x.extra, ...fresh], limit: Math.max(x.limit, have.size) };
      });
    });
  };
  // The «هو نفسه» questions, one row per person of the file (a person may have several candidates).
  const askX = [...new Set(asked.map(a => a.xref))];
  const askTotal = Math.max(plan?.totals?.ask ?? 0, askX.length);
  const askSel = sel?.list === 'ask' ? sel : null;
  const askAll = !!askSel && askX.length > 0 && askX.every(x => askSel.xrefs.includes(x));
  const toggleAsk = (x: string, v: boolean) => {
    const base = askSel ? askSel.xrefs : [];
    const next = v ? [...new Set([...base, x])] : base.filter(y => y !== x);
    pickRows(next.length ? { list: 'ask', xrefs: next } : null);
  };
  const summary = plan ? `سيُضاف ${num(allNew.length - newSkip.length)} شخصًا جديدًا، ويُربط ${num(plan.matched)} بمن في الشجرة${fillMode === 'none' ? ' دون تغيير ما فيها' : ' مع إكمال ما ينقصها'}.` : '';
  const issuesCard = p.issues.length > 0 && (
        <details className="card" open={p.blocking}>
          <summary>ملاحظات على الملف ({num(p.totals?.issues ?? p.issues.length)})</summary>
          <ul className="issue-list">{p.issues.slice(0, 100).map((i, k) => <li key={k}>{i.text}{i.name ? `: ${i.name}` : ''}</li>)}</ul>
        </details>
      );
  const notImportedCard = notImported.length > 0 && (
        <div className="card">
          <p className="subtitle">لن يُستورد</p>
          <p className="hint">{notImported.map(([k, n]) => `${NOT_IMPORTED_LABEL[k] ?? k} (${num(n)})`).join('، ')}</p>
        </div>
      );
  // Prototype «draft»: the draft is on the server for 14 days (GAP-R6); «أكمل المراجعة» goes back with the choices kept.
  if (draftView && p.state === 'preview') {
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Title>حُفظت مسودة الاستيراد</Title>
          <p className="lead">استكملها خلال ١٤ يومًا.</p>
          {p.draftExpiresAt && <p className="hint">تنتهي في {formatDay(p.draftExpiresAt)} إن تركتها. كل مراجعة أو قرار يمدّها.</p>}
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="button" className="btn primary" onClick={() => { setDraftView(false); setAskDelete(false); }}>أكمل المراجعة</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => setAskDelete(true)}>احذف المسودة</button>
          {askDelete && (
            <div className="card flow" role="alertdialog" aria-label="حذف مسودة الاستيراد؟">
              <p className="lead">حذف مسودة الاستيراد؟</p>
              <p className="hint">لن يُحذف شيء من شجرة عائلتك، فقط هذه المسودة.</p>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void run(() => discardImport(p.id), () => { setAskDelete(false); setDraftView(false); setStage(null); setP(null); })}>احذف</button>
              <button type="button" className="btn quiet" disabled={busy} onClick={() => setAskDelete(false)}>رجوع</button>
            </div>
          )}
        </section>
      </Shell>
    );
  }

  // Prototype «upload» (stage 1): a file just uploaded here is checked first; the anchor comes after «التالي».
  if (stage === 'check' && p.state === 'preview') {
    const flagged = p.totals?.issues ?? p.issues.length;
    return (
      <Shell busy={busy}>
        <section className="flow">
          <Stage>المرحلة ١ من ٣ · ارفع الملف وافحصه</Stage>
          <Title>ما في الملف</Title>
          <p className="hint">{p.fileName} · GEDCOM {p.version}</p>
          {p.blocking
            ? <p className="alert" role="alert">في الملف ما يمنع استيراده. صحّحه ثم ارفعه من جديد.</p>
            : <div className="imp-ok" role="status"><b>الملف سليم</b><p>{count(p.counts.individuals, NOUNS.person)} · {num(p.counts.generations)} أجيال{flagged > 0 ? ` · ${num(flagged)} ملاحظات للمراجعة` : ''}</p></div>}
          {countsCard}
          {issuesCard}
          {notImportedCard}
          {error && <p className="alert" role="alert">{error}</p>}
          {!p.blocking && <button type="button" className="btn primary" onClick={() => setStage('anchor')}>التالي: أين أنت في الشجرة؟</button>}
          <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => discardImport(p.id), () => { setStage(null); setP(null); })}>ألغِ ولا تستورد</button>
        </section>
      </Shell>
    );
  }

  const staged = stage === 'anchor';
  return (
    <Shell busy={busy}>
      <section className="flow">
        <Stage>{plan ? 'المرحلة ٣ من ٣ · راجع واعتمد' : 'المرحلة ٢ من ٣ · مكانك في الشجرة'}</Stage>
        {staged && !plan ? <>
          <button type="button" className="back-link" onClick={() => setStage('check')}>السابق</button>
          <Title>{anchorPick ? 'هل هذا أنت؟' : 'أين أنت في شجرة العائلة؟'}</Title>
          <p className="hint">{p.fileName} · {count(c.individuals, NOUNS.person)}</p>
        </> : <>
        <Title>ما في الملف</Title>
        <p className="hint">{p.fileName} · GEDCOM {p.version}</p>
        {/* GAP-R6: an open draft is kept 14 days from its last activity. */}
        {p.draftExpiresAt && <p className="hint">تنتهي مسودتك في {formatDay(p.draftExpiresAt)} إن تركتها. كل مراجعة أو قرار يمدّها أربعة عشر يومًا.</p>}
        </>}
      </section>

      <section className="flow" aria-labelledby="anchor-h">
        <h2 id="anchor-h" className={staged ? 'sr' : 'subtitle'}>من أنت في هذا الملف؟</h2>
        <p className="hint">اختر الشخص الذي يربط الملف بشجرتنا، غالبًا أنت أو أبوك.</p>
        <div role="group" aria-label="ابحث عن اسمك في الملف" className="flow">
        {parts.map((v, i) => (
          <label key={i} className="field"><span>{PART_LABEL[i] ?? `الاسم ${num(i + 1)}`}</span><input value={v} onChange={e => setParts(parts.map((x, j) => (j === i ? e.target.value : x)))} /></label>
        ))}
        </div>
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
          <p className={anchorPick.sameName > 0 ? 'alert' : 'note'} aria-live="polite">
            اخترت: <b>{anchorPick.nasab}</b>{anchorPick.birthYear ? ` (${num(anchorPick.birthYear)})` : ''}.
            {anchorPick.sameName > 0 ? ' انتبه: في الملف من يشاركه الاسم والأب والجد. تأكد من الجد الرابع وسنة الميلاد قبل المتابعة.' : ''}
            {' '}ويُربط معه أبوه وأجداده وأمه في الشجرة تلقائيًا ما دامت أسماؤهم متطابقة.
          </p>
        )}
        {staged && !relOpen && <button type="button" className="btn quiet" onClick={() => setRelOpen(true)}>لست في الملف، لكن قريبي فيه</button>}
        {(!staged || relOpen) && <>
        {staged && <p className="hint">اختر قريبًا موثّقًا في الملف وصلتك به أعلاه، ثم ابحث عنه في الشجرة. نضيفك بعد الاعتماد.</p>}
        <fieldset className="choice">
          <legend>ومن يقابله في شجرتنا؟</legend>
          <label className="choice-item"><input type="radio" name="target" checked={target === 'me'} onChange={() => setTarget('me')} /><span>أنا</span></label>
          {target !== 'me' && <label className="choice-item"><input type="radio" name="target" checked readOnly /><span>{target.nasab} · {target.title}</span></label>}
        </fieldset>
        <label className="field"><span>{staged ? 'ابحث عن قريب في الشجرة' : 'أو ابحث عن قريب في الشجرة'}</span><input value={targetQ} onChange={e => setTargetQ(e.target.value)} /></label>
        {targetHits.length > 0 && (
          <ul className="kids">
            {targetHits.slice(0, 8).map(h => (
              <li key={h.id}><button type="button" onClick={() => { setTarget(h); setTargetQ(''); }}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>
            ))}
          </ul>
        )}
        </>}
      </section>

      {/* D-295 (item 13): who he is comes first; then in one sentence what the import will do; then the file's facts and the decisions. */}
      {plan && <section className="flow"><p className="note">{summary}</p></section>}
      <section className="flow"><InFileSame pairs={p.inFileDuplicates} same={sameInFile} setSame={setSameInFile} people={p.people} /></section>
      <DecisionsList decisions={p.decisions ?? []} busy={deciding} onUndo={undo} focus={decFocus} />

      {plan && (
        <section className="flow" aria-labelledby="plan-h">
          <h2 id="plan-h" className="subtitle">ما سيحدث عند الاستيراد</h2>
          {plan.earlierPending && <p className="alert" role="alert">استيرادك السابق ما زال ينتظر تأكيد ربطه بالشجرة، فمن فيه لا يُعدّون في الشجرة بعد وسيُضافون مكررين. أكّده أولًا من <a href="/confirmations">التأكيدات المنتظرة</a> ثم عُد.</p>}
          {/* D-152: optional, for accuracy: who the file's root is in the tree; then only full lineages up to it match. */}
          {plan.root && <RootQuestion root={plan.root} pick={rootPick} setPick={setRootPick} />}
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

          {/* D07, F1-01…F1-03: the new people, each told apart by names and years; picked for one decision, or deferred
              one by one with a reason. «أراجعهم اسمًا اسمًا» keeps the per-person choice and corrections (D-149). */}
          <ReviewList id="new" title="الجدد: غير الموجودين في الشجرة" list="newPeople" rows={newMode === 'all' ? newShown : []} all={newAll.map(x => x.xref)} total={newTotal} sel={sel} setSel={pickRows} busy={deciding}
            onMore={moreNew} onDefer={deferOne}>
            <fieldset className="choice flow">
              <legend className="sr">ماذا تفعل بهم عند الاستيراد؟</legend>
              <label className="choice-item"><input type="radio" name="new" checked={newMode === 'all'} onChange={() => setNewMode('all')} /><span>أضفهم جميعًا</span></label>
              <label className="choice-item"><input type="radio" name="new" checked={newMode === 'none'} onChange={() => { pickRows(null); setNewMode('none'); }} /><span>لا تضف أحدًا منهم</span></label>
              <label className="choice-item"><input type="radio" name="new" checked={newMode === 'pick'} onChange={() => { pickRows(null); setNewMode('pick'); }} /><span>أراجعهم اسمًا اسمًا</span></label>
              {newMode === 'all' && newShown.length > 0 && <p className="hint">كلهم يُضافون ما لم تقرر غير ذلك. علامة التحديد أدناه لاختيار من تقرر فيهم معًا (أضفهم، لا تضفهم، أجّلهم)، لا للإضافة.</p>}
              {newMode === 'pick' && <PickNew people={plan.newPeople} item={x => <NewPerson key={x.xref} x={x} on={!leaveOut.includes(x.xref)} edit={edits[x.xref]}
                setOn={v => setLeaveOut(l => v ? l.filter(y => y !== x.xref) : [...l, x.xref])} setEdit={e => setEdits(m => ({ ...m, [x.xref]: e }))} />} />}
            </fieldset>
          </ReviewList>
          <FamilyChoices people={plan.newPeople.filter(x => !newSkip.includes(x.xref))} family={plan.family ?? null} choices={families} setChoices={setFamilies} spousesOwn={spousesOwn} setSpousesOwn={setSpousesOwn} />
          <NamesList n={plan.unconnected.length} label="مستبعدون لعدم ارتباطهم بالعائلة" people={plan.unconnected}
            hint="لا يصل بينهم وبين أحد من العائلة في الملف أب أو أم أو زواج، فلا يُستوردون. حدّد جذر الملف في الشجرة أعلاه، أو صحّح الرابط في برنامج الشجرة ثم استورد الملف من جديد." />
          <NamesList n={plan.skipped.length} label="لن يُستوردوا (بلا اسم أو بلا جنس)" people={plan.skipped}
            hint="حدّد جنسهم في برنامج الشجرة ثم استورد الملف من جديد. من كان زوجًا أو زوجة في أسرة أُخذ جنسه منها." />
        </section>
      )}

      {asked.length > 0 && (
        <section className="flow" aria-labelledby="dup-h">
          <h2 id="dup-h" className="subtitle">الملتبسون: أشخاص قد يكونون في الشجرة من قبل ({num(askTotal)})</h2>
          <p className="hint">{plan ? 'لم نستطع الجزم فيهم: تتفق أسماؤهم في أقل من أربعة أسماء، أو يقابلهم أكثر من شخص.' : ''} «هو نفسه» يربطه بمن في الشجرة مع أبيه وأبنائه وزوجاته المتطابقين، ويُعتمد هذا الربط حين يؤكده صاحب السجل المسجّل أو قريبان له. أما من يُضاف جديدًا فيُنشأ سجله من الملف مباشرة، دون أن يُطلب من الأقارب تأكيده.</p>
          {/* F1-02: a decision on several at once (never «هو نفسه»: that is one person at a time). */}
          <label className="choice-item small"><input type="checkbox" checked={askAll} onChange={e => pickRows(e.target.checked ? { list: 'ask', xrefs: askX } : null)} /><span>حدّد الكل</span></label>
          {asked.map((x, i) => (
            <fieldset key={`${x.xref}${x.personId}`} className="choice">
              <legend>في الملف: <b>{x.fileNasab ?? x.name}</b><br />في الشجرة: <b>{x.nasab}</b> ({x.title})</legend>
              {asked.findIndex(y => y.xref === x.xref) === i && (
                <label className="choice-item small"><input type="checkbox" aria-label={`حدّد ${[x.fileNasab ?? x.nasab, x.file ? yearsOf(x.file) : ''].filter(Boolean).join(' · ')}`}
                  checked={!!askSel && askSel.xrefs.includes(x.xref)} onChange={e => toggleAsk(x.xref, e.target.checked)} /><span>حدّده مع غيره</span></label>
              )}
              <SameCompare x={x} />
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={same[x.xref] === x.personId} onChange={() => { setSkip(k => k.filter(y => y !== x.xref)); setSame(s => ({ ...s, [x.xref]: x.personId })); }} /><span>هو نفسه</span></label>
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={same[x.xref] !== x.personId && !skip.includes(x.xref)} onChange={() => { setKeptNew(k => [...k, x.xref]); setSkip(k => k.filter(y => y !== x.xref)); setSame(s => { const n = { ...s }; delete n[x.xref]; return n; }); }} /><span>شخص جديد</span></label>
              <label className="choice-item"><input type="radio" name={`d${x.xref}${x.personId}`} checked={skip.includes(x.xref)} onChange={() => { setSame(s => { const n = { ...s }; delete n[x.xref]; return n; }); setSkip(k => [...k.filter(y => y !== x.xref), x.xref]); }} /><span>أجّل هذا السجل <small className="hint">(لا يُضاف الآن، ويمكن إضافته لاحقًا)</small></span></label>
            </fieldset>
          ))}
        </section>
      )}

      {sel && sel.xrefs.length > 0 && (
        <BulkBar sel={sel} total={sel.list === 'ask' ? askTotal : newTotal} preview={bulk} error={reviewError} busy={deciding}
          onChoose={chooseBulk} onConfirm={confirmBulk} onBack={() => { setBulk(null); setReviewError(null); }} onClear={() => pickRows(null)} />
      )}
      {reviewError && !sel && <p className="alert" role="alert">{reviewError}</p>}

      {(!staged || plan) && <section className="flow">{countsCard}{issuesCard}{notImportedCard}</section>}

      <section className="flow">
        <p className="note">{plan ? '' : `في الملف ${num(c.individuals)} شخصًا. `}يتم كله دفعة واحدة، وإن تعذّر شيء لم يُستورد شيء.</p>
        {plan && (
          <details className="card imp-more">
            <summary>ماذا يحدث لكل شخص بعد الاعتماد؟</summary>
            <ul className="hint">
              <li><b>جديد:</b> يُنشأ سجله من الملف مباشرة، دون أن يُطلب من الأقارب تأكيده واحدًا واحدًا.</li>
              <li><b>مطابق:</b> يُربط بسجله الموجود، ولا يُنسخ.</li>
              <li><b>عند انضمامه:</b> يطالب كل شخص بمكانه وحسابه بعد التحقق منه.</li>
              <li><b>من ليس في الشجرة:</b> يمر نسبه بحوكمة العائلة قبل إثباته.</li>
            </ul>
          </details>
        )}
        <FindInFile id={p.id} />
        {error && <p className="alert" role="alert">{error}</p>}
        {errCode === 'draft_expired' && <a className="btn primary" href="/import">ارفع الملف من جديد</a>}
        <button type="button" className="btn primary" disabled={busy || !ready || !planCurrent || errCode === 'draft_expired'} onClick={() => void run(() => commitImport(p.id, anchorXref, targetId!, sameList, [...skip, ...newSkip], extras, plan?.planHash), setP)}>
          {busy ? 'جارٍ الاستيراد…' : p.blocking ? 'صحّح الملف أولًا' : !ready ? 'اختر من أنت في الملف أولًا' : planCurrent ? 'استورد' : 'جارٍ تحديث الخطة…'}
        </button>
        <button type="button" className="btn quiet" disabled={busy || errCode === 'draft_expired'} onClick={() => { setError(null); setDraftView(true); }}>احفظ مسودة وأكمل لاحقًا</button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(() => discardImport(p.id), () => { setStage(null); setP(null); })}>ألغِ ولا تستورد</button>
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
  const [links, setLinks] = useState<LinkRequestToVerify[]>([]);
  useEffect(() => { getPending().then(setList, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); }, []);
  useEffect(() => { pendingClaims().then(setClaims, () => setClaims([])); }, []);
  useEffect(() => { linkRequestsToVerify().then(v => setLinks(Array.isArray(v) ? v : []), () => setLinks([])); }, []);
  const answerLink = (id: string, a: 'yes' | 'no') => answerLinkRequest(id, a).then(
    r => setDone(d => ({ ...d, [id]: r.state === 'linked' ? 'تم الربط. شكرًا لك.' : 'لن يُربط. شكرًا لك.' })),
    () => setDone(d => ({ ...d, [id]: 'تعذّر الإرسال.' })));
  const answer = (id: string, a: 'yes' | 'dont_know' | 'not_him') => voteClaim(id, a).then(
    r => setDone(d => ({ ...d, [id]: a === 'not_him' ? 'شكرًا. سيراجع المشرف الطلب.' : r.state === 'verified' ? 'تم التحقق. شكرًا لك.' : 'سُجّل جوابك. شكرًا لك.' })),
    () => setDone(d => ({ ...d, [id]: 'تعذّر الإرسال.' })));
  if (error === 'out') return <Shell><section className="flow"><Title>لست داخلًا</Title><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  return (
    <Shell busy={!list && !error}>
      <section className="flow">
        <Title>تأكيدات بانتظارك</Title>
        {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال.</p>}
        {list && list.length === 0 && claims.length === 0 && links.length === 0 && <p className="lead">لا شيء ينتظر تأكيدك الآن.</p>}
        {/* D-293: a link between two families waits for this side's acceptance. */}
        {links.map(l => {
          const f = l.gender === 'f';
          return (
            <article key={l.id} className="card flow">
              <p className="lead">{l.self
                ? <>{l.author} يقول إنك {l.relation}، ويطلب ربط سجلّك في شجرته بسجلّك في عائلة {l.family}.</>
                : <>{l.author} يقول إن <b>{l.typed}</b> {l.relation}، ويطلب ربط{f ? 'ها' : 'ه'} بسجلّ{f ? 'ها' : 'ه'} في شجرة عائلة {l.family}.</>}</p>
              {l.candidate && !l.self && <p className="hint">السجل المطابق في شجرتكم: <a href={`/tree/${l.candidate.id}`}>{l.candidate.label}</a></p>}
              {l.matched && !l.candidate && !l.self && <p className="hint">وُجد في شجرتكم سجل مطابق لهذه الأسماء.</p>}
              {!l.matched && <p className="hint">لم نجد في شجرتكم سجلًا بهذه الأسماء. إن كان{f ? 'ت مسجّلة' : ' مسجّلًا'} باسم آخر فصحّحه ثم ارجع إلى هذه الصفحة.</p>}
              <p className="hint">يتم الربط بقبولك، ولا يرى صاحب الطلب من شجرتكم إلا ما تسمح به الخصوصية.</p>
              {done[l.id] ? <p className="note" role="status">{done[l.id]}</p> : (
                <>
                  {l.matched && <button type="button" className="btn primary" onClick={() => void answerLink(l.id, 'yes')}>{l.self ? 'نعم، أقبل الربط' : `نعم، ${f ? 'هي' : 'هو'}. أقبل الربط`}</button>}
                  <button type="button" className="btn quiet" onClick={() => void answerLink(l.id, 'no')}>{l.matched ? 'لا أوافق' : (f ? 'ليست عندنا' : 'ليس عندنا')}</button>
                </>
              )}
            </article>
          );
        })}
        {claims.map(c => (
          <article key={c.id} className="card flow">
            <p className="lead">{c.asChild
              ? <>{c.gender === 'f' ? 'تقول' : 'يقول'} <b>{c.nasab}</b> إن{c.gender === 'f' ? 'ها ابنة' : 'ه ابن'} {c.targetId ? <a href={`/tree/${c.targetId}`}>{c.father}</a> : c.father}، {c.gender === 'f' ? 'وليست' : 'وليس'} في الشجرة بعد. هل هذا صحيح؟</>
              : <>هل تعرف <b>{c.targetId ? <a href={`/tree/${c.targetId}`}>{c.nasab}</a> : c.nasab}</b>؟ يقول إنه ابن {c.father}.</>}</p>
            {(c.wave || c.expiresAt || c.inviteContext) && (
              <p className="hint">
                {[
                  c.wave ? `الموجة ${toArabicDigits(c.wave)}` : null,
                  c.expiresAt ? `تنتهي المهلة في ${formatDay(c.expiresAt)}` : null,
                  c.inviteContext?.via === 'family_link' ? 'عبر رابط العائلة'
                    : c.inviteContext?.via === 'personal_invite' ? (c.inviteContext.inviterRelation ? `بدعوة من ${c.inviteContext.inviterRelation}` : 'بدعوة خاصة') : null,
                ].filter(Boolean).join(' · ')}
              </p>
            )}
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
