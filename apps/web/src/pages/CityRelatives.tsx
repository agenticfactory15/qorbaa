import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { tap } from '../privacy/api';

// «أقاربي في مدينة» (D-118 §6): relatives who share their city with you, checked on the server. From each: «اتصل» and
// «واتساب» when his phone is shared with you, «ادعُه إلى لقاء» when he joined, and his card in the tree. Nothing claims a
// call happened; no live location.

interface City { name: string; n: number }
interface Rel { personId: string; name: string; nasab: string; title: string | null; phone: string | null; registered: boolean }
const call = async <T,>(path: string): Promise<T> => {
  const r = await fetch(`/api/${path}`, { credentials: 'same-origin' }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new ApiError(r?.status ?? 0, (j as { error?: string } | null)?.error ?? 'failed');
  return j as T;
};

export function CityRelatives({ search }: { search: string }) {
  const [cities, setCities] = useState<City[] | null>(null);
  const [city, setCity] = useState<string | null>(new URLSearchParams(search).get('city'));
  const [list, setList] = useState<Rel[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { call<City[]>('relatives/cities').then(c => { setCities(c); if (!city && c.length) setCity(c[0]!.name); }, e => setErr(e instanceof ApiError && e.status === 0 ? 'لا يوجد اتصال الآن.' : 'تعذّر التحميل.')); }, []);
  useEffect(() => {
    if (!city) return; setList(null);
    call<Rel[]>(`relatives/city?name=${encodeURIComponent(city)}`).then(setList, () => setList([]));
    try { history.replaceState(null, '', `/relatives/city?city=${encodeURIComponent(city)}`); } catch { /* ignore */ }
  }, [city]);
  return (
    <main className="screen flow">
      <h1 className="title">أقاربي في مدينة</h1>
      <p className="hint">من شارك مدينته معك فقط. لا مواقع ولا مسافات.</p>
      {err && <p className="alert" role="alert">{err}</p>}
      {!cities && !err && <p className="hint" aria-busy="true">جارٍ التحميل…</p>}
      {cities?.length === 0 && <p className="hint">لم يشارك أحد من أقاربك مدينته معك بعد. شارك مدينتك من <a href="/profile/complete">بياناتك</a> ليعرفك أقاربك في مدينتك.</p>}
      {cities && cities.length > 0 && (
        <div className="chips-row" role="group" aria-label="المدن">
          {cities.map(c => <button key={c.name} type="button" className="chip-btn" aria-pressed={c.name === city} onClick={() => setCity(c.name)}>{c.name} <small>{toArabicDigits(c.n)}</small></button>)}
        </div>
      )}
      {city && !list && cities && cities.length > 0 && <p className="hint" aria-busy="true">جارٍ التحميل…</p>}
      {list && list.length === 0 && city && <p className="hint">لا أحد من أقاربك يظهر لك في {city}.</p>}
      {list && list.length > 0 && (
        <ul className="city-list">
          {list.map(r => (
            <li key={r.personId} className="card city-rel">
              <a href={`/tree/${r.personId}`} className="city-name"><b>{r.nasab}</b>{r.title && <small>{r.title}</small>}</a>
              <div className="row-btns">
                {r.phone && <a className="btn primary small" href={`tel:${r.phone}`} onClick={() => tap('call')}>اتصل</a>}
                {r.phone && <a className="btn quiet small" href={`https://wa.me/${r.phone.replace(/^\+/, '')}`} target="_blank" rel="noopener" onClick={() => tap('whatsapp')}>واتساب</a>}
                {r.registered && <a className="btn quiet small" href={`/gatherings/new?with=${r.personId}`}>ادعُه إلى لقاء</a>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
