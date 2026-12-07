import { publicOrigin } from '../platform/buildTarget';
import { FamilyStats } from './FamilyStats';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { GroupReferenceContent } from '../catalog/CatalogScreens';
import { getPersonProfile } from '../privacy/api';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { ReportButton } from '../moderation/Moderation';
import { InviteFriendButton } from '../join/InviteFriend';
import { ShareChoice, ShareStatus, type ShareAudience } from '../timeline/Share';
import { addMemory, addNote, deleteNote, editAbout, getCard, getElders, getFamily, getNotes, getPublicCard, getWafa, myGroups, objectMemory, setTribe, shareCard, type Card, type PublicCard, type Elder, type FamilyPage, type Narration, type Note, type Ref, type Wafa } from './api';
import { FamilyHistory } from './FamilyHistory';
import { ChatLinks } from './ChatLinks';
import { CitedText, Narrations, RefsEditor, RefsList, WikiHistory } from './Wiki';
import { useLeaveGuard } from '../frame/useLeaveGuard';

// Relationship memory (FR-040, D-032), وفاء (FR-098), elders (FR-051), lineage card (FR-024, D-030), family page (FR-020).
const num = (n: number) => toArabicDigits(n);
const yearText = (d: { calendar: string; year: number }) => `${num(d.year)}${d.calendar === 'greg' ? 'م' : 'هـ'}`;
const missing = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 401);

function NotFound() { return <Shell><section className="flow"><h1 className="title">غير متاح</h1><p className="lead">ليس لك أن ترى هذه الصفحة، أو لم تعد موجودة.</p><a className="btn quiet" href="/tree">الشجرة</a></section></Shell>; }

export function NotesPage({ id, name }: { id: string; name?: string }) {
  const [notes, setNotes] = useState<Note[] | null | 'x'>(null);
  const [text, setText] = useState('');
  const [who, setWho] = useState<string | null>(name ?? null);
  const load = () => getNotes(id).then(setNotes, e => setNotes(missing(e) ? 'x' : []));
  useEffect(() => { void load(); }, [id]);
  useEffect(() => { if (!name) getPersonProfile(id).then(p => setWho(p.name), () => undefined); }, [id, name]);
  if (notes === 'x') return <NotFound />;
  return (
    <Shell busy={!notes}>
      <section className="flow">
        <h1 className="title">ملاحظاتي{who ? ` عن ${who}` : ''}</h1>
        {/* Owner's review: say what the page is for; no «حسّاسة» field (every note is private and encrypted anyway). */}
        <p className="lead">دفتر صغير يعينك على صلة {who ?? 'قريبك'}: ما يحبه، ومناسباته، وما وعدته به، ومتى زرته أو اتصلت به آخر مرة.</p>
        <p className="note">لا يراها أحد غيرك، ولا تُشارك ولا يُبحث فيها، حتى مشرفو قُربى. تُحفظ مشفّرة.</p>
        <form className="flow" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (!text.trim()) return; await addNote(id, text.trim(), false); setText(''); await load(); }} noValidate>
          <label className="field"><span>ملاحظة جديدة</span><textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={2000} placeholder="مثل: يحب القهوة العربية، وعدته بزيارة بعد العيد." /></label>
          <button type="submit" className="btn primary" disabled={!text.trim()}>{text.trim() ? 'احفظ' : 'اكتب الملاحظة أولًا'}</button>
        </form>
        {Array.isArray(notes) && notes.map(n => (
          <article key={n.id} className="card flow">
            <p className="post-body">{n.text}</p>
            <p className="hint">{new Date(n.updatedAt).toLocaleDateString('ar-SA-u-ca-islamic-umalqura')}</p>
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
  const [share, setShare] = useState<ShareAudience | null>(null); // #32: off by default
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
            {m.mine && m.state === 'published' && <ShareStatus share={m.share ?? null} onChanged={() => void load()} />}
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
        <form className="flow" onSubmit={async e => { e.preventDefault(); if (text.trim().length < 2) return; const r = await addMemory(id, text.trim(), share); setText(''); setShare(null); setMsg(r.shared ? 'حُفظت في الصفحة ونُشرت في خط الزمن.' : 'حُفظت في الصفحة.'); void load(); }} noValidate>
          <label className="field"><span>اذكر من محاسنه</span><textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={2000} /></label>
          <p className="hint">يظهر باسمك لأقاربه الموثقين في هذه الصفحة.</p>
          <ShareChoice name="memory-share" value={share} onChange={setShare} />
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
        <p className="hint">نعرض عمر القريب إذا سمح لك برؤية ملفه الشخصي (سنة ميلاده) في إعدادات خصوصيته. ومن لم يسمح بذلك لا يظهر هنا، لأننا لا نعرف عمره.</p>
        {list && list.length === 0 && <p className="lead">لا أحد في هذه الفئة ممن يشارك عمره.</p>}
        <ul className="kids">{list?.map(e => <li key={e.personId}><span className="inbox-item"><span className="nm">{e.name}<small>{[e.title, `${num(e.age)} سنة`, e.city].filter(Boolean).join(' · ')}</small></span></span></li>)}</ul>
      </section>
    </Shell>
  );
}

/** A QR code drawn as SVG (the library's black on white, the best contrast for cameras; no image request). */
function QrCode({ value, label }: { value: string; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => { void import('qrcode').then(m => m.default.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })).then(setSvg, () => setSvg(null)); }, [value]);
  return svg ? <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} /> : null;
}

/**
 * The card's face (owner's note 2026-11-24): the family and the tribe stand out, then the person's name and his fathers.
 * The same face is shown to the member and, read-only, behind the QR code.
 */
function CardFace({ card, children }: { card: PublicCard; children?: ReactNode }) {
  const [first, ...fathers] = card.names;
  return (
    <article className="card lineage-card" aria-label={`بطاقة نسب ${first ?? ''}`}>
      <p className="lc-eyebrow">بطاقة النسب</p>
      {card.family && <p className="lc-family">آل {card.family}</p>}
      {card.tribe && <p className="lc-tribe"><span className="lc-tribe-lbl">من</span> {card.tribe}</p>}
      <div className="lc-rule" aria-hidden="true" />
      <p className="lc-name">{first}</p>
      {fathers.length > 0 && (
        <ol className="lc-chain" aria-label="سلسلة الآباء">
          {fathers.map((n, i) => <li key={`${i}-${n}`}><span className="bin">{i === 0 && card.gender === 'f' ? 'بنت' : 'بن'}</span> {n}</li>)}
        </ol>
      )}
      <p className="lc-gens">{card.names.length > 1 ? `${num(card.names.length)} أجيال من روابط مؤكَّدة` : 'من روابط مؤكَّدة'}</p>
      {children}
    </article>
  );
}

export function CardPage({ id }: { id: string }) {
  const [c, setC] = useState<Card | null | 'x'>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  useEffect(() => { getCard(id).then(setC, () => setC('x')); }, [id]);
  // The QR code and the shared link open a public, read-only card: no sign-in needed (owner's note 2026-11-24).
  useEffect(() => {
    if (!c || c === 'x' || !c.shareable) return;
    shareCard(id).then(r => setLink(`${publicOrigin()}/c/${r.token}`), () => setLinkFailed(true));
  }, [c, id]);
  if (c === 'x') return <NotFound />;
  if (!c) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">بطاقة النسب</h1>
        <CardFace card={c}>
          {c.shareable && link && <QrCode value={link} label="رمز يفتح بطاقة النسب دون تسجيل دخول" />}
        </CardFace>
        <p className="hint">من روابط مؤكَّدة في الشجرة فقط، دون تخطّي جيل. ليست وثيقة رسمية.</p>
        {c.shareable && <p className="hint">من يمسح الرمز بكاميرا جواله يرى هذه البطاقة دون تسجيل، ولا يرى غيرها. ومن كان من أقاربه في قُربى يفتح منها صلة القرابة بينهما.</p>}
        {c.shareable ? (
          <>
            {linkFailed && <p className="alert" role="alert">تعذّر تجهيز رابط البطاقة. أعد فتح الصفحة.</p>}
            {link
              ? <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(`${c.text}\n${link}`)}`} target="_blank" rel="noopener">شارك عبر واتساب</a>
              : <button type="button" className="btn primary" aria-disabled="true" disabled>شارك عبر واتساب</button>}
            <button type="button" className="btn quiet" onClick={async () => { try { await navigator.clipboard.writeText(c.text); setCopied('✓ نُسخ'); } catch { setCopied('تعذّر النسخ.'); } }}>انسخ</button>
            {copied && <p className="note" role="status">{copied}</p>}
          </>
        ) : <p className="alert" role="alert">لا يمكن نسخها أو مشاركتها الآن: {c.blockedReason}.</p>}
      </section>
    </Shell>
  );
}

/** /c/<token>: the card behind the QR code, for anyone, without sign-in. Only the names, the family and the tribe. */
export function PublicCardPage({ token }: { token: string }) {
  const [c, setC] = useState<PublicCard | null | 'x'>(null);
  useEffect(() => { getPublicCard(token).then(setC, () => setC('x')); }, [token]);
  if (c === 'x') return <Shell><section className="flow"><h1 className="title">البطاقة غير متاحة</h1><p className="lead">ربما تغيّر شيء في النسب فأُوقفت مشاركتها، أو الرابط غير كامل.</p><a className="btn quiet" href="/">قُربى</a></section></Shell>;
  if (!c) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  return (
    <Shell>
      <section className="flow">
        <h1 className="sr">بطاقة النسب</h1>
        <CardFace card={c} />
        <p className="hint">من روابط مؤكَّدة في شجرة العائلة على قُربى. ليست وثيقة رسمية.</p>
        {/* Owner, 2026-12-02 (D-229): after scanning, one tap shows how the scanner is related to the card's owner. */}
        <a className="btn primary" href={`/tree/${c.personId}?kinship=1`}>ما صلة القرابة بيني وبين{c.gender === 'f' ? 'ها' : 'ه'}؟</a>
        <p className="hint">تظهر لك الصلة ومسارها إن كنت من {c.gender === 'f' ? 'أقاربها' : 'أقاربه'} المسجّلين في قُربى. لست مسجّلًا؟ <a href="/join">ابحث عن عائلتك وانضم</a>.</p>
      </section>
    </Shell>
  );
}

/** The family moderator links the family to its tribe (owner's review). */
function TribeForm({ groupId, onDone }: { groupId: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="flow card" onSubmit={async e => { e.preventDefault(); setErr(null); try { await setTribe(groupId, name.trim()); onDone(); } catch { setErr('اكتب اسم القبيلة بحروف عربية (حرفان على الأقل).'); } }} noValidate>
      <label className="field"><span>قبيلة العائلة</span><input value={name} onChange={e => setName(e.target.value)} placeholder="اسم القبيلة" /></label>
      <p className="hint">تُربط العائلة بقبيلتها مرة واحدة، فتظهر في صفحة القبيلة مع عوائلها الأخرى.</p>
      {err && <p className="alert" role="alert">{err}</p>}
      <button type="submit" className="btn quiet" disabled={name.trim().length < 2}>اربط بالقبيلة</button>
    </form>
  );
}

const WIKI_ERR: Record<string, string> = {
gov_pending: 'أُرسل للمراجعة حسب إعدادات العائلة، ويُنشر بعد اعتماد المشرف. تابعه في «طلباتي».',   citation_invalid: 'في النص رقم إحالة ليس له مرجع. أضف المرجع أو احذف الرقم.', refs_invalid: 'راجع المراجع: العنوان مطلوب، والرابط يبدأ بـ https://.',
  narrations_invalid: 'كل رواية تحتاج نصًا (٥ أحرف على الأقل)، ومراجعها من القائمة.', reason_required: 'اكتب سبب التعديل (٣ أحرف على الأقل).',
};

export function FamilyPageView({ id }: { id?: string }) {
  const [f, setF] = useState<FamilyPage | null | 'x'>(null);
  const [more, setMore] = useState(false); // #87: «المزيد» loads its contents when opened
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(''); const [reason, setReason] = useState(''); const [source, setSource] = useState('');
  useLeaveGuard(editing && (reason.trim().length > 0 || source.trim().length > 0));
  const [share, setShare] = useState<ShareAudience | null>(null); // #32: off by default
  // D-118 §4: references and narrations travel with the text.
  const [refs, setRefs] = useState<Ref[]>([]);
  const [narrs, setNarrs] = useState<Narration[]>([]);
  const area = useRef<HTMLTextAreaElement>(null);
  const insert = (mark: string) => {
    const el = area.current; const at = el ? el.selectionStart : body.length;
    setBody(body.slice(0, at) + mark + body.slice(at));
    setTimeout(() => { el?.focus(); el?.setSelectionRange(at + mark.length, at + mark.length); }, 0);
  };
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    (id ? Promise.resolve(id) : myGroups().then(g => g.find(x => x.kind === 'family')?.id ?? Promise.reject(new ApiError(404, 'none'))))
      .then(getFamily).then(setF, () => setF('x'));
  }, [id]);
  if (f === 'x') return <NotFound />;
  if (!f) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const s = f.stats;
  const kindWord = (k: string, n: string) => (k === 'tribe' ? `قبيلة ${n}` : k === 'fakhdh' ? `فخذ ${n}` : `عائلة ${n}`);
  return (
    <Shell>
      <section className="flow">
        {/* Owner's review: a clearer layout, and the tribe reachable from the family. */}
        <header className="page-hero">
          <h1 className="title">{f.kind === 'tribe' ? f.name : kindWord(f.kind, f.name)}</h1>
          {f.parent ? <a className="chip-link" href={`/family/${f.parent.id}`}>من {kindWord(f.parent.kind, f.parent.name)} ←</a>
            : f.kind !== 'tribe' && (f.canSetTribe ? <TribeForm groupId={f.id} onDone={() => location.reload()} /> : <p className="hint">لم تُربط هذه العائلة بقبيلة في قُربى بعد. يربطها مشرف العائلة.</p>)}
        </header>
        <div className="stat-hero card">
          <p><b>{num(s.total)}</b> اسمًا في الشجرة</p>
          <div className="stat-tiles" aria-label="إحصاءات من الشجرة">
            {([[s.alive, 'على قيد الحياة'], [s.deceased, 'متوفى'], [s.men, 'رجلًا'], [s.women, 'امرأة'], [s.registered, 'في قُربى'], f.kind === 'tribe' ? [f.families ?? 0, 'عائلة مسجلة'] : [f.generations, 'أجيال']] as [number, string][])
              .map(([n, l]) => <p key={l}><b>{num(n)}</b><span>{l}</span></p>)}
          </div>
          {s.cities.length > 0 && <p className="hint">المدن: {s.cities.map(c => `${c.city} (${num(c.n)})`).join('، ')}</p>}
          <p className="hint">{f.kind === 'tribe' ? 'مجموع عوائل القبيلة المسجلة في قُربى، كل شخص مرة واحدة. أعداد فقط.' : 'تُحسب من الشجرة، ولا تُكتب يدويًا.'}</p>
        </div>
        {f.founder && <p className="lead">أبعد جدّ معروف: <a href={`/tree/${f.founder.personId}`}>{f.founder.name}</a></p>}
        {/* D-118 §7: generations, branches and the quality of the tree. */}
        {f.kind !== 'tribe' && <FamilyStats groupId={f.id} />}
        {/* #87: secondary, behind «المزيد»: the WhatsApp group links and the family booklet. */}
        {f.kind !== 'tribe' && <details className="card more-fam" onToggle={e => setMore((e.target as HTMLDetailsElement).open)}><summary className="subtitle">المزيد</summary>
          {more && <ChatLinks groupId={f.id} />}
          <a className="btn quiet small" href={`/family/${f.id}/booklet`}>كتيّب العائلة (PDF)</a>
        </details>}
        <ul className="menu-list">
          {/* D-107: the references for this tribe or family, and the other tribes. */}
          {f.catalogId && <li><a href={`/lineage/${f.catalogId}`}>{f.kind === 'tribe' ? 'البطون والأفخاذ والعوائل في المراجع' : 'العائلة في كتب الأنساب'}</a></li>}
          {f.kind === 'tribe' && <li><a href="/tribes">القبائل الأخرى</a></li>}
          <li><a href="/tree">الشجرة</a></li>
          <li><a href="/elders">كبار العائلة</a></li>
          <li><a href="/invite">ادعُ أقاربك</a></li>
        </ul>
        {f.catalogId && <GroupReferenceContent id={f.catalogId} />}
        <div className="card flow">
          <h2 className="subtitle">نبذة الأعضاء</h2>
          {f.about?.body ? <><CitedText body={f.about.body} refs={f.about.refs ?? []} /><Narrations list={f.about.narrations ?? []} refs={f.about.refs ?? []} /><RefsList refs={f.about.refs ?? []} /><ReportButton type="about" id={f.id} /></> : <p className="hint">لم تُكتب نبذة بعد. اكتب ما تعرفه عن أصل العائلة وديارها.</p>}
          <p className="hint">ليست وثيقة رسمية.{f.about?.author ? ` آخر تعديل: ${f.about.author}.` : ''}</p>
          {f.about?.share && <ShareStatus share={f.about.share} onChanged={() => void getFamily(f.id).then(setF)} />}
        {editing ? (
          <form className="flow" onSubmit={async e => { e.preventDefault(); setError(null); try { setF(await editAbout(f.id, body, reason, source, share, refs, narrs)); setEditing(false); setShare(null); } catch (err) { setError(WIKI_ERR[err instanceof ApiError ? err.code : ''] ?? 'اكتب سبب التعديل (٣ أحرف على الأقل).'); } }} noValidate>
            <label className="field"><span>النبذة</span><textarea ref={area} className="textarea" rows={6} value={body} onChange={e => setBody(e.target.value)} maxLength={10000} /></label>
            <RefsEditor refs={refs} setRefs={setRefs} narrations={narrs} setNarrations={setNarrs} insert={insert} />
            <label className="field"><span>سبب التعديل (مطلوب)</span><input value={reason} onChange={e => setReason(e.target.value)} /></label>
            <label className="field"><span>المصدر (اختياري)</span><input value={source} onChange={e => setSource(e.target.value)} /></label>
            <ShareChoice name="about-share" value={share} onChange={setShare} />
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" className="btn primary" disabled={reason.trim().length < 3}>{reason.trim().length < 3 ? 'اكتب سبب التعديل أولًا' : 'احفظ'}</button>
            <button type="button" className="btn quiet" onClick={() => setEditing(false)}>تراجع</button>
          </form>
        ) : <button type="button" className="btn quiet" onClick={() => { setBody(f.about?.body ?? ''); setRefs(f.about?.refs ?? []); setNarrs(f.about?.narrations ?? []); setEditing(true); }}>{f.about?.body ? 'عدّل النبذة' : 'اكتب النبذة'}</button>}
        </div>
        <WikiHistory page={f} onChanged={setF} />
        {/* D-118 §5 */}
        <FamilyHistory groupId={f.id} />
        {f.subgroups.length > 0 && <><h2 className="subtitle">{f.kind === 'tribe' ? 'العوائل المسجلة في قربى' : 'الفروع'}</h2>
          {f.kind === 'tribe' ? (
            // #34: each family of the tribe in its own box, with the friend's invitation inside it.
            <ul className="lineage-boxes">{f.subgroups.map(g => (
              <li key={g.id} className="lbox">{g.open !== false ? <a href={`/family/${g.id}`}><span className="nm">{kindWord(g.kind, g.name)}</span></a> : <span className="nm">{kindWord(g.kind, g.name)}</span>}
                {g.members ? <small className="hint">{num(g.members)} اسمًا</small> : null}
                {g.kind === 'family' && <InviteFriendButton family={g.name} tribe={f.name} />}</li>
            ))}</ul>
          ) : <ul className="menu-list">{f.subgroups.map(g => <li key={g.id}>{g.open === false ? kindWord(g.kind, g.name) : <a href={`/family/${g.id}`}>{kindWord(g.kind, g.name)}</a>}</li>)}</ul>}</>}
      </section>
    </Shell>
  );
}
