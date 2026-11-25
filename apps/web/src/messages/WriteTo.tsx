import { useState } from 'react';
import { ApiError } from '../auth/api';
import { openKin } from './api';

// «راسله» / «راسليها» (owner, 2026-11-25): a named conversation with one relative, opened (or continued) from the
// place where the person appears. Callers render it only when the server said the viewer may write to that person
// (`canMessage`); the server refuses anyway (blocks and audiences stay silent). It never writes anything by itself:
// a draft is only put in the box of the conversation, for the sender to edit and send.

/** The conversation page, with an optional draft that is shown in the message box and never sent automatically. */
export const threadHref = (id: string, draft?: string) => `/messages/${id}${draft ? `?draft=${encodeURIComponent(draft)}` : ''}`;

export function WriteTo({ personId, gender, draft, label, className = 'btn quiet small', menu }: { personId: string; gender: 'm' | 'f'; draft?: string; label?: string; className?: string; menu?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const text = label ?? (gender === 'f' ? 'راسليها' : 'راسله');
  const go = async () => {
    if (busy) return; setBusy(true); setErr(false);
    try { const t = await openKin(personId, true); location.assign(threadHref(t.id, draft)); }
    catch (x) { setErr(true); setBusy(false); void (x instanceof ApiError); }
  };
  return (
    <>
      <button type="button" className={className} role={menu ? 'menuitem' : undefined} disabled={busy} onClick={() => void go()}>{text}</button>
      {err && <span className="hint" role="alert">لا يمكنك مراسل{gender === 'f' ? 'تها' : 'ته'} الآن.</span>}
    </>
  );
}
