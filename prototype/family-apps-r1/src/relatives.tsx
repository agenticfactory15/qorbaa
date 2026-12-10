// U06: adding relatives (from #164/#165). Nine relations; entry from an empty slot or the general menu. Only the first
// name when the lineage is known (the family and the father are shown, not asked). Shared or other parent with no
// default; «شخص آخر» is separate from «لا أعرف». Review before any write, then confirm. Match and governance results
// are shown as they are; the invite offer follows only a real save for a living relative. Bulk add for children and
// siblings with per-row results and an idempotent retry.
import { useState } from 'react';
import { Back, Ring, ar } from './ui';
import { banner } from './device';
import { back, completion, get, go, note, RELS, set, useStore, type Added, type Level, type Rel, type State } from './store';

const KEY: Partial<Record<Rel, string>> = { 'أب': 'father', 'أم': 'mother', 'أخ': 'brothers', 'أخت': 'sisters', 'ابن': 'children', 'بنت': 'children', 'زوج': 'spouse', 'زوجة': 'spouse' };
const SINGLE = ['father', 'mother', 'spouse'];
const female = (r: Rel) => ['أم', 'أخت', 'بنت', 'زوجة', 'أم من الرضاع'].includes(r);
const sibling = (r: Rel) => r === 'أخ' || r === 'أخت';
const child = (r: Rel) => r === 'ابن' || r === 'بنت';
const RESULT: Record<Added['result'], string> = {
  saved: 'تمت الإضافة', linked: 'رُبطت الصلة بالسجل الموجود', pending: 'أُرسلت للمراجعة', deferred: 'يحتاج استكمال المطابقة',
  existing: 'مسجّل من قبل، لم يُضف شيء', rejected: 'لم تُقبل الإضافة',
};

/** Whom the relative is added to (owner's item 7): the person, the relations allowed for them, what is already known. */
export interface Target { id: string; name: string; to: string; rels: Rel[]; father?: string; existing: Partial<Record<Rel, string[]>>; level: Partial<Record<Rel, string>>; you: Partial<Record<Rel, string>> }
export const TARGETS: Record<string, Target> = {
  me: { id: 'me', name: 'فيصل', to: 'لك', rels: [...RELS], father: 'عبدالرحمن بن سليمان', existing: { 'أخ': ['فهد'], 'ابن': ['سلمان'], 'زوجة': ['نورة بنت محمد'] }, level: KEY, you: {} },
  father: { id: 'father', name: 'عبدالرحمن', to: 'لأبيك عبدالرحمن', rels: ['أخ', 'أخت', 'ابن', 'بنت', 'زوجة', 'أم'], father: 'سليمان بن ناصر', existing: { 'أخ': ['خالد'], 'زوجة': ['لطيفة بنت سعد'], 'ابن': ['فيصل (أنت)', 'فهد'] },
    level: { 'أخ': 'uncles', 'أخت': 'aunts', 'ابن': 'brothers', 'بنت': 'sisters' }, you: { 'أخ': 'عمك', 'أخت': 'عمتك', 'ابن': 'أخوك', 'بنت': 'أختك', 'زوجة': 'زوجة أبيك', 'أم': 'جدتك' } },
  mother: { id: 'mother', name: 'لطيفة', to: 'لأمك لطيفة', rels: ['أخ', 'أخت'], existing: {}, level: { 'أخ': 'mUncles', 'أخت': 'mAunts' }, you: { 'أخ': 'خالك', 'أخت': 'خالتك' } },
  khaled: { id: 'khaled', name: 'خالد', to: 'لعمك خالد', rels: ['ابن', 'بنت', 'زوجة'], father: 'سليمان بن ناصر', existing: { 'ابن': ['سعد'] }, level: {}, you: { 'ابن': 'ابن عمك', 'بنت': 'بنت عمك', 'زوجة': 'زوجة عمك' } },
};
let target: Target = TARGETS.me!;
export const targetOf = () => target;

interface Form { rel: Rel; name: string; parent: '' | 'both' | 'father' | 'mother' | 'other' | 'unknown'; other: string; otherFamily: string; alive: boolean; pick: string; kunya: string; born: string; linkKids: boolean }
const blank = (rel: Rel): Form => ({ rel, name: '', parent: '', other: '', otherFamily: '', alive: true, pick: '', kunya: '', born: '', linkKids: true });
let form: Form = blank('أخت');
let lastResult: { added: Added; before: number | null; after: number | null; target: Target; hasAccount: boolean } | null = null;
/** The one entry to the add service, from any existing screen: whom for, and (if known from the slot) which relation. */
export const addFor = (who: string, rel?: Rel) => { target = TARGETS[who] ?? TARGETS.me!; if (rel) { form = blank(rel); go('rel-form'); } else go('rel-menu'); };
export const addRelative = (rel: Rel) => addFor('me', rel);
const relWord = (t: Target, r: Rel) => (t.id === 'me' ? (r === 'أم من الرضاع' ? 'أمك من الرضاع' : r) : `${r} ${t.name}`);

function apply(s: State, rel: Rel, t: Target = target): Partial<State> {
  const k = t.level[rel];
  if (!k) return {};
  const cur = s.levels[k];
  const next: Level = SINGLE.includes(k) ? 1 : cur === 1 ? 1 : 0.5;
  return { levels: { ...s.levels, [k]: next } };
}

export function Relatives() {
  const s = useStore();
  const pend = s.added.filter(a => a.result === 'pending' || a.result === 'deferred').length;
  const slots: [string, Rel, string][] = [];
  if (s.levels.mother === 0) slots.push(['me', 'أم', 'أضف أمك']);
  if (s.levels.sisters === 0) slots.push(['me', 'أخت', 'أضف أختًا']);
  if (s.levels.children !== 1 && s.levels.children !== 'na') slots.push(['me', 'ابن', 'أضف ابنًا أو بنتًا']);
  if (s.levels.aunts === 0) slots.push(['father', 'أخت', 'أضف عمة (أخت أبيك)']);
  if (s.levels.mUncles === 0 && s.levels.mother !== 0) slots.push(['mother', 'أخ', 'أضف خالًا (أخا أمك)']);
  const sug = s.dismissed.includes('khaled-kids') ? null : 'هل لعمك خالد أبناء غير مسجلين في الشجرة؟';
  const people: [string, string, string, boolean][] = [['father', 'عبدالرحمن بن سليمان', 'أبوك', true], ['khaled', 'خالد بن سليمان', 'عمك', false], ['me', 'فهد بن عبدالرحمن', 'أخوك', true], ['me', 'سعد بن خالد', 'ابن عمك', false]];
  return (
    <section className="r1 flow">
      <div className="rel-head"><Ring value={completion(s)} /><div><h1 className="title">أقاربي</h1><button type="button" className="btn quiet small" onClick={() => go('completion')}>اكتمال بياناتك</button></div></div>
      <ul className="rel-people" aria-label="أقاربك المسجلون">{people.map(([id, n, r, joined]) => (
        <li key={n}><button type="button" className="rel-person" onClick={() => { personId = id === 'me' ? 'khaled' : id; go('person-card'); }}><b>{n}</b><small>{r}{joined ? ' · انضم' : ' · لم ينضم بعد'}</small></button>
          {!joined && <button type="button" className="btn quiet small" onClick={() => go('invite-list')}>ادعُه</button>}</li>))}</ul>
      {slots.length > 0 && <><h2 className="subtitle">ينقص شجرتك</h2><ul className="rel-slots">{slots.map(([w, r, t]) => <li key={t}><button type="button" className="rel-slot" onClick={() => addFor(w, r)}><span aria-hidden="true">＋</span>{t}</button></li>)}</ul></>}
      <button type="button" className="btn primary" onClick={() => addFor('me')}>أضف قريبًا</button>
      <button type="button" className="btn quiet" onClick={() => go('bulk')}>أضف عدة أبناء أو إخوة معًا</button>
      <button type="button" className="btn quiet small" onClick={() => go('requests')}>عرض طلباتي{pend ? ` (${ar(pend)})` : ''}</button>
      {sug && <div className="card flow"><b>اقتراح</b><p className="hint">{sug}</p>
        <div className="row-actions"><button type="button" className="btn quiet small" onClick={() => addFor('khaled', 'ابن')}>أضف ابنًا لعمك خالد</button>
          <button type="button" className="btn quiet small" onClick={() => go('invite-list')}>ادعُه ليضيفهم</button>
          <button type="button" className="btn quiet small" onClick={() => set(x => ({ dismissed: [...x.dismissed, 'khaled-kids'] }))}>إخفاء الاقتراح</button></div>
        <small className="hint">اقتراحات من بيانات الشجرة نفسها، دون أدوات ذكاء اصطناعي مدفوعة.</small></div>}
      {s.added.length > 0 && <><h2 className="subtitle">أضفتهم مؤخرًا</h2><ul className="con-list">{s.added.map((a, i) => <li key={i}>{a.name} ({a.rel}) · {RESULT[a.result]}</li>)}</ul></>}
      <Back />
    </section>
  );
}

let personId = 'khaled';
/** A person's card in the tree (the existing card, simplified): kinship, add a relative for them, invite. */
export function PersonCard() {
  const t = TARGETS[personId] ?? TARGETS.khaled!;
  const rel = personId === 'father' ? 'أبوك' : personId === 'mother' ? 'أمك' : 'عمك، أخو أبيك';
  return (
    <section className="r1 flow">
      <div className="card flow pc-card"><b className="pc-name">{t.name} بن {t.father?.split(' ')[0] ?? ''}</b>
        <button type="button" className="kinship kin-box" onClick={() => banner('صلة القرابة', `${t.name}: ${rel}`)}><span className="kin-box-text">{rel}</span><span className="kin-box-more">صلة القرابة ←</span></button>
        {Object.entries(t.existing).map(([r, l]) => <p key={r} className="hint">{r === 'ابن' ? 'أبناؤه' : r === 'أخ' ? 'إخوته' : r === 'زوجة' ? 'زوجاته' : r}: {l!.join('، ')}</p>)}</div>
      <button type="button" className="btn primary" onClick={() => addFor(t.id)}>أضف قريبًا ل{t.name}</button>
      {personId === 'khaled' && <button type="button" className="btn quiet" onClick={() => go('invite-list')}>ادعُ {t.name}</button>}
      <Back />
    </section>
  );
}

export function RelMenu() {
  const t = target;
  return (
    <section className="r1 flow">
      <h1 className="title">أضف قريبًا {t.to}</h1>
      <p className="hint">{t.id === 'me' ? 'من صلته بك؟' : `من صلته ب${t.name}؟ نعرض الصلات المتاحة لك هنا فقط.`}</p>
      <div className="rel-grid">{t.rels.map(r => <button key={r} type="button" className="rel-opt" onClick={() => addFor(t.id, r)}>{r}{t.you[r] ? <small>{t.you[r]}</small> : null}</button>)}</div>
      <Back />
    </section>
  );
}

export function RelForm() {
  const s = useStore();
  const [f, setF] = useState<Form>(form);
  const up = (p: Partial<Form>) => { const n = { ...f, ...p }; form = n; setF(n); };
  const t = target;
  const me = t.id === 'me';
  const r = f.rel;
  if (me && r === 'أب' && s.levels.father === 1) return (
    <section className="r1 flow"><h1 className="title">أبوك مسجّل</h1><p className="lead">عبدالرحمن بن سليمان {s.family} مسجّل في شجرتك، فلا حاجة لإضافته.</p>
      <button type="button" className="btn quiet" onClick={() => addFor('father')}>أضف قريبًا لأبيك</button><Back /></section>
  );
  const motherDead = s.life.mother === 'deceased';
  const knownLineage = child(r) || (sibling(r) && (!me || f.parent === 'both' || f.parent === 'father'));
  const needParent = me && (sibling(r) || child(r) || r === 'أم');
  const parentOptions: [Form['parent'], string][] = sibling(r) ? [['both', 'من أبي وأمي'], ['father', 'من أبي فقط'], ['mother', 'من أمي فقط']]
    : child(r) ? [['both', 'من زوجتك نورة بنت محمد'], ['other', 'شخص آخر'], ['unknown', 'لا أعرف']]
    : [['both', 'لطيفة بنت سعد (من زوجات أبيك المسجلات)'], ['other', 'شخص آخر']];
  const needsFamily = r === 'زوج' || r === 'زوجة' || r === 'أم من الرضاع' || (me && sibling(r) && f.parent === 'mother') || (r === 'أم' && f.parent === 'other') || (t.id === 'mother');
  const ok = (r === 'أم' && f.parent === 'both') || (f.name.trim() && (!needParent || f.parent) && (!needsFamily || f.otherFamily.trim()) && (!(child(r) && f.parent === 'other') || f.other.trim()));
  const fatherName = me ? (child(r) ? 'أنت (فيصل)' : 'عبدالرحمن بن سليمان') : t.id === 'father' ? (child(r) ? 'عبدالرحمن' : 'سليمان بن ناصر') : t.id === 'khaled' ? 'خالد بن سليمان' : '';
  const existing = t.existing[r] ?? (r === 'بنت' ? t.existing['ابن'] : r === 'أخت' ? t.existing['أخ'] : undefined);
  return (
    <section className="r1 flow">
      <p className="ctx-chip">تضيف {t.to}</p>
      <h1 className="title">أضف {relWord(t, r)}{t.you[r] ? <small className="hint"> ({t.you[r]})</small> : null}</h1>
      {existing && existing.length > 0 && <p className="note">المسجلون حاليًا: {existing.join('، ')}. تأكد أن من تضيفه ليس منهم.</p>}
      {t.id === 'mother' && <p className="hint">{motherDead ? 'أمك متوفاة رحمها الله، وتستطيع إضافة إخوتها وأخواتها، فيظهرون أخوالًا وخالات لك.' : 'إخوة أمك وأخواتها يظهرون أخوالًا وخالات لك.'}</p>}
      {needParent && <fieldset className="choice"><legend>{sibling(r) ? `${r === 'أخ' ? 'أخوك' : 'أختك'} من؟` : child(r) ? `${r === 'ابن' ? 'أمه' : 'أمها'}` : 'أمك'}</legend>
        {parentOptions.map(([v, l]) => <label key={v} className="choice-item"><input type="radio" name="parent" checked={f.parent === v} onChange={() => up({ parent: v })} />{l}</label>)}</fieldset>}
      {child(r) && f.parent === 'other' && <label className="field"><span>اسم الأم</span><input value={f.other} onChange={e => up({ other: e.target.value })} /></label>}
      {child(r) && f.parent === 'unknown' && <p className="hint">لا بأس، تُضاف الأم لاحقًا. لا نفترض أنها زوجتك نورة.</p>}
      {r === 'أم من الرضاع' && <fieldset className="choice"><legend>هل لها سجل في قُربى؟</legend>
        <label className="choice-item"><input type="radio" checked={f.pick === 'existing'} onChange={() => up({ pick: 'existing', name: 'هيا بنت ناصر', otherFamily: 'الراشد' })} />هيا بنت ناصر الراشد (سجل موجود)</label>
        <label className="choice-item"><input type="radio" checked={f.pick === 'new'} onChange={() => up({ pick: 'new', name: '', otherFamily: '' })} />أضفها سجلًا جديدًا</label></fieldset>}
      {!(r === 'أم' && f.parent === 'both') && <label className="field"><span>{knownLineage ? 'الاسم الأول' : 'الاسم'}</span><input value={f.name} onChange={e => up({ name: e.target.value })} /></label>}
      {knownLineage && fatherName && <p className="hint">من عائلة {s.family} · {r === 'بنت' || r === 'أخت' ? 'أبوها' : 'أبوه'}: {fatherName} (معروف، فلا نسألك عنه)</p>}
      {needsFamily && <label className="field"><span>اسم عائلتها الأصلية{r === 'زوج' ? ' (عائلته)' : ''}</span><input value={f.otherFamily} onChange={e => up({ otherFamily: e.target.value })} /></label>}
      {r !== 'أب' && <fieldset className="choice"><legend>الحالة</legend>
        <label className="choice-item"><input type="radio" checked={f.alive} onChange={() => up({ alive: true })} />على قيد الحياة</label>
        <label className="choice-item"><input type="radio" checked={!f.alive} onChange={() => up({ alive: false })} />متوفى، رحمه الله</label></fieldset>}
      <details className="r1-adv"><summary>تفاصيل اختيارية (الكنية، سنة الميلاد)</summary><div className="flow">
        <label className="field"><span>الكنية</span><input value={f.kunya} onChange={e => up({ kunya: e.target.value })} placeholder="أبو محمد" /></label>
        <label className="field"><span>سنة الميلاد (هجري)</span><input inputMode="numeric" value={f.born} onChange={e => up({ born: e.target.value })} /></label></div></details>
      <button type="button" className="btn primary" disabled={!ok} onClick={() => go('rel-review')}>متابعة الإضافة</button>
      <Back />
    </section>
  );
}

export function RelReview() {
  const s = useStore();
  const f = form;
  const t = target;
  const [pick, setPick] = useState<string>('');
  const [fam, setFam] = useState<string>('');
  const [kids, setKids] = useState(form.linkKids);
  const name = f.rel === 'أم' && f.parent === 'both' ? 'لطيفة بنت سعد' : f.name;
  const lineage = child(f.rel) || (sibling(f.rel) && (t.id !== 'me' || f.parent !== 'mother')) && t.id !== 'mother';
  const ofWhom = t.id === 'me' ? 'عبدالرحمن' : t.id === 'father' ? (child(f.rel) ? 'عبدالرحمن' : 'سليمان') : t.id === 'khaled' ? 'خالد' : '';
  const full = `${name}${f.otherFamily ? ' ' + f.otherFamily : lineage && ofWhom ? ` بن${female(f.rel) ? 'ت' : ''} ${child(f.rel) && t.id === 'me' ? 'فيصل' : ofWhom} ${s.family}` : ''}`;
  const parentText = t.id === 'me' && sibling(f.rel) ? ({ both: 'من أبيك وأمك', father: 'من أبيك فقط', mother: 'من أمك فقط' } as Record<string, string>)[f.parent] : '';
  const m = s.relMatch;
  const spouse = f.rel === 'زوجة' || f.rel === 'زوج';
  const confirm = (defer = false) => {
    const before = completion(get());
    const result: Added['result'] = m === 'duplicate' ? 'existing' : defer ? 'deferred' : s.relGov === 'pending' ? 'pending' : s.relGov === 'rejected' ? 'rejected' : m === 'found' || ((m === 'ambiguous') && pick) || (m === 'multiFamily' && fam) ? 'linked' : 'saved';
    const added: Added = { name, rel: f.rel, result, alive: f.alive };
    set(x => ({ added: [added, ...x.added], ...(result === 'saved' || result === 'linked' ? apply(x, f.rel, t) : {}) }));
    note(`إضافة قريب ${t.to} (${f.rel}): ${RESULT[result]}${m === 'found' && spouse && kids ? '، ورُبط أبناؤها المسجلون' : ''}`);
    lastResult = { added, before, after: completion(get()), target: t, hasAccount: m === 'found' && !spouse };
    go('rel-done');
  };
  return (
    <section className="r1 flow">
      <h1 className="title">راجع الصلة قبل الحفظ</h1>
      <div className="con-card"><b>{full}</b><p>{t.id === 'me' ? `${f.rel === 'أم من الرضاع' ? 'أمك من الرضاع' : f.rel === 'أم' ? 'أمك' : f.rel} ${parentText ?? ''}` : `${f.rel} ${t.name}${t.you[f.rel] ? `، أي ${t.you[f.rel]}` : ''}`}{f.alive ? '' : ' · متوفى رحمه الله'}{f.kunya ? ` · ${f.kunya}` : ''}</p></div>
      <p className="hint">قد يكون {f.rel === 'زوجة' ? 'لها' : 'له'} سجل في قُربى من قبل، في شجرة عائلته أو في سجل آخر، فنبحث قبل الإضافة حتى لا يتكرر.</p>
      {m === 'new' && <p className="hint">لم نجد هذا الشخص مسجلًا في قُربى. يمكنك إضافته الآن.</p>}
      {m === 'noRecord' && <p className="hint">عائلة «{f.otherFamily || s.family}» موجودة في قُربى، لكن لا سجل لهذا الشخص فيها. يُنشأ سجل جديد مرتبط {t.id === 'me' ? 'بك' : `ب${t.name}`}، ويستطيع مشرفو عائلته ربطه بشجرتها.</p>}
      {m === 'noFamily' && <p className="note">لم نجد عائلة «{f.otherFamily || '—'}» ولا هذا الشخص في قُربى. يُحفظ الاسم مرتبطًا {t.id === 'me' ? 'بك' : `ب${t.name}`}، ولا تُنشأ عائلة جديدة.</p>}
      {m === 'found' && (spouse ? <div className="note flow"><p>وجدنا {name} في شجرة عائلتها الأصلية ({f.otherFamily || 'آل محمد'}): بنت محمد بن عبدالله، مواليد ١٤١٢. تُربط الصلة بسجلها بدل إنشاء سجل جديد، ويبقى سجلها في شجرة عائلتها.</p>
        <label className="choice-item"><input type="checkbox" checked={kids} onChange={e => { setKids(e.target.checked); form = { ...form, linkKids: e.target.checked }; }} />اربط أبناءها المسجلين معها (سلمان، ريم)</label></div>
        : <p className="note">وجدنا سجلًا مطابقًا (مواليد ١٤١٠، وله حساب في قُربى). تُربط الصلة به، ولا يُنشأ سجل مكرر.</p>)}
      {m === 'duplicate' && <p className="note">مسجّل من قبل بالصلة نفسها، فلن يُضاف شيء.</p>}
      {m === 'ambiguous' && <fieldset className="choice"><legend>وجدنا أكثر من شخص محتمل. أيهم؟</legend>
        {['مواليد ١٤٠٨ · أبوه ناصر', 'مواليد ١٤١٥ · أبوه حمد'].map(o => <label key={o} className="choice-item"><input type="radio" checked={pick === o} onChange={() => setPick(o)} />{name} · {o}</label>)}</fieldset>}
      {m === 'multiFamily' && <fieldset className="choice"><legend>وجدنا هذا الاسم في أكثر من عائلة. من أي عائلة؟</legend>
        {['الراشد · القصيم', 'الراشد · الرياض', 'آل راشد · الأحساء'].map(o => <label key={o} className="choice-item"><input type="radio" checked={fam === o} onChange={() => setFam(o)} />{o}</label>)}</fieldset>}
      <div className="r1-next">
        {m === 'duplicate' ? <button type="button" className="btn primary" onClick={() => confirm()}>حسنًا</button>
          : <button type="button" className="btn primary" disabled={(m === 'ambiguous' && !pick) || (m === 'multiFamily' && !fam)} onClick={() => confirm()}>{m === 'found' || pick || fam ? 'أكّد الربط' : 'أكّد الإضافة'}</button>}
        {(m === 'ambiguous' || m === 'multiFamily') && <button type="button" className="btn quiet" onClick={() => confirm(true)}>لا أعرف، أجّل المطابقة</button>}
        <button type="button" className="btn quiet small" onClick={back}>عدّل البيانات</button>
      </div>
      <p className="hint">لم يُحفظ شيء بعد. الحفظ بعد التأكيد فقط.</p>
    </section>
  );
}

const personalInvite = (n: string) => `هلا ${n}، حياك الله 🌹 أضفتك في شجرة عائلتنا على قُربى. ادخل من هذا الرابط لتجد مكانك بين أقاربك وتشاركنا أخبارك.`;
export function RelDone() {
  const s = useStore();
  const r = lastResult;
  const [text, setText] = useState(r ? personalInvite(r.added.name.split(' ')[0]!) : '');
  if (!r) return <section className="r1 flow"><p className="hint">لا إضافة بعد.</p><button type="button" className="btn primary" onClick={() => go('relatives')}>أقاربي</button></section>;
  const ok = r.added.result === 'saved' || r.added.result === 'linked';
  const delta = r.before != null && r.after != null ? r.after - r.before : 0;
  const invited = s.shared.includes('rel:' + r.added.name);
  const canInvite = ok && r.added.alive && !r.hasAccount && r.added.rel !== 'أم من الرضاع';
  return (
    <section className="r1 flow m-center">
      <h1 className="title">{RESULT[r.added.result]}</h1>
      <p className="lead">{r.added.name} ({r.target.id === 'me' ? r.added.rel : `${r.added.rel} ${r.target.name}`})</p>
      {ok && <p className="note">يظهر الآن في الشجرة {r.target.id === 'me' ? 'مرتبطًا بك' : `تحت ${r.target.name}`}{r.target.you[r.added.rel] ? `، وفي «أقاربي» بصفته ${r.target.you[r.added.rel]}` : ''}، ويراه أقاربك بحسب خصوصيته.</p>}
      {r.added.result === 'pending' && <p className="hint">يراجعها مشرفو العائلة، وتجدها في طلباتك حتى يُبت فيها.</p>}
      {r.added.result === 'deferred' && <p className="hint">حُفظت الإضافة دون ربط حتى تختار السجل الصحيح.</p>}
      {r.added.result === 'rejected' && <p className="hint">لم يقبلها مشرف العائلة. تستطيع مراسلته من طلباتك.</p>}
      {delta > 0 && <p className="m-proof">+{ar(delta)}٪ في اكتمال بياناتك</p>}
      {ok && !r.added.alive && <p className="hint">رحمه الله. لا تُرسل دعوة لمتوفى.</p>}
      {ok && r.hasAccount && <p className="hint">له حساب في قُربى، فلا حاجة لدعوته؛ يصله إشعار بالصلة الجديدة.</p>}
      {canInvite && <div className="card flow m-left"><b>والآن، ادعه لينضم</b><p className="hint">ليس له حساب بعد. عدّل النص كما تشاء:</p>
        <textarea className="textarea" rows={3} value={text} onChange={e => setText(e.target.value)} aria-label="نص الدعوة الشخصية" />
        <div className="wa-bubble out"><p>{text}</p><p dir="ltr" className="wa-link">https://qorbaa.com/i/inv-…</p></div>
        {invited ? <p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت.</p>
          : <button type="button" className="btn primary small" onClick={() => { set(x => ({ shared: [...x.shared, 'rel:' + r.added.name] })); note(`فُتحت مشاركة دعوة شخصية لـ${r.added.name} (لا يعني أنها أُرسلت)`); banner('واتساب', 'تُفتح المشاركة بنص الدعوة الشخصية (محاكاة)'); }}>شارك الدعوة عبر واتساب</button>}</div>}
      {(r.added.result === 'pending' || r.added.result === 'deferred') && <button type="button" className="btn quiet" onClick={() => go('requests')}>عرض طلباتي</button>}
      <button type="button" className="btn quiet" onClick={() => addFor(r.target.id)}>أضف قريبًا آخر {r.target.to}</button>
      <button type="button" className="btn quiet small" onClick={() => go('relatives')}>أقاربي</button>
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
