import { useEffect, useState } from 'react';
import { Shell } from '../auth/AuthScreens';
import { VEILED_NOTE } from '../privacy/veiled';
import { count, NOUNS } from '../ui/count';
import { getInLaws, type InLawFamily, type InLawPerson, type InLaws } from './api';

/**
 * D-295 (7), D-298 «أصهار العائلة»: the families joined to this family by marriage. The server sends only the couples this
 * member may see (each person under his or her own privacy, D-101, D-154); the counts are those couples. Tapping a family
 * opens its couples. Families are listed by name, never ranked (D-026).
 */
export function InLawsPage({ id }: { id: string }) {
  const [data, setData] = useState<InLaws | null | 'x'>(null);
  useEffect(() => { getInLaws(id).then(setData, () => setData('x')); }, [id]);
  if (data === 'x') return <Shell><section className="flow"><h1 className="title">غير متاح</h1><p className="lead">ليس لك أن ترى هذه الصفحة، أو لم تعد موجودة.</p><a className="btn quiet" href="/tree#family">عائلتي</a></section></Shell>;
  if (!data) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const veiled = [...data.daughters, ...data.sons].some(f => f.couples.some(c => !c.ours.personId || !c.theirs.personId));
  return (
    <Shell>
      <section className="flow">
        <a className="back-link" href="/tree#family">عائلتي</a>
        <h1 className="title">أصهار عائلة {data.family.name}</h1>
        <p className="hint">العائلات التي تصاهرت معها عائلتك، كما سُجّلت في الشجرة. يظهر كل شخص حسب خصوصيته.</p>
        <List title="تزوّجوا من بناتنا" empty="لم تُسجَّل في الشجرة زيجات لبنات العائلة من عائلات أخرى." list={data.daughters} />
        <List title="تزوّجنا من بناتهم" empty="لم تُسجَّل في الشجرة زيجات لرجال العائلة من عائلات أخرى." list={data.sons} />
        {veiled && <p className="hint">{VEILED_NOTE}</p>}
      </section>
    </Shell>
  );
}

function List({ title, empty, list }: { title: string; empty: string; list: InLawFamily[] }) {
  return (
    <section className="card flow" aria-label={title}>
      <h2 className="subtitle">{title}</h2>
      {list.length === 0 ? <p className="hint">{empty}</p> : list.map(f => (
        <details key={f.key}>
          <summary><b>{f.key === 'none' ? f.name : `عائلة ${f.name}`}</b> · {count(f.couples.length, NOUNS.marriage)}</summary>
          <ul className="menu-list">{f.couples.map((c, i) => (
            <li key={i}><Person p={c.ours} /> و<Person p={c.theirs} /></li>
          ))}</ul>
        </details>
      ))}
    </section>
  );
}

const Person = ({ p }: { p: InLawPerson }) => (p.personId ? <a href={`/tree/${p.personId}`}>{p.name}</a> : <span>{p.name}</span>);
