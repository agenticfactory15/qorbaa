import { useEffect, useState } from 'react';
import { ApiError } from '../auth/api';
import { InviteButton } from './TreeActions';
import { answerLinkSuggestion, limitedRelatives, myLinkRequests, resolveLimitedLink, undoLimitedLink, withdrawLinkRequest, type MyLinkRequest } from './api';

import { RelativeFamilyMatch } from './RelativeFamilyMatch';

export function FamilyConnections() {
  const [view, setView] = useState<Awaited<ReturnType<typeof limitedRelatives>> | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [requests, setRequests] = useState<MyLinkRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'session' | 'offline' | 'load' | 'undo' | 'answer' | null>(null);

  async function refresh() {
    setError(null);
    try { setView(await limitedRelatives()); const mine = await myLinkRequests().catch(() => []); setRequests(Array.isArray(mine) ? mine : []); }
    catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        setView(null);
        setError('session');
      } else {
        setError(failure instanceof ApiError && failure.status === 0 ? 'offline' : 'load');
      }
    }
  }
  useEffect(() => { void refresh(); }, []);

  async function undo(id: string) {
    setBusy(true); setError(null);
    try {
      await undoLimitedLink(id);
      setPending(null);
      await refresh();
    } catch { setError('undo'); }
    finally { setBusy(false); }
  }

  async function withdraw(id: string) {
    setBusy(true); setError(null);
    try { await withdrawLinkRequest(id); await refresh(); } catch { setError('answer'); } finally { setBusy(false); }
  }

  async function answer(id: string, value: 'yes' | 'no') {
    setBusy(true); setError(null);
    try {
      await answerLinkSuggestion(id, value);
      await refresh();
    } catch { setError('answer'); }
    finally { setBusy(false); }
  }

  return <section className="flow">
    <a className="back-link" href="/tree">العودة إلى الشجرة</a>
    <h1 className="title">الأقارب المقرّبون عبر العائلات</h1>
    {error && <div className="flow">
      <p className="alert" role="alert">{error === 'session' ? 'انتهت جلستك. سجّل الدخول لعرض الأقارب.'
        : error === 'offline' ? 'تعذّر الاتصال. تحقّق من اتصالك بالإنترنت.'
        : error === 'undo' ? 'تعذّر التراجع عن الربط. يمكنك المحاولة مرة أخرى.'
        : error === 'answer' ? 'تعذّر حفظ إجابتك. أعد المحاولة.'
        : 'تعذّر تحميل قائمة الأقارب عبر العائلات.'}</p>
      {error === 'session' && <a className="btn quiet" href="/sign-in">سجّل الدخول</a>}
      {(error === 'load' || error === 'offline') && <button type="button" className="btn quiet" onClick={() => void refresh()}>أعد تحميل القائمة</button>}
    </div>}
    {!view && !error && <p role="status">لحظة…</p>}
    {view?.suggestions?.map(s => <article key={s.id} className="card flow">
      <p>{s.gender === 'f' ? 'انضمّت' : 'انضمّ'} {s.name} من عائلة {s.family} إلى قُربى. هل {s.gender === 'f' ? 'هي' : 'هو'} {s.title ? `${s.title} ` : ''}{s.name} في شجرتك؟</p>
      <p className="hint">إن أجبت بنعم أُرسل إلي{s.gender === 'f' ? 'ها' : 'ه'} طلب ربط، فإذا {s.gender === 'f' ? 'قبلته ظهر انضمامها' : 'قبله ظهر انضمامه'} في شجرتك.</p>
      <div className="chips-row">
        <button type="button" className="btn primary small" disabled={busy} onClick={() => void answer(s.id, 'yes')}>نعم، {s.gender === 'f' ? 'هي' : 'هو'}</button>
        <button type="button" className="btn quiet small" disabled={busy} onClick={() => void answer(s.id, 'no')}>لا</button>
      </div>
    </article>)}
    {view?.relatives.length === 0 && <p className="hint">لا توجد صلات بعائلات أخرى تظهر لك الآن.</p>}
    {view?.relatives.map(p => <article key={p.id} className="card flow">
      <b>{p.name}</b><p className="hint">{p.relation}</p>
      {p.invitable && <InviteButton personId={p.id} label="أرسل دعوة خاصة" />}
    </article>)}
    {view && view.changes.length > 0 && <h2 className="subtitle">الصلات التي أضفتها</h2>}
    {view?.changes.map(change => <div key={change.id} className="card flow">
      <p>{change.name ? `${change.relation} ${change.name}` : change.relation}</p>
      {pending === change.id ? <div className="chips-row">
        <button type="button" className="btn quiet danger" disabled={busy} onClick={() => void undo(change.id)}>أكّد فك الصلة</button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => setPending(null)}>إلغاء</button>
      </div> : <button type="button" className="btn quiet" onClick={() => setPending(change.id)}>تراجع عن الربط</button>}
    </div>)}
    {/* D-293: a link between two families waits for the other family's acceptance. */}
    {requests.length > 0 && <h2 className="subtitle">طلبات الربط التي أرسلتها</h2>}
    {requests.map(r => <div key={r.id} className="card flow">
      <p><b>{r.name}</b> · عائلة {r.family}</p>
      <p className="hint">{r.state === 'pending' ? 'بانتظار تحقق عائلتها أو عائلته.' : r.state === 'linked' ? 'تحققت العائلة، ورُبط بشجرتها.' : r.state === 'declined' ? 'لم يُؤكَّد الربط. يبقى في شجرتك كما هو.' : 'سحبت الطلب.'}</p>
      {r.state === 'pending' && <button type="button" className="btn quiet small" disabled={busy} onClick={() => void withdraw(r.id)}>اسحب الطلب</button>}
    </div>)}
    {view && view.pending.length > 0 && <h2 className="subtitle">أقارب أضفتهم بانتظار المطابقة</h2>}
    {view?.pending.map(entry => <RelativeFamilyMatch key={entry.id} nodeId={entry.node} family={entry.family} initialAncestors={entry.ancestors} label={entry.name}
      allowFamilyOnly resolve={(_, familyId, ancestors, link, familyOnly) => resolveLimitedLink(entry.id, familyId, ancestors, link, familyOnly)}
      onLinked={() => void refresh()} />)}
  </section>;
}
