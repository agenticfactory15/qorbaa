import { useEffect, useState } from 'react';
import { AudienceHelp } from './AudienceHelp';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { AUDIENCE_LABEL, PRIVACY_QUESTION, getPrivacy, setPresence, setPrivacy, unblock, type Audience, type PrivacyView, type SettingField } from './api';

// «خصوصيتي» (UX-SPEC §9): one screen, the same for men and women. «المحارم والنساء فقط» is offered to women only (D-060).
// Each option shows how many registered relatives it reaches now. The data-rights request row arrives with feedback.

const FIELDS: SettingField[] = ['profile', 'media', 'messaging', 'phone', 'city'];


export function PrivacyScreen() {
  const [v, setV] = useState<PrivacyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [savingPresence, setSavingPresence] = useState(false);
  const [state, setState] = useState<Partial<Record<SettingField, 'saving' | 'saved' | 'failed'>>>({});
  const saving = savingPresence || Object.values(state).includes('saving');
  const choosePresence = async (audience: Audience | null) => {
    setSavingPresence(true);
    try {
      setV(await setPresence(audience));
      setSaved(audience ? `حُفظ: اسمي في الشجرة ${AUDIENCE_LABEL[audience]}` : 'تتبعين الآن افتراضي العائلة.');
    } catch { setSaved('تعذّر الحفظ.'); }
    finally { setSavingPresence(false); }
  };
  const chooseField = async (field: SettingField, audience: Audience | null) => {
    setState(x => ({ ...x, [field]: 'saving' }));
    try {
      setV(await setPrivacy(field, audience));
      setState(x => ({ ...x, [field]: 'saved' }));
    } catch { setState(x => ({ ...x, [field]: 'failed' })); }
  };
  useEffect(() => { getPrivacy().then(setV, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); }, []);
  if (error === 'out') return <Shell><section className="flow"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  return (
    <Shell busy={!v && !error}>
      <section className="flow">
        <h1 className="title">خصوصيتي</h1>
        <AudienceHelp women={!!v?.options.includes('mahrams_women')} />
        {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال.</p>}
        {v?.presence && (
          <fieldset className="choice" disabled={saving}>
            <legend>من يرى اسمي في الشجرة؟</legend>
            <p className="hint">يظهر صندوقكِ في الشجرة لجميع أقاربكِ الموثّقين. من هم خارج الفئة التي تختارينها يرونه باسم «كريمة».</p>
            {v.inherited && <label className="choice-item">
              <input type="radio" name="presence" checked={v.inherited.presence} onChange={() => void choosePresence(null)} />
              <span>افتراضي العائلة{v.inherited.presence ? ` · ${AUDIENCE_LABEL[v.presence]}` : ''}</span>
            </label>}
            {(['mahrams_women', 'close', 'verified'] as const).map(o => (
              <label key={o} className="choice-item">
                <input type="radio" name="presence" checked={!v.inherited?.presence && v.presence === o} onChange={() => void choosePresence(o)} />
                <span>{AUDIENCE_LABEL[o]}</span>
              </label>
            ))}
          </fieldset>
        )}
        {/* #68-17: one line per setting with its current choice; open it to change. #68-11: each choice saves at once,
            and the result is said beside it; a second change waits for the first. #68-29: words that fit each setting. */}
        {v && <p className="hint">يُحفظ اختيارك فور الضغط عليه، ولا حاجة لزر حفظ.</p>}
        {v && FIELDS.map(f => {
          const word = f === 'messaging' ? 'يستطيع مراسلتك' : 'يراه';
          const label = (o: Audience) => (f === 'messaging' && o === 'self' ? 'لا أحد' : AUDIENCE_LABEL[o]);
          const st = state[f];
          return (
            <details key={f} className="card priv-row">
              <summary><span className="priv-q">{PRIVACY_QUESTION[f]}</span><span className="priv-now"><b>{label(v.audiences[f])}</b><small aria-hidden="true">غيّر ⌄</small></span></summary>
              <fieldset className="choice" disabled={saving}>
                <legend className="sr">{PRIVACY_QUESTION[f]}</legend>
                {f === 'profile' && !v.presence && <p className="hint">اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.</p>}
                {v.inherited && <label className="choice-item">
                  <input type="radio" name={f} checked={v.inherited[f]} onChange={() => void chooseField(f, null)} />
                  <span>افتراضي العائلة{v.inherited[f] ? ` · ${label(v.audiences[f])}` : ''}</span>
                </label>}
                {v.options.map(o => (
                  <label key={o} className="choice-item">
                    <input type="radio" name={f} checked={!v.inherited?.[f] && v.audiences[f] === o} onChange={() => void chooseField(f, o)} />
                    <span>{label(o)}<span className="hint">{o === 'self' ? '' : ` · ${word} الآن ${toArabicDigits(v.reach[o])} ${v.reach[o] === 1 ? 'قريب' : 'قريبًا'}`}</span></span>
                  </label>
                ))}
              </fieldset>
              {st && <p className={st === 'failed' ? 'alert' : 'hint'} role={st === 'failed' ? 'alert' : 'status'}>{st === 'saving' ? 'يُحفظ…' : st === 'saved' ? `حُفظ: ${label(v.audiences[f])}.` : 'تعذّر الحفظ، وبقي اختيارك السابق. حاول مرة أخرى.'}</p>}
            </details>
          );
        })}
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
        <a className="btn quiet" href="/feedback?kind=data_request">طلب يتعلق ببياناتي</a>
        <a className="btn quiet" href="/account">حسابي</a>
      </section>
    </Shell>
  );
}
