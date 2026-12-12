import { useEffect, useState } from 'react';
import { ApiError } from '../auth/api';
import { getLifeReview, relativesErrorText, setFacts, type LifeReviewPerson } from './api';

// Prototype LifeReview (p-life-review-*): relatives whose life status is unknown. What the member knows goes through the
// ordinary facts save, so the family's rules decide (a pending answer is «أُرسل للمراجعة»); «لا أعرف» writes nothing.

type Answer = 'alive' | 'deceased' | 'unknown';
const ANSWERS: [Answer, string][] = [['alive', 'على قيد الحياة'], ['deceased', 'متوفى رحمه الله'], ['unknown', 'لا أعرف']];
const WORD: Record<Answer, string> = { alive: 'على قيد الحياة', deceased: 'متوفى رحمه الله', unknown: 'لا أعرف' };

export function LifeReview() {
  const [list, setList] = useState<LifeReviewPerson[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<Record<string, { answer: Answer; state: 'sent' | 'saved' | 'skipped' }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => { setFailed(false); getLifeReview().then(v => setList(Array.isArray(v) ? v : []), () => setFailed(true)); };
  useEffect(load, []);

  async function answer(p: LifeReviewPerson, a: Answer) {
    if (busy) return;
    setErrors(e => { const n = { ...e }; delete n[p.personId]; return n; });
    if (a === 'unknown') { setDone(d => ({ ...d, [p.personId]: { answer: a, state: 'skipped' } })); return; }
    setBusy(p.personId);
    try {
      await setFacts(p.personId, { life: a });
      setDone(d => ({ ...d, [p.personId]: { answer: a, state: 'saved' } }));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'unknown';
      if (code === 'gov_pending') setDone(d => ({ ...d, [p.personId]: { answer: a, state: 'sent' } }));
      else setErrors(e => ({ ...e, [p.personId]: relativesErrorText(code) }));
    } finally { setBusy(null); }
  }

  return (
    <main className="screen flow">
      <h1 className="title">مراجعة حالة الأقارب</h1>
      <p className="hint">ما تعرفه يُرسل للمراجعة قبل اعتماده، ولا يدخل في مؤشر اكتمالك.</p>
      {failed && <>
        <p className="alert" role="alert">تعذّر تحميل القائمة.</p>
        <button type="button" className="btn quiet" onClick={load}>أعد المحاولة</button>
      </>}
      {!failed && list === null && <p className="muted" aria-busy="true">لحظة…</p>}
      {list && list.length === 0 && <p className="note">لا أحد من أقاربك حالته غير مسجلة الآن.</p>}
      {list && list.length > 0 && (
        <ul className="cmp-list life-list">
          {list.map(p => {
            const d = done[p.personId];
            return (
              <li key={p.personId} className="card flow cmp-item">
                <div><b>{p.name}</b>{p.title && <small className="hint"> · {p.title}</small>}</div>
                {d ? (
                  <p className="hint">{WORD[d.answer]}{d.state === 'sent' ? ' · أُرسل للمراجعة' : d.state === 'saved' ? ' · حُفظ' : ' · لم يُسجَّل شيء'}</p>
                ) : (
                  <div className="chips">
                    {ANSWERS.map(([a, label]) => <button key={a} type="button" disabled={busy === p.personId} onClick={() => void answer(p, a)}>{label}</button>)}
                  </div>
                )}
                {errors[p.personId] && <p className="alert" role="alert">{errors[p.personId]}</p>}
              </li>
            );
          })}
        </ul>
      )}
      <a className="btn quiet" href="/profile/complete?summary=1">اكتمال بياناتك</a>
    </main>
  );
}
