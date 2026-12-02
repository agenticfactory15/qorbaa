import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';
import { ShareChoice, ShareStatus, type ShareAudience } from '../timeline/Share';

// D-118 §5: «تاريخ العائلة», text only. Dated events (exact or approximate, هـ or م), each with its source, optionally
// about a person; corrected with a reason (the previous version is kept); removed by its author or the moderator;
// shared in the timeline only if the author chooses (#32). Not a calendar of occasions, not memories.

interface EventDate { calendar: 'hijri_umq' | 'greg'; year: number; month: number | null; day: number | null; approx: boolean }
export interface FamilyEvent { id: string; title: string; body: string | null; date: EventDate; source: string; url: string | null; person: { id: string; name: string } | null; author: string | null; mine: boolean; share: { id: string; audience: string } | null }
const AR = (n: number) => toArabicDigits(n);
const HM = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const GM = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const dateText = (d: EventDate) => `${d.approx ? 'نحو ' : ''}${d.day ? `${AR(d.day)} ` : ''}${d.month ? `${(d.calendar === 'greg' ? GM : HM)[d.month - 1]} ` : ''}${AR(d.year)} ${d.calendar === 'greg' ? 'م' : 'هـ'}`;
const ERR: Record<string, string> = {
gov_pending: 'أُرسل للمراجعة حسب إعدادات العائلة، ويُنشر بعد اعتماد المشرف. تابعه في «طلباتي».',   title_invalid: 'اكتب عنوانًا للحدث (٣ أحرف على الأقل).', source_required: 'اكتب مصدر الحدث: كتاب، أو وثيقة، أو رواية من كبار العائلة.',
  date_invalid: 'اكتب سنة صحيحة لا تتجاوز هذه السنة، والشهر من ١ إلى ١٢.', url_invalid: 'الرابط يبدأ بـ https://.', reason_required: 'اكتب سبب التصحيح (٣ أحرف على الأقل).',
  person_invalid: 'اختر شخصًا من أقاربك الظاهرين لك.', not_allowed: 'يحذفه كاتبه أو مشرف العائلة.',
};
const call = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
  const r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new ApiError(r?.status ?? 0, (j as { error?: string } | null)?.error ?? 'failed');
  return j as T;
};
const toNum = (s: string) => Number(s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
const blank = { title: '', body: '', calendar: 'hijri_umq' as 'hijri_umq' | 'greg', year: '', month: '', day: '', approx: false, source: '', url: '', person: null as { id: string; name: string } | null, reason: '' };

export function FamilyHistory({ groupId }: { groupId: string }) {
  const [list, setList] = useState<FamilyEvent[] | null>(null);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [share, setShare] = useState<ShareAudience | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [versions, setVersions] = useState<{ id: string; rows: { reason: string; at: string; author: string | null; before: { title: string; year: number; calendar: string; source: string } }[] } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; reason: string } | null>(null);
  const load = () => call<FamilyEvent[]>(`groups/${groupId}/events`).then(setList, () => setList([]));
  useEffect(() => { void load(); }, [groupId]);
  const save = async () => {
    if (!form) return; setError(null);
    const b = { title: form.title, body: form.body, calendar: form.calendar, year: toNum(form.year), month: form.month ? toNum(form.month) : null, day: form.day ? toNum(form.day) : null, approx: form.approx, source: form.source, url: form.url, personId: form.person?.id ?? null };
    try {
      if (editing) await call(`groups/${groupId}/events/${editing}`, 'PUT', { ...b, reason: form.reason });
      else await call(`groups/${groupId}/events`, 'POST', { ...b, ...(share ? { share } : {}) });
      setForm(null); setEditing(null); setShare(null); void load();
    } catch (e) { setError(ERR[e instanceof ApiError ? e.code : ''] ?? 'تعذّر الحفظ.'); }
  };
  return (
    <section className="card flow" aria-labelledby="fh-h" id="history">
      <h2 id="fh-h" className="subtitle">تاريخ العائلة</h2>
      <p className="hint">أحداث مؤرخة بمصادرها: نزول ديار، بناء، رحلة، وثيقة. ليست تقويم مناسبات.</p>
      {list?.length === 0 && !form && <p className="hint">لم يُكتب شيء بعد.</p>}
      {list && list.length > 0 && (
        <ol className="fh-list">
          {list.map(e => (
            <li key={e.id} id={`event-${e.id}`}>
              <span className="fh-date">{dateText(e.date)}</span>
              <b>{e.title}</b>
              {e.body && <p>{e.body}</p>}
              {e.person && <p className="hint">عن <a href={`/tree/${e.person.id}`}>{e.person.name}</a></p>}
              <p className="hint">المصدر: {e.source}{e.url && <> · <a href={e.url} target="_blank" rel="noopener noreferrer">الرابط</a></>}{e.author ? ` · كتبه ${e.author}` : ''}</p>
              {e.share && <ShareStatus share={e.share} onChanged={() => void load()} />}
              <div className="row-btns">
                <button type="button" className="link-btn" onClick={() => { setEditing(e.id); setForm({ ...blank, title: e.title, body: e.body ?? '', calendar: e.date.calendar, year: String(e.date.year), month: e.date.month ? String(e.date.month) : '', day: e.date.day ? String(e.date.day) : '', approx: e.date.approx, source: e.source, url: e.url ?? '', person: e.person }); }}>صحّح</button>
                <button type="button" className="link-btn muted-link" onClick={() => call<{ reason: string; at: string; author: string | null; before: { title: string; year: number; calendar: string; source: string } }[]>(`groups/${groupId}/events/${e.id}/versions`).then(rows => setVersions({ id: e.id, rows }), () => undefined)}>النسخ السابقة</button>
                {e.mine && <button type="button" className="link-btn muted-link" onClick={() => setRemoving({ id: e.id, reason: '' })}>احذف</button>}
              </div>
              {versions?.id === e.id && (versions.rows.length ? <ul className="pay-list">{versions.rows.map((v, i) => <li key={i}>{v.author ?? 'عضو'}: {v.reason} · كان: «{v.before.title}»، سنة {AR(v.before.year)}، المصدر {v.before.source}</li>)}</ul> : <p className="hint">لم يُصحَّح بعد.</p>)}
              {removing?.id === e.id && (
                <form className="inline-form" onSubmit={ev => { ev.preventDefault(); call(`groups/${groupId}/events/${e.id}/remove`, 'POST', { reason: removing.reason }).then(() => { setRemoving(null); void load(); }, err => setError(ERR[err instanceof ApiError ? err.code : ''] ?? 'تعذّر الحذف.')); }}>
                  <label className="field"><span>سبب الحذف</span><input value={removing.reason} onChange={ev => setRemoving({ id: e.id, reason: ev.target.value })} /></label>
                  <button type="submit" className="btn quiet small danger" disabled={removing.reason.trim().length < 3}>احذف</button>
                </form>
              )}
            </li>
          ))}
        </ol>
      )}
      {form ? (
        <form className="flow" onSubmit={e => { e.preventDefault(); void save(); }} noValidate>
          <label className="field"><span>الحدث</span><input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="مثل: نزول العائلة الأحساء" /></label>
          <fieldset className="choice chips"><legend>التقويم</legend>
            <label className="chip-item"><input type="radio" name="fh-cal" checked={form.calendar === 'hijri_umq'} onChange={() => setForm({ ...form, calendar: 'hijri_umq' })} /><span>هجري</span></label>
            <label className="chip-item"><input type="radio" name="fh-cal" checked={form.calendar === 'greg'} onChange={() => setForm({ ...form, calendar: 'greg' })} /><span>ميلادي</span></label>
          </fieldset>
          <div className="three-col">
            <label className="field"><span>السنة</span><input inputMode="numeric" value={form.year} onChange={e => setForm({ ...form, year: e.target.value })} /></label>
            <label className="field"><span>الشهر (اختياري)</span><input inputMode="numeric" value={form.month} onChange={e => setForm({ ...form, month: e.target.value })} placeholder="١–١٢" /></label>
            <label className="field"><span>اليوم (اختياري)</span><input inputMode="numeric" value={form.day} onChange={e => setForm({ ...form, day: e.target.value })} /></label>
          </div>
          <label className="choice-item"><input type="checkbox" checked={form.approx} onChange={e => setForm({ ...form, approx: e.target.checked })} /><span>تاريخ تقريبي</span></label>
          <label className="field"><span>التفاصيل (اختياري)</span><textarea className="textarea" rows={3} maxLength={2000} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} /></label>
          <label className="field"><span>المصدر</span><input value={form.source} onChange={e => setForm({ ...form, source: e.target.value })} placeholder="كتاب وصفحته، وثيقة، أو رواية فلان" /></label>
          <label className="field"><span>رابط (اختياري)</span><input dir="ltr" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} placeholder="https://" /></label>
          <PersonPick value={form.person} onChange={p => setForm({ ...form, person: p })} />
          {editing ? <label className="field"><span>سبب التصحيح (مطلوب)</span><input value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></label> : <ShareChoice name="fh-share" value={share} onChange={setShare} />}
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn primary">{editing ? 'احفظ التصحيح' : 'أضف الحدث'}</button>
          <button type="button" className="btn quiet" onClick={() => { setForm(null); setEditing(null); setError(null); }}>تراجع</button>
        </form>
      ) : <button type="button" className="btn quiet" onClick={() => { setForm({ ...blank }); setEditing(null); }}>أضف حدثًا من تاريخ العائلة</button>}
      {error && !form && <p className="alert" role="alert">{error}</p>}
    </section>
  );
}

function PersonPick({ value, onChange }: { value: { id: string; name: string } | null; onChange: (p: { id: string; name: string } | null) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => { searchTree(q).then(setHits, () => setHits([])); }, 200); return () => clearTimeout(t); }, [q]);
  if (value) return <p className="hint">عن: <b>{value.name}</b> <button type="button" className="link-btn" onClick={() => onChange(null)}>أزل</button></p>;
  return (
    <div className="flow">
      <label className="field"><span>عن شخص في الشجرة (اختياري)</span><input type="search" value={q} onChange={e => setQ(e.target.value)} /></label>
      {hits.length > 0 && <ul className="kids">{hits.slice(0, 5).map(h => <li key={h.id}><button type="button" onClick={() => { onChange({ id: h.id, name: h.name }); setQ(''); }}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>)}</ul>}
    </div>
  );
}
