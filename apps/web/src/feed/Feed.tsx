import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AudienceHelp } from '../privacy/AudienceHelp';
import { Icon } from '../frame/Icon';
import { RelativeTime } from '../frame/RelativeTime';
import { toArabicDigits } from '@qurba/calendar';
import { App } from '../App';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';
import {
  addComment, answerConsent, createPost, feedErrorText, formatOccurs, getConsents, getFeed, getScopes, getInbox, getPost, getReach, markInboxRead,
  QUICK_REPLIES, removePost, setLike, shareText, SUBTYPE_LABEL, type Audience, type InboxEntry, type Post, type PostDetail, type PostKind, type Subtype,
} from './api';
import { ReportButton } from '../moderation/Moderation';
import { getShares, ShareCardView, type ShareCard } from '../timeline/Share';
import { markSeen, seenIds, TopTabs, unseen, useHashTab } from '../frame/TopTabs';
import { loadNeeds, type Need } from '../home/needs';
import { SilaFive } from '../home/SilaFive';
import { knownMember } from '../frame/AppFrame';
import { useLeaveGuard } from '../frame/useLeaveGuard';
import { askPush, markAsked, mayAsk } from '../notifications/push';
import { getHostBranding } from '../family-apps/branding';
import { getFocus } from '../tree/api';
import { getFamily } from '../pages/api';
import { justJoined, welcomed, WelcomeBody } from '../member/WelcomeBody';
import { PushCard } from '../notifications/PushPrompts';
import { AppResumeBanner } from '../family-apps/AppResumeBanner';

// Home is the family news feed in MVP v3 (MVP-V3-SCOPE «Product UX impact»): الرئيسية · الشجرة · انشر.
// Every post shown is already filtered by the server (NFR-020). Likes are keyed by post id (FR-030). Saving a post was removed (owner's list).

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const num = (n: number) => toArabicDigits(n);
import { WriteTo } from '../messages/WriteTo';
const waLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
/** #68-16: the text shared to WhatsApp is the same everywhere, and carries the post's link; relatives open it after signing in. */
export const shareMessage = (p: Parameters<typeof shareText>[0] & { id: string }) => `${shareText(p)}\n${typeof location !== 'undefined' ? location.origin : ''}/post/${p.id}`;

const AUDIENCE_LABEL: Record<Audience, string> = { verified: 'جميع أقاربي الموثَّقين', close: 'أقاربي المقرّبون', mahrams_women: 'المحارم والنساء فقط' };

function PostCard({ p, onChange, onRemoved, full = false, fresh = false }: { p: Post; onChange: (p: Post) => void; onRemoved: () => void; full?: boolean; fresh?: boolean }) {
  const [confirmDel, setConfirmDel] = useState(false);
  // D-118 and owner's note 13: «حذف» lives in the post's «⋯» menu, with a confirmation, not on its own line.
  const [menu, setMenu] = useState(false);
  // #68-10: an action that fails says so, and a second tap waits for the first.
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const act = (run: () => Promise<unknown>, then: () => void, what: string) => {
    if (busy) return; setBusy(true); setFail(null);
    run().then(then, () => setFail(`تعذّر ${what}. تحقق من الاتصال وحاول مرة أخرى.`)).finally(() => setBusy(false));
  };
  // The shared message carries the link to the post, so relatives open it in Qurba (owner's review).
  const share = shareMessage(p);
  return (
    <article className={`card post${fresh ? ' fresh' : ''}`} aria-labelledby={`p-${p.id}`}>
      <header className="post-head">
        <span className="post-av" aria-hidden="true">{Array.from(p.author.name.trim())[0] ?? ''}</span>
        <div className="post-who">
          <span id={`p-${p.id}`} className="post-author">{p.author.name}</span>
          <span className="post-sub">
            {p.author.title && <span className="rel-chip">{p.author.title}</span>}
            <RelativeTime at={p.createdAt} className="post-time" label="نُشر" />
          </span>
        </div>
        <span className="kind-chip">{p.kind === 'news' && p.subtype ? SUBTYPE_LABEL[p.subtype] : p.kind === 'occasion' ? 'مناسبة' : 'خبر'}</span>
        {(p.mine || p.state === 'published') && (
          <span className="post-menu">
            <button type="button" className="icon-btn small" aria-label="خيارات الخبر" aria-haspopup="menu" aria-expanded={menu} onClick={() => { setMenu(!menu); setConfirmDel(false); }}>⋯</button>
            {menu && (
              <span className="menu-pop" role="menu">
                {p.mine && !confirmDel && <button type="button" role="menuitem" className="danger" onClick={() => setConfirmDel(true)}>حذف الخبر</button>}
                {p.mine && confirmDel && <><span className="hint">يُحذف لدى الجميع.</span><button type="button" role="menuitem" className="danger" disabled={busy} onClick={() => act(() => removePost(p.id), onRemoved, 'حذف الخبر')}>نعم، احذفه</button><button type="button" role="menuitem" onClick={() => { setConfirmDel(false); setMenu(false); }}>تراجع</button></>}
                {!p.mine && p.state === 'published' && p.author.canMessage && <WriteTo personId={p.author.personId} gender={p.author.gender ?? 'm'} menu className="" />}
                {!p.mine && p.state === 'published' && <ReportButton type="post" id={p.id} />}
              </span>
            )}
          </span>
        )}
      </header>
      {p.state === 'pending_subject_consent' && <p className="note">ينتظر الموافقة على نشره، ولا يراه غيرك حتى ذلك.</p>}
      {p.about && <p className="hint">عن {p.about.name}{p.about.title && p.about.title !== 'أنت' ? ` (${p.about.title})` : ''}</p>}
      <p className="post-body">{p.body}</p>
      {p.occurs && <p className="post-meta">الموعد: {formatOccurs(p.occurs)}</p>}
      {p.place && <p className="post-meta">المكان: {p.place}</p>}
      {p.state === 'published' && (
        <div className="post-actions">
          {/* #68-28: each icon carries a short word under it, so the action is clear without hovering (older relatives). */}
          <button type="button" className={p.liked ? 'act on' : 'act'} aria-pressed={p.liked} aria-busy={busy} aria-label={`${p.liked ? 'أعجبك' : 'أعجبني'}${p.likes ? ` · ${num(p.likes)}` : ''}`} onClick={() => act(() => setLike(p.id, !p.liked), () => onChange({ ...p, liked: !p.liked, likes: p.likes + (p.liked ? -1 : 1) }), 'تسجيل الإعجاب')}>
            <Icon name="like" filled={p.liked} /><span className={p.likes > 0 ? 'act-l' : 'act-l word'} aria-hidden="true">{p.likes > 0 ? num(p.likes) : 'أعجبني'}</span>
          </button>
          {!full && <a className="act" href={`/post/${p.id}`} aria-label={`تعليق${p.comments ? ` · ${num(p.comments)}` : ''}`}><Icon name="comment" /><span className={p.comments > 0 ? 'act-l' : 'act-l word'} aria-hidden="true">{p.comments > 0 ? num(p.comments) : 'علّق'}</span></a>}
          {p.mine && <a className="act" href={waLink(share)} target="_blank" rel="noopener" aria-label="شارك في واتساب"><Icon name="share" /><span className="act-l word" aria-hidden="true">شارك</span></a>}
        </div>
      )}
      {fail && <p className="alert" role="alert">{fail}</p>}
    </article>
  );
}

const SCOPE_LABEL: Record<string, string> = { all: 'كل الأقارب', close: 'المقرّبون', family: 'عائلتي', women: 'المحارم والنساء' };
const HOME_TABS = ['feed', 'need', 'sila'];

/**
 * «/»: the welcome screen for visitors; for members three tabs (D-125): «أخبار أقاربي» (the family's posts, memories,
 * gatherings and help, newest first), «يحتاجك» (what waits for my answer) and «صِل رحمك» (five relatives a day). Each
 * tab shows one thing only, and its count of what is new.
 */
export function Home() {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [tab, setTab] = useHashTab(HOME_TABS);
  const [needs, setNeeds] = useState<Need[] | null>(null);
  const [silaIds, setSilaIds] = useState<string[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  // D-295 item 20 (CX-07): a member who has just joined general Qurba on this device opens on the same welcome as the family
  // app, not on the feed with the tour and the notifications sheet on top of it. Family-app hosts have their own welcome.
  const [firstEntry, setFirstEntry] = useState(() => {
    try { return !getHostBranding() && justJoined(); } catch { return false; }
  });
  useEffect(() => {
    if (!firstEntry) return;
    // The tour waits for a later visit; the notifications sheet waits a day (it is offered again after that).
    try { sessionStorage.setItem('qurba.tour', '1'); } catch { /* private mode */ }
    if (mayAsk()) markAsked('shown');
  }, [firstEntry]);
  useEffect(() => {
    getFeed('all', undefined, 'all').then(p => {
      setPosts(p);
      // First visit on this device: what is there now is the starting point, not «new».
      if (!localStorage.getItem('qurba.seen.feed')) markSeen('feed', p.map(x => x.id));
      const seen = seenIds('feed'); setFresh(new Set(p.filter(x => !seen.has(x.id)).map(x => x.id)));
    }, e => { if (e instanceof ApiError && (e.status === 401 || e.status === 404)) setSignedOut(true); });
    loadNeeds().then(setNeeds, () => setNeeds([]));
  }, []);
  // What the open tab shows counts as seen.
  useEffect(() => {
    if (tab === 'feed' && posts) markSeen('feed', posts.map(p => p.id));
    if (tab === 'need' && needs) markSeen('need', needs.map(n => n.id));
    if (tab === 'sila' && silaIds.length) markSeen('sila', silaIds);
  }, [tab, posts, needs, silaIds]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (posts) setLoaded(true); }, [posts]);
  // Until the first answer the visitor may be signed out: show the welcome screen, as before.
  // Owner's note 11: a member coming back sees the page wait, not the welcome screen for a moment.
  if (signedOut || (!loaded && posts === null && !knownMember())) return <App />;
  if (firstEntry && posts) return <FirstWelcome onDone={() => { welcomed(); setFirstEntry(false); }} />;
  const count = (k: string, ids: string[] | null) => (ids ? unseen(k, ids) : 0);
  return (
    <div className="home">
      <h1 className="sr">الرئيسية</h1>
      <TopTabs label="الرئيسية" current={tab} onChange={setTab} items={[
        { key: 'feed', label: 'أخبار أقاربي', count: count('feed', posts?.map(p => p.id) ?? null) },
        { key: 'need', label: 'يحتاجك', count: count('need', needs?.map(n => n.id) ?? null) },
        { key: 'sila', label: 'صِل رحمك', count: count('sila', silaIds) },
      ]} />
      <AppResumeBanner />
      <main className="feed-wrap" id={`panel-${tab}`} aria-busy={tab === 'feed' ? posts === null : tab === 'need' ? needs === null : false}>
        {tab === 'feed' && <FeedPanel posts={posts} setPosts={setPosts} fresh={fresh} />}
        {tab === 'need' && <NeedsPanel needs={needs} />}
        <div hidden={tab !== 'sila'}><SilaFive onIds={setSilaIds} /></div>
      </main>
    </div>
  );
}

/** D-295 item 20: the family app's welcome (WelcomeBody) for a member's first entry; «أخبار العائلة» opens the feed. */
function FirstWelcome({ onDone }: { onDone: () => void }) {
  const [who, setWho] = useState<{ first: string; total: number | null } | null>(null);
  useEffect(() => {
    let live = true;
    getFocus('me').then(async f => {
      const fam = f.person.familyId ? await getFamily(f.person.familyId).catch(() => null) : null;
      if (live) setWho({ first: (f.person.name ?? '').trim().split(/\s+/)[0] ?? '', total: fam?.stats?.total ?? null });
    }, () => { if (live) setWho({ first: '', total: null }); });
    return () => { live = false; };
  }, []);
  if (!who) return <main className="feed-wrap" aria-busy="true"><p className="muted" role="status">لحظة…</p></main>;
  return <main className="feed-wrap flow m-center first-welcome" onClickCapture={e => { if ((e.target as HTMLElement).closest('a')) welcomed(); }}><WelcomeBody first={who.first} total={who.total} onNews={onDone} /></main>;
}

function FeedPanel({ posts, setPosts, fresh }: { posts: Post[] | null; setPosts: (p: Post[]) => void; fresh: Set<string> }) {
  const [more, setMore] = useState(true);
  const [scope, setScope] = useState('all');
  const [scopes, setScopes] = useState<string[]>([]);
  const [list, setList] = useState<Post[] | null>(posts);
  useEffect(() => { getScopes().then(s => setScopes(Array.isArray(s) ? s : []), () => undefined); }, []);
  useEffect(() => { if (scope === 'all') { setList(posts); setMore((posts?.length ?? 0) >= 30); } }, [posts, scope]);
  useEffect(() => { if (scope !== 'all') { setList(null); getFeed('all', undefined, scope).then(p => { setList(p); setMore(p.length >= 30); }, () => setList([])); } }, [scope]);
  // #32: cards shared from their pages, with no scope filter, merged by date with the posts.
  const [shares, setShares] = useState<ShareCard[]>([]);
  useEffect(() => { if (scope === 'all') getShares().then(v => setShares(Array.isArray(v) ? v : []), () => setShares([])); else setShares([]); }, [scope]);
  const update = (next: Post[]) => { setList(next); if (scope === 'all') setPosts(next); };
  return (
    <>
      {scopes.length > 1 && (
        <label className="scope-pick"><span>من:</span>
          <select value={scope} onChange={e => setScope(e.target.value)} aria-label="من أي أقاربك">
            {scopes.map(s => <option key={s} value={s}>{SCOPE_LABEL[s] ?? s}</option>)}
          </select>
        </label>
      )}
      {list === null && <p className="muted" role="status">لحظة…</p>}
      {list?.length === 0 && shares.length === 0 && (
        <div className="empty flow">
          <p>لا شيء في أخبار أقاربي بعد. شارك أهلك خبرًا أو ذكرى أو مناسبة.</p>
          <a className="btn primary" href="/publish">انشر</a>
        </div>
      )}
      {list && [...list.map(p => ({ at: p.createdAt, p })), ...shares.filter(s => !more || !list.length || s.createdAt >= list.at(-1)!.createdAt).map(s => ({ at: s.createdAt, s }))]
        .sort((a, b) => b.at.localeCompare(a.at))
        .map(x => ('p' in x
          ? <PostCard key={x.p.id} p={x.p} fresh={fresh.has(x.p.id)} onChange={n => update(list.map(y => (y.id === n.id ? n : y)))} onRemoved={() => update(list.filter(y => y.id !== x.p.id))} />
          : <ShareCardView key={`s${x.s.id}`} s={x.s} />))}
      {more && list && list.length > 0 && <button type="button" className="btn quiet" onClick={() => {
        const before = list.at(-1)!.createdAt;
        void getFeed('all', before, scope).then(n => { update([...list, ...n]); setMore(n.length >= 30); }, () => undefined);
        if (scope === 'all') void getShares(before).then(n => { if (Array.isArray(n)) setShares(s => [...s, ...n.filter(x => !s.some(y => y.id === x.id))]); }, () => undefined);
      }}>المزيد</button>}
    </>
  );
}

function NeedsPanel({ needs }: { needs: Need[] | null }) {
  if (!needs) return <p className="muted" role="status">لحظة…</p>;
  if (!needs.length) return (
    <div className="card all-clear"><b>لا شيء ينتظرك اليوم</b><p className="hint">بادر أنت: اكتب ذكرى، أو صِل قريبًا، أو اقترح لقاءً.</p></div>
  );
  return (
    <ul className="needs">{needs.map((n, i) => (
      <li key={n.id} className="need" data-k={n.k}>
        <span className="t">
          <span className="kind">{n.kind}</span>
          <b>{n.text}</b>
          {n.sub && <small>{n.sub}</small>}
          {n.at && <small><RelativeTime at={n.at} /></small>}
        </span>
        <a className={`btn small ${i === 0 ? 'primary' : 'quiet'}`} href={n.href}>{n.act}</a>
      </li>
    ))}</ul>
  );
}

function Page({ title, children, current }: { title: string; children: ReactNode; current?: 'home' | 'tree' | 'publish' }) {
  const h = useRef<HTMLHeadingElement>(null);
  useEffect(() => { h.current?.focus(); }, []);
  return (
    <div className="home">
      <main className="feed-wrap"><h1 ref={h} tabIndex={-1} className="title">{title}</h1>{children}</main>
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
  useLeaveGuard(!done && body.trim().length > 0);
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
            <pre className="wa-preview">{shareMessage(done)}</pre>
            <a className="btn primary" href={waLink(shareMessage(done))} target="_blank" rel="noopener">شارك عبر واتساب</a>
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
          askPush('نُخبرك حين يعلّق أقاربك على ما نشرت'); // D-131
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
          <AudienceHelp women={options.includes('mahrams_women')} />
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

/**
 * The notifications list: since the owner's request of 2026-11-24 the first tab of the inbox, which notifications and
 * messages share behind one icon (`messages/Inbox.tsx`). Opening it marks them read.
 */
export function Notices({ onRead }: { onRead?: () => void }) {
  const [box, setBox] = useState<{ items: InboxEntry[]; unread: number } | null>(null);
  useEffect(() => { getInbox().then(b => { setBox(b); if (b.unread) void markInboxRead().then(() => onRead?.(), () => undefined); }, () => setBox({ items: [], unread: 0 })); }, []);
  // D-131: the dot on the installed app's icon goes once the inbox is open.
  useEffect(() => { try { void (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => undefined); } catch { /* ignore */ } }, []);
  return (
    <>
      <PushCard lead="اعرف الجديد حين يصل، لا حين تفتح قُربى" />
      {box && box.items.length === 0 && <p className="lead">لا إشعارات.</p>}
      <a className="link-btn" href="/notifications">إعدادات التنبيهات</a>
      <ul className="kids">
        {box?.items.map(i => (
          <li key={i.id}>
            <a className="inbox-item" href={i.href}>{!i.read && <span className="dot-new" aria-label="جديد" />}<span className="nm">{i.text}<small><RelativeTime at={i.createdAt} /></small></span></a>
            {/* A draft greeting, editable, never sent automatically; shown only when the server says he may be written to. */}
            {i.welcome && <WriteTo personId={i.welcome.personId} gender={i.welcome.gender} label={i.welcome.gender === 'f' ? 'رحّبي بها' : 'رحّب به'} draft={`حيّاك الله في قُربى يا ${i.welcome.name}`} />}
          </li>
        ))}
      </ul>
    </>
  );
}
