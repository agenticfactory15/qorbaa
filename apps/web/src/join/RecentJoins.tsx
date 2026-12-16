import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { notHim, publicJoins, type PublicJoin } from './api';

const stamp = (iso: string) => new Date(iso).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long' });

/**
 * D-296: who joined the family through its public link in the last 30 days, for its moderators. Nobody approves a join
 * before it happens; «ليس هو» undoes one: the account loses the place in the tree and is signed out, the tree stays.
 */
export function RecentJoins() {
  const [list, setList] = useState<PublicJoin[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { publicJoins().then(r => setList(Array.isArray(r) ? r : []), () => setList([])); }, []);
  if (!list.length && !done) return null;
  const undo = async (id: string) => {
    setBusy(true); setError(null);
    try {
      await notHim(id);
      setList(l => l.filter(x => x.id !== id)); setAsking(null);
      setDone('أُلغي الانضمام: خرج الحساب من مكانه في الشجرة وأُغلقت جلساته. لم يُحذف شيء من الشجرة.');
    } catch { setError('تعذّر الإلغاء الآن. حاول مرة أخرى.'); } finally { setBusy(false); }
  };
  return (
    <section className="flow" id="joins" aria-labelledby="joins-h">
      <h2 id="joins-h" className="subtitle">انضموا عبر رابط العائلة ({AR(list.length)})</h2>
      <p className="hint">أجاب كل منهم عن سؤالين عن أقاربه. إن لم يكن أحدهم صاحب المكان فاختر «ليس هو».</p>
      {done && <p className="note" role="status">{done}</p>}
      <ul className="edits">{list.map(j => (
        <li key={j.id} className="edit">
          <div className="edit-head"><b>{j.nasab}</b></div>
          {j.relation && <small className="hint">{j.relation}</small>}
          <small className="hint">{[j.family, stamp(j.joinedAt)].filter(Boolean).join(' · ')}</small>
          <a className="btn quiet small" href={`/tree/${j.targetId}`}>عرض مكانه في الشجرة</a>
          {asking === j.id ? (
            <div className="flow" role="group" aria-label="تأكيد «ليس هو»">
              <p className="hint">سيخرج هذا الحساب من مكانه في الشجرة وتُغلق جلساته. لا يُحذف أحد من الشجرة.</p>
              <button type="button" className="btn primary small" disabled={busy} onClick={() => void undo(j.id)}>نعم، ليس هو</button>
              <button type="button" className="btn quiet small" onClick={() => setAsking(null)}>تراجع</button>
            </div>
          ) : <button type="button" className="btn quiet small" onClick={() => setAsking(j.id)}>ليس هو</button>}
        </li>
      ))}</ul>
      {error && <p className="alert" role="alert">{error}</p>}
    </section>
  );
}
