import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { getFocus, pendingRequestsCount, type FocusView, type RelationKind } from './api';
import { getProfile, type CompletionItem } from '../profile/api';
import { CompletionRing } from '../profile/CompletionRing';
import { AddRelativeSheet } from './TreeActions';
import { parentRelation, parentTarget, type AddTarget } from './parentTarget';

/** #260 REC-12 (prototype relatives.tsx «ينقص شجرتك», UX31, F5-03): missing categories from the completion items, each with its own add. */
/** `parent`: the slot adds to the member's father or mother (prototype «أضف عمة (أخت أبيك)» / «أضف خالًا (أخا أمك)»). */
const SLOTS: { key: string; relation: RelationKind; label: string; parent?: 'father' | 'mother' }[] = [
  { key: 'mother', relation: 'mother', label: 'أضف أمك' },
  { key: 'brothers', relation: 'brother', label: 'أضف أخًا' },
  { key: 'sisters', relation: 'sister', label: 'أضف أختًا' },
  { key: 'children', relation: 'son', label: 'أضف ابنًا أو بنتًا' },
  { key: 'paternal_aunts', relation: parentRelation('paternal_aunts'), label: 'أضف عمة (أخت أبيك)', parent: 'father' },
  { key: 'maternal_uncles', relation: parentRelation('maternal_uncles'), label: 'أضف خالًا (أخا أمك)', parent: 'mother' },
];
import { KinSection } from './TreeScreen';

/** D-271 / F5-03: direct /relatives page reusing KinSection (relation-grouped primary view) and AddRelativeSheet. */
export function RelativesPage() {
  const [focus, setFocus] = useState<FocusView | null>(null);
  const [adding, setAdding] = useState<{ relation: RelationKind | null; node?: AddTarget; bulk?: boolean } | false>(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [pending, setPending] = useState(0);
  const [items, setItems] = useState<CompletionItem[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState(false);

  const refresh = () => {
    setError(false);
    void getFocus('me')
      .then(v => { setFocus(v); setReloadKey(k => k + 1); })
      .catch(() => setError(true));
  };

  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    getProfile().then(pr => { setItems(pr?.completion?.items ?? []); setPercent(typeof pr?.completion?.percent === 'number' ? pr.completion.percent : null); }, () => { setItems([]); setPercent(null); });
    pendingRequestsCount().then(setPending, () => setPending(0));
  }, [reloadKey]);
  const targetOf = (parent: 'father' | 'mother') => parentTarget(focus, parent);
  // A parent slot is offered only when that parent is in the tree and visible to the member (the mother must be registered).
  const slots = SLOTS.filter(s => items.some(i => i.key === s.key && (i.state === 'missing' || i.state === 'partial')) && (!s.parent || !!targetOf(s.parent)));

  if (error) {
    return (
      <main className="screen flow">
        <h1 className="title">أقاربي</h1>
        <p className="alert" role="alert">تعذّر تحميل قائمة الأقارب.</p>
        <button type="button" className="btn quiet" onClick={refresh}>أعد المحاولة</button>
      </main>
    );
  }
  if (!focus) return <main className="screen flow"><p className="hint" aria-busy="true">لحظة…</p></main>;

  const p = focus.person;
  return (
    <main className="screen flow">
      <div className="rel-head">
        {percent !== null && <CompletionRing value={percent} />}
        <div className="flow">
          <h1 className="title">أقاربي</h1>
          <a className="btn quiet small" href="/profile/complete?summary=1">اكتمال بياناتك</a>
        </div>
      </div>
      {slots.length > 0 && (
        <section className="flow" aria-labelledby="rel-missing-h">
          <h2 id="rel-missing-h" className="subtitle">ينقص شجرتك</h2>
          <ul className="rel-slots">{slots.map(s => (
            <li key={s.key}><button type="button" className="rel-slot" onClick={() => setAdding({ relation: s.relation, node: s.parent ? targetOf(s.parent)! : undefined })}><span aria-hidden="true">＋</span>{s.label}</button></li>
          ))}</ul>
        </section>
      )}
      <div className="rel-actions">
        <button type="button" className="btn primary" onClick={() => setAdding({ relation: null })}>أضف قريبًا</button>
        <button type="button" className="btn quiet" onClick={() => setAdding({ relation: null, bulk: true })}>أضف عدة أبناء أو إخوة معًا</button>
        <a className="btn quiet small" href="/requests">{`عرض طلباتي${pending > 0 ? ` (${toArabicDigits(pending)})` : ''}`}</a>
      </div>
      <KinSection
        key={reloadKey}
        personId={focus.me}
        his="ك"
        canInvite
        onGo={(id, restricted) => {
          window.location.assign(restricted ? '/tree/family-connections' : `/tree/${id}`);
        }}
      />
      <nav className="flow" aria-label="روابط الأقارب">
        <ul className="needs">
          <li className="need plain"><a className="t" href="/relatives/city"><b>أقاربي في مدينة</b><small>من شارك مدينته معك</small></a><span aria-hidden="true">←</span></li>
          <li className="need plain"><a className="t" href="/sila"><b>صِل قريبًا</b><small>من تبدأ بهم اليوم</small></a><span aria-hidden="true">←</span></li>
          <li className="need plain"><a className="t" href="/tree/family-connections"><b>الأقارب المقرّبون عبر العائلات</b><small>الأصهار وصلات القرابة من عائلات أخرى</small></a><span aria-hidden="true">←</span></li>
        </ul>
      </nav>
      {adding !== false && (
        <AddRelativeSheet
          key={adding.node?.id ?? 'me'}
          initial={adding.relation}
          bulk={adding.bulk}
          node={adding.node ?? {
            id: p.id,
            name: p.name,
            gender: p.gender,
            hasFather: !!focus.fatherId,
            hasMother: !!p.mother && !p.mother.restricted,
            spouses: p.spouses.filter(x => !x.restricted).map(x => ({ id: x.id, name: x.name })),
          }}
          onClose={() => setAdding(false)}
          onAdded={refresh}
        />
      )}
    </main>
  );
}
