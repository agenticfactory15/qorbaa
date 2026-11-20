import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../auth/api';
import { ago } from '../frame/RelativeTime';
import { reveal, sendMessage, thread, threads, type ThreadRow, type ThreadView } from './api';
import { askPush } from '../notifications/push';

// D-124 «رسائلي»: every conversation is about one thing (a bill, a need, a gathering) and is filed under it. No mailbox
// between members: WhatsApp stays the chat (D-009). Each side sees the other's name only if he chose to show it.

const GROUP: Record<ThreadRow['context'], string> = { direct: 'طلبات الإحسان', need: 'طلبات الإحسان', gathering: 'اللقاءات' };

export function MessagesList() {
  const [list, setList] = useState<ThreadRow[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { threads().then(x => setList(Array.isArray(x) ? x : []), () => setErr(true)); }, []);
  if (err) return <p className="alert" role="alert">تعذّر تحميل الرسائل. تحقق من الاتصال.</p>;
  if (!list) return <p className="muted" role="status">لحظة…</p>;
  const groups = [...new Set(list.map(t => GROUP[t.context]))];
  return (
    <>
      <p className="hint">لا بريد عامًا بين الأعضاء: كل محادثة هنا عن شيء محدد، طلب أو لقاء، ولا يُعرف اسمك إلا إن اخترت.</p>
      {list.length === 0 && <div className="card"><p className="hint">لا رسائل بعد. تبدأ المحادثة من الطلب نفسه («أستطيع المساعدة») أو من صفحة اللقاء («راسل المنظّم»).</p></div>}
      {groups.map(g => (
        <section key={g} className="flow" aria-label={g}>
          <h2 className="subtitle small">{g}</h2>
          <ul className="needs">{list.filter(t => GROUP[t.context] === g).map(t => (
            <li key={t.id} className="need" data-k={t.context === 'gathering' ? 'meet' : 'need'}>
              <a className="t" href={`/messages/${t.id}`}>
                <span className="kind">{t.title}</span>
                <b>{t.with}{t.unread && <span className="dot-new" aria-label="رسالة جديدة" />}</b>
                {t.last && <small>{t.last.mine ? 'أنت: ' : ''}{t.last.body}</small>}
              </a>
              <span className="chip-mini">{t.meNamed ? 'باسمك' : 'دون اسمك'}</span>
            </li>
          ))}</ul>
        </section>
      ))}
    </>
  );
}

export function MessagesPage() {
  return <main className="screen flow"><h1 className="title">رسائلي</h1><MessagesList /></main>;
}

export function ThreadPage({ id }: { id: string }) {
  const [t, setT] = useState<ThreadView | null | 'x'>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const load = () => thread(id).then(setT, () => setT('x'));
  useEffect(() => { void load(); }, [id]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [t]);
  if (t === 'x') return <main className="screen flow"><h1 className="title">المحادثة غير متاحة</h1><a className="btn quiet" href="/messages">رسائلي</a></main>;
  if (!t) return <main className="screen flow"><p className="muted" role="status">لحظة…</p></main>;
  const send = async (e: FormEvent) => {
    e.preventDefault(); if (!text.trim() || busy) return;
    setBusy(true); setErr(null);
    try { await sendMessage(id, text.trim()); setText(''); await load(); askPush('نُخبرك حين يصلك الرد'); }
    catch (x) { setErr(x instanceof ApiError && x.code === 'too_many' ? 'أرسلت رسائل كثيرة في ساعة. انتظر قليلًا.' : 'لم تُرسل. تحقق من الاتصال وأعد المحاولة.'); }
    finally { setBusy(false); }
  };
  return (
    <main className="screen flow thread-page">
      <a className="back-link" href="/messages">رسائلي</a>
      <header><h1 className="title">{t.with}</h1><p className="hint">{t.title}</p></header>
      <p className="as-note">
        {t.meNamed ? 'يعرف أنك أنت.' : <>تظهر له دون اسمك. <button type="button" className="link-btn" onClick={() => void reveal(id).then(load)}>أظهر اسمي له</button></>}
      </p>
      <div className="thread" aria-live="polite">
        {t.messages.length === 0 && <p className="hint">اكتب أول رسالة.</p>}
        {t.messages.map(m => <p key={m.id} className={`msg ${m.mine ? 'me' : 'them'}`}>{m.body}<small>{ago(m.at)}</small></p>)}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={send} noValidate>
        <label className="sr" htmlFor="m-text">رسالتك</label>
        <input id="m-text" value={text} onChange={e => setText(e.target.value)} placeholder="اكتب رسالة" maxLength={1000} />
        <button type="submit" className="btn primary small" disabled={busy || !text.trim()}>أرسل</button>
      </form>
      {err && <p className="alert" role="alert">{err}</p>}
    </main>
  );
}
