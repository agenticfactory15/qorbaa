import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../auth/api';
import { ago } from '../frame/RelativeTime';
import { Icon } from '../frame/Icon';
import { ReportButton } from '../moderation/Moderation';
import { blockThread, openKin, recipients, reveal, sendMessage, thread, threads, type Recipient, type ThreadRow, type ThreadView } from './api';
import { askPush } from '../notifications/push';

// «الرسائل» (owner, 2026-11-24): private messages between relatives come back, next to the conversations about one
// subject of D-124 (a bill, a need, a gathering). A relative may write without his name; writing to the same relative
// with his name is a separate conversation, and nothing on the recipient's side ties the two together. Who may write to
// whom is decided on the server (each person's messaging audience, blocks, D-101 for women).

const GROUP: Record<ThreadRow['context'], string> = { kin: 'أقاربك', direct: 'طلبات الإحسان', need: 'طلبات الإحسان', gathering: 'اللقاءات' };

/** All conversations (the inbox's «الرسائل» tab), or only those about a subject (Ihsan's «رسائلي»). */
export function MessagesList({ scope }: { scope?: 'subjects' }) {
  const [list, setList] = useState<ThreadRow[] | null>(null);
  const [err, setErr] = useState(false);
  const [compose, setCompose] = useState(false);
  useEffect(() => { threads(scope).then(x => setList(Array.isArray(x) ? x : []), () => setErr(true)); }, [scope]);
  if (err) return <p className="alert" role="alert">تعذّر تحميل الرسائل. تحقق من الاتصال.</p>;
  if (!list) return <p className="muted" role="status">لحظة…</p>;
  const groups = [...new Set(list.map(t => GROUP[t.context]))];
  return (
    <>
      {scope === 'subjects'
        ? <p className="hint">محادثات طلبات الإحسان واللقاءات: كل محادثة عن شيء محدد، ولا يُعرف اسمك إلا إن اخترت.</p>
        : <div className="msg-start">
            <p className="hint">راسل قريبك باسمك أو دون اسمك. ما ترسله دون اسمك يبقى في محادثة مستقلة لا يُكشف فيها اسمك.</p>
            <button type="button" className="btn primary small" onClick={() => setCompose(true)}>رسالة جديدة</button>
          </div>}
      {list.length === 0 && <div className="card"><p className="hint">{scope === 'subjects'
        ? 'لا رسائل بعد. تبدأ المحادثة من الطلب نفسه («أستطيع المساعدة») أو من صفحة اللقاء («راسل المنظّم»).'
        : 'لا رسائل بعد.'}</p></div>}
      {groups.map(g => (
        <section key={g} className="flow" aria-label={g}>
          <h2 className="subtitle small">{g}</h2>
          <ul className="needs">{list.filter(t => GROUP[t.context] === g).map(t => (
            <li key={t.id} className="need" data-k={t.context === 'gathering' ? 'meet' : t.context === 'kin' ? 'kin' : 'need'}>
              <a className="t" href={`/messages/${t.id}`}>
                {t.context !== 'kin' && <span className="kind">{t.title}</span>}
                <b>{t.with}{t.unread && <span className="dot-new" aria-label="رسالة جديدة" />}</b>
                {t.last && <small>{t.last.mine ? 'أنت: ' : ''}{t.last.body}</small>}
              </a>
              <span className="chip-mini">{t.meNamed ? 'باسمك' : 'دون اسمك'}</span>
            </li>
          ))}</ul>
        </section>
      ))}
      {compose && <ComposeSheet onClose={() => setCompose(false)} />}
    </>
  );
}

/** «رسالة جديدة»: choose a relative (only those who accept messages from me are offered), then how he sees me. */
export function ComposeSheet({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Recipient[] | null>(null);
  const [to, setTo] = useState<Recipient | null>(null);
  const [named, setNamed] = useState<boolean | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => {
    let live = true;
    const h = setTimeout(() => { recipients(q.trim()).then(r => { if (live) setFound(Array.isArray(r) ? r : []); }, () => { if (live) setFound([]); }); }, q ? 250 : 0);
    return () => { live = false; clearTimeout(h); };
  }, [q]);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!to || named === null || !text.trim() || busy) return;
    setBusy(true); setErr(null);
    try {
      const t = await openKin(to.personId, named);
      await sendMessage(t.id, text.trim());
      askPush('نُخبرك حين يصلك الرد');
      location.assign(`/messages/${t.id}`);
    } catch (x) {
      setErr(x instanceof ApiError && x.code === 'too_many' ? 'بدأت محادثات كثيرة اليوم. حاول غدًا.' : x instanceof ApiError && x.status === 404 ? 'لا يمكنك مراسلته الآن.' : 'لم تُرسل. تحقق من الاتصال وأعد المحاولة.');
      setBusy(false);
    }
  };
  const missing = !to ? 'اختر قريبًا أولًا' : named === null ? 'اختر كيف يراك' : !text.trim() ? 'اكتب رسالتك' : null;
  return createPortal(
    <div className="app-layer">
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet bader msg-compose" role="dialog" aria-modal="true" aria-labelledby="compose-h" onKeyDown={e => e.key === 'Escape' && onClose()}>
        <div className="sheet-head"><h2 id="compose-h" className="subtitle sheet-title">رسالة جديدة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
        <form className="res flow" onSubmit={send} noValidate>
          {to ? (
            <p className="msg-to"><span>إلى <b>{to.name}</b></span><button type="button" className="link-btn" onClick={() => { setTo(null); setNamed(null); }}>غيّر</button></p>
          ) : <>
            <label className="field"><span>إلى من؟</span><input ref={search} value={q} onChange={e => setQ(e.target.value)} placeholder="اكتب اسم قريبك" maxLength={40} /></label>
            {found && found.length === 0 && <p className="hint" role="status">{q.trim() ? 'لم نجد بهذا الاسم أحدًا من أقاربك المسجّلين في قُربى. الرسائل تصل إلى المسجّلين فقط؛ ادعُه من الشجرة ليراسلك.' : 'اكتب اسم قريبك للبحث.'}</p>}
            {found && found.length > 0 && <ul className="msg-pick">{found.map(r => (
              <li key={r.personId}><button type="button" onClick={() => setTo(r)}>{r.name}</button></li>
            ))}</ul>}
          </>}
          {to && <>
            <fieldset className="choice">
              <legend>كيف يراك؟</legend>
              <label className="choice-item"><input type="radio" name="as" checked={named === true} onChange={() => setNamed(true)} /><span>باسمي</span></label>
              <label className="choice-item"><input type="radio" name="as" checked={named === false} onChange={() => setNamed(false)} /><span>دون اسمي</span></label>
            </fieldset>
            {named === false && <p className="as-note">لن يعرف أنك أنت. هذه المحادثة مستقلة: لا تُربط بأي محادثة باسمك، ولا يُكشف فيها اسمك لاحقًا.</p>}
            {named === true && <p className="as-note">سيعرف أنك أنت. ما أرسلته له دون اسمك، إن وُجد، يبقى في محادثته المستقلة ولا يُكشف.</p>}
            <label className="field"><span>رسالتك</span><textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} maxLength={1000} /></label>
            <button type="submit" className="btn primary" aria-disabled={!!missing || busy} disabled={busy}>{missing ?? 'أرسل'}</button>
            {err && <p className="alert" role="alert">{err}</p>}
          </>}
        </form>
      </div>
    </div>,
    document.body,
  );
}

export function ThreadPage({ id }: { id: string }) {
  const [t, setT] = useState<ThreadView | null | 'x'>(null);
  // A draft in the address (the «رحّب به» notice) is only put in the box; nothing is sent until the sender presses «أرسل».
  const [text, setText] = useState(() => { try { return (new URLSearchParams(location.search).get('draft') ?? '').slice(0, 300); } catch { return ''; } });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [blocking, setBlocking] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = () => thread(id).then(setT, () => setT('x'));
  useEffect(() => { void load(); }, [id]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [t]);
  const back = <a className="back-link" href="/inbox#messages">الرسائل</a>;
  if (t === 'x') return <main className="screen flow"><h1 className="title">المحادثة غير متاحة</h1><a className="btn quiet" href="/inbox#messages">الرسائل</a></main>;
  if (!t) return <main className="screen flow"><p className="muted" role="status">لحظة…</p></main>;
  const kin = t.context === 'kin';
  const send = async (e: FormEvent) => {
    e.preventDefault(); if (!text.trim() || busy) return;
    setBusy(true); setErr(null);
    try { await sendMessage(id, text.trim()); setText(''); await load(); askPush('نُخبرك حين يصلك الرد'); }
    catch (x) { setErr(x instanceof ApiError && x.code === 'too_many' ? 'أرسلت رسائل كثيرة في ساعة. انتظر قليلًا.' : 'لم تُرسل. تحقق من الاتصال وأعد المحاولة.'); }
    finally { setBusy(false); }
  };
  const block = async () => {
    try { await blockThread(id); location.assign('/inbox#messages'); } catch { setErr('تعذّر الحظر. أعد المحاولة.'); }
  };
  const hidden = kin && !t.withNamed; // he wrote to me without his name
  return (
    <main className="screen flow thread-page">
      {back}
      <header>
        <h1 className="title">{t.personId ? <a href={`/tree/${t.personId}`}>{t.with}</a> : t.with}</h1>
        {!kin && <p className="hint">{t.title}</p>}
      </header>
      <p className="as-note">
        {kin
          ? hidden ? 'لم يذكر اسمه، ولا تكشفه قُربى. يمكنك الرد هنا أو حظر المحادثة أو الإبلاغ عن رسالة.'
            : t.meNamed ? 'يعرف أنك أنت.' : 'تظهر له دون اسمك، ولا يُكشف اسمك في هذه المحادثة. لتراسله باسمك ابدأ محادثة جديدة باسمك.'
          : t.meNamed ? 'يعرف أنك أنت.' : <>تظهر له دون اسمك. <button type="button" className="link-btn" onClick={() => void reveal(id).then(load)}>أظهر اسمي له</button></>}
      </p>
      <div className="thread" aria-live="polite">
        {t.messages.length === 0 && <p className="hint">اكتب أول رسالة.</p>}
        {t.messages.map(m => (
          <div key={m.id} className={`msg-row ${m.mine ? 'me' : 'them'}`}>
            <p className={`msg ${m.mine ? 'me' : 'them'}`}>{m.body}<small>{ago(m.at)}</small></p>
            {!m.mine && <ReportButton type="message" id={m.id} doneText="وصل بلاغك إلى مشرف العائلة. شكرًا لك." />}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={send} noValidate>
        <label className="sr" htmlFor="m-text">رسالتك</label>
        <input id="m-text" value={text} onChange={e => setText(e.target.value)} placeholder="اكتب رسالة" maxLength={1000} />
        <button type="submit" className="btn primary small" disabled={busy || !text.trim()}>أرسل</button>
      </form>
      {err && <p className="alert" role="alert">{err}</p>}
      <div className="msg-block">
        {!blocking
          ? <button type="button" className="link-btn muted-link" onClick={() => setBlocking(true)}>حظر هذه المحادثة</button>
          : <div className="flow" role="group" aria-label="تأكيد الحظر">
              <p className="hint">{t.withNamed ? 'لن تصلك رسائله في قُربى، ولن يُبلَّغ بالحظر.' : 'لن تصلك رسائل هذه المحادثة، ولن يُبلَّغ مرسلها، ويبقى اسمه مخفيًا.'}</p>
              <div className="actions">
                <button type="button" className="btn quiet small danger" onClick={() => void block()}>نعم، احظر</button>
                <button type="button" className="btn quiet small" onClick={() => setBlocking(false)}>تراجع</button>
              </div>
            </div>}
      </div>
    </main>
  );
}
