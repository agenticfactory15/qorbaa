import { useEffect, useState } from 'react';
import { InviteButton } from './TreeActions';
import { limitedRelatives, resolveLimitedLink, undoLimitedLink } from './api';

import { RelativeFamilyMatch } from './RelativeFamilyMatch';

export function FamilyConnections() {
  const [view, setView] = useState<Awaited<ReturnType<typeof limitedRelatives>> | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => { limitedRelatives().then(setView, () => setError(true)); }, []);

  async function undo(id: string) {
    setBusy(true); setError(false);
    try {
      await undoLimitedLink(id);
      setPending(null);
      setView(await limitedRelatives());
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <section className="flow">
    <a className="back-link" href="/tree">العودة إلى الشجرة</a>
    <h1 className="title">الأقارب المقرّبون عبر العائلات</h1>
    {error && <p className="alert" role="alert">تعذّر إكمال الطلب. أعد فتح الصفحة للمحاولة.</p>}
    {!view && !error && <p role="status">لحظة…</p>}
    {view?.relatives.length === 0 && <p className="hint">لا توجد صلات بعائلات أخرى تظهر لك الآن.</p>}
    {view?.relatives.map(p => <article key={p.id} className="card flow">
      <b>{p.name}</b><p className="hint">{p.relation}</p>
      {p.invitable && <InviteButton personId={p.id} label="أرسل دعوة خاصة" />}
    </article>)}
    {view && view.changes.length > 0 && <h2 className="subtitle">الصلات التي أضفتها</h2>}
    {view?.changes.map(change => <div key={change.id} className="card flow">
      <p>{change.relation}</p>
      {pending === change.id ? <div className="chips-row">
        <button type="button" className="btn quiet danger" disabled={busy} onClick={() => void undo(change.id)}>أكّد فك الصلة</button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => setPending(null)}>إلغاء</button>
      </div> : <button type="button" className="btn quiet" onClick={() => setPending(change.id)}>تراجع عن الربط</button>}
    </div>)}
    {view && view.pending.length > 0 && <h2 className="subtitle">أقارب أضفتهم بانتظار المطابقة</h2>}
    {view?.pending.map(entry => <RelativeFamilyMatch key={entry.id} nodeId={entry.node} family={entry.family} initialAncestors={entry.ancestors} label={entry.name}
      allowFamilyOnly resolve={(_, familyId, ancestors, link, familyOnly) => resolveLimitedLink(entry.id, familyId, ancestors, link, familyOnly)}
      onLinked={() => limitedRelatives().then(setView, () => setError(true))} />)}
  </section>;
}
