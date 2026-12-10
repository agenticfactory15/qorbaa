import { useState, type ReactNode } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import type { Candidate, Decision, DecisionAction, Preview, ReviewRow, Side } from './api';

// WP1 import review (GEDCOM-IMPORT.md §8, #234 D07/D08/GAP-R6, F1-01…F1-10): rows told apart by names and years, a
// selection with one bulk bar that previews before it decides, the member's stored decisions with their undo, the
// «هو نفسه» comparison, the result of the commit and the items left to complete. Each control here calls the server.

const num = (n: number) => toArabicDigits(n);
export const yearsOf = (x: { birthYear?: number | null; deathYear?: number | null }) =>
  x.birthYear && x.deathYear ? `${num(x.birthYear)}–${num(x.deathYear)}` : x.birthYear ? num(x.birthYear) : x.deathYear ? `الوفاة ${num(x.deathYear)}` : '';

/** The rows picked for one decision: some rows of one list, or the whole list (when it is longer than what is shown). */
export interface Selection { list: string; xrefs: string[]; whole: boolean }
export const MAX_REASON = 200;

/** «أجّل» one row, with the member's reason (kept with the deferred item after the import). */
function DeferOne({ onSubmit, onCancel, busy }: { onSubmit: (reason: string) => void; onCancel: () => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <div className="imp-edit flow">
      <label className="field"><span>سبب التأجيل</span><input value={reason} maxLength={MAX_REASON} onChange={e => setReason(e.target.value)} placeholder="مثلًا: أسأل عنه أبي أولًا" /></label>
      <p className="hint">اختياري. لا يُضاف الآن، ويبقى لك بعد الاستيراد مع سببه لتكمله.</p>
      <div className="imp-actions">
        <button type="button" className="btn primary small" disabled={busy} onClick={() => onSubmit(reason.trim())}>أجّل هذا السجل مع السبب</button>
        <button type="button" className="btn quiet small" disabled={busy} onClick={onCancel}>رجوع</button>
      </div>
    </div>
  );
}

/**
 * D07: a list of the plan as a region named by its heading: its true total, its rows (a page at a time), a checkbox
 * per row and one for the whole list, and «أجّل» per row with a reason.
 */
export function ReviewList({ id, title, list, rows, total, sel, setSel, onMore, onDefer, busy, children }: {
  id: string; title: string; list: string; rows: ReviewRow[]; total: number; sel: Selection | null; setSel: (s: Selection | null) => void;
  onMore?: () => void; onDefer?: (xref: string, reason: string) => Promise<boolean>; busy: boolean; children?: ReactNode;
}) {
  const [deferring, setDeferring] = useState<string | null>(null);
  const mine = sel?.list === list ? sel : null;
  const on = (x: string) => !!mine && (mine.whole || mine.xrefs.includes(x));
  const all = !!mine && rows.length > 0 && (mine.whole || rows.every(r => mine.xrefs.includes(r.xref)));
  const toggle = (x: string, v: boolean) => {
    const base = mine ? (mine.whole ? rows.map(r => r.xref) : mine.xrefs) : [];
    const next = v ? [...new Set([...base, x])] : base.filter(y => y !== x);
    setSel(next.length ? { list, xrefs: next, whole: false } : null);
  };
  return (
    <section className="card flow" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className="subtitle">{title} ({num(total)})</h3>
      {children}
      {rows.length > 0 && (
        <>
          <label className="choice-item small"><input type="checkbox" checked={all} onChange={e => setSel(e.target.checked ? { list, xrefs: rows.map(r => r.xref), whole: total > rows.length } : null)} /><span>حدّد الكل</span></label>
          <ul className="imp-pick">
            {rows.map(r => (
              <li key={r.xref} className="flow">
                <div className="imp-row">
                  <label className="choice-item"><input type="checkbox" checked={on(r.xref)} onChange={e => toggle(r.xref, e.target.checked)} />
                    <span>{r.nasab}{yearsOf(r) ? <small className="hint"> · {yearsOf(r)}</small> : null}</span></label>
                  {onDefer && <button type="button" className="link-btn" aria-label={`أجّل ${r.nasab}`} aria-expanded={deferring === r.xref} onClick={() => setDeferring(deferring === r.xref ? null : r.xref)}>أجّل</button>}
                </div>
                {onDefer && deferring === r.xref && <DeferOne busy={busy} onCancel={() => setDeferring(null)} onSubmit={reason => { void onDefer(r.xref, reason).then(ok => { if (ok) setDeferring(null); }); }} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {rows.length > 0 && total > rows.length && (
        <div className="imp-actions">
          <p className="hint">يُعرض {num(rows.length)} من {num(total)}</p>
          {onMore && <button type="button" className="btn quiet small" disabled={busy} onClick={onMore}>اعرض المزيد</button>}
        </div>
      )}
    </section>
  );
}

const BULK: [DecisionAction, string][] = [['add', 'أضفهم'], ['leave_out', 'لا تضفهم'], ['defer', 'أجّلهم']];

/**
 * F1-02/F1-03: the action on the rows picked. Choosing it asks the server what it would do (how many, how many others
 * change list with them, and the rows with more than one candidate, which are left untouched); only «أكّد القرار»
 * stores it. No «هو نفسه» here: it is decided one person at a time (D-042).
 */
export function BulkBar({ sel, total, preview, error, busy, onChoose, onConfirm, onBack, onClear }: {
  sel: Selection; total: number; preview: { action: DecisionAction; count: number; dependents: number; ambiguous: string[] } | null; error: string | null; busy: boolean;
  onChoose: (a: DecisionAction) => void; onConfirm: () => void; onBack: () => void; onClear: () => void;
}) {
  const label = BULK.find(b => b[0] === preview?.action)?.[1];
  return (
    <div role="group" aria-label="الإجراء على المحدّدين" className="card flow imp-bulk">
      <p className="subtitle">{sel.whole ? `حدّدت القائمة كلها (${num(total)})` : `حدّدت ${num(sel.xrefs.length)}`}</p>
      {!preview ? (
        <div className="imp-actions">
          {BULK.map(([a, t]) => <button key={a} type="button" className="btn quiet small" disabled={busy} onClick={() => onChoose(a)}>{t}</button>)}
          <button type="button" className="link-btn" disabled={busy} onClick={onClear}>ألغِ التحديد</button>
        </div>
      ) : (
        <>
          <p className="note" role="status">
            «{label}»: سيشمل هذا {num(preview.count)}{preview.dependents ? `، ويتبعهم ${num(preview.dependents)} آخرون يتغيّر مكانهم معهم` : '، ولا يتغيّر غيرهم'}.
            {preview.ambiguous.length > 0 ? ` سيُترك ${num(preview.ambiguous.length)} دون تغيير لأن لكل منهم أكثر من مرشح؛ قرّر فيهم واحدًا واحدًا.` : ''}
          </p>
          <div className="imp-actions">
            <button type="button" className="btn primary small" disabled={busy} onClick={onConfirm}>أكّد القرار</button>
            <button type="button" className="btn quiet small" disabled={busy} onClick={onBack}>رجوع</button>
          </div>
        </>
      )}
      {error && <p className="alert" role="alert">{error}</p>}
    </div>
  );
}

const ACTION_TEXT: Record<DecisionAction, (n: string) => string> = {
  add: n => `اخترت إضافة ${n}`, leave_out: n => `اخترت ألا تضيف ${n}`, defer: n => `أجّلت ${n}`, skip: n => `تخطّيت ${n}`, same: n => `ربطت ${n} بمن في الشجرة`,
};

/** F1-04: his stored decisions (kept on the server until the import), each with its undo. */
export function DecisionsList({ decisions, busy, onUndo }: { decisions: Decision[]; busy: boolean; onUndo: (d: Decision) => void }) {
  if (!decisions.length) return null;
  return (
    <section className="card flow" aria-labelledby="dec-h">
      <h2 id="dec-h" className="subtitle">قراراتك</h2>
      <p className="hint">محفوظة لك ولو خرجت، وتُطبَّق عند الاستيراد. إلغاء أي قرار يعيد كل سجل كما كان.</p>
      <ul className="imp-pick">
        {decisions.map(d => (
          <li key={d.id} className="imp-row">
            <span>{ACTION_TEXT[d.action]?.(num(d.count)) ?? num(d.count)}{d.reason ? <small className="hint" style={{ display: 'block' }}>السبب: {d.reason}</small> : null}</span>
            <button type="button" className="btn quiet small" disabled={busy} onClick={() => onUndo(d)}>ألغِ القرار</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SideCard({ label, side, missing }: { label: string; side: Side | null | undefined; missing: string }) {
  return (
    <div role="group" aria-label={label} className="imp-side">
      <small>{label}</small>
      {side ? <>
        <b>{side.name}</b>
        <span>الأب: {side.father ?? 'غير مذكور'}</span>
        <span>{yearsOf(side) || 'بلا سنوات'}</span>
      </> : <span className="hint">{missing}</span>}
    </div>
  );
}

/** D-097: a «هو نفسه» question shows the file person beside the tree person, each with his father and years. */
export function SameCompare({ x }: { x: Candidate }) {
  if (!x.file && !x.tree) return null;
  return (
    <div className="imp-compare">
      <SideCard label="في الملف" side={x.file} missing="لا تفاصيل في الملف" />
      <SideCard label="في الشجرة" side={x.tree} missing="لا تظهر لك تفاصيل هذا السجل في الشجرة" />
    </div>
  );
}

/** F1-08: what the commit did (not what the file holds): created, linked to someone already there, deferred. */
export function CommitResult({ r }: { r: NonNullable<Preview['result']> }) {
  return (
    <section className="card flow" aria-labelledby="res-h">
      <h2 id="res-h" className="subtitle">نتيجة الاستيراد</h2>
      <div className="count-grid">
        <p><b>أُضيف {num(r.created ?? 0)}</b> شخصًا جديدًا</p>
        <p><b>رُبط {num(r.linked ?? 0)}</b> بمن كان في الشجرة{r.pendingLinks ? '، بعضهم بعد التأكيد' : ''}</p>
        {(r.deferred ?? 0) > 0 && <p><b>أُجّل {num(r.deferred!)}</b> لتكمله لاحقًا</p>}
        <p><b>{num(r.relations)}</b> رابطًا</p>
        {r.pendingLinks > 0 && <p><b>{num(r.pendingLinks)}</b> ربطًا بانتظار تأكيد</p>}
        {r.skipped > 0 && <p><b>{num(r.skipped)}</b> تُركوا لنقص الاسم أو الجنس</p>}
      </div>
    </section>
  );
}

/** GAP-R6 (2): the rows the import left for later, with the reason; they stay after the file itself is deleted. */
export function DeferredItems({ items }: { items: NonNullable<Preview['deferred']> }) {
  if (!items.length) return null;
  return (
    <section className="card flow" aria-labelledby="later-h">
      <h2 id="later-h" className="subtitle">بقي عليك إكمالها ({num(items.length)})</h2>
      <p className="hint">لم يُضافوا إلى الشجرة. متى تأكدت من أحدهم فأضفه من صفحة أبيه أو قريبه في الشجرة.</p>
      <ul className="issue-list">
        {items.map(d => <li key={d.xref}><b>{d.nasab ?? d.name}</b><span className="hint" style={{ display: 'block' }}>{d.reason}</span></li>)}
      </ul>
    </section>
  );
}
