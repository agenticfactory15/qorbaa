import { useEffect, useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { InviteButton } from './TreeActions';
import { limitedRelatives, relativeFamilies, relativesErrorText, resolveLimitedLink, undoLimitedLink, type PendingRelative, type RelativeFamily } from './api';

export function FamilyConnections() {
  const [view, setView] = useState<Awaited<ReturnType<typeof limitedRelatives>> | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => { limitedRelatives().then(setView, () => setError(true)); }, []);

  async function undo(id: string) {
    setBusy(true); setError(false);
    try {
      await undoLimitedLink(id);
      setPending(null);
      setView(await limitedRelatives());
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <section className="flow">
    <a className="back-link" href="/tree">العودة إلى الشجرة</a>
    <h1 className="title">الأقارب المقرّبون عبر العائلات</h1>
    {error && <p className="alert" role="alert">تعذّر إكمال الطلب. أعد فتح الصفحة للمحاولة.</p>}
    {!view && !error && <p role="status">لحظة…</p>}
    {view?.relatives.length === 0 && <p className="hint">لا توجد صلات بعائلات أخرى تظهر لك الآن.</p>}
    {view?.relatives.map(p => <article key={p.id} className="card flow">
      <b>{p.name}</b><p className="hint">{p.relation}</p>
      {p.invitable && <InviteButton personId={p.id} label="أرسل دعوة خاصة" />}
    </article>)}
    {view && view.changes.length > 0 && <h2 className="subtitle">الصلات التي أضفتها</h2>}
    {view?.changes.map(change => <div key={change.id} className="card flow">
      <p>{change.relation}</p>
      {pending === change.id ? <div className="chips-row">
        <button type="button" className="btn quiet danger" disabled={busy} onClick={() => void undo(change.id)}>أكّد فك الصلة</button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => setPending(null)}>إلغاء</button>
      </div> : <button type="button" className="btn quiet" onClick={() => setPending(change.id)}>تراجع عن الربط</button>}
    </div>)}
    {view && view.pending.length > 0 && <h2 className="subtitle">أقارب أضفتهم بانتظار المطابقة</h2>}
    {view?.pending.map(entry => <PendingConnection key={entry.id} entry={entry} onLinked={() => limitedRelatives().then(setView, () => setError(true))} />)}
  </section>;
}

function PendingConnection({ entry, onLinked }: { entry: PendingRelative; onLinked: () => void }) {
  const [families, setFamilies] = useState<RelativeFamily[] | null>(null);
  const [familyId, setFamilyId] = useState('');
  const [ancestors, setAncestors] = useState(entry.ancestors?.length ? entry.ancestors : ['']);
  const [matched, setMatched] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function search(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setNotice('');
    try {
      if (!families?.length) {
        const values = await relativeFamilies(entry.node, entry.family);
        setFamilies(values);
        if (!values.length) setNotice('لم نجد عائلته بعد.');
      } else {
        await resolveLimitedLink(entry.id, familyId, ancestors, matched);
        if (matched) onLinked();
        else setMatched(true);
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'unknown';
      if (error instanceof ApiError && code === 'relative_ask_name' && typeof error.detail.ask === 'number') {
        const count = error.detail.ask - 1;
        setAncestors(values => values.length >= count ? values : [...values, ...Array<string>(count - values.length).fill('')]);
        setNotice('أكمل اسمًا آخر للتمييز بين السجلات.');
      } else setNotice(code === 'relative_match_missing' || code === 'relative_ask_name'
        ? 'لم نجد سجلًا واحدًا مطابقًا. يبقى القريب في شجرتك.' : relativesErrorText(code));
    } finally { setBusy(false); }
  }
  return <form className="card flow" onSubmit={search}>
    <p>{entry.name} · {entry.family}</p>
    {!!families?.length && <>
      <label className="field"><span>العائلة</span><select value={familyId} onChange={e => { setFamilyId(e.target.value); setMatched(false); }}>
        <option value="">اختر العائلة</option>{families.map(f => <option key={f.id} value={f.id}>{f.name}{f.tribe ? ` · ${f.tribe}` : ''}</option>)}
      </select></label>
      {ancestors.map((value, index) => <label className="field" key={index}>
        <span>{index === 0 ? 'اسم الأب' : index === 1 ? 'اسم الجد' : `الاسم ${toArabicDigits(index + 2)}`}</span>
        <input value={value} maxLength={40} onChange={e => { setAncestors(old => old.map((v, i) => i === index ? e.target.value : v)); setMatched(false); }} />
      </label>)}
    </>}
    {notice && <p className="hint" role="status">{notice}</p>}
    <button type="submit" className="btn quiet" disabled={busy || (!!families?.length && (!familyId || !ancestors[0]?.trim()))}>
      {matched ? 'اربط بالسجل الموجود' : families?.length ? 'ابحث عن السجل' : 'ابحث عن عائلته'}
    </button>
  </form>;
}
