import { useEffect, useRef, useState, type FormEvent } from 'react';
import { searchTree, type SearchHit } from '../tree/api';
import { ApiError } from '../auth/api';
import { getRestrictions, imposeRestriction, liftRestriction, type EditRestriction } from './api';

// «تقييد التعديل» (ticket #147): the family moderator limits what one member edits in this family's data. The member is
// never told. Two levels: «أسرته المباشرة فقط» and «بياناته فقط». Lifting keeps the history. Nothing here deletes anything.

const LEVELS = [['family', 'أسرته المباشرة فقط'], ['self', 'بياناته فقط']] as const;
const LEVEL_LABEL = { family: 'أسرته المباشرة فقط', self: 'بياناته فقط' };

export function EditRestrictions({ prefill }: { prefill?: { personId: string; name: string } | null }) {
  const [list, setList] = useState<EditRestriction[] | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [who, setWho] = useState<{ personId: string; name: string } | null>(null);
  const [level, setLevel] = useState<'family' | 'self'>('family');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getRestrictions().then(r => setList(Array.isArray(r?.restrictions) ? r.restrictions : null), () => setList(null));
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (prefill) setWho(prefill); }, [prefill]);
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    if (q.trim().length < 2) { setHits([]); return; }
    const t = setTimeout(() => { searchTree(q).then(h => { if (n === seq.current) setHits(h.filter(x => x.registered && !x.restricted)); }, () => undefined); }, 200);
    return () => clearTimeout(t);
  }, [q]);
  if (!list) return null;
  const ok = !!who && reason.trim().length >= 3;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!who) return;
    try { await imposeRestriction(who.personId, level, reason.trim()); setWho(null); setQ(''); setReason(''); setMsg('تم التقييد.'); void load(); }
    catch (x) { setMsg(x instanceof ApiError && x.code === 'family_required' ? 'تعذّر: حدّد العائلة.' : 'تعذّر التقييد.'); }
  };
  return (
    <section className="card flow" aria-labelledby="edit-restrictions-h" id="edit-restrictions">
      <h2 className="subtitle" id="edit-restrictions-h">تقييد التعديل</h2>
      <p className="hint">يقيّد ما يعدّله عضو في بيانات عائلتك. لا يُخبَر العضو، ولا يتأثر شيء آخر (الاطلاع والرسائل والتأكيدات). يبقى سجل التقييد محفوظًا.</p>
      {msg && <p className="note" role="status">{msg}</p>}
      <form className="flow" onSubmit={submit}>
        {who ? <p>العضو: <b>{who.name}</b> <button type="button" className="link-btn muted-link" onClick={() => setWho(null)}>غيّر</button></p> : <>
          <label className="field"><span>ابحث عن العضو بالاسم</span><input type="search" value={q} onChange={e => setQ(e.target.value)} autoComplete="off" /></label>
          {hits.length > 0 && <ul className="menu-list">{hits.map(h => <li key={h.id}><button type="button" onClick={() => setWho({ personId: h.id, name: h.name })}>{h.name}<small>{[h.nasab, h.family && `عائلة ${h.family}`].filter(Boolean).join(' · ')}</small></button></li>)}</ul>}
        </>}
        <fieldset className="choice chips"><legend>المستوى</legend>
          {LEVELS.map(([k, l]) => <label key={k} className="chip-item"><input type="radio" name="restrict-level" checked={level === k} onChange={() => setLevel(k)} /> {l}</label>)}
        </fieldset>
        <label className="field"><span>السبب (يراه المشرفون فقط)</span><input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} /></label>
        <button type="submit" className="btn quiet small" disabled={!ok}>{ok ? 'قيّد' : 'اختر العضو واكتب السبب'}</button>
      </form>
      {list.length > 0 && <ul className="edits">{list.map(r => (
        <li key={r.id} className="edit">
          <div className="edit-head"><b>{r.person.name}</b><span className="state">{LEVEL_LABEL[r.level]}</span></div>
          <small className="hint">{r.reason}</small>
          <button type="button" className="btn quiet small" onClick={() => liftRestriction(r.id).then(() => { setMsg('رُفع القيد.'); void load(); }, () => setMsg('تعذّر رفع القيد.'))}>رفع القيد</button>
        </li>
      ))}</ul>}
    </section>
  );
}
