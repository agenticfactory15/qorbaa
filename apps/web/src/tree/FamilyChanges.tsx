import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';

// «التعديلات» in «عائلتي»: what was changed in the family, read only. Everything shown (who, whom, values, kinship) is
// decided by the server for this viewer; this component only displays it and never decides what may be seen.

export interface FamilyChange {
  id: string; kind: string; label: string; at: string; state: 'applied' | 'reverted';
  person: { personId: string | null; name: string } | null;
  actor: { personId: string | null; name: string } | null;
  kinship: { scope: string; scopeLabel: string; title: string | null } | null;
  details: { diff: { field: string; before: string; after: string }[]; reason: string | null; revertedAt: string | null };
}
export interface FamilyChanges { familyId: string | null; items: FamilyChange[]; next: string | null }

export async function getFamilyChanges(family: string, cursor?: string | null): Promise<FamilyChanges> {
  const q = new URLSearchParams({ family, ...(cursor ? { cursor } : {}) });
  const r = await fetch(`/api/changes/family?${q}`, { credentials: 'same-origin' });
  if (!r.ok) throw new ApiError(r.status, `http_${r.status}`);
  const body = await r.json() as FamilyChanges;
  if (!body || !Array.isArray(body.items)) throw new ApiError(500, 'bad_response');
  return body;
}

const stamp = (iso: string) => new Date(iso).toLocaleString('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function FamilyChangesSection({ familyId }: { familyId: string }) {
  const [items, setItems] = useState<FamilyChange[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = (cursor?: string | null) => {
    setFailed(false); setBusy(true);
    getFamilyChanges(familyId, cursor).then(r => {
      setItems(prev => (cursor && prev ? [...prev, ...r.items.filter(x => !prev.some(y => y.id === x.id))] : r.items));
      setNext(r.next);
    }, () => setFailed(true)).finally(() => setBusy(false));
  };
  useEffect(() => { setItems(null); setNext(null); load(); }, [familyId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="card flow" aria-labelledby="family-changes">
      <h2 className="gen-lbl" id="family-changes">التعديلات</h2>
      <p className="hint">ما تغيّر في شجرة العائلة. للاطلاع فقط.</p>
      {failed && <p className="note" role="alert">تعذّر التحميل. <button type="button" className="btn quiet small" onClick={() => load(next)}>أعد المحاولة</button></p>}
      {!items && !failed && <p className="hint" aria-busy="true">لحظة…</p>}
      {items && items.length === 0 && <p className="hint">لا تعديلات بعد.</p>}
      {items && items.length > 0 && <ul className="edits">{items.map(x => (
        <li key={x.id} className={`edit ${x.state}`}>
          <div className="edit-head">
            <b>{x.label}</b>
            {x.state === 'reverted' && <span className="state reverted">تم التراجع</span>}
          </div>
          <small className="hint">
            {x.person && <>{x.person.personId ? <a href={`/tree/${x.person.personId}`}>{x.person.name}</a> : x.person.name} · </>}
            {x.actor && <>بواسطة {x.actor.personId ? <a href={`/tree/${x.actor.personId}`}>{x.actor.name}</a> : x.actor.name} · </>}
            {stamp(x.at)}
          </small>
          {x.kinship && <small className="hint">صلة القرابة الحالية: {[x.kinship.title, x.kinship.scopeLabel].filter(Boolean).join(' · ')}</small>}
          {(x.details.diff.length > 0 || x.details.reason || x.details.revertedAt) && <details><summary>التفاصيل</summary>
            {x.details.reason && <p className="hint">السبب: {x.details.reason}</p>}
            {x.details.diff.length > 0 && <dl className="readout">{x.details.diff.map(d => <div key={d.field}><dt>{d.field}</dt><dd>{d.before} ← {d.after}</dd></div>)}</dl>}
            {x.details.revertedAt && <p className="hint">تم التراجع عنه في {stamp(x.details.revertedAt)}.</p>}
          </details>}
        </li>
      ))}</ul>}
      {items && next && <button type="button" className="btn quiet" disabled={busy} onClick={() => load(next)}>المزيد</button>}
      {items && items.length > 0 && <p className="hint" aria-live="polite">{AR(items.length)} {items.length === 1 ? 'تعديل معروض' : 'تعديلات معروضة'}{next ? '' : '، وهذا كل ما هنالك'}.</p>}
    </section>
  );
}
