import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toAsciiDigits } from '@qurba/arabic';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { Icon } from '../frame/Icon';
import { CityPicker } from '../locations/CityPicker';
import { AudienceHelp } from '../privacy/AudienceHelp';
import { AUDIENCE_LABEL, getProfile, profileErrorText, setBirth, setCity, setNameDetails, setPhone, type Audience, type CitySelection, type Profile } from './api';

type Field = 'birth' | 'city' | 'phone' | 'names';
export const DETAIL_LABELS: Record<Field, string> = {
  birth: 'سنة ميلادك', city: 'مدينتك', phone: 'رقم جوالك', names: 'لقبك وكنيتك',
};

function AudiencePicker({ value, options, onChange }: { value: Audience; options: Audience[]; onChange: (a: Audience) => void }) {
  return (
    <fieldset className="choice">
      <legend>من يراه؟</legend>
      {options.map(o => (
        <label key={o} className="choice-item">
          <input type="radio" name="audience" checked={value === o} onChange={() => onChange(o)} />
          <span>{AUDIENCE_LABEL[o]}</span>
        </label>
      ))}
      <AudienceHelp women={options.includes('mahrams_women')} />
    </fieldset>
  );
}

export function PersonalDetailsForm({ field, profile, onSaved, onCancel, wizard = false }: {
  field: Field; profile: Profile; onSaved: (profile: Profile) => void; onCancel: () => void; wizard?: boolean;
}) {
  const [calendar, setCalendar] = useState(profile.birth?.calendar ?? 'hijri_umq');
  const [year, setYear] = useState(profile.birth ? toArabicDigits(profile.birth.year) : '');
  const [city, selectCity] = useState<CitySelection | null>(profile.citySelection ?? null);
  const [phone, setPhoneText] = useState(profile.phone ?? '');
  const [nickname, setNickname] = useState(profile.nickname ?? '');
  const [kunya, setKunya] = useState(profile.kunya ?? '');
  const [audience, setAudience] = useState(field === 'city' || field === 'phone' ? profile.audiences[field] : 'verified');
  const [audienceChanged, setAudienceChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = field === 'birth' && !year.trim() ? 'اكتب السنة أولًا'
    : field === 'city' && !city ? 'اختر مدينة أولًا'
    : field === 'phone' && !phone.trim() ? 'اكتب الرقم أولًا' : null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || missing) return;
    setBusy(true); setError(null);
    try {
      const updated = field === 'birth' ? await setBirth(calendar, Number(toAsciiDigits(year.trim())))
        : field === 'city' && city ? await setCity(city.id, audienceChanged ? audience : undefined)
        : field === 'phone' ? await setPhone(phone, audienceChanged ? audience : undefined)
        : await setNameDetails(nickname, kunya);
      onSaved(updated);
    } catch (e) {
      setError(profileErrorText(e instanceof ApiError ? e.code : 'unknown'));
    } finally { setBusy(false); }
  }
  return (
    <form className="flow" onSubmit={submit} onChange={() => setError(null)} noValidate>
      {field === 'birth' && <>
        <fieldset className="choice">
          <legend>التقويم</legend>
          <label className="choice-item"><input type="radio" name="cal" checked={calendar === 'hijri_umq'} onChange={() => setCalendar('hijri_umq')} /><span>هجري</span></label>
          <label className="choice-item"><input type="radio" name="cal" checked={calendar === 'greg'} onChange={() => setCalendar('greg')} /><span>ميلادي</span></label>
        </fieldset>
        <label className="field"><span>السنة</span><input value={year} onChange={e => setYear(e.target.value)} inputMode="numeric" placeholder={calendar === 'hijri_umq' ? '١٤١٠' : '١٩٩٠'} aria-invalid={!!error} /></label>
        <p className="hint">تظهر سنة ميلادك لأقاربك الموثَّقين، ولا يُطلب اليوم والشهر.</p>
      </>}
      {field === 'city' && <CityPicker value={city} legacyCity={profile.city} onSelect={v => { selectCity(v); setError(null); }} />}
      {field === 'phone' && <>
        <label className="field"><span>رقم الجوال</span><input value={phone} onChange={e => setPhoneText(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="05XXXXXXXX" aria-invalid={!!error} aria-describedby="phone-hint" /></label>
        <p id="phone-hint" className="hint">الأرقام السعودية تُحفظ بالصيغة الدولية (+966) تلقائيًا. للأرقام من خارج المملكة اكتب الرقم بادئًا بـ + ورمز الدولة. الرقم وسيلة تواصل، لا وسيلة دخول.</p>
      </>}
      {field === 'names' && <>
        <label className="field"><span>اللقب أو الشهرة</span><input value={nickname} onChange={e => setNickname(e.target.value)} /></label>
        <label className="field"><span>الكنية</span><input value={kunya} onChange={e => setKunya(e.target.value)} /></label>
      </>}
      {(field === 'city' || field === 'phone') && <AudiencePicker value={audience} options={profile.audienceOptions} onChange={choice => { setAudience(choice); setAudienceChanged(true); }} />}
      {error && <p className="alert" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !!missing}>{busy ? 'جارٍ الحفظ…' : missing ?? (wizard ? 'احفظ وتابع' : 'احفظ التعديل')}</button>
      <button type="button" className="btn quiet" onClick={onCancel} disabled={busy}>{wizard ? 'تخطَّ' : 'رجوع'}</button>
    </form>
  );
}

export function PersonalDetails({ profile, onSaved }: { profile: Profile; onSaved: (profile: Profile) => void }) {
  const [field, setField] = useState<Field | null>(null);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (field) heading.current?.focus(); }, [field]);
  if (field) return <div className="flow">
    <h3 ref={heading} tabIndex={-1} className="subtitle">{DETAIL_LABELS[field]}</h3>
    <PersonalDetailsForm key={field} field={field} profile={profile} onCancel={() => setField(null)}
      onSaved={updated => { onSaved(updated); setField(null); setSaved(true); }} />
  </div>;
  const values: Record<Field, string | null> = {
    birth: profile.birth ? `${toArabicDigits(profile.birth.year)} ${profile.birth.calendar === 'greg' ? 'ميلادي' : 'هجري'}` : null,
    city: profile.citySelection?.name ?? profile.city,
    phone: profile.phone,
    names: [profile.nickname, profile.kunya].filter(Boolean).join(' · '),
  };
  return <>
    <ul className="menu-list">{(Object.keys(DETAIL_LABELS) as Field[]).map(k => <li key={k}>
      <button type="button" onClick={() => { setSaved(false); setField(k); }}>
        <span>{DETAIL_LABELS[k]}</span>{values[k] && <> · <bdi>{values[k]}</bdi></>}
      </button>
    </li>)}</ul>
    {saved && <p className="note" role="status">حُفظ تعديل بياناتك.</p>}
  </>;
}

export function PersonalDetailsSheet({ onClose, onSaved, onAddRelative, onChooseMother }: { onClose: () => void; onSaved: () => void; onAddRelative?: () => void; onChooseMother?: () => void }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getProfile().then(p => { if (active) setProfile(p); }, e => { if (active) setError(profileErrorText(e instanceof ApiError ? e.code : 'unknown')); });
    return () => { active = false; };
  }, []);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="عدّل بياناتك" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">عدّل بياناتك</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        {profile ? <PersonalDetails profile={profile} onSaved={p => { setProfile(p); onSaved(); }} />
          : error ? <p className="alert" role="alert">{error}</p> : <p className="muted" role="status">لحظة…</p>}
        {profile && onAddRelative && <section className="flow">
          <h3 className="subtitle">العلاقات العائلية</h3>
          <button type="button" className="btn quiet" onClick={onAddRelative}>أضف صلة قرابة</button>
          {onChooseMother && <button type="button" className="btn quiet" onClick={onChooseMother}>حدّد الأم من زوجات الأب</button>}
        </section>}
      </div>
    </div>
  );
}
