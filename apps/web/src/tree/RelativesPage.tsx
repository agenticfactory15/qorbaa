import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { getFocus, pendingRequestsCount, type FocusView, type RelationKind } from './api';
import { AddRelativeSheet } from './TreeActions';
import { type AddTarget } from './parentTarget';

import { KinSection } from './TreeScreen';

/** D-271 / F5-03: direct /relatives page reusing KinSection (relation-grouped primary view) and AddRelativeSheet. */
export function RelativesPage() {
  const [focus, setFocus] = useState<FocusView | null>(null);
  const [adding, setAdding] = useState<{ relation: RelationKind | null; node?: AddTarget; bulk?: boolean } | false>(false);
  const [pending, setPending] = useState(0);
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
    pendingRequestsCount().then(setPending, () => setPending(0));
  }, [reloadKey]);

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
      {/* Owner report 2026-12-13: «أقاربي» keeps only the relatives, collapsed; the completion part and the per-category
          add buttons are gone (the completion page and «أضف قريبًا» cover them). */}
      <h1 className="title">أقاربي</h1>
      <div className="rel-actions">
        <button type="button" className="btn primary" onClick={() => setAdding({ relation: null })}>أضف قريبًا</button>
        {pending > 0 && <a className="btn quiet small" href="/requests">{`عرض طلباتي (${toArabicDigits(pending)})`}</a>}
      </div>
      <KinSection
        key={reloadKey}
        personId={focus.me}
        his="ك"
        canInvite
        collapsed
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
