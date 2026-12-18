import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../auth/api';
import { relativesErrorText, type EndReason, type PersonRelation, type RelationsApi } from './api';

// D-313 (owner, 2026-12-19): «علاقاته» in a person's edit screen. A wrong link is undone without removing anyone
// («ليست صحيحة»), and a marriage that ended is recorded as ended. Allowed at once to the family's moderators, the platform
// admin and whoever added the link (the server decides; a row he may not correct shows no buttons). A disputed link is shown,
// never settled here.

const END: { v: EndReason; label: string }[] = [
  { v: 'divorce', label: 'طلاق' }, { v: 'khul', label: 'خلع' }, { v: 'death', label: 'وفاة' }, { v: 'annulment', label: 'فسخ' }, { v: 'unknown', label: 'لا أعرف' },
];

function kindLabel(kind: PersonRelation['kind'], she: boolean): string {
  switch (kind) {
    case 'father': return she ? 'أبوها' : 'أبوه';
    case 'mother': return she ? 'أمها' : 'أمه';
    case 'child': return she ? 'من أبنائها' : 'من أبنائه';
    case 'spouse': return she ? 'زوجها' : 'زوجته';
    case 'milk_mother': return she ? 'أمها من الرضاعة' : 'أمه من الرضاعة';
    case 'milk_child': return 'رضيع';
  }
}

function errorText(e: unknown): string {
  const code = e instanceof ApiError ? e.code : 'offline';
  if (code === 'not_allowed') return 'لا يصحّح هذه العلاقة إلا مشرف العائلة أو من أضافها.';
  if (code === 'disputed') return 'على هذه العلاقة خلاف مسجّل، فلا تُغيَّر من هنا.';
  if (code === 'already_ended') return 'سُجّل انتهاء هذا الزواج من قبل.';
  return relativesErrorText(code);
}

export function RelationsFix({ personId, gender, api, onChanged }: { personId: string; gender: 'm' | 'f'; api: RelationsApi; onChanged?: () => void }) {
  const she = gender === 'f';
  const [list, setList] = useState<PersonRelation[] | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: 'remove' | 'end' } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => { api.list(personId).then(setList, () => setList([])); }, [api, personId]);
  useEffect(load, [load]);

  async function run(r: PersonRelation, action: () => Promise<unknown>, message: string) {
    setBusy(true); setError(null);
    try {
      await action();
      setOpen(null); setReason('');
      setDone(message);
      load();
      onChanged?.();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  if (!list?.length) return null;
  return (
    <section className="edit-section flow" aria-labelledby="facts-h-links">
      <h3 id="facts-h-links" className="edit-section-title">{she ? 'علاقاتها' : 'علاقاته'}</h3>
      <p className="hint">إن كانت علاقة مسجّلة بالخطأ فاختر «ليست صحيحة»: تُفك وحدها، ولا يُحذف أحد. ثم أضف الصحيح من «أضف صلة قرابة».</p>
      <ul className="flow" role="list">
        {list.map(r => (
          <li key={r.id} className="card flow" data-testid={`rel-${r.id}`}>
            <p><span className="muted">{kindLabel(r.kind, she)}:</span> <b>{r.name}</b>
              {r.ended && <> · <span className="muted">انتهى الزواج</span></>}
              {r.disputed && <> · <span className="muted">عليها خلاف مسجّل</span></>}</p>
            {r.canFix && open?.id !== r.id && (
              <p className="chips-row">
                <button type="button" className="btn quiet small" onClick={() => { setOpen({ id: r.id, mode: 'remove' }); setReason(''); setError(null); setDone(null); }}>ليست صحيحة</button>
                {r.kind === 'spouse' && !r.ended && (
                  <button type="button" className="btn quiet small" onClick={() => { setOpen({ id: r.id, mode: 'end' }); setError(null); setDone(null); }}>انتهى الزواج</button>
                )}
              </p>
            )}
            {open?.id === r.id && open.mode === 'remove' && (
              <div className="flow">
                <p>تُفك علاقة «{kindLabel(r.kind, she)}: {r.name}» وحدها، ويبقى الاثنان في الشجرة.</p>
                <label className="field"><span>السبب <small className="muted">(اختياري)</small></span>
                  <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
                <p className="chips-row">
                  <button type="button" className="btn primary small" disabled={busy}
                    onClick={() => void run(r, () => api.remove(personId, r.id, reason.trim()), 'فُكّت العلاقة.')}>نعم، ليست صحيحة</button>
                  <button type="button" className="btn quiet small" disabled={busy} onClick={() => setOpen(null)}>رجوع</button>
                </p>
              </div>
            )}
            {open?.id === r.id && open.mode === 'end' && (
              <div className="flow">
                <p>كيف انتهى الزواج؟ يبقى مسجّلًا، ويبقى الأبناء مرتبطين بأمهم.</p>
                <p className="chips-row">
                  {END.map(x => (
                    <button key={x.v} type="button" className="btn quiet small" disabled={busy}
                      onClick={() => void run(r, () => api.end(personId, r.id, x.v), 'سُجّل انتهاء الزواج.')}>{x.label}</button>
                  ))}
                  <button type="button" className="btn quiet small" disabled={busy} onClick={() => setOpen(null)}>رجوع</button>
                </p>
              </div>
            )}
          </li>
        ))}
      </ul>
      {done && <p className="hint" role="status">{done}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
    </section>
  );
}
