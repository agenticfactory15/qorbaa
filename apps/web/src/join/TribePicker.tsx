import { useEffect, useState } from 'react';
import { sameName } from '@qurba/arabic';
import { getTribes } from './api';

export function TribePicker({ value, onChange, disabled }: { value: string; onChange: (name: string) => void; disabled?: boolean }) {
  const query = value.trim();
  const [results, setResults] = useState<{ query: string; names: string[] | null }>();
  const [selected, setSelected] = useState('');
  useEffect(() => {
    if (!query || query === selected) return;
    let active = true;
    const timer = window.setTimeout(() => void getTribes(query).then(
      names => { if (active) setResults({ query, names }); },
      () => { if (active) setResults({ query, names: null }); },
    ), 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, selected]);
  const current = results?.query === query ? results.names : undefined;
  return <div className="flow">
    <label className="field"><span>اسم القبيلة</span>
      <input value={value} onChange={e => { setSelected(''); onChange(e.target.value); }} maxLength={40} autoComplete="off" placeholder="مثل: بني خالد" disabled={disabled} />
    </label>
    {query && query !== selected && (current === null
      ? <p className="hint" role="status">تعذّر تحميل الاقتراحات. يتحقق قُربى من الاسم عند الحفظ.</p>
      : current === undefined ? <p className="hint" role="status">نبحث عن القبيلة…</p>
      : <>
        {current.length > 0 && <ul className="fam-pick">{current.map(name => <li key={name}>
          <button type="button" className="fam-opt" disabled={disabled} onClick={() => { setSelected(name); onChange(name); }}>{name}</button>
        </li>)}</ul>}
        {!current.some(name => sameName(name, query)) && <p className="hint">إذا كانت القبيلة غير موجودة، تُنشأ عند حفظ العائلة.</p>}
      </>)}
  </div>;
}
