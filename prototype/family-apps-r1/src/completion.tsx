// U08: the private completion indicator (owner's decision 6: thirteen equal items; complete 1, partial 0.5, missing or
// unknown 0; not-applicable and closed reminders leave the denominator; no ranking). Missing first, one
// recommendation, completed collapsed; the join ratio, invites and life-status reviews are separate reminders.
// U09: «أنت تجمع عائلتكم» — steps from the real state (tree ready, app published, someone joined), not from counts.
import { useState } from 'react';
import { Back, Ring, ar } from './ui';
import { banner } from './device';
import { addFor, addRelative } from './relatives';
import { enterApp } from './founder';
import { CATS, completion, go, note, set, useStore, type Level, type Rel, type State } from './store';

const Q: Record<string, string> = {
  brothers: 'هل جميع إخوتك مسجلون؟', sisters: 'هل جميع أخواتك مسجلات؟', children: 'هل جميع أبنائك وبناتك مسجلون؟',
  uncles: 'هل جميع أعمامك مسجلون؟', aunts: 'هل جميع عماتك مسجلات؟', mUncles: 'هل جميع أخوالك مسجلون؟', mAunts: 'هل جميع خالاتك مسجلات؟',
};
const ADD: Record<string, Rel> = { father: 'أب', mother: 'أم', brothers: 'أخ', sisters: 'أخت', children: 'ابن', spouse: 'زوجة' };
const FIELD = ['birth', 'city', 'phone'];

/** The other reminders (not completion items): each can be closed and reopened; closing changes no data. */
const REMINDERS: { k: string; t: string; d: string; to: string; cta: string }[] = [
  { k: 'invite', t: 'ادعُ أقاربك غير المنضمين', d: '٢٦ من أقاربك المسجلين لم ينضموا بعد', to: 'invite-list', cta: 'ادعُهم' },
  { k: 'life', t: 'حدّث حالة الحياة لكبار السن', d: '٣ من أقاربك حالتهم غير مسجلة', to: 'life-review', cta: 'راجع' },
  { k: 'personal', t: 'حدّث بياناتك الشخصية', d: 'المدينة والجوال وتاريخ الميلاد، ومن يراها', to: 'personal-data', cta: 'حدّث' },
];
const UNCLE: Record<string, [string, Rel]> = { uncles: ['father', 'أخ'], aunts: ['father', 'أخت'], mUncles: ['mother', 'أخ'], mAunts: ['mother', 'أخت'] };
/** What the percentage would become if this item were complete (a simple simulation of the effect). */
const gain = (s: State, k: string) => { const now = completion(s); const next = completion({ ...s, levels: { ...s.levels, [k]: 1 } }); return now == null ? 0 : (next ?? 100) - now; };

export function Completion() {
  const s = useStore();
  const pct = completion(s);
  const setL = (k: string, v: Level) => set(x => ({ levels: { ...x.levels, [k]: v } }));
  const active = CATS.filter(([k]) => s.levels[k] !== 'na' && !s.closed.includes(k));
  const missing = active.filter(([k]) => s.levels[k] !== 1);
  const done = CATS.filter(([k]) => s.levels[k] === 1 || s.levels[k] === 'na');
  const closed = CATS.filter(([k]) => s.closed.includes(k));
  const rems = REMINDERS.filter(r => !s.remindersOff.includes(r.k));
  const remsOff = REMINDERS.filter(r => s.remindersOff.includes(r.k));
  const nothingLeft = pct == null && rems.length === 0;
  const rec = missing[0];
  const action = (k: string, label: string) => {
    if (k === 'phone' || k === 'city' || k === 'birth') return <button type="button" className="btn quiet small" onClick={() => go('personal-data')}>أضف</button>;
    if (ADD[k]) return <button type="button" className="btn quiet small" onClick={() => addRelative(ADD[k]!)}>أضف</button>;
    if (UNCLE[k]) return <button type="button" className="btn quiet small" onClick={() => addFor(UNCLE[k]![0], UNCLE[k]![1])}>أضف</button>;
    return <button type="button" className="btn quiet small" onClick={() => go('invite-list')}>ادعُ قريبًا يكملها</button>;
  };
  return (
    <section className="r1 flow">
      <div className="cmp-head"><Ring value={pct} size={72} /><div><h1 className="title">أصبحت أقرب إلى عائلتك</h1>
        <p className="hint">اكتمال بياناتك وروابط أقاربك. تذكير خاص بك، لا يقارنك بأحد.</p></div></div>
      {nothingLeft && <p className="note">أحسنت، لا تذكيرات متبقية. أنت قريب من عائلتك.</p>}
      {pct == null && !nothingLeft && <p className="note">اكتملت بيانات أقاربك. بقيت تذكيرات أخرى أدناه.</p>}
      {rec && <div className="card flow cmp-rec"><b>نقترح الآن: {rec[1]}</b><small className="hint">يرفع مؤشرك نحو {ar(gain(s, rec[0]))}٪</small>{action(rec[0], rec[1])}</div>}
      {missing.length > 0 && <><h2 className="subtitle">كن أقرب إلى عائلتك</h2>
        <p className="hint">تُحسب الصلات المعروفة من الشجرة: أخو أبيك عمك، وأخت أمك خالتك.</p>
        <ul className="cmp-list">{missing.map(([k, label]) => {
          const some = s.levels[k] === 0.5;
          return <li key={k}><div className="cmp-row"><b>{label}</b><small>{some ? 'جزئي' : 'ناقص'} · +{ar(gain(s, k))}٪</small>{action(k, label)}
            <button type="button" className="btn quiet small" onClick={() => { set(x => ({ closed: [...x.closed, k] })); note(`أُغلق تذكير: ${label} (لم تتغير أي بيانات)`); }}>انتهيت منها</button></div>
            {Q[k] && <div className="cmp-q"><span>{Q[k]}</span><div className="chips">
              <button type="button" onClick={() => { setL(k, 1); note(`أكّد اكتمال: ${label}`); }}>نعم، جميعهم مسجلون</button>
              {(ADD[k] || UNCLE[k]) && <button type="button" onClick={() => (UNCLE[k] ? addFor(UNCLE[k]![0], UNCLE[k]![1]) : addRelative(ADD[k]!))}>أضف المزيد</button>}
              <button type="button" disabled={some} title={some ? 'لديك أقارب مؤكدون في هذه الفئة' : undefined} onClick={() => { setL(k, 'na'); note(`لا ينطبق: ${label}`); }}>ليس لدي</button>
              <button type="button" onClick={() => { setL(k, 0); note(`لا يعرف: ${label}`); }}>لا أعرف</button>
              <button type="button" onClick={() => note(`أجّل: ${label}`)}>لاحقًا</button></div>
              {some && <small className="hint">لا يمكن اختيار «ليس لدي» لأن لك فيها أقارب مسجلين. شخص واحد لا يكمل الفئة.</small>}</div>}
          </li>; })}</ul></>}
      <h2 className="subtitle">تذكيرات أخرى</h2>
      {rems.length === 0 ? <p className="hint">لا تذكيرات أخرى نشطة.</p> : <ul className="cmp-list">{rems.map(r => (
        <li key={r.k}><div className="cmp-row"><b>{r.t}</b><small>{r.d}</small>
          <button type="button" className="btn quiet small" onClick={() => go(r.to)}>{r.cta}</button>
          <button type="button" className="btn quiet small" aria-label={`أغلق تذكير: ${r.t}`} onClick={() => { set(x => ({ remindersOff: [...x.remindersOff, r.k] })); note(`أُغلق تذكير: ${r.t} (لم تتغير أي بيانات)`); }}>أغلق</button></div></li>))}</ul>}
      {(closed.length > 0 || remsOff.length > 0) && <details className="r1-adv"><summary>تذكيرات أغلقتها ({ar(closed.length + remsOff.length)})</summary>
        <ul className="cmp-list">{closed.map(([k, label]) => <li key={k}><div className="cmp-row"><b>{label}</b>
          <button type="button" className="btn quiet small" onClick={() => set(x => ({ closed: x.closed.filter(c => c !== k) }))}>إعادة فتح</button></div></li>)}
          {remsOff.map(r => <li key={r.k}><div className="cmp-row"><b>{r.t}</b>
          <button type="button" className="btn quiet small" onClick={() => set(x => ({ remindersOff: x.remindersOff.filter(c => c !== r.k) }))}>إعادة فتح</button></div></li>)}</ul></details>}
      {done.length > 0 && <details className="r1-adv"><summary>مكتمل ({ar(done.length)})</summary>
        <ul className="con-list">{done.map(([k, label]) => <li key={k}>{label}{s.levels[k] === 'na' ? ' · لا ينطبق' : ' ✓'}</li>)}</ul></details>}
      <div className="card flow"><b>نسبة انضمام أقاربك</b>
        <p className="hint">{ar(38)} من أقاربك مسجلون في الشجرة، و{ar(12)} منهم انضموا (مثال). إحصاء مستقل عن مؤشر اكتمالك.</p></div>
      <button type="button" className="btn quiet small" onClick={() => go('relatives')}>أقاربي</button>
    </section>
  );
}

/** Personal data, with the current models: birth, city, phone, and who sees each (privacy is each person's choice, D-046). */
export function PersonalData() {
  const s = useStore();
  const [p, setP] = useState(s.personal);
  const save = () => { set(x => ({ personal: p, levels: { ...x.levels, birth: p.birth ? 1 : 0, city: p.city ? 1 : 0, phone: p.phone ? 1 : 0 } })); note('حُفظت البيانات الشخصية وخصوصيتها'); go('completion'); };
  return (
    <section className="r1 flow">
      <h1 className="title">بياناتك الشخصية</h1>
      <label className="field"><span>سنة الميلاد (هجري)</span><input inputMode="numeric" value={p.birth} onChange={e => setP({ ...p, birth: e.target.value })} /></label>
      <p className="hint">يراها: أنا فقط</p>
      <label className="field"><span>المدينة</span><input value={p.city} onChange={e => setP({ ...p, city: e.target.value })} /></label>
      <label className="field"><span>رقم الجوال</span><input dir="ltr" inputMode="tel" value={p.phone} onChange={e => setP({ ...p, phone: e.target.value })} placeholder="05xxxxxxxx" /></label>
      <label className="field"><span>من يرى رقم جوالك؟</span><select value={p.phoneVis} onChange={e => setP({ ...p, phoneVis: e.target.value })}>{['أنا فقط', 'أقاربي المقربون', 'أقاربي في الشجرة'].map(v => <option key={v}>{v}</option>)}</select></label>
      <button type="button" className="btn primary" onClick={save}>احفظ</button>
      <Back />
    </section>
  );
}

const LIST = [
  { n: 'خالد بن سليمان', r: 'عمك', alive: true }, { n: 'نورة بنت عبدالرحمن', r: 'أختك', alive: true },
  { n: 'سعد بن خالد', r: 'ابن عمك', alive: true }, { n: 'إبراهيم بن محمد', r: 'خالك', alive: true },
  { n: 'سليمان بن ناصر', r: 'جدك', alive: false },
];
/** Personal invites: opening the share is not «sent»; the deceased are never offered an invite. */
export function InviteList() {
  const s = useStore();
  const mine = s.added.filter(a => (a.result === 'saved' || a.result === 'linked') && a.alive).map(a => ({ n: a.name, r: a.rel as string, alive: true }));
  return (
    <section className="r1 flow">
      <h1 className="title">ادعُ أقاربك</h1>
      <p className="hint">لكل قريب دعوته الخاصة تحدد مكانه في الشجرة. أنت من يرسلها من جوالك.</p>
      <ul className="inv-list">{[...mine, ...LIST].map(p => {
        const opened = s.shared.includes('rel:' + p.n);
        return <li key={p.n}><div><b>{p.n}</b><small>{p.r}</small></div>
          {!p.alive ? <small className="hint">رحمه الله</small>
            : opened ? <small className="hint" role="status">فُتحت المشاركة</small>
              : <button type="button" className="btn quiet small" onClick={() => { set(x => ({ shared: [...x.shared, 'rel:' + p.n] })); note(`فُتحت مشاركة دعوة ${p.n} (لا يعني أنها أُرسلت)`); banner('واتساب', 'تُفتح المشاركة بنص الدعوة الشخصية (محاكاة)'); }}>ادعُ</button>}</li>;
      })}</ul>
      <p className="hint">«فُتحت المشاركة» لا تعني أن الدعوة أُرسلت؛ يتغير وضعه حين ينضم.</p>
      <Back />
    </section>
  );
}

const ELDERS = ['ناصر بن حمد (جد أبيك)', 'منيرة بنت صالح (جدتك لأبيك)', 'حمد بن سليمان (عم أبيك)'];
export function LifeReview() {
  const s = useStore();
  return (
    <section className="r1 flow">
      <h1 className="title">مراجعة حالة الأقارب</h1>
      <p className="hint">حالتهم غير مسجلة. ما تعرفه يُرسل للمراجعة قبل اعتماده، ولا يدخل في مؤشر اكتمالك.</p>
      <ul className="inv-list">{ELDERS.map(e => <li key={e}><div><b>{e}</b>{s.life[e] && <small>{s.life[e]} · أُرسل للمراجعة</small>}</div>
        {!s.life[e] && <div className="chips">{['على قيد الحياة', 'متوفى رحمه الله', 'لا أعرف'].map(v => <button key={v} type="button" onClick={() => { set(x => ({ life: { ...x.life, [e]: v } })); note(`مراجعة حالة: ${e} — ${v}`); }}>{v}</button>)}</div>}</li>)}</ul>
      <Back />
    </section>
  );
}

/** U09 steps, from the real state. Used in the setup page and the console. */
export function SetupSteps({ compact }: { compact?: boolean }) {
  const s = useStore();
  const steps: { t: string; done: boolean; d: string; go?: () => void; cta: string; opt?: boolean }[] = [
    { t: 'احفظ دخولك', done: s.account, d: s.account ? 'محفوظ' : 'لتعود من أي جوال', go: () => go('account'), cta: 'احفظ' },
    { t: 'جهّز شجرة العائلة', done: s.treeReady, d: s.treeReady ? (s.imported ? `${ar(s.imported.added + s.imported.linked)} فردًا` : 'جاهزة') : s.draftSaved ? 'لديك مسودة استيراد' : 'لم تُجهز بعد', go: () => go(s.draftSaved ? 'draft' : 'method'), cta: s.draftSaved ? 'أكمل المسودة' : 'جهّزها' },
    { t: 'تطبيق العائلة', opt: true, done: s.published, d: s.published ? `${s.live.slug}.qorbaa.com` : 'اختياري', go: () => go('wizard'), cta: 'أنشئه' },
    { t: 'ادعُ أفراد العائلة', done: s.joined > 0, d: s.joined > 0 ? `انضم ${ar(s.joined)}` : s.shared.length ? 'فتحت المشاركة، ولم ينضم أحد بعد' : 'لم تبدأ', go: () => go(s.published || s.appChoice === 'general' ? 'invite-kit' : 'invite-list'), cta: 'ادعُ' },
    { t: 'التعريف بالعائلة', opt: true, done: s.about, d: s.about ? 'مكتوب' : 'نبذة عن أصل العائلة ومنازلها', go: () => go('setup'), cta: 'اكتبها' },
    { t: 'تنظيم حوكمة العائلة', opt: true, done: false, d: 'المشرفون وصلاحيات الإضافة والمراجعة (إعدادات العائلة الحالية)', go: () => go('real:/family-settings?family=fam'), cta: 'افتح الإعدادات' },
  ];
  return (
    <div className={compact ? 'con-card' : 'flow'}>
      {compact && <b>أنت تجمع عائلتكم</b>}
      <ol className="setup-steps">{steps.map(x => <li key={x.t} className={x.done ? 'done' : undefined}><span aria-hidden="true">{x.done ? '✓' : '•'}</span>
        <div><b>{x.t}{x.opt ? ' (اختياري)' : ''}</b><small>{x.d}</small></div>{!x.done && x.go && !(compact && x.opt && !x.t.startsWith('تطبيق')) && <button type="button" className="btn quiet small" onClick={x.go}>{x.cta}</button>}</li>)}</ol>
    </div>
  );
}

export function Setup() {
  const s = useStore();
  const [about, setAbout] = useState('');
  return (
    <section className="r1 flow">
      <h1 className="title">أنت تجمع عائلتكم</h1>
      <p className="hint">خطواتك من واقع ما أنجزته فعلًا. الخطوات الاختيارية لا تمنعك من شيء.</p>
      {(s.published || s.appChoice === 'general' || s.shared.length > 0) && <button type="button" className="btn primary" onClick={enterApp}>{s.published ? 'ادخل إلى تطبيق عائلتكم' : 'ادخل إلى مجتمع عائلتكم'}</button>}
      <SetupSteps />
      {!s.about && <div className="card flow"><b>التعريف بالعائلة <small className="hint">(اختياري)</small></b>
        <label className="field"><span>نبذة عن العائلة</span><textarea className="textarea" rows={3} value={about} onChange={e => setAbout(e.target.value)} placeholder="أصل العائلة ومنازلها، ومن يشرف على شجرتها" /></label>
        <button type="button" className="btn primary small" disabled={!about.trim()} onClick={() => { set({ about: true }); note('حُفظت نبذة العائلة'); }}>احفظ</button></div>}
      <Back />
    </section>
  );
}
