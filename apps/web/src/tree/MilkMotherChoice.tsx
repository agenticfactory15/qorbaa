import { useEffect, useState } from 'react';
import { ApiError } from '../auth/api';
import { linkMilkMother, relativesErrorText, searchTree, type SearchHit } from './api';

export function MilkMotherChoice({ childId, addingNew, onNew, onLinked }: {
  childId?: string; addingNew: boolean; onNew: () => void; onLinked: (state: 'pending' | 'confirmed') => void;
}) {
  const [existing, setExisting] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [selected, setSelected] = useState<SearchHit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!existing || addingNew || !query.trim() || selected) return;
    let active = true;
    const timer = window.setTimeout(() => {
      searchTree(query.trim(), 'f').then(hits => {
        if (active) setResults(hits.filter(p => p.gender === 'f' && p.id !== childId && !p.veiled));
      }, () => { if (active) setError('تعذّر البحث في الشجرة. عدّل البحث وحاول مرة أخرى.'); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [addingNew, childId, existing, query, selected]);

  async function link() {
    if (!childId || !selected || busy) return;
    setBusy(true); setError(null);
    try { onLinked((await linkMilkMother(childId, selected.id)).state); }
    catch (e) { setError(relativesErrorText(e instanceof ApiError ? e.code : 'unknown')); }
    finally { setBusy(false); }
  }

  return (
    <div className="flow">
      <p className="hint">إذا كانت من أقاربك من النسب ولم تُضف إلى الشجرة بعد، أضفها أولًا بصلة النسب، ثم اخترها من الشجرة واربطها كأم من الرضاع.</p>
      <p className="hint">تُحسب قرابة الرضاع بعد تأكيدها هي أو والدتها، وحتى ذلك الحين لا تغيّر صلاحيات الاطّلاع.</p>
      {!addingNew && <>
        {childId && <button type="button" className="btn quiet" aria-expanded={existing} onClick={() => setExisting(!existing)} disabled={busy}>اختر من الشجرة</button>}
        {existing && <>
          <label className="field">
            <span>ابحث عن اسمها في الشجرة</span>
            <input value={query} disabled={busy} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} onChange={e => {
              setQuery(e.target.value); setSelected(null); setResults(null); setError(null);
            }} />
          </label>
          {query.trim() && !error && !selected && results === null && <p className="hint" role="status">جارٍ البحث…</p>}
          {!selected && results?.length === 0 && <p className="hint">لم يظهر اسم مطابق. جرّب كتابة الاسم الأول أو الاسم مع اسم الأب.</p>}
          {!selected && !!results?.length && <ul className="menu-list">{results.map(p => <li key={p.id}>
            <button type="button" onClick={() => { setSelected(p); setError(null); }}>{p.nasab}{p.title ? ` · ${p.title}` : ''}</button>
          </li>)}</ul>}
          {selected && <>
            <p className="note">اخترت {selected.nasab}.</p>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void link()}>{busy ? 'جارٍ الربط…' : 'اربطها كأم من الرضاع'}</button>
          </>}
          {error && <p className="alert" role="alert">{error}</p>}
        </>}
        <button type="button" className="btn quiet" disabled={busy} onClick={onNew}>أضف امرأة غير موجودة في الشجرة</button>
      </>}
    </div>
  );
}
