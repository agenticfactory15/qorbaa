import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../frame/Icon';
import { ApiError } from '../auth/api';
import { addRelative, getFacts, prepareInvite, relativesErrorText, setFacts, waLink, type Facts, type PreparedInvite, type RelationKind, type YearV } from './api';

// «ادعُه» and «أضف قريبًا» from any person in the tree (FR-094, FR-013). WhatsApp is a wa.me link only; the shared text is
// exactly what the member sees and edits (UX-SPEC §4). The personal link must stay in the text.

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

export function InviteSheet({ invite, onClose }: { invite: PreparedInvite; onClose: () => void }) {
  const [text, setText] = useState(invite.text);
  const [copied, setCopied] = useState<string | null>(null);
  const hasLink = text.includes(invite.link);
  async function copy() {
    try { await navigator.clipboard.writeText(invite.link); setCopied('✓ نُسخ الرابط'); } catch { setCopied('تعذّر النسخ. انسخ الرابط من النص.'); }
  }
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`رسالة إلى ${invite.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">رسالة إلى {invite.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        <label className="field"><span>نص الرسالة (يمكنك تعديله)</span><textarea className="textarea" value={text} onChange={e => setText(e.target.value)} rows={6} aria-invalid={!hasLink} aria-describedby="inv-hint" /></label>
        <p id="inv-hint" className={hasLink ? 'hint' : 'alert'} role={hasLink ? undefined : 'alert'}>{hasLink ? 'الرابط خاص به، لمرة واحدة، صالح ١٤ يومًا.' : 'أبقِ الرابط الخاص في النص حتى يصل إليه.'}</p>
        {hasLink
          ? <a className="btn primary" href={waLink(text)} target="_blank" rel="noopener">أرسل عبر واتساب</a>
          : <button type="button" className="btn primary" aria-disabled="true" disabled>أعد الرابط إلى النص أولًا</button>}
        <button type="button" className="btn quiet" onClick={() => void copy()}>انسخ الرابط</button>
        {copied && <p className="note" role="status">{copied}</p>}
      </div>
    </div>
  );
}

export function InviteButton({ personId, label }: { personId: string; label: string }) {
  const [invite, setInvite] = useState<PreparedInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="btn quiet small" disabled={busy} onClick={async () => {
        setBusy(true); setError(null);
        try { setInvite(await prepareInvite(personId)); } catch (e) { setError(relativesErrorText(codeOf(e))); } finally { setBusy(false); }
      }}>{busy ? 'لحظة…' : label}</button>
      {error && <p className="alert" role="alert">{error}</p>}
      {invite && <InviteSheet invite={invite} onClose={() => setInvite(null)} />}
    </>
  );
}

/** Only what can be added: no second father or mother, and siblings only through a recorded parent. */
const OPTIONS = (gender: 'm' | 'f', has: { father: boolean; mother: boolean }): [RelationKind, string][] => [
  ...(has.father ? [] : [['father', 'أب']] as [RelationKind, string][]), ...(has.mother ? [] : [['mother', 'أم']] as [RelationKind, string][]),
  ...(has.father || has.mother ? [['brother', 'أخ'], ['sister', 'أخت']] as [RelationKind, string][] : []), ['son', 'ابن'], ['daughter', 'بنت'],
  gender === 'm' ? ['wife', 'زوجة'] : ['husband', 'زوج'], ['milk_mother', 'أم من الرضاع'],
];

export function AddRelativeSheet({ node, onClose, onAdded }: { node: { id: string; name: string; gender: 'm' | 'f'; hasFather?: boolean; hasMother?: boolean }; onClose: () => void; onAdded: () => void }) {
  const [relation, setRelation] = useState<RelationKind | null>(null);
  const [given, setGiven] = useState('');
  const [family, setFamily] = useState('');
  const [alive, setAlive] = useState<boolean | null>(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ personId: string; name: string; alive: boolean | null } | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!relation || !given.trim() || busy) return;
    setBusy(true); setError(null);
    try { setAdded(await addRelative(node.id, relation, { given, family: family || undefined }, alive)); onAdded(); } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  const of = node.gender === 'f' ? 'لـ' : 'لـ';
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`أضف قريبًا ${of}${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">أضف قريبًا {of}{node.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res">
        {added ? (
          <div className="flow">
            <p className="note" role="status">أُضيف {added.name} إلى الشجرة.</p>
            {added.alive !== false && <InviteButton personId={added.personId} label={`ادعُ ${added.name} الآن`} />}
            {added.alive === false && <p className="hint">رحمه الله. لا تُرسل دعوة لمن توفي.</p>}
            <button type="button" className="btn quiet" onClick={() => { setAdded(null); setGiven(''); setRelation(null); }}>أضف قريبًا آخر</button>
          </div>
        ) : (
          <form className="flow" onSubmit={submit} noValidate>
            <fieldset className="choice chips">
              <legend>صلته بـ{node.name}</legend>
              {OPTIONS(node.gender, { father: !!node.hasFather, mother: !!node.hasMother }).map(([k, l]) => (
                <label key={k} className="chip-item"><input type="radio" name="rel" checked={relation === k} onChange={() => setRelation(k)} /><span>{l}</span></label>
              ))}
            </fieldset>
            {!node.hasFather && !node.hasMother && <p className="hint">لإضافة إخوة {node.name} أضف أباه أو أمه أولًا.</p>}
            {relation && ['mother', 'sister', 'daughter', 'wife', 'milk_mother'].includes(relation) && (
              <p className="note">اطمئن: النساء في قُربى لا يراهن إلا محارمهن ونساء العائلة. لا يظهر اسمها لغيرهم، حتى تنضم وتختار بنفسها.</p>
            )}
            {relation === 'milk_mother' && <p className="hint">قرابة الرضاع تُحسب بعد تأكيدها هي، وحتى ذلك لا تمنح أحدًا اطّلاعًا على شيء.</p>}
            <label className="field"><span>الاسم الأول</span><input value={given} onChange={e => { setGiven(e.target.value); setError(null); }} autoComplete="off" /></label>
            <label className="field"><span>العائلة (اختياري)</span><input value={family} onChange={e => setFamily(e.target.value)} autoComplete="off" /></label>
            <fieldset className="choice">
              <legend>الحالة</legend>
              {([[true, 'على قيد الحياة'], [false, 'متوفى، رحمه الله'], [null, 'لا أعرف']] as const).map(([v, l]) => (
                <label key={String(v)} className="choice-item"><input type="radio" name="alive" checked={alive === v} onChange={() => setAlive(v)} /><span>{l}</span></label>
              ))}
            </fieldset>
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" className="btn primary" disabled={busy || !relation || !given.trim()}>
              {busy ? 'جارٍ الإضافة…' : !relation ? 'اختر صلته أولًا' : !given.trim() ? 'اكتب الاسم أولًا' : 'أضف'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/** D-104: «عدّل البيانات»: alive or deceased, birth and death years; only what this viewer may change. */
export function FactsSheet({ node, onClose, onSaved }: { node: { id: string; name: string; gender: 'm' | 'f' }; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Facts | null>(null);
  const [life, setLife] = useState<Facts['life']>('unknown');
  const [bCal, setBCal] = useState<YearV['calendar']>('hijri_umq');
  const [bYear, setBYear] = useState('');
  const [dCal, setDCal] = useState<YearV['calendar']>('hijri_umq');
  const [dYear, setDYear] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    getFacts(node.id).then(v => {
      setF(v); setLife(v.life);
      if (v.birth) { setBCal(v.birth.calendar); setBYear(String(v.birth.year)); }
      if (v.death) { setDCal(v.death.calendar); setDYear(String(v.death.year)); }
    }, e => setError(relativesErrorText(codeOf(e))));
  }, [node.id]);
  const year = (cal: YearV['calendar'], y: string): YearV | null => (y.trim() ? { calendar: cal, year: Number(toLatin(y.trim())) } : null);
  const she = node.gender === 'f';
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null);
    try {
      await setFacts(node.id, { life, ...(f?.can === 'all' ? { birth: year(bCal, bYear) } : {}), death: life === 'deceased' ? year(dCal, dYear) : null });
      setSaved(true); onSaved();
    } catch (err) { setError(relativesErrorText(codeOf(err))); }
  }
  const calPick = (v: YearV['calendar'], set: (c: YearV['calendar']) => void, name: string) => (
    <span className="chips-row">{(['hijri_umq', 'greg'] as const).map(c => <label key={c} className="chip-item"><input type="radio" name={name} checked={v === c} onChange={() => set(c)} />{c === 'greg' ? 'ميلادي' : 'هجري'}</label>)}</span>
  );
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`بيانات ${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">بيانات {node.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res">
        {!f && !error && <p className="muted" role="status">لحظة…</p>}
        {f?.can === 'own' && <p className="lead">بياناتك تعدّلها من <a href="/profile/complete">«أكمل بياناتك»</a>.</p>}
        {f?.can === 'none' && <p className="lead">{she ? 'انضمت' : 'انضم'} {node.name} إلى قُربى، {she ? 'فهي' : 'فهو'} من {she ? 'تعدّل بياناتها' : 'يعدّل بياناته'}.</p>}
        {saved ? (
          <div className="flow"><p className="note" role="status">حُفظت بيانات {node.name}. شكرًا لك.</p><button type="button" className="btn primary" onClick={onClose}>تم</button></div>
        ) : f && (f.can === 'all' || f.can === 'death') && (
          <form className="flow" onSubmit={submit} noValidate>
            {f.can === 'death' && <p className="hint">{she ? 'انضمت' : 'انضم'} {node.name} إلى قُربى، فلك أن تسجّل {she ? 'وفاتها' : 'وفاته'} فقط، بصفتك من أقاربه المقرّبين.</p>}
            <fieldset className="choice">
              <legend>الحالة</legend>
              {(f.can === 'all' ? [['alive', 'على قيد الحياة'], ['deceased', she ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله'], ['unknown', 'لا أعرف']] as const : [['deceased', she ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله']] as const).map(([k, l]) => (
                <label key={k} className="choice-item"><input type="radio" name="life" checked={life === k} onChange={() => setLife(k)} /><span>{l}</span></label>
              ))}
            </fieldset>
            {f.can === 'all' && (
              <div className="flow">
                <label className="field"><span>سنة الميلاد (اختياري)</span><input inputMode="numeric" value={bYear} onChange={e => setBYear(e.target.value)} /></label>
                {calPick(bCal, setBCal, 'bcal')}
              </div>
            )}
            {life === 'deceased' && (
              <div className="flow">
                <label className="field"><span>سنة الوفاة (اختياري)</span><input inputMode="numeric" value={dYear} onChange={e => setDYear(e.target.value)} /></label>
                {calPick(dCal, setDCal, 'dcal')}
              </div>
            )}
            <p className="hint">يُحفظ كل تعديل باسمك مع ما كان قبله، ويمكن مراجعته.</p>
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" className="btn primary">احفظ</button>
          </form>
        )}
        {error && !f && <p className="alert" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** «١٤٤٠» → «1440». */
const toLatin = (s: string) => s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
