import { useState } from 'react';
import { ApiError } from '../auth/api';

// Sharing in the timeline with the author's consent (#32): off by default, asked at save time with the audience shown.

export type ShareAudience = 'verified' | 'close';
export interface ShareCard {
  id: string; sourceKind: 'memory' | 'group_about' | 'family_event' | 'gathering'; href: string; title: string; body: string;
  author: { name: string; title: string | null }; audience: ShareAudience; createdAt: string; mine: boolean;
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
export function ShareCardView({ s }: { s: ShareCard }) {
  return (
    <article className="card post share-card" aria-labelledby={`s-${s.id}`}>
      <header className="post-head">
        <span id={`s-${s.id}`} className="post-author">{s.author.name}</span>
        {s.author.title && <span className="rel-chip">{s.author.title}</span>}
        <span className="kind-chip">{s.sourceKind === 'memory' ? 'ذكرى' : s.sourceKind === 'family_event' ? 'تاريخ العائلة' : s.sourceKind === 'gathering' ? 'لقاء' : 'نبذة'}</span>
      </header>
      <p className="subtitle">{s.title}</p>
      <p className="post-body">{s.body}</p>
      <a className="link-btn" href={s.href}>افتح الصفحة</a>
      {s.mine && <p className="hint">شاركتها مع {AUDIENCE_LABEL[s.audience]}.</p>}
    </article>
  );
}
