import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';

// D-118 §7: what the family page lacked: members by generation and by branch (each person once), and the quality of the
// tree (links confirmed, awaiting confirmation, disputed; incomplete records), each with how it is counted. Branches are
// listed by name, never ranked; counts only.

interface Cell { total: number; alive: number; deceased: number; men: number; women: number; registered: number }
export interface FamilyStatsData {
  definitions: { generations: string; branches: string; quality: string };
  founder: { personId: string; name: string } | null;
  generations: (Cell & { generation: number })[]; apart: Cell;
  branches: (Cell & { personId: string; name: string })[];
  quality: { members: number; links: { confirmed: number; unconfirmed: number; disputed: number }; noFather: number; unknownStatus: number; noBirthYear: number };
}
const N = (n: number) => toArabicDigits(n);
const ORD = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];
const genName = (g: number) => `الجيل ${ORD[g - 1] ?? N(g)}`;

export function FamilyStats({ groupId }: { groupId: string }) {
  const [d, setD] = useState<FamilyStatsData | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch(`/api/groups/${groupId}/stats`, { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new ApiError(r.status, 'failed'); const j = await r.json() as FamilyStatsData; if (!j?.quality || !Array.isArray(j.generations)) throw new ApiError(500, 'shape'); setD(j); })
      .catch(() => setErr(true));
  }, [groupId]);
  if (err) return null;
  if (!d) return <p className="hint" aria-busy="true">نحسب الأجيال والفروع…</p>;
  const q = d.quality, links = q.links.confirmed + q.links.unconfirmed + q.links.disputed;
  return (
    <>
      <section className="card flow" aria-labelledby="fs-gen">
        <h2 id="fs-gen" className="subtitle">الأجيال</h2>
        <table className="fs-table">
          <thead><tr><th scope="col">الجيل</th><th scope="col">الأسماء</th><th scope="col">أحياء</th><th scope="col">رجال</th><th scope="col">نساء</th><th scope="col">في قُربى</th></tr></thead>
          <tbody>
            {d.generations.map(r => <tr key={r.generation}><th scope="row">{genName(r.generation)}{r.generation === 1 && d.founder ? <small> ({d.founder.name})</small> : null}</th><td>{N(r.total)}</td><td>{N(r.alive)}</td><td>{N(r.men)}</td><td>{N(r.women)}</td><td>{N(r.registered)}</td></tr>)}
            {d.apart.total > 0 && <tr className="apart"><th scope="row">غير متصل بالجد</th><td>{N(d.apart.total)}</td><td>{N(d.apart.alive)}</td><td>{N(d.apart.men)}</td><td>{N(d.apart.women)}</td><td>{N(d.apart.registered)}</td></tr>}
          </tbody>
        </table>
        <details className="fs-def"><summary>كيف تُحسب؟</summary><p className="hint">{d.definitions.generations}</p></details>
      </section>
      {d.branches.length > 0 && (
        <section className="card flow" aria-labelledby="fs-br">
          <h2 id="fs-br" className="subtitle">الفروع{d.founder ? ` من أبناء ${d.founder.name}` : ''}</h2>
          <ul className="fs-branches">
            {d.branches.map(b => <li key={b.personId}><a href={`/tree/${b.personId}`}><b>ذرية {b.name}</b></a><span>{N(b.total)} اسمًا، منهم {N(b.alive)} أحياء، و{N(b.registered)} في قُربى</span></li>)}
          </ul>
          <details className="fs-def"><summary>كيف تُحسب؟</summary><p className="hint">{d.definitions.branches}</p></details>
        </section>
      )}
      <section className="card flow" aria-labelledby="fs-q">
        <h2 id="fs-q" className="subtitle">جودة الشجرة</h2>
        <div className="stat-tiles" aria-label="الصلات">
          <p><b>{N(q.links.confirmed)}</b><span>صلة مؤكدة</span></p>
          <p><b>{N(q.links.unconfirmed)}</b><span>بانتظار التأكيد</span></p>
          <p><b>{N(q.links.disputed)}</b><span>مختلف فيها</span></p>
        </div>
        <ul className="fs-missing">
          <li>لم يُسجَّل له أب: <b>{N(q.noFather)}</b></li>
          <li>لم تُعرف حاله (حي أو متوفى): <b>{N(q.unknownStatus)}</b></li>
          <li>لم تُعرف سنة ميلاده: <b>{N(q.noBirthYear)}</b></li>
        </ul>
        <p className="hint">من {N(q.members)} اسمًا في العائلة و{N(links)} صلة بالآباء والأمهات.{q.links.unconfirmed > 0 ? <> راجع <a href="/confirmations">التأكيدات المنتظرة</a>.</> : null}</p>
        <details className="fs-def"><summary>كيف تُحسب؟</summary><p className="hint">{d.definitions.quality}</p></details>
      </section>
    </>
  );
}
