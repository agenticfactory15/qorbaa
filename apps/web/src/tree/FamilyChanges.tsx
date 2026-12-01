import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { report } from '../moderation/api';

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

/** «اعتراض على التعديل» (ticket #147): goes to the moderators of this family. It changes nothing by itself. */
function Objection({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'correction' | 'abuse'>('correction');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string | null>(null);
  if (done) return <p className="hint" role="status">{done}</p>;
  if (!open) return <button type="button" className="link-btn muted-link" onClick={() => setOpen(true)}>اعتراض على التعديل</button>;
  const ok = reason.trim().length >= 3;
  return (
    <form className="flow" onSubmit={async e => { e.preventDefault(); try { await report('change', id, reason.trim(), kind); setDone('وصل اعتراضك إلى مشرف العائلة. شكرًا لك.'); } catch { setDone('تعذّر إرسال الاعتراض.'); } }}>
      <fieldset className="choice chips"><legend>سبب الاعتراض</legend>
        <label className="chip-item"><input type="radio" name={`obj-${id}`} checked={kind === 'correction'} onChange={() => setKind('correction')} /> المعلومة غير صحيحة</label>
        <label className="chip-item"><input type="radio" name={`obj-${id}`} checked={kind === 'abuse'} onChange={() => setKind('abuse')} /> إساءة متعمدة</label>
      </fieldset>
      <label className="field"><span>اكتب السبب باختصار</span><input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></label>
      <div className="actions">
        <button type="submit" className="btn quiet small" disabled={!ok}>{ok ? 'أرسل' : 'اكتب السبب أولًا'}</button>
        <button type="button" className="btn quiet small" onClick={() => setOpen(false)}>تراجع</button>
      </div>
    </form>
  );
}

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
      <h1 className="title" id="family-changes">تعديلات الشجرة</h1>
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
          <Objection id={x.id} />
        </li>
      ))}</ul>}
      {items && next && <button type="button" className="btn quiet" disabled={busy} onClick={() => load(next)}>المزيد</button>}
      {items && items.length > 0 && <p className="hint" aria-live="polite">{AR(items.length)} {items.length === 1 ? 'تعديل معروض' : 'تعديلات معروضة'}{next ? '' : '، وهذا كل ما هنالك'}.</p>}
    </section>
  );
}

/** Owner, 2026-12-01: «التعديلات» is its own page, reached by a link in «عائلتي» (not listed inside «عائلتي»). */
export function FamilyChangesPage({ search }: { search: string }) {
  const familyId = new URLSearchParams(search).get('family');
  return (
    <section className="flow">
      {familyId ? <FamilyChangesSection familyId={familyId} /> : <p className="alert" role="alert">لم نجد العائلة.</p>}
      <a className="btn quiet" href="/tree">رجوع إلى الشجرة</a>
    </section>
  );
}
