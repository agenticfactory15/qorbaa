import { useEffect, useState } from 'react';
import { AudienceHelp } from './AudienceHelp';
import { toArabicDigits } from '@qurba/calendar';
import { Shell } from '../auth/AuthScreens';
import { ApiError } from '../auth/api';
import { AUDIENCE_LABEL, FIELD_LABEL, getPrivacy, setKunya, setPresence, setPrivacy, unblock, type Audience, type PrivacyView, type SettingField } from './api';

// «خصوصيتي» (UX-SPEC §9): one screen, the same for men and women. «المحارم والنساء فقط» is offered to women only (D-060).
// Each option shows how many registered relatives it reaches now. The data-rights request row arrives with feedback.

const FIELDS: SettingField[] = ['profile', 'media', 'messaging', 'phone', 'city'];
const QUESTION: Record<SettingField, string> = { profile: 'من يرى ملفي الشخصي؟', media: 'من يرى صوري وأخباري؟', messaging: 'من يستطيع مراسلتي؟', phone: 'من يرى رقم جوالي؟', city: 'من يرى مدينتي؟' };

export function PrivacyScreen() {
  const [v, setV] = useState<PrivacyView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [state, setState] = useState<Partial<Record<SettingField, 'saving' | 'saved' | 'failed'>>>({});
  useEffect(() => { getPrivacy().then(setV, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline')); }, []);
  if (error === 'out') return <Shell><section className="flow"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></section></Shell>;
  return (
    <Shell busy={!v && !error}>
      <section className="flow">
        <h1 className="title">خصوصيتي</h1>
        <AudienceHelp women={!!v?.options.includes('mahrams_women')} />
        {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال.</p>}
        {v?.presence && (
          <fieldset className="choice">
            <legend>من يرى اسمي ومكاني في الشجرة؟</legend>
            <p className="hint">الأصل أن يراكِ محارمكِ ونساء العائلة فقط. ولكِ أن توسّعي ذلك.</p>
            {(['mahrams_women', 'close', 'verified'] as const).map(o => (
              <label key={o} className="choice-item">
                <input type="radio" name="presence" checked={v.presence === o} onChange={() => setPresence(o).then(n => { setV(n); setSaved(`حُفظ: اسمي في الشجرة ${AUDIENCE_LABEL[o]}`); }, () => setSaved('تعذّر الحفظ.'))} />
                <span>{AUDIENCE_LABEL[o]}</span>
              </label>
            ))}
          </fieldset>
        )}
        {v?.kunya && v.presence !== 'verified' && <KunyaRow v={v} onSaved={(n, msg) => { setV(n); setSaved(msg); }} />}
        {/* #68-17: one line per setting with its current choice; open it to change. #68-11: each choice saves at once,
            and the result is said beside it; a second change waits for the first. #68-29: words that fit each setting. */}
        {v && <p className="hint">يُحفظ اختيارك فور الضغط عليه، ولا حاجة لزر حفظ.</p>}
        {v && FIELDS.map(f => {
          const word = f === 'messaging' ? 'يستطيع مراسلتك' : 'يراه';
          const label = (o: Audience) => (f === 'messaging' && o === 'self' ? 'لا أحد' : AUDIENCE_LABEL[o]);
          const st = state[f];
          return (
            <details key={f} className="card priv-row">
              <summary><span className="priv-q">{QUESTION[f]}</span><span className="priv-now"><b>{label(v.audiences[f])}</b><small aria-hidden="true">غيّر ⌄</small></span></summary>
              <fieldset className="choice" disabled={st === 'saving'}>
                <legend className="sr">{QUESTION[f]}</legend>
                {f === 'profile' && !v.presence && <p className="hint">اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.</p>}
                {v.options.map(o => (
                  <label key={o} className="choice-item">
                    <input type="radio" name={f} checked={v.audiences[f] === o} onChange={() => {
                      setState(x => ({ ...x, [f]: 'saving' }));
                      setPrivacy(f, o).then(n => { setV(n); setState(x => ({ ...x, [f]: 'saved' })); }, () => setState(x => ({ ...x, [f]: 'failed' })));
                    }} />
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

/** D-147: «اعرض كنيتي في الشجرة لمن لا يرى اسمي»: her place shown by her kunya alone; her name stays hidden. */
function KunyaRow({ v, onSaved }: { v: PrivacyView; onSaved: (n: PrivacyView, msg: string) => void }) {
  const k = v.kunya!;
  const [value, setValue] = useState(k.value ?? '');
  const [err, setErr] = useState<string | null>(null);
  const save = (pub: boolean) => { setErr(null); setKunya(pub, value.trim()).then(n => onSaved(n, pub ? `حُفظ: تظهر كنيتكِ «${value.trim()}» في الشجرة لمن لا يرى اسمكِ` : 'حُفظ: لا تظهر كنيتكِ لمن لا يرى اسمكِ'), e => setErr(e instanceof ApiError && e.code === 'kunya_invalid' ? 'اكتبي الكنية بالحروف فقط، مثل «أم محمد».' : 'تعذّر الحفظ.')); };
  return (
    <fieldset className="choice flow">
      <legend>الكنية في الشجرة</legend>
      <label className="choice-item"><input type="checkbox" checked={k.public} disabled={!k.public && !value.trim()} onChange={e => save(e.target.checked)} /><span>اعرضي كنيتي في الشجرة لمن لا يرى اسمي</span></label>
      <p className="hint">يرى غير المحارم مكانكِ في الشجرة باسم «{value.trim() || 'أم فلان'}» فقط، دون اسمكِ. ولا يجدونكِ في البحث باسمكِ.</p>
      {(!k.public || !k.value) && <label className="field"><span>كنيتكِ</span><input value={value} maxLength={40} placeholder="أم محمد" onChange={e => setValue(e.target.value)} /></label>}
      {err && <p className="alert" role="alert">{err}</p>}
    </fieldset>
  );
}
