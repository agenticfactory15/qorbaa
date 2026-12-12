import { useEffect, useState } from 'react';
import { getFocus, type FocusView, type RelationKind } from './api';
import { getProfile, type CompletionItem } from '../profile/api';
import { AddRelativeSheet } from './TreeActions';

/** #260 REC-12 (prototype relatives.tsx «ينقص شجرتك», UX31, F5-03): missing categories from the completion items, each with its own add. */
const SLOTS: { key: string; relation: RelationKind; label: string }[] = [
  { key: 'mother', relation: 'mother', label: 'أضف أمك' },
  { key: 'brothers', relation: 'brother', label: 'أضف أخًا' },
  { key: 'sisters', relation: 'sister', label: 'أضف أختًا' },
  { key: 'children', relation: 'son', label: 'أضف ابنًا أو بنتًا' },
];
import { KinSection } from './TreeScreen';

/** D-271 / F5-03: direct /relatives page reusing KinSection (relation-grouped primary view) and AddRelativeSheet. */
export function RelativesPage() {
  const [focus, setFocus] = useState<FocusView | null>(null);
  const [adding, setAdding] = useState<RelationKind | null | false>(false);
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
  useEffect(() => { getProfile().then(pr => setItems(pr?.completion?.items ?? []), () => setItems([])); }, [reloadKey]);
  const slots = SLOTS.filter(s => items.some(i => i.key === s.key && (i.state === 'missing' || i.state === 'partial')));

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
      <div className="flow">
        <h1 className="title">أقاربي</h1>
        <p className="hint">أقاربك مرتبون بحسب صلة القرابة، مع الدعوة والإضافة السريعة.</p>
      </div>
      <div className="row-btns">
        <button type="button" className="btn primary small" onClick={() => setAdding(null)}>أضف قريبًا</button>
        <a className="btn quiet small" href="/profile/complete?summary=1">اكتمال بياناتك</a>
      </div>
      {slots.length > 0 && (
        <section className="card flow" aria-labelledby="rel-missing-h">
          <h2 id="rel-missing-h" className="subtitle">ينقص شجرتك</h2>
          <div className="row-btns">{slots.map(s => <button key={s.key} type="button" className="btn quiet small" onClick={() => setAdding(s.relation)}>{s.label}</button>)}</div>
        </section>
      )}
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
          initial={adding}
          node={{
            id: p.id,
            name: p.name,
            gender: p.gender,
            hasFather: !!focus.fatherId,
            hasMother: !!p.mother && !p.mother.restricted,
            spouses: p.spouses.filter(x => !x.restricted).map(x => ({ id: x.id, name: x.name })),
          }}
          onClose={() => setAdding(false)}
          onAdded={() => { setAdding(false); refresh(); }}
        />
      )}
    </main>
  );
}
