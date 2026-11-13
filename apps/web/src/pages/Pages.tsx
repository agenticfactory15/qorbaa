import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { ReportButton } from '../moderation/Moderation';
import { addMemory, addNote, deleteNote, editAbout, getCard, getElders, getFamily, getNotes, getWafa, myGroups, objectMemory, type Card, type Elder, type FamilyPage, type Note, type Wafa } from './api';

// Relationship memory (FR-040, D-032), وفاء (FR-098), elders (FR-051), lineage card (FR-024, D-030), family page (FR-020).
const num = (n: number) => toArabicDigits(n);
const yearText = (d: { calendar: string; year: number }) => `${num(d.year)}${d.calendar === 'greg' ? 'م' : 'هـ'}`;
const missing = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 401);

function NotFound() { return <Shell><section className="flow"><h1 className="title">غير متاح</h1><p className="lead">ليس لك أن ترى هذه الصفحة، أو لم تعد موجودة.</p><a className="btn quiet" href="/tree">الشجرة</a></section></Shell>; }

export function NotesPage({ id, name }: { id: string; name?: string }) {
  const [notes, setNotes] = useState<Note[] | null | 'x'>(null);
  const [text, setText] = useState('');
  const [sensitive, setSensitive] = useState(false);
  const load = () => getNotes(id).then(setNotes, e => setNotes(missing(e) ? 'x' : []));
  useEffect(() => { void load(); }, [id]);
  if (notes === 'x') return <NotFound />;
  return (
    <Shell busy={!notes}>
      <section className="flow">
        <h1 className="title">ملاحظاتي{name ? ` عن ${name}` : ''}</h1>
        <p className="note">لا يراها أحد غيرك، ولا تُشارك ولا يُبحث فيها، حتى مشرفو قُربى.</p>
        <form className="flow" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (!text.trim()) return; await addNote(id, text.trim(), sensitive); setText(''); setSensitive(false); await load(); }} noValidate>
          <label className="field"><span>ملاحظة جديدة</span><textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={2000} /></label>
          <label className="choice-item"><input type="checkbox" checked={sensitive} onChange={e => setSensitive(e.target.checked)} /><span>حسّاسة (صحة أو مال): لا تدخل أي نص يُشارك</span></label>
          <button type="submit" className="btn primary" disabled={!text.trim()}>{text.trim() ? 'احفظ' : 'اكتب الملاحظة أولًا'}</button>
        </form>
        {Array.isArray(notes) && notes.map(n => (
          <article key={n.id} className="card flow">
            <p className="post-body">{n.text}</p>
            <p className="hint">{n.sensitive ? 'حسّاسة · ' : ''}{new Date(n.updatedAt).toLocaleDateString('ar-SA-u-ca-islamic-umalqura')}</p>
            <button type="button" className="link-btn muted-link" onClick={() => deleteNote(n.id).then(load, () => undefined)}>حذف</button>
          </article>
        ))}
      </section>
    </Shell>
  );
}

export function WafaPage({ id }: { id: string }) {
  const [w, setW] = useState<Wafa | null | 'x'>(null);
  const [text, setText] = useState('');
  const [objecting, setObjecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getWafa(id).then(setW, () => setW('x'));
  useEffect(() => { void load(); }, [id]);
  if (w === 'x') return <NotFound />;
  if (!w) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const rahima = w.gender === 'f' ? 'رحمها الله' : 'رحمه الله';
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">{w.name}، {rahima}</h1>
        <p className="lead">{w.nasab}{w.title ? ` · ${w.title}` : ''}</p>
        {(w.birth || w.death) && <p className="hint">{[w.birth && `وُلد ${yearText(w.birth)}`, w.death && `توفي ${yearText(w.death)}`].filter(Boolean).join(' · ')}</p>}
        {w.memories.length === 0 && <p className="hint">لم يُكتب شيء بعد. اذكر شيئًا تتذكره من محاسن {w.name}.</p>}
        {w.memories.map(m => (
          <article key={m.id} className="card flow">
            <p className="post-body">{m.body}</p>
            <p className="hint">{m.author}{m.authorTitle ? ` · ${m.authorTitle}` : ''}</p>
            {m.state === 'objected' && <p className="note">اعترض عليه أحد الأقارب، ولا يظهر لغيرك حتى يراجعه المشرف.</p>}
            {!m.mine && m.state === 'published' && (objecting === m.id ? (
              <form className="flow" onSubmit={async e => { e.preventDefault(); await objectMemory(m.id, reason).then(() => { setMsg('أُخفي حتى يراجعه المشرف. شكرًا لك.'); setObjecting(null); setReason(''); void load(); }, () => setMsg('اكتب سببًا (٣ أحرف على الأقل).')); }} noValidate>
                <label className="field"><span>ما الخطأ فيه؟</span><input value={reason} onChange={e => setReason(e.target.value)} /></label>
                <button type="submit" className="btn quiet small" disabled={reason.trim().length < 3}>{reason.trim().length < 3 ? 'اكتب السبب أولًا' : 'أرسل الاعتراض'}</button>
                <button type="button" className="btn quiet small" onClick={() => setObjecting(null)}>تراجع</button>
              </form>
            ) : <button type="button" className="link-btn muted-link" onClick={() => setObjecting(m.id)}>اعتراض أو تصحيح</button>)}
          </article>
        ))}
        {msg && <p className="note" role="status">{msg}</p>}
        <form className="flow" onSubmit={async e => { e.preventDefault(); if (text.trim().length < 2) return; await addMemory(id, text.trim()); setText(''); void load(); }} noValidate>
          <label className="field"><span>اذكر من محاسنه</span><textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={2000} /></label>
          <p className="hint">يظهر باسمك لأقاربه الموثقين.</p>
          <button type="submit" className="btn primary" disabled={text.trim().length < 2}>{text.trim().length < 2 ? 'اكتب أولًا' : 'أضف'}</button>
        </form>
      </section>
    </Shell>
  );
}

export function EldersPage() {
  const [min, setMin] = useState(70);
  const [list, setList] = useState<Elder[] | null>(null);
  useEffect(() => { setList(null); getElders(min).then(setList, () => setList([])); }, [min]);
  return (
    <Shell busy={!list}>
      <section className="flow">
        <h1 className="title">كبار العائلة</h1>
        <div className="tabs" role="tablist" aria-label="العمر">
          {[70, 80, 90].map(a => <button key={a} type="button" role="tab" aria-selected={min === a} onClick={() => setMin(a)}>{num(a)}+</button>)}
        </div>
        <p className="hint">يظهر العمر لمن شارك ملفه الشخصي معك فقط.</p>
        {list && list.length === 0 && <p className="lead">لا أحد في هذه الفئة ممن يشارك عمره.</p>}
        <ul className="kids">{list?.map(e => <li key={e.personId}><span className="inbox-item"><span className="nm">{e.name}<small>{[e.title, `${num(e.age)} سنة`, e.city].filter(Boolean).join(' · ')}</small></span></span></li>)}</ul>
      </section>
    </Shell>
  );
}

/** A QR code drawn as SVG (the library's black on white, the best contrast for cameras; no image request). */
function QrCode({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => { void QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setSvg, () => setSvg(null)); }, [value]);
  return svg ? <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} /> : null;
}

export function CardPage({ id }: { id: string }) {
  const [c, setC] = useState<Card | null | 'x'>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { getCard(id).then(setC, () => setC('x')); }, [id]);
  if (c === 'x') return <NotFound />;
  if (!c) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  // The QR code and the shared link open the tree on this person with «الطريق إليه» for a relative who scans it.
  const meetLink = `${location.origin}/tree/${id}`;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">بطاقة النسب</h1>
        <div className="card lineage-card">
          <p className="lineage-text">{c.text}</p>
          {c.shareable && <QrCode value={meetLink} label="رمز يفتح الشجرة على صاحب البطاقة" />}
        </div>
        <p className="hint">من روابط مؤكَّدة في الشجرة فقط، دون تخطّي جيل. ليست وثيقة رسمية.</p>
        {c.shareable && <p className="hint">يمسح قريبك الرمز بكاميرا جواله فتفتح له الشجرة على صاحب البطاقة، ويرى أين يلتقيان.</p>}
        {c.shareable ? (
          <>
            <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(`${c.text}\n${meetLink}`)}`} target="_blank" rel="noopener">شارك عبر واتساب</a>
            <button type="button" className="btn quiet" onClick={async () => { try { await navigator.clipboard.writeText(c.text); setCopied('✓ نُسخ'); } catch { setCopied('تعذّر النسخ.'); } }}>انسخ</button>
            {copied && <p className="note" role="status">{copied}</p>}
          </>
        ) : <p className="alert" role="alert">لا يمكن نسخها أو مشاركتها الآن: {c.blockedReason}.</p>}
      </section>
    </Shell>
  );
}

export function FamilyPageView({ id }: { id?: string }) {
  const [f, setF] = useState<FamilyPage | null | 'x'>(null);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(''); const [reason, setReason] = useState(''); const [source, setSource] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    (id ? Promise.resolve(id) : myGroups().then(g => g.find(x => x.kind === 'family')?.id ?? Promise.reject(new ApiError(404, 'none'))))
      .then(getFamily).then(setF, () => setF('x'));
  }, [id]);
  if (f === 'x') return <NotFound />;
  if (!f) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const s = f.stats;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">{f.kind === 'tribe' ? f.name : f.kind === 'fakhdh' ? `فخذ ${f.name}` : `عائلة ${f.name}`}</h1>
        {f.parent && <p className="hint">من {f.parent.name}</p>}
        <div className="card count-grid" aria-label="إحصاءات من الشجرة">
          {([[s.total, 'اسمًا'], [s.alive, 'على قيد الحياة'], [s.deceased, 'متوفى'], [s.men, 'رجلًا'], [s.women, 'امرأة'], [s.registered, 'مسجّلًا في قُربى'], [f.generations, 'أجيال']] as [number, string][])
            .map(([n, l]) => <p key={l}><b>{num(n)}</b> {l}</p>)}
        </div>
        {f.founder && <p className="lead">أبعد جدّ معروف في الشجرة: <a href="/tree">{f.founder.name}</a></p>}
        {s.cities.length > 0 && <p className="hint">المدن: {s.cities.map(c => `${c.city} (${num(c.n)})`).join('، ')}</p>}
        <p className="hint">الأرقام تُحسب من الشجرة، ولا تُكتب يدويًا.</p>
        <h2 className="subtitle">نبذة</h2>
        {f.about?.body ? <><p className="post-body">{f.about.body}</p><ReportButton type="about" id={f.id} /></> : <p className="hint">لم تُكتب نبذة بعد.</p>}
        <p className="hint">ليست وثيقة رسمية.</p>
        {editing ? (
          <form className="flow" onSubmit={async e => { e.preventDefault(); setError(null); try { setF(await editAbout(f.id, body, reason, source)); setEditing(false); } catch { setError('اكتب سبب التعديل (٣ أحرف على الأقل).'); } }} noValidate>
            <label className="field"><span>النبذة</span><textarea className="textarea" rows={6} value={body} onChange={e => setBody(e.target.value)} maxLength={10000} /></label>
            <label className="field"><span>سبب التعديل (مطلوب)</span><input value={reason} onChange={e => setReason(e.target.value)} /></label>
            <label className="field"><span>المصدر (اختياري)</span><input value={source} onChange={e => setSource(e.target.value)} /></label>
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" className="btn primary" disabled={reason.trim().length < 3}>{reason.trim().length < 3 ? 'اكتب سبب التعديل أولًا' : 'احفظ'}</button>
            <button type="button" className="btn quiet" onClick={() => setEditing(false)}>تراجع</button>
          </form>
        ) : <button type="button" className="btn quiet" onClick={() => { setBody(f.about?.body ?? ''); setEditing(true); }}>عدّل النبذة</button>}
        {f.subgroups.length > 0 && <><h2 className="subtitle">الفروع</h2><ul className="kids">{f.subgroups.map(g => <li key={g.id}><a className="inbox-item" href={`/family/${g.id}`}><span className="nm">{g.name}</span></a></li>)}</ul></>}
      </section>
    </Shell>
  );
}
