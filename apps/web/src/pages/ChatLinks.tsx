import { useEffect, useState } from 'react';
import { ApiError } from '../auth/api';

// #87: the family's WhatsApp group link, and the branches' links the member belongs to. Only links: Qorbaa moves,
// keeps and sends no messages. Seeing and setting are separate (the server decides both).

interface Chat { family: { url: string | null; canEdit: boolean }; branches: { headPersonId: string; name: string; url: string; canEdit: boolean }[]; canAddFor: { headPersonId: string; name: string }[] }
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new ApiError(r?.status ?? 0, (j as { error?: string } | null)?.error ?? 'error');
  return j as T;
}

export function ChatLinks({ groupId }: { groupId: string }) {
  const [c, setC] = useState<Chat | null>(null);
  const [edit, setEdit] = useState<{ head: string | null; url: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { call<Chat>(`groups/${groupId}/chat`).then(setC, () => setC(null)); }, [groupId]);
  if (!c) return null;
  const save = async (head: string | null, url: string | null) => {
    setErr(null);
    try { setC(await call<Chat>(`groups/${groupId}/chat`, 'PUT', { head, url })); setEdit(null); }
    catch (e) { setErr(e instanceof ApiError && e.code === 'link_invalid' ? 'رابط غير صالح: انسخ رابط الدعوة من واتساب، ويبدأ بـ https://chat.whatsapp.com/' : 'تعذّر الحفظ.'); }
  };
  const open = (url: string, label: string) => <a className="btn quiet small" href={url} target="_blank" rel="noopener noreferrer">{label}</a>;
  const unlinked = c.canAddFor.filter(h => !c.branches.some(b => b.headPersonId === h.headPersonId));
  return (
    <div className="flow chat-links">
      <p className="hint">رابط مجموعة واتساب، إن وُجدت. قُربى لا ينقل الرسائل ولا يحفظها ولا يرسل شيئًا.</p>
      {c.family.url ? open(c.family.url, 'مجموعة العائلة على واتساب') : <p className="hint">لا رابط لمجموعة العائلة.{c.family.canEdit ? '' : ' يضعه مشرف العائلة.'}</p>}
      {c.family.canEdit && <button type="button" className="linkish" onClick={() => setEdit({ head: null, url: c.family.url ?? '' })}>{c.family.url ? 'غيّر رابط العائلة' : 'ضع رابط مجموعة العائلة'}</button>}
      {c.branches.map(b => <div key={b.headPersonId} className="chat-row">{open(b.url, `مجموعة أسرة ${b.name}`)}{b.canEdit && <button type="button" className="linkish" onClick={() => setEdit({ head: b.headPersonId, url: b.url })}>غيّر</button>}</div>)}
      {unlinked.length > 0 && <details className="adv"><summary>رابط لمجموعة أسرتك</summary>
        <ul className="menu-list">{unlinked.map(h => <li key={h.headPersonId}><button type="button" onClick={() => setEdit({ head: h.headPersonId, url: '' })}>أسرة {h.name}</button></li>)}</ul>
      </details>}
      {edit && <form className="flow" onSubmit={e => { e.preventDefault(); void save(edit.head, edit.url.trim()); }}>
        <label className="field"><span>رابط الدعوة إلى المجموعة</span><input type="url" dir="ltr" inputMode="url" value={edit.url} onChange={e => setEdit({ ...edit, url: e.target.value })} placeholder="https://chat.whatsapp.com/…" /></label>
        {err && <p className="alert" role="alert">{err}</p>}
        <div className="actions"><button type="submit" className="btn primary small">احفظ</button>{edit.url && <button type="button" className="btn quiet small" onClick={() => void save(edit.head, null)}>احذف الرابط</button>}<button type="button" className="btn quiet small" onClick={() => setEdit(null)}>إلغاء</button></div>
      </form>}
    </div>
  );
}
