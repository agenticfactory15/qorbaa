import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';

// #86 (owner, 2026-11-18): «تعديلاتي», the changes I made to the tree and where each stands. Read only: it answers
// nothing and changes nothing in how changes are confirmed. A short list; the fields that changed behind «التفاصيل».

export interface MyChange {
  id: string; kind: string; label: string; at: string; state: 'applied' | 'pending' | 'rejected' | 'reverted';
  person: { personId: string; name: string; removed: boolean } | null; added: { personId: string; name: string } | null;
  reason: string | null; confirmations: { yes: number; need: number } | null; refused: string | null;
  diff: { field: string; before: string; after: string }[];
}
export async function getMyChanges(): Promise<MyChange[]> {
  const r = await fetch('/api/changes/mine', { credentials: 'same-origin' });
  if (!r.ok) throw new ApiError(r.status, r.status === 401 ? 'unauthorized' : `http_${r.status}`);
  return r.json() as Promise<MyChange[]>;
}

const STATE: Record<MyChange['state'], string> = { applied: 'اعتُمد', pending: 'بانتظار التأكيد', rejected: 'رُفض', reverted: 'تُراجع عنه' };
const FILTERS: [string, string][] = [['all', 'الكل'], ['pending', 'بانتظار'], ['rejected', 'مرفوضة']];
const date = (iso: string) => new Date(iso).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' });

export function MyEdits() {
  const [list, setList] = useState<MyChange[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const load = () => { setErr(null); getMyChanges().then(setList, e => setErr(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); };
  useEffect(load, []);
  if (err === 'out') return <Shell><section className="flow"><h1 className="title">تعديلاتي</h1><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  const shown = (list ?? []).filter(x => filter === 'all' || x.state === filter);
  const waiting = (list ?? []).filter(x => x.state === 'pending').length;
  return (
    <Shell busy={!list && !err}>
      <section className="flow">
        <a className="back-link" href="/tree">الشجرة</a>
        <h1 className="title">تعديلاتي</h1>
        <p className="hint">ما غيّرته في الشجرة وحاله. للمتابعة فقط؛ التأكيد يبقى لمن يحق له. وما يحتاج موافقة غيرك تجده في <a href="/requests">طلباتي</a>.</p>
        {err === 'offline' && <p className="note" role="alert">تعذّر التحميل. <button type="button" className="btn quiet small" onClick={load}>أعد المحاولة</button></p>}
        {list && list.length > 0 && <>
          {waiting > 0 && <p className="lead">{AR(waiting)} {waiting === 1 ? 'تعديل ينتظر' : 'تعديلات تنتظر'} التأكيد.</p>}
          <div className="seg" role="tablist" aria-label="عرض">{FILTERS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
        </>}
        {list && list.length === 0 && <p className="hint">لم تعدّل شيئًا في الشجرة بعد.</p>}
        <ul className="edits">{shown.map(x => (
          <li key={x.id} className={`edit ${x.state}`}>
            <div className="edit-head">
              <b>{x.label}{x.added ? `: ${x.added.name}` : ''}</b>
              <span className={`state ${x.state}`}>{STATE[x.state]}</span>
            </div>
            <small className="hint">
              {x.person ? <>{x.added ? 'إلى ' : ''}{x.person.removed ? x.person.name : <a href={`/tree/${x.person.personId}`}>{x.person.name}</a>}{x.person.removed ? ' (لم يعد في الشجرة)' : ''} · </> : null}
              {date(x.at)}
              {x.confirmations ? ` · أكّد ${AR(x.confirmations.yes)} من ${AR(x.confirmations.need)}` : ''}
            </small>
            {x.refused && <small className="hint">{x.refused}</small>}
            {(x.diff.length > 0 || x.reason) && <details><summary>التفاصيل</summary>
              {x.reason && <p className="hint">السبب: {x.reason}</p>}
              {x.diff.length > 0 && <dl className="readout">{x.diff.map(d => <div key={d.field}><dt>{d.field}</dt><dd>{d.before} ← {d.after}</dd></div>)}</dl>}
            </details>}
          </li>
        ))}</ul>
      </section>
    </Shell>
  );
}
