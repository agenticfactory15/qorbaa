// U06: adding relatives (from #164/#165). Nine relations; entry from an empty slot or the general menu. Only the first
// name when the lineage is known (the family and the father are shown, not asked). Shared or other parent with no
// default; «شخص آخر» is separate from «لا أعرف». Review before any write, then confirm. Match and governance results
// are shown as they are; the invite offer follows only a real save for a living relative. Bulk add for children and
// siblings with per-row results and an idempotent retry.
import { useState } from 'react';
import { Back, Ring, ar } from './ui';
import { banner } from './device';
import { completion, get, go, note, RELS, set, useStore, type Added, type Level, type Rel, type State } from './store';

const KEY: Partial<Record<Rel, string>> = { 'أب': 'father', 'أم': 'mother', 'أخ': 'brothers', 'أخت': 'sisters', 'ابن': 'children', 'بنت': 'children', 'زوج': 'spouse', 'زوجة': 'spouse' };
const SINGLE = ['father', 'mother', 'spouse'];
const female = (r: Rel) => ['أم', 'أخت', 'بنت', 'زوجة', 'أم من الرضاع'].includes(r);
const sibling = (r: Rel) => r === 'أخ' || r === 'أخت';
const child = (r: Rel) => r === 'ابن' || r === 'بنت';
const RESULT: Record<Added['result'], string> = {
  saved: 'تمت الإضافة', linked: 'رُبطت الصلة بالسجل الموجود', pending: 'أُرسلت للمراجعة', deferred: 'يحتاج استكمال المطابقة',
  existing: 'مسجّل من قبل، لم يُضف شيء', rejected: 'لم تُقبل الإضافة',
};

interface Form { rel: Rel; name: string; parent: '' | 'both' | 'father' | 'mother' | 'other' | 'unknown'; other: string; otherFamily: string; alive: boolean; pick: string }
let form: Form = { rel: 'أخت', name: '', parent: '', other: '', otherFamily: '', alive: true, pick: '' };
let lastResult: { added: Added; before: number | null; after: number | null } | null = null;
export const addRelative = (rel: Rel) => { form = { rel, name: '', parent: '', other: '', otherFamily: '', alive: true, pick: '' }; go('rel-form'); };

function apply(s: State, rel: Rel): Partial<State> {
  const k = KEY[rel];
  if (!k) return {};
  const cur = s.levels[k];
  const next: Level = SINGLE.includes(k) ? 1 : cur === 1 ? 1 : 0.5;
  return { levels: { ...s.levels, [k]: next } };
}

export function Relatives() {
  const s = useStore();
  const pend = s.added.filter(a => a.result === 'pending' || a.result === 'deferred').length;
  const slots: [Rel, string][] = [];
  if (s.levels.mother === 0) slots.push(['أم', 'أضف أمك']);
  if (s.levels.sisters === 0) slots.push(['أخت', 'أضف أختًا']);
  if (s.levels.children !== 1 && s.levels.children !== 'na') slots.push(['ابن', 'أضف ابنًا أو بنتًا']);
  const sug = s.dismissed.includes('khaled-kids') ? null : 'هل لعمك خالد أبناء غير مسجلين في الشجرة؟';
  return (
    <section className="r1 flow">
      <div className="rel-head"><Ring value={completion(s)} /><div><h1 className="title">أقاربك</h1><button type="button" className="btn quiet small" onClick={() => go('completion')}>اكتمال بياناتك</button></div></div>
      {slots.length > 0 && <ul className="rel-slots">{slots.map(([r, t]) => <li key={t}><button type="button" className="rel-slot" onClick={() => addRelative(r)}><span aria-hidden="true">＋</span>{t}</button></li>)}</ul>}
      <button type="button" className="btn primary" onClick={() => go('rel-menu')}>أضف قريبًا</button>
      <button type="button" className="btn quiet" onClick={() => go('bulk')}>أضف عدة أبناء أو إخوة معًا</button>
      <button type="button" className="btn quiet small" onClick={() => go('requests')}>عرض طلباتي{pend ? ` (${ar(pend)})` : ''}</button>
      {sug && <div className="card flow"><b>اقتراح</b><p className="hint">{sug}</p>
        <div className="row-actions"><button type="button" className="btn quiet small" onClick={() => go('invite-list')}>ادعُه ليضيفهم</button>
          <button type="button" className="btn quiet small" onClick={() => set(x => ({ dismissed: [...x.dismissed, 'khaled-kids'] }))}>إخفاء الاقتراح</button></div>
        <small className="hint">اقتراحات من بيانات الشجرة نفسها، دون أدوات ذكاء اصطناعي مدفوعة.</small></div>}
      {s.added.length > 0 && <><h2 className="subtitle">أضفتهم مؤخرًا</h2><ul className="con-list">{s.added.map((a, i) => <li key={i}>{a.name} ({a.rel}) · {RESULT[a.result]}</li>)}</ul></>}
      <Back />
    </section>
  );
}

export function RelMenu() {
  return (
    <section className="r1 flow">
      <h1 className="title">أضف قريبًا</h1>
      <p className="hint">من صلته بك؟</p>
      <div className="rel-grid">{RELS.map(r => <button key={r} type="button" className="rel-opt" onClick={() => addRelative(r)}>{r}</button>)}</div>
      <Back />
    </section>
  );
}

export function RelForm() {
  const s = useStore();
  const [f, setF] = useState<Form>(form);
  const up = (p: Partial<Form>) => { const n = { ...f, ...p }; form = n; setF(n); };
  const r = f.rel;
  if (r === 'أب' && s.levels.father === 1) return (
    <section className="r1 flow"><h1 className="title">أبوك مسجّل</h1><p className="lead">عبدالرحمن بن سليمان {s.family} مسجّل في شجرتك، فلا حاجة لإضافته.</p><Back /></section>
  );
  const knownLineage = child(r) || (sibling(r) && (f.parent === 'both' || f.parent === 'father'));
  const needParent = sibling(r) || child(r) || r === 'أم';
  const parentOptions: [Form['parent'], string][] = sibling(r) ? [['both', 'من أبي وأمي'], ['father', 'من أبي فقط'], ['mother', 'من أمي فقط']]
    : child(r) ? [['both', 'من زوجتك نورة بنت محمد'], ['other', 'شخص آخر'], ['unknown', 'لا أعرف']]
    : [['both', 'لطيفة بنت سعد (من زوجات أبيك المسجلات)'], ['other', 'شخص آخر']];
  const needsFamily = r === 'زوج' || r === 'زوجة' || r === 'أم من الرضاع' || (sibling(r) && f.parent === 'mother') || (r === 'أم' && f.parent === 'other');
  const ok = (r === 'أم' && f.parent === 'both') || (f.name.trim() && (!needParent || f.parent) && (!needsFamily || f.otherFamily.trim()) && (!(child(r) && f.parent === 'other') || f.other.trim()));
  return (
    <section className="r1 flow">
      <h1 className="title">أضف {r === 'أم من الرضاع' ? 'أمك من الرضاع' : r}</h1>
      {needParent && <fieldset className="choice"><legend>{sibling(r) ? `${r === 'أخ' ? 'أخوك' : 'أختك'} من؟` : child(r) ? `${r === 'ابن' ? 'أمه' : 'أمها'}` : 'أمك'}</legend>
        {parentOptions.map(([v, l]) => <label key={v} className="choice-item"><input type="radio" name="parent" checked={f.parent === v} onChange={() => up({ parent: v })} />{l}</label>)}</fieldset>}
      {child(r) && f.parent === 'other' && <label className="field"><span>اسم الأم</span><input value={f.other} onChange={e => up({ other: e.target.value })} /></label>}
      {r === 'أم من الرضاع' && <fieldset className="choice"><legend>هل لها سجل في قُربى؟</legend>
        <label className="choice-item"><input type="radio" checked={f.pick === 'existing'} onChange={() => up({ pick: 'existing', name: 'هيا بنت ناصر', otherFamily: 'الراشد' })} />هيا بنت ناصر الراشد (سجل موجود)</label>
        <label className="choice-item"><input type="radio" checked={f.pick === 'new'} onChange={() => up({ pick: 'new', name: '', otherFamily: '' })} />أضفها سجلًا جديدًا</label></fieldset>}
      {!(r === 'أم' && f.parent === 'both') && <label className="field"><span>{knownLineage ? 'الاسم الأول' : 'الاسم'}</span><input value={f.name} onChange={e => up({ name: e.target.value })} /></label>}
      {knownLineage && <p className="hint">من عائلة {s.family} · {child(r) ? 'أبوه: أنت (عبدالرحمن)' : 'أبوه: عبدالرحمن بن سليمان'}</p>}
      {needsFamily && <label className="field"><span>اسم العائلة</span><input value={f.otherFamily} onChange={e => up({ otherFamily: e.target.value })} /></label>}
      {r !== 'أب' && <fieldset className="choice"><legend>الحالة</legend>
        <label className="choice-item"><input type="radio" checked={f.alive} onChange={() => up({ alive: true })} />على قيد الحياة</label>
        <label className="choice-item"><input type="radio" checked={!f.alive} onChange={() => up({ alive: false })} />متوفى، رحمه الله</label></fieldset>}
      <button type="button" className="btn primary" disabled={!ok} onClick={() => go('rel-review')}>متابعة الإضافة</button>
      <Back />
    </section>
  );
}

export function RelReview() {
  const s = useStore();
  const f = form;
  const [pick, setPick] = useState<string>('');
  const name = f.rel === 'أم' && f.parent === 'both' ? 'لطيفة بنت سعد' : f.name;
  const full = `${name}${f.otherFamily ? ' ' + f.otherFamily : child(f.rel) || (sibling(f.rel) && f.parent !== 'mother') ? ` بن${female(f.rel) ? 'ت' : ''} عبدالرحمن ${s.family}` : ''}`;
  const parentText = sibling(f.rel) ? ({ both: 'من أبيك وأمك', father: 'من أبيك فقط', mother: 'من أمك فقط' } as Record<string, string>)[f.parent] : '';
  const m = s.relMatch;
  const confirm = (defer = false) => {
    const before = completion(get());
    const result: Added['result'] = m === 'duplicate' ? 'existing' : defer ? 'deferred' : s.relGov === 'pending' ? 'pending' : s.relGov === 'rejected' ? 'rejected' : m === 'found' || (m === 'ambiguous' && pick) ? 'linked' : 'saved';
    const added: Added = { name, rel: f.rel, result, alive: f.alive };
    set(x => ({ added: [added, ...x.added], ...(result === 'saved' || result === 'linked' ? apply(x, f.rel) : {}) }));
    note(`إضافة قريب (${f.rel}): ${RESULT[result]}`);
    lastResult = { added, before, after: completion(get()) };
    go('rel-done');
  };
  return (
    <section className="r1 flow">
      <h1 className="title">راجع الصلة قبل الحفظ</h1>
      <div className="con-card"><b>{full}</b><p>{f.rel === 'أم من الرضاع' ? 'أمك من الرضاع' : `${f.rel === 'أم' ? 'أمك' : f.rel} ${parentText ?? ''}`}{f.alive ? '' : ' · متوفى رحمه الله'}</p></div>
      {m === 'new' && <p className="hint">لا يوجد سجل مطابق، فيُضاف سجل جديد.</p>}
      {m === 'noRecord' && <p className="hint">لا يوجد لها سجل بعد، فيُنشأ سجل جديد مرتبط بك.</p>}
      {m === 'noFamily' && <p className="note">عائلة «{f.otherFamily || '—'}» غير موجودة في قُربى. يُحفظ الاسم مرتبطًا بك، ولا تُنشأ عائلة جديدة.</p>}
      {m === 'found' && <p className="note">وجدنا سجلًا مطابقًا (مواليد ١٤١٠). تُربط الصلة به، ولا يُنشأ سجل مكرر.</p>}
      {m === 'duplicate' && <p className="note">مسجّل من قبل في شجرتك بالصلة نفسها، فلن يُضاف شيء.</p>}
      {m === 'ambiguous' && <fieldset className="choice"><legend>وجدنا أكثر من سجل مشابه. أيهما؟</legend>
        {['مواليد ١٤٠٨ · من أبيك وأمك', 'مواليد ١٤١٥ · من أبيك فقط'].map(o => <label key={o} className="choice-item"><input type="radio" checked={pick === o} onChange={() => setPick(o)} />{name} · {o}</label>)}</fieldset>}
      <div className="r1-next">
        {m === 'duplicate' ? <button type="button" className="btn primary" onClick={() => confirm()}>حسنًا</button>
          : <button type="button" className="btn primary" disabled={m === 'ambiguous' && !pick} onClick={() => confirm()}>أكّد الإضافة</button>}
        {m === 'ambiguous' && <button type="button" className="btn quiet" onClick={() => confirm(true)}>لا أعرف، أجّل المطابقة</button>}
        <button type="button" className="btn quiet small" onClick={() => go('rel-form')}>عدّل البيانات</button>
      </div>
      <p className="hint">لم يُحفظ شيء بعد. الحفظ بعد «أكّد الإضافة» فقط.</p>
    </section>
  );
}

export function RelDone() {
  const s = useStore();
  const r = lastResult;
  if (!r) return <section className="r1 flow"><p className="hint">لا إضافة بعد.</p><button type="button" className="btn primary" onClick={() => go('relatives')}>أقاربك</button></section>;
  const ok = r.added.result === 'saved' || r.added.result === 'linked';
  const delta = r.before != null && r.after != null ? r.after - r.before : 0;
  const invited = s.shared.includes('rel:' + r.added.name);
  return (
    <section className="r1 flow m-center">
      <h1 className="title">{RESULT[r.added.result]}</h1>
      <p className="lead">{r.added.name} ({r.added.rel})</p>
      {r.added.result === 'pending' && <p className="hint">يراجعها مشرفو العائلة، وتجدها في طلباتك حتى يُبت فيها.</p>}
      {r.added.result === 'deferred' && <p className="hint">حُفظت الإضافة دون ربط حتى تختار السجل الصحيح.</p>}
      {r.added.result === 'rejected' && <p className="hint">لم يقبلها مشرف العائلة. تستطيع مراسلته من طلباتك.</p>}
      {delta > 0 && <p className="m-proof">+{ar(delta)}٪ في اكتمال بياناتك</p>}
      {ok && r.added.alive && <div className="card flow"><b>والآن، قرّبه إليك</b><p className="hint">ادعه ليصبح له حسابه الخاص ويشارككم أخباره.</p>
        {invited ? <p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت.</p>
          : <button type="button" className="btn primary small" onClick={() => { set(x => ({ shared: [...x.shared, 'rel:' + r.added.name] })); note(`فُتحت مشاركة دعوة شخصية لـ${r.added.name} (لا يعني أنها أُرسلت)`); banner('واتساب', 'تُفتح المشاركة بنص الدعوة الشخصية (محاكاة)'); }}>ادعه</button>}</div>}
      {(r.added.result === 'pending' || r.added.result === 'deferred') && <button type="button" className="btn quiet" onClick={() => go('requests')}>عرض طلباتي</button>}
      <button type="button" className="btn quiet" onClick={() => go('rel-menu')}>أضف قريبًا آخر</button>
      <button type="button" className="btn quiet small" onClick={() => go('relatives')}>أقاربك</button>
    </section>
  );
}

export function Requests() {
  const s = useStore();
  const list = s.added.filter(a => a.result === 'pending' || a.result === 'deferred' || a.result === 'rejected');
  return (
    <section className="r1 flow">
      <h1 className="title">طلباتي</h1>
      {list.length === 0 ? <p className="hint">لا طلبات معلّقة.</p>
        : <ul className="con-list">{list.map((a, i) => <li key={i}><b>{a.name}</b> ({a.rel}) · {RESULT[a.result]}</li>)}</ul>}
      <Back />
    </section>
  );
}

interface Row { name: string; g: '' | 'ابن' | 'بنت' | 'أخ' | 'أخت'; p: string; res?: 'saved' | 'pending' | 'deferred' | 'blocked' | 'linked' }
let bulkRows: Row[] = [];
let bulkKind: 'children' | 'siblings' = 'children';
export function Bulk() {
  const [kind, setKind] = useState<'children' | 'siblings'>(bulkKind);
  const [rows, setRows] = useState<Row[]>(bulkRows.length ? bulkRows : ['سعد', 'هيا', 'ناصر', 'لطيفة'].map(name => ({ name, g: '', p: '' })));
  const up = (i: number, p: Partial<Row>) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const g = kind === 'children' ? ['ابن', 'بنت'] : ['أخ', 'أخت'];
  const parents = kind === 'children' ? ['من زوجتك نورة', 'شخص آخر', 'لا أعرف'] : ['من أبي وأمي', 'من أبي فقط', 'من أمي فقط'];
  const ok = rows.length > 0 && rows.every(r => r.name.trim() && r.g && r.p);
  return (
    <section className="r1 flow">
      <h1 className="title">أضف عدة أقارب معًا</h1>
      <div className="chips" role="tablist">{([['children', 'أبناء وبنات'], ['siblings', 'إخوة وأخوات']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setRows(r => r.map(x => ({ ...x, g: '', p: '' }))); }}>{l}</button>)}</div>
      <p className="hint">لكل صف جنسه و{kind === 'children' ? 'أمه' : 'صلته بالوالدين'}، دون اختيار مسبق.</p>
      {rows.map((r, i) => (
        <fieldset key={i} className="bulk-row"><legend>الصف {ar(i + 1)}</legend>
          <label className="field"><span>الاسم الأول</span><input value={r.name} onChange={e => up(i, { name: e.target.value })} /></label>
          <label className="field"><span>الجنس</span><select value={r.g} onChange={e => up(i, { g: e.target.value as Row['g'] })}><option value="">اختر</option>{g.map(x => <option key={x}>{x}</option>)}</select></label>
          <label className="field"><span>{kind === 'children' ? 'الأم' : 'من؟'}</span><select value={r.p} onChange={e => up(i, { p: e.target.value })}><option value="">اختر</option>{parents.map(x => <option key={x}>{x}</option>)}</select></label>
        </fieldset>))}
      <button type="button" className="btn quiet small" onClick={() => setRows(r => [...r, { name: '', g: '', p: '' }])}>أضف صفًا</button>
      <button type="button" className="btn primary" disabled={!ok} onClick={() => { bulkRows = rows; bulkKind = kind; go('bulk-review'); }}>راجع الصلة قبل الحفظ</button>
      <Back />
    </section>
  );
}

export function BulkReview() {
  const s = useStore();
  return (
    <section className="r1 flow">
      <h1 className="title">راجع قبل الحفظ</h1>
      <ul className="con-list">{bulkRows.map((r, i) => <li key={i}>{r.name} · {r.g} · {r.p} · من عائلة {s.family}</li>)}</ul>
      <p className="hint">لم يُحفظ شيء بعد.</p>
      <button type="button" className="btn primary" onClick={() => {
        const before = completion(get());
        bulkRows = bulkRows.map((r, i) => ({ ...r, res: (['saved', 'pending', 'deferred', 'blocked'] as const)[i % 4] }));
        const saved = bulkRows.filter(r => r.res === 'saved');
        set(x => ({ added: [...saved.map(r => ({ name: r.name, rel: r.g as Rel, result: 'saved' as const, alive: true })), ...bulkRows.filter(r => r.res === 'pending' || r.res === 'deferred').map(r => ({ name: r.name, rel: r.g as Rel, result: r.res as 'pending' | 'deferred', alive: true })), ...x.added],
          ...(saved.length ? apply(x, saved[0]!.g as Rel) : {}) }));
        note(`إضافة جماعية: ${saved.length} محفوظ، والبقية بحسب نتيجة كل صف`);
        lastBulkBefore = before; go('bulk-done');
      }}>أكّد الإضافة</button>
      <Back />
    </section>
  );
}
let lastBulkBefore: number | null = null;

const ROWRES: Record<NonNullable<Row['res']>, string> = { saved: 'تمت الإضافة', linked: 'رُبطت الصلة بالسجل الموجود', pending: 'أُرسلت للمراجعة', deferred: 'يحتاج استكمال المطابقة', blocked: 'معلّق: يعتمد على صف لم تكتمل مطابقته' };
export function BulkDone() {
  const s = useStore();
  const [rows, setRows] = useState<Row[]>(bulkRows);
  const [msg, setMsg] = useState('');
  const save = (r: Row[]) => { bulkRows = r; setRows(r); };
  const after = completion(s);
  const delta = lastBulkBefore != null && after != null ? after - lastBulkBefore : 0;
  const retry = () => {
    const deferredLeft = rows.some(r => r.res === 'deferred');
    const n = rows.map(r => (r.res === 'blocked' && !deferredLeft ? { ...r, res: 'saved' as const } : r));
    const newly = n.filter((r, i) => r.res === 'saved' && rows[i]!.res !== 'saved');
    if (newly.length) set(x => ({ added: [...newly.map(r => ({ name: r.name, rel: r.g as Rel, result: 'saved' as const, alive: true })), ...x.added] }));
    save(n); setMsg(newly.length ? `حُفظ ${ar(newly.length)} صف، ولم يتكرر أي صف محفوظ.` : 'لا جديد: الصف المعلّق ينتظر استكمال المطابقة. لم يتكرر أي صف محفوظ.');
    note('أُعيدت محاولة الصفوف غير المكتملة (دون تكرار المحفوظ)');
  };
  return (
    <section className="r1 flow">
      <h1 className="title">نتيجة كل صف</h1>
      <ul className="bulk-res">{rows.map((r, i) => (
        <li key={i} className={`res-${r.res}`}><b>{r.name}</b><span>{ROWRES[r.res!]}</span>
          {r.res === 'deferred' && <button type="button" className="btn quiet small" onClick={() => { save(rows.map((x, j) => (j === i ? { ...x, res: 'linked' } : x))); note(`اختير السجل الصحيح لـ${r.name}`); }}>اختر السجل الصحيح</button>}</li>))}</ul>
      {delta > 0 && <p className="m-proof">+{ar(delta)}٪ في اكتمال بياناتك</p>}
      {rows.some(r => r.res === 'blocked') && <button type="button" className="btn primary" onClick={retry}>أعد محاولة الصفوف غير المكتملة</button>}
      {msg && <p className="note" role="status">{msg}</p>}
      <button type="button" className="btn quiet" onClick={() => go('relatives')}>أقاربك</button>
    </section>
  );
}
