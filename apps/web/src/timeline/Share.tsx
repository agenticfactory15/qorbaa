import { useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { Icon } from '../frame/Icon';
import { RelativeTime } from '../frame/RelativeTime';
import { ApiError } from '../auth/api';

// Sharing in the timeline with the author's consent (#32): off by default, asked at save time with the audience shown.

export type ShareAudience = 'verified' | 'close';
export interface ShareCard {
  id: string; sourceKind: 'memory' | 'group_about' | 'family_event' | 'gathering'; href: string; title: string; body: string;
  author: { name: string; title: string | null }; audience: ShareAudience; createdAt: string; mine: boolean; likes?: number; liked?: boolean; comments?: number;
}
export const AUDIENCE_LABEL: Record<ShareAudience, string> = { verified: 'أقاربي الموثّقون', close: 'أقاربي المقرّبون' };

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getShares = (before?: string) => call<ShareCard[]>(`timeline/shares${before ? `?before=${encodeURIComponent(before)}` : ''}`);
export const setShareAudience = (id: string, audience: ShareAudience) => call<{ id: string; audience: ShareAudience }>(`timeline/shares/${id}`, 'PUT', { audience });
interface ShareComment { id: string; body: string; createdAt: string; mine: boolean; author: { name: string; title: string | null } }
const likeShare = (id: string, on: boolean) => call<{ on: boolean }>(`timeline/shares/${id}/like`, 'POST', { on });
const shareComments = (id: string) => call<ShareComment[]>(`timeline/shares/${id}/comments`);
const addShareComment = (id: string, body: string) => call<ShareComment[]>(`timeline/shares/${id}/comments`, 'POST', { body });
const removeShareComment = (id: string) => call<{ removed: true }>(`timeline/comments/${id}`, 'DELETE');
export const withdrawShare = (id: string) => call<{ withdrawn: true }>(`timeline/shares/${id}`, 'DELETE');

/** The choice at save time: «حفظ في الصفحة الأصلية فقط» is selected until the author picks the other. */
export function ShareChoice({ value, onChange, name }: { value: ShareAudience | null; onChange: (v: ShareAudience | null) => void; name: string }) {
  return (
    <fieldset className="choice">
      <legend>بعد الحفظ</legend>
      <label className="choice-item"><input type="radio" name={name} checked={value === null} onChange={() => onChange(null)} /><span>حفظ في الصفحة الأصلية فقط</span></label>
      <label className="choice-item"><input type="radio" name={name} checked={value !== null} onChange={() => onChange('verified')} /><span>حفظ ونشر في خط الزمن</span></label>
      {value !== null && (
        <>
          <label className="field"><span>من يراه في خط الزمن؟</span>
            <select className="select" value={value} onChange={e => onChange(e.target.value as ShareAudience)}>
              <option value="verified">{AUDIENCE_LABEL.verified}</option>
              <option value="close">{AUDIENCE_LABEL.close}</option>
            </select>
          </label>
          <p className="hint">يراه من اخترتهم، إن كان يحق لهم رؤية الصفحة الأصلية أيضًا. تستطيع سحبه لاحقًا.</p>
        </>
      )}
    </fieldset>
  );
}

/** On the source, for its author: shared or not, change the audience, withdraw. */
export function ShareStatus({ share, onChanged }: { share: { id: string; audience: string } | null; onChanged: () => void }) {
  const [err, setErr] = useState(false);
  if (!share) return null;
  const a = share.audience as ShareAudience;
  return (
    <div className="share-status">
      <span className="hint">منشورة في خط الزمن لـ{AUDIENCE_LABEL[a] ?? a}.</span>
      <button type="button" className="link-btn" onClick={() => setShareAudience(share.id, a === 'verified' ? 'close' : 'verified').then(onChanged, () => setErr(true))}>
        {a === 'verified' ? 'اجعلها للمقرّبين فقط' : 'اجعلها لكل الموثّقين'}
      </button>
      <button type="button" className="link-btn" onClick={() => withdrawShare(share.id).then(onChanged, () => setErr(true))}>اسحبها من خط الزمن</button>
      {err && <span className="alert" role="alert">تعذّر الحفظ.</span>}
    </div>
  );
}

/** The card in the timeline: the source's current text, a link to it, never a copy. */
export function ShareCardView({ s: s0 }: { s: ShareCard }) {
  const [s, setS] = useState(s0);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ShareComment[] | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = (x: number) => toArabicDigits(x);
  const likes = s.likes ?? 0, comments = s.comments ?? 0;
  // Owner's note 16: «أعجبني» and comments on every card; a failure says so (#68-10).
  const like = () => { if (busy) return; setBusy(true); setErr(null); likeShare(s.id, !s.liked).then(() => setS({ ...s, liked: !s.liked, likes: likes + (s.liked ? -1 : 1) }), () => setErr('تعذّر الحفظ. حاول مجددًا.')).finally(() => setBusy(false)); };
  const toggle = () => { setOpen(!open); if (!open && !list) shareComments(s.id).then(setList, () => setErr('تعذّر تحميل التعليقات.')); };
  const send = () => { const t = text.trim(); if (!t || busy) return; setBusy(true); setErr(null); addShareComment(s.id, t).then(l => { setList(l); setText(''); setS({ ...s, comments: l.length }); }, () => setErr('تعذّر إرسال التعليق.')).finally(() => setBusy(false)); };
  return (
    <article className="card post share-card" aria-labelledby={`s-${s.id}`}>
      <header className="post-head">
        <span className="post-av" aria-hidden="true">{Array.from(s.author.name.trim())[0] ?? ''}</span>
        <div className="post-who">
          <span id={`s-${s.id}`} className="post-author">{s.author.name}</span>
          <span className="post-sub">
            {s.author.title && <span className="rel-chip">{s.author.title}</span>}
            <RelativeTime at={s.createdAt} className="post-time" />
          </span>
        </div>
        <span className="kind-chip">{s.sourceKind === 'memory' ? 'ذكرى ومحاسن' : s.sourceKind === 'family_event' ? 'تاريخ العائلة' : s.sourceKind === 'gathering' ? 'لقاء' : 'نبذة'}</span>
      </header>
      <p className="subtitle">{s.title}</p>
      <p className="post-body">{s.body}</p>
      <a className="link-btn" href={s.href}>افتح الصفحة</a>
      {s.mine && <p className="hint">شاركتها مع {AUDIENCE_LABEL[s.audience]}.</p>}
      <div className="post-actions">
        <button type="button" className={s.liked ? 'act on' : 'act'} aria-pressed={!!s.liked} disabled={busy} aria-label={`${s.liked ? 'أعجبك' : 'أعجبني'}${likes ? ` · ${n(likes)}` : ''}`} onClick={like}><Icon name="like" filled={!!s.liked} /><span className={likes > 0 ? 'act-l' : 'act-l word'} aria-hidden="true">{likes > 0 ? n(likes) : 'أعجبني'}</span></button>
        <button type="button" className={open ? 'act on' : 'act'} aria-expanded={open} aria-label={`تعليق${comments ? ` · ${n(comments)}` : ''}`} onClick={toggle}><Icon name="comment" /><span className={comments > 0 ? 'act-l' : 'act-l word'} aria-hidden="true">{comments > 0 ? n(comments) : 'علّق'}</span></button>
      </div>
      {err && <p className="alert" role="alert">{err}</p>}
      {open && (
        <div className="share-comments flow">
          {list === null ? <p className="hint">لحظة…</p> : list.length === 0 ? <p className="hint">لا تعليقات بعد.</p> : (
            <ul className="comment-list">{list.map(c => (
              <li key={c.id}><b>{c.author.name}</b>{c.author.title && c.author.title !== 'أنت' ? <small> ({c.author.title})</small> : null} {c.body}
                {c.mine && <button type="button" className="link-btn small" onClick={() => removeShareComment(c.id).then(() => { const l = list.filter(x => x.id !== c.id); setList(l); setS({ ...s, comments: l.length }); }, () => setErr('تعذّر الحذف.'))}>احذف</button>}</li>
            ))}</ul>
          )}
          <form className="comment-form" onSubmit={e => { e.preventDefault(); send(); }}>
            <label className="sr" htmlFor={`sc-${s.id}`}>تعليقك</label>
            <input id={`sc-${s.id}`} value={text} maxLength={500} onChange={e => setText(e.target.value)} placeholder="اكتب تعليقًا" />
            <button type="submit" className="btn primary small" disabled={busy || !text.trim()}>أرسل</button>
          </form>
        </div>
      )}
    </article>
  );
}
