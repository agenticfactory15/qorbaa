import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { CitedText } from './Wiki';
import type { Ref } from './api';

// #84 (owner, 2026-11-18): a person's biography in its natural place, his page, with links to outside photos,
// documents and videos (nothing is uploaded). A short summary and a few links first; the rest behind «المزيد»; the
// editor folded away. Built on the family wiki's revisions: every change has a reason and stays in the history.

export interface Bio { can: boolean; own: boolean; bio: { body: string; refs: Ref[]; author: string | null; updatedAt: string; revisions: number } | null }
interface Row { id: string; at: string; reason: string; source: string | null; author: string | null; current: boolean }
const KIND: Record<NonNullable<Ref['kind']>, string> = { photo: 'صورة', document: 'وثيقة', video: 'فيديو', other: 'رابط' };
const SUMMARY = 280;

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new ApiError(r?.status ?? 0, (j as { error?: string } | null)?.error ?? 'error');
  return j as T;
}
const ERR: Record<string, string> = { gov_pending: 'أُرسل للمراجعة حسب إعدادات العائلة، ويُنشر بعد اعتماد المشرف. تابعه في «طلباتي».', reason_required: 'اكتب سبب التعديل (كلمتين على الأقل).', refs_invalid: 'رابط غير صالح: يبدأ بـ https:// ويقود إلى صفحة أو ملف على الإنترنت.', link_required: 'لكل مرجع هنا رابط.', citation_invalid: 'رقم إحالة في النص لا يقابله رابط.', body_invalid: 'النص أطول من المسموح (١٠٬٠٠٠ حرف).', bio_his_own: 'هذه سيرة مسجّل في قُربى، يكتبها هو.' };

function LinkLine({ r }: { r: Ref }) {
  // Links open outside, never with the opener's access; only http and https are accepted by the server.
  return <a href={r.url ?? '#'} target="_blank" rel="noopener noreferrer nofollow" className="bio-link">
    <span className="k">{KIND[r.kind ?? 'other']}</span><b>{r.title}</b>{r.note && <small>{r.note}</small>}
  </a>;
}

/** The biography and what this viewer may do with it (D-151: the tree card shows a link only when there is one). */
export const getBio = (personId: string) => call<Bio>(`persons/${personId}/bio`);

export function BioCard({ personId, name, his, startEdit = false, full = false, onChanged }: { personId: string; name: string; his: string; startEdit?: boolean; full?: boolean; onChanged?: (b: Bio) => void }) {
  const [d, setD] = useState<Bio | null>(null);
  const [more, setMore] = useState(full);
  const [edit, setEdit] = useState(startEdit);
  useEffect(() => {
    setD(null); setMore(full); setEdit(startEdit);
    // The tree's older tests answer its requests in order; they opt in to these (see TreeScreen KinSection).
    if (import.meta.env.MODE === 'test' && !(globalThis as { __kinFetch?: boolean }).__kinFetch) return;
    getBio(personId).then(setD, () => setD(null));
  }, [personId]);
  if (!d) return null;
  const b = d.bio;
  if (!b?.body && !b?.refs.length && !d.can) return null;
  const long = (b?.body.length ?? 0) > SUMMARY || (b?.refs.length ?? 0) > 2;
  return (
    <section className="card flow bio" aria-labelledby={`bio-${personId}`}>
      <h2 id={`bio-${personId}`} className="subtitle">{`سيرت${his}`}</h2>
      {b?.body ? (more ? <p className="bio-text"><CitedText body={b.body} refs={b.refs} prefix={`bio-${personId}`} /></p> : <p className="bio-text">{b.body.length > SUMMARY ? `${b.body.slice(0, SUMMARY).trim()}…` : b.body}</p>)
        : <p className="hint">{d.own ? 'لم تكتب سيرتك بعد.' : `لم تُكتب سيرة ${name} بعد.`}</p>}
      {b && b.refs.length > 0 && <ol className="bio-links">{(more ? b.refs : b.refs.slice(0, 2)).map((r, i) => <li key={i} id={`bio-${personId}-${i + 1}`}><LinkLine r={r} /></li>)}</ol>}
      {long && <button type="button" className="linkish" aria-expanded={more} onClick={() => setMore(m => !m)}>{more ? 'أقل' : `المزيد${b && b.refs.length > 2 ? ` (${AR(b.refs.length)} روابط)` : ''}`}</button>}
      {b && <small className="hint">آخر تعديل{b.author ? ` من ${b.author}` : ''} · {AR(b.revisions)} {b.revisions === 1 ? 'نسخة' : 'نسخ'}</small>}
      {d.can && !edit && <button type="button" className="btn quiet small" onClick={() => setEdit(true)}>{b?.body ? 'عدّل السيرة' : d.own ? 'اكتب سيرتك' : 'اكتب سيرته'}</button>}
      {edit && <BioEditor personId={personId} own={d.own} start={b} onSaved={x => { setD(x); setEdit(false); onChanged?.(x); }} onCancel={() => setEdit(false)} />}
      {b && <BioHistory personId={personId} />}
    </section>
  );
}

function BioEditor({ personId, own, start, onSaved, onCancel }: { personId: string; own: boolean; start: Bio['bio']; onSaved: (b: Bio) => void; onCancel: () => void }) {
  const [body, setBody] = useState(start?.body ?? '');
  const [links, setLinks] = useState<Ref[]>(start?.refs ?? []);
  const [reason, setReason] = useState('');
  const [source, setSource] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, k: keyof Ref, v: string) => setLinks(l => l.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(await call<Bio>(`persons/${personId}/bio`, 'PUT', { body, reason: reason || undefined, source: source || undefined, refs: links.filter(l => l.title || l.url).map(l => ({ title: l.title, url: l.url, kind: l.kind, note: l.note })) })); }
    catch (e) { setErr(e instanceof ApiError ? ERR[e.code] ?? 'تعذّر الحفظ. حاول مرة أخرى.' : 'تعذّر الحفظ.'); }
    finally { setBusy(false); }
  };
  return (
    <form className="flow bio-edit" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label className="field"><span>السيرة</span><textarea rows={8} value={body} maxLength={10000} onChange={e => setBody(e.target.value)} placeholder="ما يعرفه الأقارب عنه: نشأته، عمله، ما عُرف به…" /></label>
      {!own && <label className="field"><span>سبب التعديل</span><input value={reason} onChange={e => setReason(e.target.value)} placeholder="مثل: إضافة ما رواه العم" required /></label>}
      <details className="adv"><summary>روابط الصور والوثائق والفيديو ({AR(links.length)})</summary>
        <p className="hint">روابط إلى ما هو منشور على الإنترنت فقط؛ لا يُرفع شيء إلى قُربى. اكتب [١] في النص لتحيل إلى الرابط الأول.</p>
        {links.map((r, i) => (
          <fieldset key={i} className="link-row">
            <legend>رابط {AR(i + 1)}</legend>
            <label className="field"><span>العنوان</span><input value={r.title} onChange={e => set(i, 'title', e.target.value)} /></label>
            <label className="field"><span>الرابط</span><input type="url" dir="ltr" inputMode="url" value={r.url ?? ''} onChange={e => set(i, 'url', e.target.value)} placeholder="https://" /></label>
            <label className="field"><span>النوع</span><select value={r.kind ?? 'other'} onChange={e => set(i, 'kind', e.target.value)}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="field"><span>وصف (اختياري)</span><input value={r.note ?? ''} onChange={e => set(i, 'note', e.target.value)} /></label>
            <button type="button" className="btn quiet small" onClick={() => setLinks(l => l.filter((_, j) => j !== i))}>احذف الرابط</button>
          </fieldset>
        ))}
        <button type="button" className="btn quiet small" onClick={() => setLinks(l => [...l, { title: '', author: null, page: null, url: '', kind: 'photo' }])}>أضف رابطًا</button>
      </details>
      <details className="adv"><summary>المصدر (اختياري)</summary><label className="field"><span>من أين هذه المعلومات؟</span><input value={source} onChange={e => setSource(e.target.value)} /></label></details>
      {err && <p className="alert" role="alert">{err}</p>}
      <div className="actions"><button type="submit" className="btn primary" disabled={busy}>{busy ? 'نحفظ…' : 'احفظ'}</button><button type="button" className="btn quiet" onClick={onCancel}>إلغاء</button></div>
    </form>
  );
}

function BioHistory({ personId }: { personId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  return (
    <details className="adv" onToggle={e => { if ((e.target as HTMLDetailsElement).open && !rows) call<Row[]>(`persons/${personId}/bio/history`).then(setRows, () => setRows([])); }}>
      <summary>سجل التعديلات</summary>
      {!rows ? <p className="hint">لحظة…</p> : <ul className="hist">{rows.map(r => <li key={r.id}><b>{r.reason}</b><small>{r.author ?? '—'} · {new Date(r.at).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab')}{r.source ? ` · المصدر: ${r.source}` : ''}{r.current ? ' · الحالية' : ''}</small></li>)}</ul>}
    </details>
  );
}
