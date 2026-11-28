import { useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { relativeFamilies, relativesErrorText, type RelativeFamily } from './api';

export function RelativeFamilyMatch({ nodeId, family, initialAncestors, label, edit = false, allowFamilyOnly = edit, matchDisabled = false, resolve, onLinked }: {
  nodeId: string; family: string | null; initialAncestors: string[]; label?: string; edit?: boolean; allowFamilyOnly?: boolean; matchDisabled?: boolean;
  resolve: (familyName: string, familyId: string, ancestors: string[], link: boolean, familyOnly?: boolean) => Promise<{ matched: boolean }>; onLinked: (matched: boolean) => void;
}) {
  const [familyName, setFamilyName] = useState(family ?? '');
  const [families, setFamilies] = useState<RelativeFamily[] | null>(null);
  const [familyId, setFamilyId] = useState('');
  const [ancestors, setAncestors] = useState(initialAncestors.length ? initialAncestors : ['']);
  const [matched, setMatched] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function search(event: FormEvent | null, familyOnly = false) {
    event?.preventDefault();
    setBusy(true); setNotice('');
    try {
      if (!families?.length) {
        const values = await relativeFamilies(nodeId, familyName);
        setFamilies(values);
        setFamilyId(values.length === 1 ? values[0]!.id : '');
        if (!values.length) setNotice('لم نجد العائلة بعد.');
      } else {
        const result = await resolve(familyName, familyId, ancestors, matched || familyOnly, familyOnly);
        if (matched || familyOnly) onLinked(result.matched);
        else setMatched(true);
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'unknown';
      if (error instanceof ApiError && code === 'relative_ask_name' && typeof error.detail.ask === 'number') {
        const count = error.detail.ask - 1;
        setAncestors(values => values.length >= count ? values : [...values, ...Array<string>(count - values.length).fill('')]);
        setNotice('أكمل اسمًا آخر للتمييز بين السجلات.');
      } else setNotice(code === 'relative_match_missing' || code === 'relative_ask_name'
        ? (allowFamilyOnly ? 'لم نجد سجلًا واحدًا مطابقًا. يمكنك ربطه بالعائلة مباشرة.' : 'لم نجد سجلًا واحدًا مطابقًا. يبقى القريب في شجرتك.') : relativesErrorText(code));
    } finally { setBusy(false); }
  }
  const selectedFamily = families?.find(f => f.id === familyId);
  return <form className="card flow" onSubmit={search}>
    {label && <p>{label} · {family}</p>}
    {edit && <label className="field"><span>اسم عائلته</span>
      <input value={familyName} maxLength={40} disabled={busy} onChange={e => { setFamilyName(e.target.value); setFamilies(null); setFamilyId(''); setMatched(false); setNotice(''); }} />
    </label>}
    {!!families?.length && <>
      <label className="field"><span>العائلة</span><select value={familyId} disabled={busy} onChange={e => { setFamilyId(e.target.value); setMatched(false); }}>
        <option value="">اختر العائلة</option>{families.map(f => <option key={f.id} value={f.id}>{f.name}{f.tribe ? ` · ${f.tribe}` : ''}</option>)}
      </select></label>
      {selectedFamily?.about && <p className="hint">{selectedFamily.about}</p>}
      {allowFamilyOnly && <p className="hint">ربط العائلة يحفظ اسمها. لعرض الأقارب المقرّبين، طابق سجل القريب الموجود في شجرتها.</p>}
      {ancestors.map((value, index) => <label className="field" key={index}>
        <span>{index === 0 ? 'اسم الأب' : index === 1 ? 'اسم الجد' : `الاسم ${toArabicDigits(index + 2)}`}</span>
        <input value={value} maxLength={40} disabled={busy || matchDisabled} onChange={e => { setAncestors(old => old.map((v, i) => i === index ? e.target.value : v)); setMatched(false); }} />
      </label>)}
    </>}
    {allowFamilyOnly && selectedFamily && <button type="button" className="btn quiet" disabled={busy} onClick={() => void search(null, true)}>اربط بالعائلة</button>}
    {matchDisabled && families?.length ? <p className="hint">احفظ الاسم الأول قبل مطابقة السجل.</p> : null}
    {notice && <p className="hint" role="status">{notice}</p>}
    <button type="submit" className="btn quiet" disabled={busy || !familyName.trim() || (!!families?.length && (!familyId || matchDisabled || !ancestors[0]?.trim()))}>
      {matched ? 'اربط بالسجل الموجود' : families?.length ? 'ابحث عن السجل' : 'ابحث عن عائلته'}
    </button>
  </form>;
}
