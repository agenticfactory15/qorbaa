import { useEffect, useState } from 'react';
import { getFocus, type FocusView } from './api';
import { AddRelativeSheet } from './TreeActions';
import { KinSection } from './TreeScreen';

/** D-271 / F5-03: direct /relatives page reusing KinSection (relation-grouped primary view) and AddRelativeSheet. */
export function RelativesPage() {
  const [focus, setFocus] = useState<FocusView | null>(null);
  const [adding, setAdding] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState(false);

  const refresh = () => {
    setError(false);
    void getFocus('me')
      .then(v => { setFocus(v); setReloadKey(k => k + 1); })
      .catch(() => setError(true));
  };

  useEffect(() => { refresh(); }, []);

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
        <button type="button" className="btn primary small" onClick={() => setAdding(true)}>أضف قريبًا</button>
        <a className="btn quiet small" href="/profile/complete?summary=1">اكتمال بياناتك</a>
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
      {adding && (
        <AddRelativeSheet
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
