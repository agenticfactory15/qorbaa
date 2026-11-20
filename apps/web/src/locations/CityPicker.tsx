import { useEffect, useState } from 'react';
import { getCountries, getCities, type CitySelection } from '../profile/api';

export function CityPicker({ value, legacyCity, onSelect, onClear }: {
  value: CitySelection | null;
  legacyCity?: string | null;
  onSelect: (city: CitySelection) => void;
  onClear?: () => void;
}) {
  const [country, setCountry] = useState(value?.country ?? 'SA');
  const [query, setQuery] = useState('');
  const [countries, setCountries] = useState<{ code: string; name: string }[] | null>(null);
  const [cities, setCities] = useState<CitySelection[] | null>(null);
  const [countriesError, setCountriesError] = useState(false);
  const [citiesError, setCitiesError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setCountriesError(false);
    getCountries().then(list => { if (active) setCountries(list); }, () => { if (active) setCountriesError(true); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    let active = true;
    setCities(null);
    setCitiesError(false);
    const timer = setTimeout(() => {
      getCities(country, query).then(list => { if (active) setCities(list); }, () => { if (active) setCitiesError(true); });
    }, query ? 180 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [country, query, retry]);

  const countryLabel = (code: string) => countries?.find(c => c.code === code)?.name ?? (code === 'SA' ? 'السعودية' : code);
  const options = countries ?? [{ code: 'SA', name: 'السعودية' }, ...(country === 'SA' ? [] : [{ code: country, name: countryLabel(country) }])];

  return (
    <div className="flow">
      <label className="field">
        <span>الدولة</span>
        <select className="select" value={country} onChange={e => { setCountry(e.target.value); setQuery(''); }}>
          {options.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>ابحث عن مدينة</span>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} maxLength={100} autoComplete="off" placeholder="اسم المدينة والمنطقة عند الحاجة"
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
      </label>
      {(countriesError || citiesError) && <div className="flow">
        <p className="alert" role="alert">تعذّر تحميل قائمة {countriesError ? 'الدول' : 'المدن'}.</p>
        <button type="button" className="btn quiet small" onClick={() => setRetry(n => n + 1)}>أعد المحاولة</button>
      </div>}
      <div aria-live="polite" aria-busy={!cities && !citiesError}>
        {cities?.length === 0 && <p className="hint">لم نجد مدينة مطابقة في {countryLabel(country)}.</p>}
        {!!cities?.length && (
          <ul className="kids" aria-label="المدن المتاحة">
            {cities.map(city => (
              <li key={city.id}>
                <button type="button" aria-pressed={city.id === value?.id} onClick={() => onSelect(city)}>
                  <span className="nm">{city.name}{city.region && <small>{city.region}</small>}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(value || legacyCity) && <div className="invite-row">
        <span className="nm" role="status">{value ? `المدينة المختارة ${value.name}، ${countryLabel(value.country)}` : `المدينة المسجلة سابقًا ${legacyCity}`}</span>
        {onClear && <button type="button" className="btn quiet small" onClick={onClear}>إزالة المدينة</button>}
      </div>}
    </div>
  );
}
