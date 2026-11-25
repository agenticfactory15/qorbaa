import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { getCountries, getCities, type CitySelection } from '../profile/api';
import { Icon } from '../frame/Icon';

// Owner's note: choosing a city meant scrolling a long list. Now the user types (from one letter) and picks from at most
// eight matches under the field. The country select and the API calls are unchanged.
const MAX_SUGGESTIONS = 8;

export function CityPicker({ value, legacyCity, onSelect, onClear }: {
  value: CitySelection | null;
  legacyCity?: string | null;
  onSelect: (city: CitySelection) => void;
  onClear?: () => void;
}) {
  const [country, setCountry] = useState(value?.country ?? 'SA');
  // null: the field shows the selected city; a string: what the user is typing (the search).
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [countries, setCountries] = useState<{ code: string; name: string }[] | null>(null);
  const [cities, setCities] = useState<CitySelection[] | null>(null);
  const [countriesError, setCountriesError] = useState(false);
  const [citiesError, setCitiesError] = useState(false);
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const query = text ?? '';
  const searching = query.trim() !== '';

  // A new selection (or a cleared one) replaces what was typed.
  useEffect(() => { setText(null); }, [value?.id]);

  useEffect(() => {
    let active = true;
    setCountriesError(false);
    getCountries().then(list => { if (active) setCountries(list); }, () => { if (active) setCountriesError(true); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    if (!open || !searching) { setCities(null); return; }
    let active = true;
    setCities(null);
    setCitiesError(false);
    const timer = setTimeout(() => {
      getCities(country, query.trim()).then(list => { if (active) setCities(list.slice(0, MAX_SUGGESTIONS)); }, () => { if (active) setCitiesError(true); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [open, country, searching, query, retry]);

  const countryLabel = (code: string) => countries?.find(c => c.code === code)?.name ?? (code === 'SA' ? 'السعودية' : code);
  const options = countries ?? [{ code: 'SA', name: 'السعودية' }, ...(country === 'SA' ? [] : [{ code: country, name: countryLabel(country) }])];
  const listShown = open && searching && !citiesError && !!cities?.length;
  const optionId = (i: number) => `${listId}-o${i}`;

  const pick = (city: CitySelection) => {
    setText(city.name);
    setOpen(false);
    setActive(-1);
    onSelect(city);
  };
  const clear = () => {
    setText('');
    setOpen(false);
    setActive(-1);
    if (value) onClear?.();
    input.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { if (open) { e.preventDefault(); setOpen(false); setActive(-1); } return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open && searching) setOpen(true); else if (cities?.length) setActive(i => (i + 1) % cities.length); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (cities?.length) setActive(i => (i <= 0 ? cities.length - 1 : i - 1)); return; }
    if (e.key === 'Enter') {
      // Never submit a surrounding form from this field; pick the highlighted match, or the first one.
      e.preventDefault();
      if (listShown && cities) pick(cities[active >= 0 ? active : 0]!);
    }
  };
  const canClear = (!!value && !!onClear) || query !== '';

  return (
    <div className="flow">
      <label className="field">
        <span>الدولة</span>
        <select className="select" value={country} onChange={e => { setCountry(e.target.value); setText(null); setOpen(false); setActive(-1); }}>
          {options.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
        </select>
      </label>
      <div className="city-search">
        <label className="field">
          <span>ابحث عن مدينة</span>
          <input ref={input} type="text" role="combobox" aria-autocomplete="list" aria-expanded={listShown} aria-controls={listShown ? listId : undefined}
            aria-activedescendant={listShown && active >= 0 ? optionId(active) : undefined}
            value={text ?? value?.name ?? ''} maxLength={100} autoComplete="off" placeholder="اكتب اسم المدينة"
            onChange={e => { setText(e.target.value); setOpen(e.target.value.trim() !== ''); setActive(-1); }}
            onFocus={() => { if (searching) setOpen(true); }}
            onBlur={() => { setOpen(false); setActive(-1); }}
            onKeyDown={onKeyDown} />
        </label>
        {canClear && <button type="button" className="icon-btn" aria-label="إزالة المدينة" onClick={clear}><Icon name="close" /></button>}
      </div>
      {listShown && cities && (
        <ul id={listId} role="listbox" aria-label="المدن المطابقة" className="city-suggest" onMouseDown={e => e.preventDefault()}>
          {cities.map((city, i) => (
            <li key={city.id} id={optionId(i)} role="option" aria-selected={i === active} className={i === active ? 'on' : undefined} onClick={() => pick(city)}>
              <span className="nm">{city.name}{city.region && <small>{city.region}</small>}</span>
            </li>
          ))}
        </ul>
      )}
      {open && searching && cities?.length === 0 && <p className="hint" role="status">لم نجد مدينة مطابقة في {countryLabel(country)}.</p>}
      {(countriesError || citiesError) && <div className="flow">
        <p className="alert" role="alert">تعذّر تحميل قائمة {countriesError ? 'الدول' : 'المدن'}.</p>
        <button type="button" className="btn quiet small" onClick={() => setRetry(n => n + 1)}>أعد المحاولة</button>
      </div>}
      {(value || legacyCity) && <div className="invite-row">
        <span className="nm" role="status">{value ? `المدينة المختارة ${value.name}، ${countryLabel(value.country)}` : `المدينة المسجلة سابقًا ${legacyCity}`}</span>
      </div>}
    </div>
  );
}
