// #154 §3 «لدي صورة للشجرة»: send a clear photo of the family tree (and a note) to the platform's team, then follow it.
import { useEffect, useState } from 'react';
import { ApiError } from '../auth/api';

interface Req { id: string; note: string | null; state: 'open' | 'in_progress' | 'done' | 'declined' | 'withdrawn'; answer: string | null; createdAt: string; image: boolean }
const STATE: Record<Req['state'], string> = { open: 'أُرسل وينتظر الفريق', in_progress: 'يعمل عليه الفريق', done: 'أُنجز', declined: 'تعذّر', withdrawn: 'سحبته' };
const MAX = 8 * 1024 * 1024;

async function mine(): Promise<Req[]> {
  const r = await fetch('/api/help/tree-photo', { credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) throw new ApiError(r?.status ?? 0, 'failed');
  return r.json() as Promise<Req[]>;
}

export function TreePhotoPage() {
  const [list, setList] = useState<Req[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sent, setSent] = useState(false);
  const load = () => mine().then(setList, () => setList([]));
  useEffect(() => { void load(); }, []);
  async function send() {
    if (!file) return;
    if (file.size > MAX) { setMsg({ ok: false, text: 'الصورة أكبر من ٨ ميجابايت. صغّرها أو صوّرها بدقة أقل.' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(`/api/help/tree-photo?note=${encodeURIComponent(note.trim())}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream' }, body: file });
      const j = await r.json().catch(() => null) as { error?: string } | null;
      if (!r.ok) throw new ApiError(r.status, j?.error ?? 'failed');
      setMsg({ ok: true, text: 'أُرسلت الصورة إلى فريق قُربى. نخبرك حين يبدأ العمل عليها.' }); setSent(true); setFile(null); setNote(''); void load();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setMsg({ ok: false, text: code === 'photo_invalid' ? 'اختر صورة بصيغة JPG أو PNG أو WebP.' : code === 'photo_too_large' ? 'الصورة أكبر من ٨ ميجابايت.' : code === 'too_many' ? 'أرسلت عدة صور اليوم. أعد المحاولة غدًا.' : 'تعذّر الإرسال. أعد المحاولة.' });
    } finally { setBusy(false); }
  }
  const requests = list && list.length > 0 && <div className="card flow">
    <h2 className="subtitle">طلباتك</h2>
    <ul className="edits">{list.map(x => (
      <li key={x.id} className={`edit ${x.state === 'done' ? 'applied' : x.state === 'declined' ? 'rejected' : x.state === 'withdrawn' ? '' : 'pending'}`}>
        <div className="edit-head"><b>{x.note ?? 'صورة الشجرة'}</b><span className={`state ${x.state === 'done' ? 'applied' : x.state === 'declined' ? 'rejected' : 'pending'}`}>{STATE[x.state]}</span></div>
        {x.answer && <p className="hint">رد الفريق: {x.answer}</p>}
        {(x.state === 'open' || x.state === 'in_progress') && <button type="button" className="btn quiet small" onClick={() => void fetch(`/api/help/tree-photo/${x.id}/withdraw`, { method: 'POST', credentials: 'same-origin' }).then(load)}>اسحب الطلب</button>}
      </li>
    ))}</ul>
  </div>;
  // Prototype «photo-pending»: the request is with the team; nobody is added yet; start by yourself meanwhile.
  if (sent) return (
    <section className="flow">
      <div className="card flow">
        <h1 className="title">استلمنا صورة الشجرة</h1>
        {msg && <p className="note" role="status">{msg.text}</p>}
        <p className="hint">الطلب قيد المعالجة. لم يُضف أحد إلى الشجرة بعد، ونخبرك حين تجهز النتيجة لتراجعها.</p>
        <a className="btn primary" href="/tree">ابدأ بنفسك في الأثناء</a>
        <a className="btn quiet" href="/">أكمل لاحقًا</a>
        <button type="button" className="btn quiet small" onClick={() => { setSent(false); setMsg(null); }}>أرسل صورة أخرى</button>
      </div>
      {requests}
    </section>
  );
  return (
    <section className="flow">
      <div className="card flow">
        <h1 className="title">صورة لشجرة العائلة</h1>
        <p className="lead">نساعدك في تحويلها إلى شجرة رقمية. يراجعها فريق مختص، ثم تعتمد النتيجة قبل إضافتها.</p>
        <p className="hint">أرسل صورة واضحة للشجرة. لا يراها غيرك وغير الفريق، وتُحذف بعد إنجاز الطلب أو سحبه.</p>
        <label className="field"><span>الصورة</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { setFile(e.target.files?.[0] ?? null); setMsg(null); }} /></label>
        <label className="field"><span>ملاحظة <small className="hint">(اختياري)</small></span><textarea className="textarea" rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="مثل: من أين تبدأ الشجرة، أو أسماء غير واضحة في الصورة" /></label>
        {msg && <p className={msg.ok ? 'note' : 'alert'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        <button type="button" className="btn primary" disabled={!file || busy} onClick={() => void send()}>{busy ? 'نرسل…' : 'أرسل الصورة'}</button>
      </div>
      {requests}
      <a className="btn quiet" href="/tree">رجوع إلى الشجرة</a>
    </section>
  );
}

interface AdminReq extends Req { family: string | null }
/** The platform's team (after step-up in the console): open requests, the image, and the answer to the sender. */
export function TreePhotoAdminPage() {
  const [list, setList] = useState<AdminReq[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const load = () => fetch('/api/admin/tree-photo', { credentials: 'same-origin' }).then(async r => {
    if (!r.ok) { setErr(r.status === 403 ? 'افتح لوحة مشرف المنصة وأكّد كلمة المرور أولًا.' : 'تعذّر التحميل.'); return; }
    setList(await r.json() as AdminReq[]);
  }, () => setErr('تعذّر التحميل.'));
  useEffect(() => { void load(); }, []);
  const decide = (id: string, state: 'in_progress' | 'done' | 'declined') =>
    fetch(`/api/admin/tree-photo/${id}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state, answer: answers[id] ?? '' }) }).then(load);
  return (
    <section className="card flow">
      <h1 className="title">صور الأشجار المرسلة</h1>
      {err && <p className="alert" role="alert">{err} <a href="/admin">لوحة المشرف</a></p>}
      {list?.length === 0 && <p className="hint">لا طلبات مفتوحة.</p>}
      {list && list.length > 0 && <ul className="edits">{list.map(x => (
        <li key={x.id} className="edit pending flow">
          <div className="edit-head"><b>{x.family ? `عائلة ${x.family}` : 'بلا عائلة بعد'}</b><span className="state pending">{STATE[x.state]}</span></div>
          {x.note && <p className="hint">{x.note}</p>}
          {x.image && <a className="btn quiet small" href={`/api/admin/tree-photo/${x.id}/image`} target="_blank" rel="noopener">افتح الصورة</a>}
          <label className="field"><span>رد للمرسل <small className="hint">(اختياري)</small></span><textarea className="textarea" rows={2} maxLength={1000} value={answers[x.id] ?? ''} onChange={e => setAnswers(a => ({ ...a, [x.id]: e.target.value }))} /></label>
          <div className="row-actions">
            {x.state === 'open' && <button type="button" className="btn quiet small" onClick={() => void decide(x.id, 'in_progress')}>بدأنا العمل</button>}
            <button type="button" className="btn primary small" onClick={() => void decide(x.id, 'done')}>أُنجز</button>
            <button type="button" className="btn quiet small" onClick={() => void decide(x.id, 'declined')}>تعذّر</button>
          </div>
          <small className="hint">الإنجاز أو الاعتذار يحذف الصورة.</small>
        </li>
      ))}</ul>}
    </section>
  );
}
