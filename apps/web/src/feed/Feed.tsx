import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { SaveSignInNudge } from '../auth/SaveSignInNudge';
import { toArabicDigits } from '@qurba/calendar';
import { App } from '../App';
import { LogoMark } from '../Logo';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';
import {
  addComment, answerConsent, createPost, feedErrorText, formatOccurs, getConsents, getFeed, getScopes, getInbox, getPost, getReach, markInboxRead,
  QUICK_REPLIES, removePost, setLike, setSave, shareText, SUBTYPE_LABEL, type Audience, type InboxEntry, type Post, type PostDetail, type PostKind, type Subtype,
} from './api';
import { ihsanEnabled } from '../ihsan/api';
import { ReportButton } from '../moderation/Moderation';

// Home is the family news feed in MVP v3 (MVP-V3-SCOPE «Product UX impact»): الرئيسية · الشجرة · انشر.
// Every post shown is already filtered by the server (NFR-020). Likes and saves are keyed by post id (FR-030).

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const num = (n: number) => toArabicDigits(n);
const waLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
const AUDIENCE_LABEL: Record<Audience, string> = { verified: 'جميع أقاربي الموثَّقين', close: 'أقاربي المقرّبون', mahrams_women: 'المحارم والنساء فقط' };

function TopBar({ unread }: { unread: number }) {
  return (
    <header className="appbar feed-bar">
      <a className="brand brand-sm" href="/" aria-label="قُربى: الرئيسية"><LogoMark size={32} /><span className="wordmark-sm">قُربى</span></a>
      <nav className="appbar-end" aria-label="الحساب">
        <a className="icon-link" href="/inbox" aria-label={unread ? `الإشعارات، ${num(unread)} غير مقروءة` : 'الإشعارات'}>
          <span aria-hidden="true">🔔</span>{unread > 0 && <span className="badge" aria-hidden="true">{num(unread)}</span>}
        </a>
        <a className="icon-link" href="/account">حسابي</a>
      </nav>
    </header>
  );
}

export function BottomNav({ current }: { current: 'home' | 'tree' | 'publish' | 'ihsan' }) {
  // «الإحسان» appears only when the family's fund is enabled (MVP-V3-SCOPE «Product UX impact», D-089).
  const [ihsan, setIhsan] = useState(false);
  useEffect(() => { void ihsanEnabled().then(setIhsan); }, []);
  const item = (key: typeof current, href: string, label: string) => (
    <a href={href} className={key === 'publish' ? 'nav-item publish' : 'nav-item'} aria-current={current === key ? 'page' : undefined}>{label}</a>
  );
  return <nav className="bottom-nav" aria-label="التنقل الرئيسي"><div>{item('home', '/', 'الرئيسية')}{item('tree', '/tree', 'الشجرة')}{item('publish', '/publish', 'انشر')}{ihsan && item('ihsan', '/ihsan', 'الإحسان')}</div></nav>;
}

function PostCard({ p, onChange, onRemoved, full = false }: { p: Post; onChange: (p: Post) => void; onRemoved: () => void; full?: boolean }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const share = shareText(p);
  return (
    <article className="card post" aria-labelledby={`p-${p.id}`}>
      <header className="post-head">
        <span id={`p-${p.id}`} className="post-author">{p.author.name}</span>
        {p.author.title && <span className="rel-chip">{p.author.title}</span>}
        {p.kind === 'news' && p.subtype && <span className="kind-chip">{SUBTYPE_LABEL[p.subtype]}</span>}
        {p.kind === 'occasion' && <span className="kind-chip">مناسبة</span>}
      </header>
      {p.state === 'pending_subject_consent' && <p className="note">ينتظر الموافقة على نشره، ولا يراه غيرك حتى ذلك.</p>}
      {p.about && <p className="hint">عن {p.about.name}{p.about.title && p.about.title !== 'أنت' ? ` (${p.about.title})` : ''}</p>}
      <p className="post-body">{p.body}</p>
      {p.occurs && <p className="post-meta">الموعد: {formatOccurs(p.occurs)}</p>}
      {p.place && <p className="post-meta">المكان: {p.place}</p>}
      {p.state === 'published' && (
        <div className="post-actions">
          <button type="button" aria-pressed={p.liked} onClick={() => setLike(p.id, !p.liked).then(() => onChange({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }), () => undefined)}>
            {p.liked ? 'أعجبك' : 'أعجبني'}{p.likes ? ` · ${num(p.likes)}` : ''}
          </button>
          {!full && <a href={`/post/${p.id}`}>تعليق{p.comments ? ` · ${num(p.comments)}` : ''}</a>}
          <button type="button" aria-pressed={p.saved} onClick={() => setSave(p.id, !p.saved).then(() => onChange({ ...p, saved: !p.saved }), () => undefined)}>{p.saved ? 'محفوظ' : 'احفظ'}</button>
          {p.mine && <a href={waLink(share)} target="_blank" rel="noopener">واتساب</a>}
        </div>
      )}
      {!p.mine && p.state === 'published' && <ReportButton type="post" id={p.id} />}
      {p.mine && (confirmDel
        ? <div className="actions"><button type="button" className="btn quiet small danger" onClick={() => removePost(p.id).then(onRemoved, () => undefined)}>نعم، احذف الخبر</button><button type="button" className="btn quiet small" onClick={() => setConfirmDel(false)}>تراجع</button></div>
        : <button type="button" className="link-btn muted-link" onClick={() => setConfirmDel(true)}>حذف</button>)}
    </article>
  );
}

const SCOPE_LABEL: Record<string, string> = { all: 'كل الأقارب', close: 'المقرّبون', family: 'عائلتي', women: 'المحارم والنساء' };
const TABS: [string, string][] = [['all', 'الكل'], ['news', 'الأخبار'], ['occasion', 'المناسبات'], ['text', 'عام']];

/** «/»: the feed for members; the welcome screen for everyone else (and while loading). */
export function Home() {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [tab, setTab] = useState('all');
  const [unread, setUnread] = useState(0);
  const [more, setMore] = useState(true);
  const [scope, setScope] = useState('all');
  const [scopes, setScopes] = useState<string[]>([]);
  useEffect(() => { getScopes().then(s => setScopes(Array.isArray(s) ? s : []), () => undefined); }, []);
  useEffect(() => {
    getFeed(tab, undefined, scope).then(p => { setPosts(p); setMore(p.length >= 30); }, e => { if (e instanceof ApiError && (e.status === 401 || e.status === 404)) setSignedOut(true); });
  }, [tab, scope]);
  useEffect(() => { getInbox().then(i => setUnread(i.unread), () => undefined); }, []);
  if (signedOut || posts === null) return <App />;
  return (
    <div className="home">
      <TopBar unread={unread} />
      <main className="feed-wrap">
        <h1 className="sr">أخبار العائلة</h1>
        <SaveSignInNudge />
        <div className="tabs" role="tablist" aria-label="أنواع الأخبار">
          {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setPosts(null); setTab(k); }}>{l}</button>)}
        </div>
        {scopes.length > 1 && (
          <div className="chips-row" role="group" aria-label="نطاق الأخبار">
            {scopes.map(s => <button key={s} type="button" className="chip-btn" aria-pressed={scope === s} onClick={() => { setPosts(null); setScope(s); }}>{SCOPE_LABEL[s] ?? s}</button>)}
          </div>
        )}
        {posts.length === 0 && (
          <div className="empty flow">
            <p>لا أخبار هنا بعد. شارك أهلك خبرًا أو مناسبة.</p>
            <a className="btn primary" href="/publish">انشر</a>
          </div>
        )}
        {posts.map(p => <PostCard key={p.id} p={p} onChange={n => setPosts(posts.map(x => (x.id === n.id ? n : x)))} onRemoved={() => setPosts(posts.filter(x => x.id !== p.id))} />)}
        {more && posts.length > 0 && <button type="button" className="btn quiet" onClick={() => getFeed(tab, posts.at(-1)!.createdAt, scope).then(n => { setPosts([...posts, ...n]); setMore(n.length >= 30); }, () => undefined)}>المزيد</button>}
      </main>
      <BottomNav current="home" />
    </div>
  );
}

function Page({ title, children, current }: { title: string; children: ReactNode; current?: 'home' | 'tree' | 'publish' }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, []);
  return (
    <div className="home">
      <TopBar unread={0} />
      <main className="feed-wrap"><h1 ref={h} tabIndex={-1} className="title">{title}</h1>{children}</main>
      <BottomNav current={current ?? 'home'} />
    </div>
  );
}

export function PostPage({ id }: { id: string }) {
  const [p, setP] = useState<PostDetail | null | 'missing'>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const load = () => getPost(id).then(setP, () => setP('missing'));
  useEffect(() => { void load(); }, [id]);
  if (p === 'missing') return <Page title="الخبر غير متاح"><p className="lead">قد يكون حُذف، أو ليس لك أن تراه.</p></Page>;
  if (!p) return <Page title="الخبر"><p className="muted" role="status">لحظة…</p></Page>;
  const replies = QUICK_REPLIES[p.subtype ?? 'default'] ?? QUICK_REPLIES.default!;
  async function send(e?: FormEvent, body = text) {
    e?.preventDefault();
    if (!body.trim()) return;
    setError(null);
    try { await addComment(id, body.trim()); setText(''); await load(); } catch (err) { setError(feedErrorText(codeOf(err))); }
  }
  return (
    <Page title="الخبر">
      <PostCard p={p} full onChange={n => setP({ ...p, ...n })} onRemoved={() => setP('missing')} />
      <section className="flow" aria-labelledby="c-h">
        <h2 id="c-h" className="subtitle">التعليقات</h2>
        {p.commentList.length === 0 && <p className="hint">لا تعليقات بعد.</p>}
        <ul className="comments">{p.commentList.map(c => <li key={c.id}><b>{c.author}</b>{c.authorTitle ? <span className="hint"> · {c.authorTitle}</span> : null}<p>{c.body}</p>{!c.mine && <ReportButton type="comment" id={c.id} />}</li>)}</ul>
        {p.state === 'published' && (
          <>
            <div className="chips-row" aria-label="ردود سريعة">{replies.map(r => <button key={r} type="button" className="chip-btn" onClick={() => void send(undefined, r)}>{r}</button>)}</div>
            <form className="comment-form" onSubmit={send} noValidate>
              <label htmlFor="c-text" className="sr">تعليقك</label>
              <input id="c-text" value={text} onChange={e => setText(e.target.value)} placeholder="اكتب تعليقًا" maxLength={500} />
              <button type="submit" className="btn primary small" disabled={!text.trim()} aria-disabled={!text.trim()}>{text.trim() ? 'أرسل' : 'اكتب أولًا'}</button>
            </form>
            {error && <p className="alert" role="alert">{error}</p>}
          </>
        )}
      </section>
    </Page>
  );
}

export function Publish() {
  const [kind, setKind] = useState<PostKind>('text');
  const [subtype, setSubtype] = useState<Subtype | null>(null);
  const [about, setAbout] = useState<SearchHit | 'me' | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [body, setBody] = useState('');
  const [cal, setCal] = useState<'hijri_umq' | 'greg'>('hijri_umq');
  const [y, setY] = useState(''); const [m, setM] = useState(''); const [d, setD] = useState('');
  const [place, setPlace] = useState('');
  const [audience, setAudience] = useState<Audience>('verified');
  const [reach, setReach] = useState<Record<string, number> | null>(null);
  const [gender, setGender] = useState<'m' | 'f' | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [done, setDone] = useState<Post | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { getReach().then(setReach, () => undefined); }, []);
  useEffect(() => { fetch('/api/tree/focus/me', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(v => { setMe(v?.me ?? null); setGender(v?.person?.gender ?? null); }, () => undefined); }, []);
  useEffect(() => {
    if (!q.trim()) { setHits([]); return; }
    const t = setTimeout(() => { searchTree(q).then(setHits, () => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const toAscii = (s: string) => s.replace(/[٠-٩]/g, x => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x)));
  const occurs = kind === 'occasion' && y ? { calendar: cal, y: Number(toAscii(y)), m: m ? Number(toAscii(m)) : null, d: d ? Number(toAscii(d)) : null } : null;
  const preview = shareText({ body: body.trim(), occurs, place: kind === 'occasion' ? place.trim() || null : null });
  const aboutId = about === 'me' ? me : about?.id ?? null;
  const ready = body.trim().length >= 2 && (kind !== 'news' || (!!subtype && !!aboutId)) && (kind !== 'occasion' || (!!y && !!place.trim()));
  const options: Audience[] = gender === 'f' ? ['verified', 'close', 'mahrams_women'] : ['verified', 'close'];

  if (done) {
    return (
      <Page title={done.state === 'published' ? 'نُشر خبرك' : 'ينتظر الموافقة'} current="publish">
        {done.state !== 'published' && <p className="lead">أرسلنا طلب الموافقة، ويُنشر الخبر بعدها. لا يراه أحد غيرك حتى ذلك.</p>}
        {done.state === 'published' && (
          <>
            <p className="hint">يمكنك مشاركته في مجموعة العائلة على واتساب. هذا ما سيظهر بالضبط:</p>
            <pre className="wa-preview">{shareText(done)}</pre>
            <a className="btn primary" href={waLink(shareText(done))} target="_blank" rel="noopener">شارك عبر واتساب</a>
          </>
        )}
        <a className="btn quiet" href="/">الرئيسية</a>
      </Page>
    );
  }
  return (
    <Page title="انشر" current="publish">
      <form className="flow" noValidate onSubmit={async e => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true); setError(null);
        try {
          setDone(await createPost({ kind, body: body.trim(), audience, ...(kind === 'news' ? { subtype: subtype!, aboutPersonId: aboutId! } : {}), ...(kind === 'occasion' ? { occurs: occurs!, place: place.trim() } : {}) }));
        } catch (err) { setError(feedErrorText(codeOf(err))); } finally { setBusy(false); }
      }}>
        <div className="tabs" role="tablist" aria-label="نوع المنشور">
          {([['text', 'خبر عام'], ['news', 'خبر عن قريب'], ['occasion', 'مناسبة']] as [PostKind, string][]).map(([k, l]) =>
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{l}</button>)}
        </div>
        {kind === 'news' && (
          <>
            <fieldset className="choice chips">
              <legend>نوع الخبر</legend>
              {(Object.keys(SUBTYPE_LABEL) as Subtype[]).map(s => <label key={s} className="chip-item"><input type="radio" name="sub" checked={subtype === s} onChange={() => setSubtype(s)} /><span>{SUBTYPE_LABEL[s]}</span></label>)}
            </fieldset>
            <fieldset className="choice">
              <legend>عن من؟</legend>
              <label className="choice-item"><input type="radio" name="about" checked={about === 'me'} onChange={() => setAbout('me')} /><span>عني</span></label>
              {about && about !== 'me' && <label className="choice-item"><input type="radio" name="about" checked readOnly /><span>{about.nasab} · {about.title}</span></label>}
            </fieldset>
            <label className="field"><span>أو ابحث عن قريب</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
            {hits.length > 0 && <ul className="kids">{hits.slice(0, 6).map(h => <li key={h.id}><button type="button" onClick={() => { setAbout(h); setQ(''); }}><span className="nm">{h.nasab}<small>{h.title}</small></span></button></li>)}</ul>}
            {about && about !== 'me' && <p className="note">يُنشر الخبر بعد موافقة {about.name}، أو أحد أقاربه المقرّبين إن لم يكن مسجّلًا.</p>}
            {(subtype === 'illness' || subtype === 'death') && <p className="note">أخبار المرض والوفاة تُنشر بعد تأكيد أحد أقاربه المقرّبين.</p>}
          </>
        )}
        <label className="field"><span>{kind === 'occasion' ? 'وصف المناسبة' : 'نص الخبر'}</span><textarea className="textarea" rows={4} value={body} onChange={e => setBody(e.target.value)} maxLength={2000} /></label>
        {kind === 'occasion' && (
          <>
            <fieldset className="choice chips">
              <legend>التقويم</legend>
              <label className="chip-item"><input type="radio" name="cal" checked={cal === 'hijri_umq'} onChange={() => setCal('hijri_umq')} /><span>هجري</span></label>
              <label className="chip-item"><input type="radio" name="cal" checked={cal === 'greg'} onChange={() => setCal('greg')} /><span>ميلادي</span></label>
            </fieldset>
            <div className="date-row">
              <label className="field"><span>اليوم</span><input inputMode="numeric" value={d} onChange={e => setD(e.target.value)} /></label>
              <label className="field"><span>الشهر</span><input inputMode="numeric" value={m} onChange={e => setM(e.target.value)} /></label>
              <label className="field"><span>السنة</span><input inputMode="numeric" value={y} onChange={e => setY(e.target.value)} /></label>
            </div>
            <label className="field"><span>المكان</span><input value={place} onChange={e => setPlace(e.target.value)} maxLength={120} /></label>
            <p className="hint">المناسبة خبر بموعد ومكان، دون دعوات أو تأكيد حضور.</p>
          </>
        )}
        <fieldset className="choice">
          <legend>من يرى الخبر؟</legend>
          {options.map(o => (
            <label key={o} className="choice-item"><input type="radio" name="aud" checked={audience === o} onChange={() => setAudience(o)} />
              <span>{AUDIENCE_LABEL[o]}{reach ? <span className="hint"> · يصل إلى {num(reach[o] ?? 0)}</span> : null}</span></label>
          ))}
        </fieldset>
        {body.trim() && kind !== 'news' && (
          <div className="flow"><p className="hint">معاينة ما يُشارك على واتساب بعد النشر:</p><pre className="wa-preview">{preview}</pre></div>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !ready}>{busy ? 'جارٍ النشر…' : ready ? 'انشر' : 'أكمل الخبر أولًا'}</button>
      </form>
    </Page>
  );
}

export function Consents() {
  const [list, setList] = useState<Post[] | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => { getConsents().then(setList, () => setList([])); }, []);
  return (
    <Page title="أخبار تنتظر موافقتك">
      {list && list.length === 0 && <p className="lead">لا شيء ينتظر موافقتك.</p>}
      {list?.map(p => (
        <article key={p.id} className="card flow">
          <p className="hint">{p.author.name}{p.author.title ? ` (${p.author.title})` : ''} يريد نشر خبر{p.about ? ` عن ${p.about.title === 'أنت' ? 'ك' : p.about.name}` : ''}:</p>
          <p className="post-body">{p.body}</p>
          {done[p.id] ? <p className="note" role="status">{done[p.id]}</p> : (
            <>
              <button type="button" className="btn primary" onClick={() => answerConsent(p.id, 'yes').then(() => setDone(d => ({ ...d, [p.id]: 'نُشر الخبر.' })), () => undefined)}>أوافق على النشر</button>
              <button type="button" className="btn quiet" onClick={() => answerConsent(p.id, 'no').then(() => setDone(d => ({ ...d, [p.id]: 'لن يُنشر.' })), () => undefined)}>لا أوافق</button>
            </>
          )}
        </article>
      ))}
    </Page>
  );
}

export function Inbox() {
  const [box, setBox] = useState<{ items: InboxEntry[]; unread: number } | null>(null);
  useEffect(() => { getInbox().then(b => { setBox(b); if (b.unread) void markInboxRead(); }, () => setBox({ items: [], unread: 0 })); }, []);
  return (
    <Page title="الإشعارات">
      {box && box.items.length === 0 && <p className="lead">لا إشعارات.</p>}
      <a className="link-btn" href="/notifications">إعدادات التنبيهات</a>
      <ul className="kids">
        {box?.items.map(i => (
          <li key={i.id}><a className="inbox-item" href={i.href}>{!i.read && <span className="dot-new" aria-label="جديد" />}<span className="nm">{i.text}<small>{new Date(i.createdAt).toLocaleDateString('ar-SA-u-ca-islamic-umalqura')}</small></span></a></li>
        ))}
      </ul>
    </Page>
  );
}
