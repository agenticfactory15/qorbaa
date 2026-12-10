// U08: the private completion indicator (owner's decision 6: thirteen equal items; complete 1, partial 0.5, missing or
// unknown 0; not-applicable and closed reminders leave the denominator; no ranking). Missing first, one
// recommendation, completed collapsed; the join ratio, invites and life-status reviews are separate reminders.
// U09: «أنت تجمع عائلتكم» — steps from the real state (tree ready, app published, someone joined), not from counts.
import { useState } from 'react';
import { Back, Ring, ar } from './ui';
import { banner } from './device';
import { addRelative } from './relatives';
import { CATS, completion, go, note, set, useStore, type Level, type Rel } from './store';

const Q: Record<string, string> = {
  brothers: 'هل جميع إخوتك مسجلون؟', sisters: 'هل جميع أخواتك مسجلات؟', children: 'هل جميع أبنائك وبناتك مسجلون؟',
  uncles: 'هل جميع أعمامك مسجلون؟', aunts: 'هل جميع عماتك مسجلات؟', mUncles: 'هل جميع أخوالك مسجلون؟', mAunts: 'هل جميع خالاتك مسجلات؟',
};
const ADD: Record<string, Rel> = { father: 'أب', mother: 'أم', brothers: 'أخ', sisters: 'أخت', children: 'ابن', spouse: 'زوجة' };
const FIELD = ['birth', 'city', 'phone'];

export function Completion() {
  const s = useStore();
  const pct = completion(s);
  const setL = (k: string, v: Level) => set(x => ({ levels: { ...x.levels, [k]: v } }));
  const active = CATS.filter(([k]) => s.levels[k] !== 'na' && !s.closed.includes(k));
  const missing = active.filter(([k]) => s.levels[k] !== 1);
  const done = CATS.filter(([k]) => s.levels[k] === 1 || s.levels[k] === 'na');
  const closed = CATS.filter(([k]) => s.closed.includes(k));
  const rec = missing[0];
  const action = (k: string, label: string) => {
    if (FIELD.includes(k)) return <button type="button" className="btn quiet small" onClick={() => { setL(k, 1); note(`أُضيف: ${label}`); }}>أضف</button>;
    if (ADD[k]) return <button type="button" className="btn quiet small" onClick={() => addRelative(ADD[k]!)}>أضف</button>;
    return <button type="button" className="btn quiet small" onClick={() => go('invite-list')}>ادعُ قريبًا يكملها</button>;
  };
  return (
    <section className="r1 flow">
      <div className="cmp-head"><Ring value={pct} size={72} /><div><h1 className="title">أصبحت أقرب إلى عائلتك</h1>
        <p className="hint">اكتمال بياناتك وروابط أقاربك. هذا المؤشر خاص بك.</p></div></div>
      {pct == null && <p className="note">أحسنت، لا تذكيرات متبقية. أنت قريب من عائلتك.</p>}
      {rec && <div className="card flow cmp-rec"><b>نقترح الآن: {rec[1]}</b>{action(rec[0], rec[1])}</div>}
      {missing.length > 0 && <><h2 className="subtitle">كن أقرب إلى عائلتك</h2>
        <ul className="cmp-list">{missing.map(([k, label]) => (
          <li key={k}><div className="cmp-row"><b>{label}</b><small>{s.levels[k] === 0.5 ? 'جزئي' : 'ناقص'}</small>{action(k, label)}
            <button type="button" className="btn quiet small" onClick={() => { set(x => ({ closed: [...x.closed, k] })); note(`أُغلق تذكير: ${label}`); }}>انتهيت منها</button></div>
            {Q[k] && <div className="cmp-q"><span>{Q[k]}</span><div className="chips">
              <button type="button" onClick={() => { setL(k, 1); note(`أكّد اكتمال: ${label}`); }}>نعم، جميعهم مسجلون</button>
              {ADD[k] && <button type="button" onClick={() => addRelative(ADD[k]!)}>أضف المزيد</button>}
              <button type="button" onClick={() => { setL(k, 'na'); note(`لا ينطبق: ${label}`); }}>ليس لدي</button>
              <button type="button" onClick={() => { setL(k, 0); note(`لا يعرف: ${label}`); }}>لا أعرف</button>
              <button type="button" onClick={() => note(`أجّل: ${label}`)}>لاحقًا</button></div></div>}
          </li>))}</ul></>}
      {closed.length > 0 && <details className="r1-adv"><summary>تذكيرات أغلقتها ({ar(closed.length)})</summary>
        <ul className="cmp-list">{closed.map(([k, label]) => <li key={k}><div className="cmp-row"><b>{label}</b>
          <button type="button" className="btn quiet small" onClick={() => set(x => ({ closed: x.closed.filter(c => c !== k) }))}>إعادة فتح</button></div></li>)}</ul></details>}
      {done.length > 0 && <details className="r1-adv"><summary>مكتمل ({ar(done.length)})</summary>
        <ul className="con-list">{done.map(([k, label]) => <li key={k}>{label}{s.levels[k] === 'na' ? ' · لا ينطبق' : ' ✓'}</li>)}</ul></details>}
      <div className="card flow"><b>أقاربك ليسوا مجرد أسماء</b>
        <p className="hint">{ar(38)} من أقاربك مسجلون في الشجرة، و{ar(12)} منهم انضموا (مثال). نسبة الانضمام إحصاء مستقل عن مؤشرك.</p>
        <button type="button" className="btn primary small" onClick={() => go('invite-list')}>ادعُ أقاربك الآن</button></div>
      <button type="button" className="btn quiet" onClick={() => go('life-review')}>راجع حالة كبار السن من أقاربك</button>
      <button type="button" className="btn quiet small" onClick={() => go('relatives')}>أقاربك</button>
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
    { t: 'ادعُ أفراد العائلة', done: s.joined > 0, d: s.joined > 0 ? `انضم ${ar(s.joined)}` : s.shared.length ? 'فتحت المشاركة، ولم ينضم أحد بعد' : 'لم تبدأ', go: () => go(s.published ? 'invite-kit' : 'invite-list'), cta: 'ادعُ' },
    { t: 'عرّف بالعائلة وحوكمتها', done: s.about, d: s.about ? 'مكتوب' : 'نبذة ومشرفون', go: () => go('setup'), cta: 'اكتبها' },
  ];
  return (
    <div className={compact ? 'con-card' : 'flow'}>
      {compact && <b>أنت تجمع عائلتكم</b>}
      <ol className="setup-steps">{steps.map(x => <li key={x.t} className={x.done ? 'done' : undefined}><span aria-hidden="true">{x.done ? '✓' : '•'}</span>
        <div><b>{x.t}{x.opt ? ' (اختياري)' : ''}</b><small>{x.d}</small></div>{!x.done && x.go && !(compact && x.t.startsWith('عرّف')) && <button type="button" className="btn quiet small" onClick={x.go}>{x.cta}</button>}</li>)}</ol>
    </div>
  );
}

export function Setup() {
  const s = useStore();
  const [about, setAbout] = useState('');
  return (
    <section className="r1 flow">
      <h1 className="title">أنت تجمع عائلتكم</h1>
      <p className="hint">خطواتك من واقع ما أنجزته فعلًا.</p>
      <SetupSteps />
      {!s.about && <div className="card flow"><b>عرّف بالعائلة وحوكمتها</b>
        <label className="field"><span>نبذة عن العائلة</span><textarea className="textarea" rows={3} value={about} onChange={e => setAbout(e.target.value)} placeholder="أصل العائلة ومنازلها، ومن يشرف على شجرتها" /></label>
        <button type="button" className="btn primary small" disabled={!about.trim()} onClick={() => { set({ about: true }); note('حُفظت نبذة العائلة'); }}>احفظ</button></div>}
      <Back />
    </section>
  );
}
