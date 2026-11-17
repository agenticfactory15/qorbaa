import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { getHistory, getRevision, getSources, revertTo, type FamilyPage, type HistoryRow, type Narration, type Ref, type RevisionView } from './api';

// D-118 §4: family and tribe pages written like Wikipedia, text only. Citations [1] in the text point to the numbered
// references below it; differing narrations are shown side by side with their references and never resolved here;
// the history shows who changed what, when and why, with the differences, and any member can bring back an older
// version with a reason (no approval before ordinary edits; D-017).

const AR = (n: number) => toArabicDigits(n);
const CITE = /\[([0-9٠-٩]{1,2})\]/g;
const toNum = (s: string) => Number(s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));

/** The text with its citation marks as links to the references. */
export function CitedText({ body, refs, prefix = 'ref' }: { body: string; refs: Ref[]; prefix?: string }) {
  const out: ReactNode[] = []; let last = 0;
  for (const m of body.matchAll(CITE)) {
    const n = toNum(m[1]!);
    out.push(body.slice(last, m.index));
    out.push(n >= 1 && n <= refs.length
      ? <sup key={m.index} className="cite"><a href={`#${prefix}-${n}`} aria-label={`المرجع ${AR(n)}: ${refs[n - 1]!.title}`}>[{AR(n)}]</a></sup>
      : m[0]);
    last = m.index! + m[0].length;
  }
  out.push(body.slice(last));
  return <p className="post-body">{out}</p>;
}

export function RefLine({ r }: { r: Ref }) {
  return <>{r.author ? `${r.author}، ` : ''}<b>{r.title}</b>{r.page ? `، ص ${r.page}` : ''}{r.url && <> · <a href={r.url} target="_blank" rel="noopener noreferrer">الرابط</a></>}</>;
}

export function RefsList({ refs, prefix = 'ref' }: { refs: Ref[]; prefix?: string }) {
  if (!refs.length) return null;
  return (
    <section aria-labelledby={`${prefix}-h`}>
      <h3 id={`${prefix}-h`} className="subtitle small">المراجع</h3>
      <ol className="refs">{refs.map((r, i) => <li key={i} id={`${prefix}-${i + 1}`}><RefLine r={r} /></li>)}</ol>
    </section>
  );
}

export function Narrations({ list, refs }: { list: Narration[]; refs: Ref[] }) {
  if (!list.length) return null;
  return (
    <section className="flow narrations" aria-labelledby="narr-h">
      <h3 id="narr-h" className="subtitle small">روايات النسب</h3>
      <p className="hint">روايات مختلفة كما وردت في مصادرها. قُربى لا يرجّح بينها، ولا تغيّر شيئًا في الشجرة.</p>
      {list.map((n, i) => <div key={i} className="narration"><p>{n.text}</p>{n.refs.length > 0 && <p className="hint">{n.refs.map(k => <a key={k} href={`#ref-${k}`}>[{AR(k)}]</a>)}</p>}</div>)}
    </section>
  );
}

/** The references and narrations editor, next to the text being edited. */
export function RefsEditor({ refs, setRefs, narrations, setNarrations, insert }: { refs: Ref[]; setRefs: (r: Ref[]) => void; narrations: Narration[]; setNarrations: (n: Narration[]) => void; insert: (mark: string) => void }) {
  const [sources, setSources] = useState<{ id: string; title: string; author: string }[]>([]);
  useEffect(() => { getSources().then(v => setSources(Array.isArray(v) ? v : []), () => setSources([])); }, []);
  const upd = (i: number, k: keyof Ref, v: string) => setRefs(refs.map((r, j) => (j === i ? { ...r, [k]: v || null, ...(k === 'title' ? { title: v } : {}) } : r)));
  return (
    <div className="flow refs-editor">
      <p className="subtitle small">المراجع</p>
      <p className="hint">أضف المرجع، ثم اضغط «أدرج [رقم]» ليظهر رقمه في النص حيث المؤشر.</p>
      {refs.map((r, i) => (
        <fieldset key={i} className="card ref-row">
          <legend>المرجع {AR(i + 1)}</legend>
          <label className="field"><span>العنوان</span><input value={r.title} onChange={e => upd(i, 'title', e.target.value)} /></label>
          <div className="two-col">
            <label className="field"><span>المؤلف</span><input value={r.author ?? ''} onChange={e => upd(i, 'author', e.target.value)} /></label>
            <label className="field"><span>الصفحة</span><input value={r.page ?? ''} onChange={e => upd(i, 'page', e.target.value)} /></label>
          </div>
          <label className="field"><span>رابط (اختياري)</span><input dir="ltr" value={r.url ?? ''} onChange={e => upd(i, 'url', e.target.value)} placeholder="https://" /></label>
          <div className="row-btns">
            <button type="button" className="btn quiet small" onClick={() => insert(`[${AR(i + 1)}]`)}>أدرج [{AR(i + 1)}]</button>
            {i === refs.length - 1 && <button type="button" className="btn quiet small" onClick={() => setRefs(refs.slice(0, -1))}>احذف المرجع</button>}
          </div>
        </fieldset>
      ))}
      <div className="row-btns">
        <button type="button" className="btn quiet small" onClick={() => setRefs([...refs, { title: '', author: null, page: null, url: null }])}>أضف مرجعًا</button>
        {sources.length > 0 && (
          <label className="field compact"><span className="sr">من مراجع الأنساب</span>
            <select className="select" value="" onChange={e => { const s = sources.find(x => x.id === e.target.value); if (s) setRefs([...refs, { title: s.title, author: s.author, page: null, url: null, sourceId: s.id }]); }}>
              <option value="">من مراجع الأنساب…</option>{sources.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="subtitle small">روايات النسب (اختياري)</p>
      <p className="hint">إن اختلفت المصادر في النسب فاكتب كل رواية وحدها مع أرقام مراجعها، دون ترجيح.</p>
      {narrations.map((n, i) => (
        <div key={i} className="card flow">
          <label className="field"><span>الرواية {AR(i + 1)}</span><textarea className="textarea" rows={2} value={n.text} onChange={e => setNarrations(narrations.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /></label>
          <fieldset className="choice chips"><legend>مراجعها</legend>
            {refs.map((_, k) => <label key={k} className="chip-item"><input type="checkbox" checked={n.refs.includes(k + 1)} onChange={e => setNarrations(narrations.map((x, j) => (j === i ? { ...x, refs: e.target.checked ? [...x.refs, k + 1] : x.refs.filter(y => y !== k + 1) } : x)))} /><span>[{AR(k + 1)}]</span></label>)}
          </fieldset>
          <button type="button" className="btn quiet small" onClick={() => setNarrations(narrations.filter((_, j) => j !== i))}>احذف الرواية</button>
        </div>
      ))}
      <button type="button" className="btn quiet small" onClick={() => setNarrations([...narrations, { text: '', refs: [] }])}>أضف رواية</button>
    </div>
  );
}

/** Word-level differences between two texts (small pages: the longest common subsequence of words). */
export function diffWords(a: string, b: string): { t: 'same' | 'add' | 'del'; s: string }[] {
  const x = a.split(/(\s+)/), y = b.split(/(\s+)/);
  if (x.length * y.length > 4_000_000) return [{ t: 'del', s: a }, { t: 'add', s: b }];
  const L = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: { t: 'same' | 'add' | 'del'; s: string }[] = [];
  const push = (t: 'same' | 'add' | 'del', s: string) => { const l = out.at(-1); if (l && l.t === t) l.s += s; else out.push({ t, s }); };
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { push('same', x[i]!); i++; j++; } else if (L[i + 1]![j]! >= L[i]![j + 1]!) push('del', x[i++]!); else push('add', y[j++]!);
  }
  while (i < x.length) push('del', x[i++]!);
  while (j < y.length) push('add', y[j++]!);
  return out;
}

export function WikiHistory({ page, onChanged }: { page: FamilyPage; onChanged: (p: FamilyPage) => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [view, setView] = useState<RevisionView | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const load = () => getHistory(page.id).then(setRows, () => setRows([]));
  useEffect(() => { if (open && !rows) void load(); }, [open]);
  const n = page.about?.revisions ?? 0;
  if (!n) return null;
  return (
    <details className="card flow wiki-history" onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>سجل التعديلات ({AR(n)})</summary>
      <div ref={top} />
      {!rows && open && <p className="muted" role="status">لحظة…</p>}
      {rows?.map(r => (
        <div key={r.id} className={`hist-row${r.current ? ' current' : ''}`}>
          <p><b>{r.author ?? 'عضو'}</b> · {new Date(r.at).toLocaleDateString('ar-SA-u-ca-islamic-umalqura', { year: 'numeric', month: 'long', day: 'numeric' })}{r.current ? ' · النسخة الحالية' : ''}{r.reverts ? ' · استرجاع' : ''}</p>
          <p className="hint">السبب: {r.reason}{r.source ? ` · المصدر: ${r.source}` : ''}</p>
          <button type="button" className="link-btn" onClick={() => { setError(null); setReason(''); getRevision(page.id, r.id).then(setView, () => setView(null)); }}>الفروق</button>
          {view?.id === r.id && (
            <div className="flow diff-box">
              <p className="hint">{view.previous ? 'المحذوف مشطوب، والمضاف مظلل، مقارنةً بالنسخة السابقة.' : 'أول نسخة.'}</p>
              <p className="post-body diff">{diffWords(view.previous?.body ?? '', view.body).map((d, i) => d.t === 'same' ? <span key={i}>{d.s}</span> : d.t === 'add' ? <ins key={i}>{d.s}</ins> : <del key={i}>{d.s}</del>)}</p>
              {JSON.stringify(view.refs) !== JSON.stringify(view.previous?.refs ?? []) && <p className="hint">تغيّرت المراجع: {AR(view.previous?.refs.length ?? 0)} ← {AR(view.refs.length)}.</p>}
              {!r.current && (
                <form className="flow" onSubmit={e => { e.preventDefault(); revertTo(page.id, r.id, reason).then(p => { onChanged(p); setView(null); setRows(null); void load(); }, err => setError(err instanceof ApiError && err.code === 'reason_required' ? 'اكتب سبب الاسترجاع (٣ أحرف على الأقل).' : 'تعذّر الاسترجاع.')); }}>
                  <label className="field"><span>سبب الاسترجاع</span><input value={reason} onChange={e => setReason(e.target.value)} /></label>
                  {error && <p className="alert" role="alert">{error}</p>}
                  <button type="submit" className="btn quiet small" disabled={reason.trim().length < 3}>استرجع هذه النسخة</button>
                </form>
              )}
            </div>
          )}
        </div>
      ))}
      <p className="hint">كل تعديل محفوظ باسم كاتبه وسببه، ولا يُحذف شيء. للمحتوى المسيء: «إبلاغ».</p>
    </details>
  );
}
