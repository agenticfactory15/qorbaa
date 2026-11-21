import { useState } from 'react';
import { AUDIENCE_LABEL, PRIVACY_QUESTION, type Audience, type SettingField } from '../privacy/api';
import { getFamilyPrivacyDefaults, saveFamilyPrivacyDefaults, type FamilyPrivacyDefaults } from './api';

const FIELDS: SettingField[] = ['profile', 'media', 'messaging', 'phone', 'city'];
const MEN: Audience[] = ['verified', 'close', 'self'];
const WOMEN: Audience[] = ['mahrams_women', ...MEN];

export function platformPrivacyDefaults(): FamilyPrivacyDefaults {
  return {
    men: { profile: 'verified', media: 'verified', messaging: 'verified', phone: 'verified', city: 'verified' },
    women: { profile: 'mahrams_women', media: 'mahrams_women', messaging: 'mahrams_women', phone: 'mahrams_women', city: 'mahrams_women', presence: 'mahrams_women' },
  };
}

export function FamilyPrivacyFields({ value, onChange, disabled }: {
  value: FamilyPrivacyDefaults; onChange: (value: FamilyPrivacyDefaults) => void; disabled?: boolean;
}) {
  return <>
    <p className="hint">تسري القيم على المسجّلين وغير المسجّلين الذين لم يختاروا خصوصية خاصة بهم. تشمل السجلات الحالية والجديدة.</p>
    {(['men', 'women'] as const).map(gender => <fieldset key={gender} className="choice flow" disabled={disabled}>
      <legend>{gender === 'men' ? 'افتراضيات الرجال' : 'افتراضيات النساء'}</legend>
      {FIELDS.map(field => <label key={field} className="field"><span>{PRIVACY_QUESTION[field]}</span>
        <select className="select" value={value[gender][field]} onChange={e => onChange({
          ...value, [gender]: { ...value[gender], [field]: e.target.value as Audience },
        })}>
          {(gender === 'men' ? MEN : WOMEN).map(audience => <option key={audience} value={audience}>
            {field === 'messaging' && audience === 'self' ? 'لا أحد' : AUDIENCE_LABEL[audience]}
          </option>)}
        </select>
      </label>)}
      {gender === 'women' && <label className="field"><span>من يرى اسمي في الشجرة؟</span>
        <select className="select" value={value.women.presence} onChange={e => onChange({
          ...value, women: { ...value.women, presence: e.target.value as FamilyPrivacyDefaults['women']['presence'] },
        })}>
          <option value="mahrams_women">{AUDIENCE_LABEL.mahrams_women}</option>
          <option value="close">{AUDIENCE_LABEL.close}</option>
          <option value="verified">{AUDIENCE_LABEL.verified}</option>
        </select>
      </label>}
    </fieldset>)}
  </>;
}

export function FamilyPrivacyEditor({ groupId }: { groupId: string }) {
  const [current, setCurrent] = useState<FamilyPrivacyDefaults>();
  const [draft, setDraft] = useState<FamilyPrivacyDefaults>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);

  async function load() {
    setBusy(true); setError(false); setStatus('');
    try {
      const defaults = await getFamilyPrivacyDefaults(groupId);
      setCurrent(defaults); setDraft(defaults);
    } catch { setError(true); setStatus('تعذّر تحميل إعدادات الخصوصية.'); }
    finally { setBusy(false); }
  }

  if (!draft) return <>
    <button type="button" className="btn quiet small" disabled={busy} onClick={() => void load()}>افتراضيات الخصوصية</button>
    {status && <p role="alert">{status}</p>}
  </>;

  return <form className="flow" onSubmit={async e => {
    e.preventDefault();
    if (busy || !draft || JSON.stringify(draft) === JSON.stringify(current)) return;
    setBusy(true); setError(false); setStatus('');
    try {
      const saved = await saveFamilyPrivacyDefaults(groupId, draft);
      setCurrent(saved); setDraft(saved); setStatus('حُفظت افتراضيات العائلة.');
    } catch { setError(true); setStatus('تعذّر حفظ إعدادات الخصوصية.'); }
    finally { setBusy(false); }
  }}>
    <FamilyPrivacyFields value={draft} onChange={setDraft} disabled={busy} />
    {status && <p role={error ? 'alert' : 'status'}>{status}</p>}
    <button type="submit" className="btn primary" disabled={busy || JSON.stringify(draft) === JSON.stringify(current)}>احفظ افتراضيات الخصوصية</button>
    <button type="button" className="btn quiet" disabled={busy} onClick={() => { setDraft(undefined); setStatus(''); }}>أغلق الإعدادات</button>
  </form>;
}
