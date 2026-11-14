import { useEffect, useState } from 'react';
import { normalizeName } from '@qurba/arabic';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { InviteFriendButton } from '../join/InviteFriend';
import { catalogErrorText, getEntity, getTribes, linkEntity, reviewClaim, type Claim, type Entity, type SourceRef, type TribeRow } from './api';

// The tribe catalog (D-107): tribes, their branches and families from the references, approved only; differing
// narrations side by side; open review by verified members; «في قُربى» says only whether a family is in Qurba.

const num = (n: number) => toArabicDigits(n);
const KIND: Record<string, string> = { tribe: 'قبيلة', branch: 'بطن', fakhdh: 'فخذ', family: 'عائلة', alliance: 'حلف', nisba_label: 'نسبة', unknown: 'مجموعة' };
const GROUP_TITLE: Record<string, string> = { branch: 'البطون والفروع', fakhdh: 'الأفخاذ', family: 'العوائل', alliance: 'الأحلاف', nisba_label: 'النسب', unknown: 'مجموعات أخرى', tribe: 'قبائل' };
const label = (kind: string, name: string) => (kind === 'family' || name.startsWith(KIND[kind] ?? '') ? name : `${KIND[kind] ?? ''} ${name}`.trim());

function Cite({ s }: { s: SourceRef | null }) {
  if (!s) return null;
  return <span className="cite">{s.title}{s.author ? `، ${s.author}` : ''}{s.volume ? `، ج${toArabicDigits(s.volume)}` : ''}{s.page ? `، ص${toArabicDigits(s.page)}` : ''}</span>;
}

function NotFound() {
  return <Shell><section className="flow"><h1 className="title">غير موجود</h1><p className="lead">لم نجد هذه الصفحة في المراجع.</p><a className="btn quiet" href="/tribes">القبائل</a></section></Shell>;
}

/** «القبائل»: the tribes of the references, and the tribes named in Qurba that have no references yet. */
export function TribesPage() {
  const [list, setList] = useState<TribeRow[] | null | 'x'>(null);
  useEffect(() => { getTribes().then(setList, () => setList('x')); }, []);
  if (list === 'x') return <Shell><section className="flow"><h1 className="title">تعذّر الاتصال</h1><a className="btn quiet" href="/tribes">أعد المحاولة</a></section></Shell>;
  if (!list) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  return (
    <Shell>
      <section className="flow">
        <h1 className="title">القبائل</h1>
        <p className="lead">روايات من كتب الأنساب مع مصادرها وحالة مراجعتها.</p>
        {list.length === 0 && <p className="hint">لا توجد قبائل في المراجع بعد.</p>}
        <ul className="menu-list tribe-list">
          {list.map(t => (
            <li key={t.id ?? t.groupId ?? t.name}>
              {t.id ? (
                <a href={`/lineage/${t.id}`}>
                  <span className="nm">{t.name}{t.mine && <span className="kin-tag in">قبيلتك</span>}
                    <small>{t.families ? `${num(t.families)} عائلة في المراجع` : 'لا عوائل معتمدة بعد'}{t.inQurba ? ` · ${num(t.inQurba)} منها في قُربى` : ''}</small>
                  </span>
                </a>
              ) : t.groupId ? (
                <a href={`/family/${t.groupId}`}><span className="nm">{t.name}{t.mine && <span className="kin-tag in">قبيلتك</span>}<small>في قُربى، ولا مراجع لها بعد</small></span></a>
              ) : (
                <span className="nm static">{t.name}<small>في قُربى، ولا مراجع لها بعد</small></span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}

function ClaimCard({ c, onDone }: { c: Claim; onDone: () => void }) {
  const [mode, setMode] = useState<null | 'approve' | 'dispute' | 'reject'>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const word = { approve: 'اعتمد', dispute: 'اعترض', reject: 'ارفض' } as const;
  return (
    <li className="card flow claim">
      <p><b>{c.text}</b></p>
      <p className="hint"><Cite s={c.source} /></p>
      {c.excerpt && <p className="hint excerpt">مقتطف للمراجعة: {c.excerpt}</p>}
      {c.status === 'disputed' && c.reason && <p className="hint">اعتراض{c.reviewer ? ` ${c.reviewer}` : ''}: {c.reason}</p>}
      {mode ? (
        <form className="flow" onSubmit={async e => { e.preventDefault(); setErr(null); try { await reviewClaim(c.id, mode, reason.trim()); onDone(); } catch (x) { setErr(catalogErrorText(x instanceof ApiError ? x.code : 'x')); } }} noValidate>
          <label className="field"><span>{mode === 'approve' ? 'لماذا تعتمده؟ (مثلًا: راجعت المرجع)' : 'السبب'}</span><input value={reason} onChange={e => setReason(e.target.value)} /></label>
          {err && <p className="alert" role="alert">{err}</p>}
          <button type="submit" className="btn primary" disabled={reason.trim().length < 3}>{word[mode]}</button>
          <button type="button" className="btn quiet" onClick={() => setMode(null)}>تراجع</button>
        </form>
      ) : (
        <div className="row-btns">
          {c.status !== 'disputed' && <button type="button" className="btn quiet small" onClick={() => setMode('approve')}>اعتمد</button>}
          {c.status !== 'disputed' && <button type="button" className="btn quiet small" onClick={() => setMode('dispute')}>اعترض</button>}
          {c.status === 'disputed' && <button type="button" className="btn quiet small" onClick={() => setMode('approve')}>اعتمدها رغم الاعتراض</button>}
          <button type="button" className="btn quiet small" onClick={() => setMode('reject')}>ارفض</button>
        </div>
      )}
    </li>
  );
}

/** Shared by the reference page and the operational family/tribe page; no memberships are created. */
export function ReferenceContent({ entity }: { entity: Entity }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(20);
  const families = (entity.families ?? []).filter(f => normalizeName([f.name, ...f.aliases].join(' ')).includes(normalizeName(query)));
  return <>
    {!!entity.profile?.length && <section className="card flow"><h2 className="subtitle">نبذة من المراجع</h2>
      {entity.profile.map((p, i) => <div key={i}><p>{p.body}</p><p className="hint">{p.sources.map((s,j) => <span key={j}><Cite s={s} />{j < p.sources.length-1 ? '؛ ' : ''}</span>)}</p></div>)}
    </section>}
    {!entity.profile?.length && !!entity.unsettledProfile?.length && <section className="card flow"><h2 className="subtitle">نبذة — رواية مختلف عليها</h2>
      <p className="hint">نعرض الرواية بإسنادها، وتحتاج إلى توثيق يحسم موضع هذه العائلة؛ لا تُعامل كنسب مؤكد.</p>
      {entity.unsettledProfile.map(c=><div key={c.id}><p>{c.text}</p><p className="hint"><Cite s={c.source} /></p></div>)}
    </section>}
    {!!entity.families?.length && <section className="flow"><h2 className="subtitle">العوائل في المراجع ({num(entity.families.length)})</h2>
      <p className="hint">سجلات العوائل بحسب المراجع ومواطنها. قد يتكرر الاسم لاختلاف الموطن أو الرواية؛ افتح العائلة لقراءة نبذتها ومصادرها.</p>
      <label className="field"><span>ابحث باسم العائلة أو اسمها الآخر</span><input value={query} onChange={e => {setQuery(e.target.value); setLimit(20);}} /></label>
      {families.length===0 && <p className="hint">لا توجد نتائج بهذا الاسم.</p>}
      <ul className="lineage-boxes">{families.slice(0,limit).map(f => <li className="lbox" key={f.id}><a href={`/lineage/${f.id}`}><span className="nm">{f.name}</span>
        {!!f.aliases.length && <small>{f.aliases.join('، ')}</small>}{f.locality && <small>{f.locality}</small>}{f.disputed && <small>تتضمن رواية مختلفًا عليها</small>}{f.association==='historical' && <small>ارتباط تاريخي؛ ليس إثبات نسب</small>}</a></li>)}</ul>
      {families.length>limit && <button className="btn quiet" onClick={() => setLimit(n=>n+20)}>اعرض المزيد</button>}
    </section>}
  </>;
}

export function GroupReferenceContent({ id }: { id: string }) {
  const [entity,setEntity] = useState<Entity | null>(null);
  const [failed,setFailed] = useState(false);
  useEffect(() => {let active=true; setEntity(null); setFailed(false); getEntity(id).then(e=>{if(active)setEntity(e);},()=>{if(active)setFailed(true);}); return ()=>{active=false;};},[id]);
  if(failed) return <p className="hint">تعذّر تحميل المراجع. <a href={`/lineage/${id}`}>افتح صفحة المراجع</a></p>;
  return entity ? <ReferenceContent entity={entity} /> : <p role="status" className="hint">جارٍ تحميل المراجع…</p>;
}

/** One tribe, branch, fakhdh or family of the references. */
export function LineagePage({ id }: { id: string }) {
  const [e, setE] = useState<Entity | null | 'x'>(null);
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const load = () => getEntity(id).then(setE, () => setE('x'));
  useEffect(() => { setE(null); void load(); }, [id]);
  if (e === 'x') return <NotFound />;
  if (!e) return <Shell busy><p className="muted" role="status">لحظة…</p></Shell>;
  const groups = [...new Set(e.children.map(c => c.kind))];
  return (
    <Shell>
      <section className="flow">
        <header className="page-hero">
          <h1 className="title">{label(e.kind, e.name)}</h1>
          {e.parents.length === 1 && <a className="chip-link" href={`/lineage/${e.parents[0]!.id}`}>من {label(e.parents[0]!.kind, e.parents[0]!.name)} ←</a>}
          {e.qurba ? (
            e.qurba.groupId ? <a className="kin-tag in" href={`/family/${e.qurba.groupId}`}>في قُربى: افتح صفحتها</a> : <span className="kin-tag in">في قُربى</span>
          ) : e.kind === 'family' && <span className="kin-tag out">ليست في قُربى بعد</span>}
        </header>

        {e.parents.length > 1 && (
          <div className="card flow">
            <h2 className="subtitle">روايات مختلفة في نسبها</h2>
            <p className="hint">تذكرها المراجع في أكثر من موضع. نعرض الروايات كلها كما وردت، ولا نرجّح بينها.</p>
            <ul className="issue-list">
              {e.parents.map(p => <li key={p.id}><a href={`/lineage/${p.id}`}>{label(p.kind, p.name)}</a><br /><span className="hint"><Cite s={p.claim?.source ?? null} /></span></li>)}
            </ul>
          </div>
        )}
        {e.parents.length === 1 && e.parents[0]!.claim && <p className="hint">المرجع: <Cite s={e.parents[0]!.claim.source} />{e.parents[0]!.claim.reviewer ? ` · اعتمده ${e.parents[0]!.claim.reviewer}` : ''}</p>}

        <ReferenceContent entity={e} />

        {e.facts.length > 0 && (
          <div className="card flow">
            <h2 className="subtitle">من المراجع</h2>
            <ul className="issue-list">{e.facts.map(f => <li key={f.id}>{f.text}<br /><span className="hint"><Cite s={f.source} /></span></li>)}</ul>
          </div>
        )}

        {groups.map(k => (
          <section key={k} className="flow" aria-labelledby={`g-${k}`}>
            <h2 id={`g-${k}`} className="subtitle">{GROUP_TITLE[k] ?? k} ({num(e.children.filter(c => c.kind === k).length)})</h2>
            <ul className="lineage-boxes">
              {e.children.filter(c => c.kind === k).map(c => (
                <li key={c.id} className={`lbox${c.inQurba ? ' in' : ''}`}>
                  <a href={`/lineage/${c.id}`}>
                    <span className="nm">{c.name}</span>
                    {c.kind === 'family' && <span className={`kin-tag ${c.inQurba ? 'in' : 'out'}`}>{c.inQurba ? 'في قُربى' : 'ليست في قُربى'}</span>}
                    {c.otherParents > 0 && <small>لها رواية أخرى</small>}
                  </a>
                  {c.kind === 'family' && <InviteFriendButton family={c.name} tribe={e.tribe ?? null} />}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {e.children.length === 0 && e.kind !== 'family' && <p className="hint">لا فروع معتمدة تحتها بعد.</p>}

        {e.linkable.some(g => g.suggested) && !e.qurba && (
          <div className="card flow">
            <h2 className="subtitle">هل هذه {e.kind === 'tribe' ? 'قبيلتك' : 'عائلتك'}؟</h2>
            <p className="hint">اربطها بصفحتها في قُربى، فتظهر علامة «في قُربى» دون أسماء أو أعداد.</p>
            {e.linkable.filter(g => g.suggested).map(g => (
              <button key={g.id} type="button" className="btn primary" onClick={async () => { setLinkErr(null); try { setE(await linkEntity(e.id, g.id)); } catch (x) { setLinkErr(catalogErrorText(x instanceof ApiError ? x.code : 'x')); } }}>
                نعم، هي {e.kind === 'tribe' ? 'قبيلة' : 'عائلة'} {g.name}
              </button>
            ))}
            {linkErr && <p className="alert" role="alert">{linkErr}</p>}
          </div>
        )}

        {e.disputed.length > 0 && (
          <details className="card">
            <summary>مختلف عليها ({num(e.disputed.length)})</summary>
            <ul className="claims">{e.disputed.map(c => <ClaimCard key={c.id} c={c} onDone={() => void load()} />)}</ul>
          </details>
        )}
        {e.pending.length > 0 && (
          <details className="card">
            <summary>بانتظار المراجعة ({num(e.pending.length)})</summary>
            <p className="hint">المراجع مفتوحة للأعضاء الموثّقين: راجع المعلومة في مرجعها ثم اعتمدها أو اعترض عليها. يُحفظ كل قرار باسمك وسببه.</p>
            <ul className="claims">{e.pending.map(c => <ClaimCard key={c.id} c={c} onDone={() => void load()} />)}</ul>
          </details>
        )}
        <a className="btn quiet" href="/tribes">القبائل الأخرى</a>
      </section>
    </Shell>
  );
}
