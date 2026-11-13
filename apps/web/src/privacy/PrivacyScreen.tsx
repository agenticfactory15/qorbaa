import { useEffect, useState } from 'react';
import { optOut } from '../frame/analytics';
import { AudienceHelp } from './AudienceHelp';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { AUDIENCE_LABEL, FIELD_LABEL, getPrivacy, setAnalyticsOptOut, setPrivacy, unblock, type PrivacyView, type SettingField } from './api';

// «خصوصيتي» (UX-SPEC §9): one screen, the same for men and women. «المحارم والنساء فقط» is offered to women only (D-060).
// Each option shows how many registered relatives it reaches now. The data-rights request row arrives with feedback.

const FIELDS: SettingField[] = ['profile', 'media', 'messaging', 'phone', 'city'];

export function PrivacyScreen() {
  const [v, setV] = useState<PrivacyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { getPrivacy().then(setV, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); }, []);
  if (error === 'out') return <Shell><section className="flow"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  return (
    <Shell busy={!v && !error}>
      <section className="flow">
        <h1 className="title">خصوصيتي</h1>
        <AudienceHelp women={!!v?.options.includes('mahrams_women')} />
        {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال.</p>}
        {v && FIELDS.map(f => (
          <fieldset key={f} className="choice">
            <legend>{FIELD_LABEL[f]}</legend>
            {f === 'profile' && <p className="hint">اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.</p>}
            {v.options.map(o => (
              <label key={o} className="choice-item">
                <input type="radio" name={f} checked={v.audiences[f] === o} onChange={() => setPrivacy(f, o).then(n => { setV(n); setSaved(`حُفظ: ${FIELD_LABEL[f]} ${AUDIENCE_LABEL[o]}`); }, () => setSaved('تعذّر الحفظ.'))} />
                <span>{AUDIENCE_LABEL[o]}<span className="hint">{o === 'self' ? '' : ` · يراه الآن ${toArabicDigits(v.reach[o])} ${v.reach[o] === 1 ? 'قريب' : 'قريبًا'}`}</span></span>
              </label>
            ))}
          </fieldset>
        ))}
        {saved && <p className="note" role="status">{saved}</p>}
        {v && (
          <div className="card flow">
            <p className="subtitle">المحظورون</p>
            {v.blocked.length === 0 ? <p className="hint">لم تحظر أحدًا.</p> : v.blocked.map(b => (
              <div key={b.personId} className="invite-row">
                <span className="nm">{b.name}</span>
                <button type="button" className="btn quiet small" onClick={() => unblock(b.personId).then(() => setV({ ...v, blocked: v.blocked.filter(x => x.personId !== b.personId) }))}>إلغاء الحظر</button>
              </div>
            ))}
          </div>
        )}
        {v && (
          <div className="card flow">
            <p className="subtitle">إحصاءات الاستخدام</p>
            <label className="choice-item">
              <input type="checkbox" checked={!v.analyticsOptOut} onChange={e => { const out = !e.target.checked; setAnalyticsOptOut(out).then(() => { setV({ ...v, analyticsOptOut: out }); optOut(out); setSaved(out ? 'لن نرسل أي إحصاءات عن استخدامك.' : 'شكرًا لك.'); }, () => setSaved('تعذّر الحفظ.')); }} />
              <span>شارك إحصاءات استخدام بلا هويتك لنحسّن قُربى</span>
            </label>
            <p className="hint">نعرف بها مثلًا كم صفحة فُتحت وكم دعوة أُرسلت، دون اسمك أو أسماء أقاربك أو أي نص تكتبه أو رقم أو صورة.</p>
          </div>
        )}
        <a className="btn quiet" href="/feedback?kind=data_request">طلب يتعلق ببياناتي</a>
        <a className="btn quiet" href="/account">حسابي</a>
      </section>
    </Shell>
  );
}
