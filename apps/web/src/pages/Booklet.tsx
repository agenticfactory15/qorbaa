import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { getFamily, type FamilyPage, type Ref } from './api';
import { dateText, type FamilyEvent } from './FamilyHistory';
import type { FamilyStatsData } from './FamilyStats';

// #87 (owner, 2026-11-18): the family booklet, several pages made in the browser from what this member may see (each
// source applies its own privacy on the server). Nothing is stored: the browser prints it or saves it as a PDF.
// The tree's own print (/tree/print) is unchanged.

async function call<T>(path: string): Promise<T> {
  const r = await fetch(`/api/${path}`, { credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) throw new ApiError(r?.status ?? 0, 'failed');
  return r.json() as Promise<T>;
}
interface PrintNode { id: string; name: string; gender: 'm' | 'f'; parent: string | null; depth: number }
interface PrintData { rootName: string; generations: number; cut: number; hiddenWomen: number; nodes: PrintNode[] }
interface BioRow { personId: string; name: string; body: string; refs: Ref[] }
type Sec = 'about' | 'history' | 'branches' | 'tree' | 'bios' | 'refs';
const SECS: [Sec, string][] = [['about', 'النبذة'], ['history', 'تاريخ العائلة'], ['branches', 'الأجيال والفروع'], ['tree', 'الشجرة (قائمة بالأجيال)'], ['bios', 'السير'], ['refs', 'المراجع والروابط']];
const ORD = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];

export function BookletPage({ id }: { id: string }) {
  const [f, setF] = useState<FamilyPage | null | 'x'>(null);
  const [events, setEvents] = useState<FamilyEvent[]>([]);
  const [stats, setStats] = useState<FamilyStatsData | null>(null);
  const [tree, setTree] = useState<PrintData | null>(null);
  const [bios, setBios] = useState<BioRow[]>([]);
  const [on, setOn] = useState<Record<Sec, boolean>>({ about: true, history: true, branches: true, tree: true, bios: true, refs: true });
  useEffect(() => {
    getFamily(id).then(x => {
      setF(x);
      call<FamilyEvent[]>(`groups/${x.id}/events`).then(setEvents, () => setEvents([]));
      call<FamilyStatsData>(`groups/${x.id}/stats`).then(setStats, () => setStats(null));
      call<BioRow[]>(`groups/${x.id}/bios`).then(setBios, () => setBios([]));
      if (x.founder) call<PrintData>(`tree/print/${x.founder.personId}?gens=8&women=0`).then(setTree, () => setTree(null));
    }, () => setF('x'));
  }, [id]);
  if (f === 'x') return <Shell><p className="alert" role="alert">تعذّر فتح العائلة.</p></Shell>;
  if (!f) return <Shell busy><p className="muted" role="status">نجمع الكتيّب…</p></Shell>;
  const allRefs: { from: string; r: Ref }[] = [...(f.about?.refs ?? []).map(r => ({ from: 'النبذة', r })), ...bios.flatMap(b => b.refs.map(r => ({ from: `سيرة ${b.name}`, r }))), ...events.filter(e => e.url).map(e => ({ from: e.title, r: { title: e.title, author: null, page: null, url: e.url } as Ref }))];
  const gens = new Map<number, PrintNode[]>(); for (const n of tree?.nodes ?? []) gens.set(n.depth, [...(gens.get(n.depth) ?? []), n]);
  const byId = new Map((tree?.nodes ?? []).map(n => [n.id, n]));
  return (
    <Shell>
      <section className="flow no-print">
        <a className="back-link" href={`/family/${f.id}`}>صفحة العائلة</a>
        <h1 className="title">كتيّب عائلة {f.name}</h1>
        <p className="hint">يُصنع في متصفحك مما يحق لك رؤيته، ولا يُحفظ في قُربى. اختر الأقسام، راجع المعاينة، ثم اطبعه أو احفظه PDF.</p>
        <fieldset className="choice booklet-secs"><legend>الأقسام</legend>
          {SECS.map(([k, l]) => <label key={k} className="choice-item"><input type="checkbox" checked={on[k]} onChange={e => setOn(o => ({ ...o, [k]: e.target.checked }))} /> {l}</label>)}
        </fieldset>
        <button type="button" className="btn primary" onClick={() => window.print()}>اطبع أو احفظ PDF</button>
      </section>
      <div className="print-preview booklet-preview" aria-label="معاينة الكتيّب">
        <article className="print-sheet fmt-list booklet">
          <header className="bk-cover"><h1>عائلة {f.name}</h1>{f.parent && <p>من {f.parent.name}</p>}{f.founder && <p>أبعد جدّ معروف: {f.founder.name}</p>}<p className="bk-small">{AR(f.stats.total)} اسمًا في الشجرة · {AR(f.generations)} أجيال · من قُربى، {new Date().toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { year: 'numeric', month: 'long' })}</p></header>
          {on.about && f.about?.body && <section className="bk-sec"><h2>النبذة</h2><p className="bk-text">{f.about.body}</p></section>}
          {on.history && events.length > 0 && <section className="bk-sec"><h2>تاريخ العائلة</h2><ol className="bk-events">{events.map(e => <li key={e.id}><b>{dateText(e.date)}</b> {e.title}{e.body ? <p>{e.body}</p> : null}<small> المصدر: {e.source}</small></li>)}</ol></section>}
          {on.branches && stats && <section className="bk-sec"><h2>الأجيال والفروع</h2>
            <table className="fs-table"><thead><tr><th>الجيل</th><th>الأسماء</th><th>أحياء</th></tr></thead><tbody>{stats.generations.map(g => <tr key={g.generation}><th>{`الجيل ${ORD[g.generation - 1] ?? AR(g.generation)}`}</th><td>{AR(g.total)}</td><td>{AR(g.alive)}</td></tr>)}</tbody></table>
            {stats.branches.length > 0 && <ul>{stats.branches.map(b => <li key={b.personId}>ذرية {b.name}: {AR(b.total)} اسمًا</li>)}</ul>}
          </section>}
          {on.tree && tree && <section className="bk-sec"><h2>الشجرة</h2><p className="bk-small">من {tree.rootName}، الرجال عبر الآباء{tree.hiddenWomen ? '، دون النساء' : ''}{tree.cut ? `، وأُغفل ${AR(tree.cut)} لطولها` : ''}.</p>
            <div className="ps-list">{[...gens.entries()].map(([d, list]) => <section key={d}><h3>الجيل {ORD[d] ?? AR(d + 1)}</h3><ul>{list.map(n => { const p = n.parent ? byId.get(n.parent) : null; return <li key={n.id}>{n.name}{p ? ` بن ${p.name}` : ''}</li>; })}</ul></section>)}</div>
          </section>}
          {on.bios && bios.length > 0 && <section className="bk-sec"><h2>السير</h2>{bios.map(b => <article key={b.personId} className="bk-bio"><h3>{b.name}</h3><p className="bk-text">{b.body}</p></article>)}</section>}
          {on.refs && allRefs.length > 0 && <section className="bk-sec"><h2>المراجع والروابط</h2><ol className="refs">{allRefs.map((x, i) => <li key={i}>{x.r.title}{x.r.author ? `، ${x.r.author}` : ''}{x.r.url ? <> — <span dir="ltr">{x.r.url}</span></> : null} <small>({x.from})</small></li>)}</ol></section>}
          <footer className="bk-small">ليست وثيقة رسمية. صُنع من شجرة العائلة في قُربى بما يحق لصاحبه رؤيته.</footer>
        </article>
      </div>
    </Shell>
  );
}
