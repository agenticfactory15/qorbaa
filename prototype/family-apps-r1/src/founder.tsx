// U02, U05 (publish and share) and U07: the founder's intents (app / tree / join), the family search before anything is
// created, the existing-family branch (#234), the methods (GEDCOM, Excel, photo help, manual), the three import stages
// (check → anchor → review and approve, with a draft), real counts at the end, and publishing and inviting.
import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { AppIcon, Back, Confirm, Sim, ar, brandVars } from './ui';
import { banner } from './device';
import { get, go, note, set, start, useStore } from './store';

const STEPS = ['جهّز شجرة العائلة', 'خصص تطبيق العائلة', 'ادعُ أفراد العائلة'];
const FOUNDER = ['app-choice', 'family', 'results', 'existing', 'method', 'account', 'upload', 'anchor', 'review', 'draft', 'import-done', 'photo', 'photo-pending', 'manual', 'wizard', 'publish-pending', 'published', 'invite-kit'];
/** Fixed from the first screen of the app intent; a step is done only by the real state (tree ready, app published). */
export function Stepper() {
  const s = useStore();
  if (s.intent !== 'app' || s.journey !== 'A' || s.previewing || !FOUNDER.includes(s.screen)) return null;
  const at = !s.treeReady ? 1 : !s.published && s.appChoice !== 'general' ? 2 : 3;
  return (
    <ol className="r1-steps" aria-label={`الخطوة ${ar(at)} من ٣`}>{STEPS.map((l, i) => (
      <li key={l} className={i + 1 < at ? 'done' : undefined} aria-current={i + 1 === at ? 'step' : undefined}><b>{i + 1 < at ? '✓' : '١٢٣'[i]}</b>{l}</li>
    ))}</ol>
  );
}

// Synthetic families (D-057). The tribe is shown as distinguishing information, never used to hide a family.
const FAMILIES = [
  { id: 'w1', name: 'الوادي', tribe: 'عنزة', where: 'القصيم', root: 'سليمان بن ناصر', count: 248 },
  { id: 'w2', name: 'الوادي', tribe: 'شمر', where: 'الرياض', root: 'حمد بن علي', count: 61 },
  { id: 'w3', name: 'آل وادي', tribe: '', where: 'الأحساء', root: 'محمد بن صالح', count: 19 },
];
const norm = (x: string) => x.replace(/^(آل|ال)\s*/, '').trim();

/** U02 first screen: the family's name (and tribe, optional). Searching needs no account. */
export function Family() {
  const s = useStore();
  const [name, setName] = useState(s.family);
  const [tribe, setTribe] = useState(s.tribe);
  const title = s.intent === 'app' ? 'لنبدأ بعائلتك' : s.intent === 'tree' ? 'شجرة عائلتك' : 'ابحث عن عائلتك';
  return (
    <section className="r1 flow">
      <h1 className="title">{title}</h1>
      <p className="hint">نبحث أولًا: قد تكون عائلتك في قُربى من قبل، فلا تُنشأ مرتين. البحث لا يحتاج إلى حساب.</p>
      <label className="field"><span>اسم العائلة</span><input value={name} onChange={e => setName(e.target.value)} autoComplete="off" /></label>
      <label className="field"><span>القبيلة <small className="hint">(اختياري)</small></span><input value={tribe} onChange={e => setTribe(e.target.value)} autoComplete="off" /></label>
      <p className="hint">لا نستبعد عائلة لأن قبيلتها المسجلة مختلفة؛ نعرضها لك مع توضيح الفرق.</p>
      <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => { set({ family: name.trim(), tribe: tribe.trim() }); note(`بحث عن عائلة «${name.trim()}»${tribe.trim() ? ` من ${tribe.trim()}` : ''}`); go('results'); }}>ابحث عن عائلتك</button>
      <Back />
    </section>
  );
}

/** The family chosen in the search, kept through the whole journey (name, region, tribe). */
export const famLabel = (s: { family: string; famWhere: string }) => `عائلة ${s.family}${s.famWhere ? ` (${s.famWhere})` : ''}`;

export function Results() {
  const s = useStore();
  const [busy, setBusy] = useState(true);
  const [tries, setTries] = useState(0);
  const [sure, setSure] = useState(false);
  useEffect(() => { setBusy(true); const t = setTimeout(() => setBusy(false), 700); return () => clearTimeout(t); }, [tries]);
  const result = s.searchResult === 'error' && tries > 0 ? 'none' : s.searchResult;
  const newTree = () => { set({ famWhere: '', intoExisting: false }); note('راجع النتائج ولم يجد عائلته؛ يبدأ شجرة جديدة'); go('method'); };
  if (busy) return <section className="r1 flow m-center"><p className="lead" role="status">نبحث عن عائلة {s.family}…</p></section>;
  const found = result === 'one' ? FAMILIES.slice(0, 1) : result === 'multi' ? FAMILIES : [];
  // Exact: the same name and (if typed) the same tribe. Possible: a similar name, or the same name with another tribe.
  const exact = found.filter(f => norm(f.name) === norm(s.family) && f.name === s.family && (!s.tribe || f.tribe === s.tribe));
  const possible = found.filter(f => !exact.includes(f));
  const why = (f: (typeof FAMILIES)[number]) => f.name !== s.family ? `الاسم مشابه: «${f.name}»` : s.tribe && f.tribe !== s.tribe ? `وجدنا عائلة بهذا الاسم، لكن القبيلة المسجلة ${f.tribe ? `«${f.tribe}»` : 'غير مسجلة'}. هل تقصد هذه العائلة؟` : '';
  const pick = (f: (typeof FAMILIES)[number]) => { set({ famWhere: f.where, intoExisting: true }); note(`اختار عائلة ${f.name} (${f.where}${f.tribe ? ` · ${f.tribe}` : ''})`); go('existing'); };
  const Opt = ({ f }: { f: (typeof FAMILIES)[number] }) => (
    <li><button type="button" className="fam-opt" onClick={() => pick(f)}>
      <b>عائلة {f.name}</b><span>{f.where}{f.tribe ? ` · ${f.tribe}` : ''} · الجد الأعلى: {f.root} · {ar(f.count)} فردًا في الشجرة</span>
      {why(f) && <small className="fam-why">{why(f)}</small>}</button></li>);
  return (
    <section className="r1 flow">
      {result === 'error' && <>
        <h1 className="title">تعذّر البحث الآن</h1>
        <p className="alert" role="alert">انقطع الاتصال بالخادم. لم يُحفظ شيء ولم يضع ما كتبته.</p>
        <button type="button" className="btn primary" onClick={() => setTries(t => t + 1)}>أعد المحاولة</button>
      </>}
      {result === 'none' && <>
        <h1 className="title">لم نجد عائلة {s.family} في قُربى</h1>
        <p className="lead">تستطيع أن تبدأ شجرتها الآن، ويكمل معك أقاربك.</p>
        <button type="button" className="btn primary" onClick={newTree}>{s.intent === 'join' ? 'ابدأ شجرة عائلتك' : 'التالي: جهّز شجرة العائلة'}</button>
        <button type="button" className="btn quiet" onClick={() => go('family')}>عدّل البحث</button>
      </>}
      {found.length > 0 && <>
        <h1 className="title">{exact.length ? (found.length === 1 ? 'وجدنا عائلتك' : 'وجدنا أكثر من عائلة') : 'وجدنا عائلات قد تكون عائلتك'}</h1>
        <p className="hint">اختر عائلتك بالمنطقة والقبيلة والجد الأعلى. لا تظهر هنا أسماء الأفراد.</p>
        {exact.length > 0 && <><h2 className="subtitle">مطابقة لبحثك</h2><ul className="fam-list">{exact.map(f => <Opt key={f.id} f={f} />)}</ul></>}
        {possible.length > 0 && <><h2 className="subtitle">قد تكون عائلتك</h2><ul className="fam-list">{possible.map(f => <Opt key={f.id} f={f} />)}</ul></>}
        <button type="button" className="btn quiet" onClick={() => setSure(true)}>ليست عائلتي، أنشئ شجرة جديدة</button>
        <button type="button" className="btn quiet small" onClick={() => go('family')}>عدّل البحث</button>
      </>}
      {sure && <Confirm title="إنشاء شجرة جديدة؟" yes="نعم، ليست أيًّا منها" onNo={() => setSure(false)} onYes={() => { setSure(false); newTree(); }}>
        <p className="hint">راجعت {ar(found.length)} {found.length === 1 ? 'عائلة' : 'عائلات'} بهذا الاسم أو قريبًا منه. إنشاء شجرة ثانية للعائلة نفسها يفرّق أفرادها، فتأكد أنها ليست عائلتك.</p></Confirm>}
      <Back />
    </section>
  );
}

/** An existing family (#234): verify first; a moderator customizes the app, a member joins without admin rights. */
export function Existing() {
  const s = useStore();
  const [first, setFirst] = useState('');
  const [father, setFather] = useState('');
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const check = () => { setState('busy'); setTimeout(() => { setState('done'); set({ signedIn: true, account: true, verified: true, treeReady: true }); note(`تحقق من انتمائه لعائلة ${s.family} (${s.existingRole === 'moderator' ? 'مشرف' : 'عضو'})`); }, 900); };
  const mod = s.existingRole === 'moderator';
  return (
    <section className="r1 flow">
      <h1 className="title">{famLabel(s)} في قُربى</h1>
      {state !== 'done' ? <>
        <p className="lead">لنتعرف عليك — اكتب اسمك واسم والدك لنعثر على مكانك بين أقاربك.</p>
        <label className="field"><span>اسمك الأول</span><input value={first} onChange={e => setFirst(e.target.value)} /></label>
        <label className="field"><span>اسم والدك</span><input value={father} onChange={e => setFather(e.target.value)} /></label>
        <button type="button" className="btn primary" disabled={!first.trim() || !father.trim() || state === 'busy'} onClick={check}>{state === 'busy' ? 'نتحقق…' : 'تحقق'}</button>
        <p className="hint">لا نعرض من في الشجرة قبل التحقق.</p>
        <ol className="vf-states" aria-label="مراحل التحقق"><li className={state === 'busy' ? 'on' : ''}>نطابق اسمك واسم والدك مع الشجرة</li><li>نتأكد من مكانك</li><li>تنضم، أو يُراجع طلبك</li></ol>
      </> : mod && s.intent !== 'join' ? <>
        <p className="note">تحققنا منك: أنت مشرف في {famLabel(s)}، وشجرتها وأعضاؤها جاهزون.{s.intent === 'app' ? ' ليس للعائلة تطبيق بعد.' : ''}</p>
        {s.intent === 'app' && <button type="button" className="btn primary" onClick={() => go('app-choice')}>التالي: تطبيق العائلة</button>}
        <button type="button" className={s.intent === 'app' ? 'btn quiet' : 'btn primary'} onClick={() => { note('يستورد ملفًا إلى شجرة عائلة قائمة: يلزم موضع موثّق'); go('method'); }}>أضف إلى الشجرة القائمة من ملف</button>
        <p className="hint">الاستيراد إلى شجرة قائمة يُربط بموضع موثّق فيها، ولا يُستبدل أي سجل موجود.</p>
      </> : <>
        <p className="note">انضممت إلى عائلة {s.family}.{mod ? '' : ' الانضمام لا يمنح صلاحية الإدارة.'}</p>
        {s.intent === 'app' && !mod && <><p className="hint">إنشاء تطبيق العائلة من صلاحية مشرفيها. تستطيع أن تقترحه عليهم.</p>
          <button type="button" className="btn primary" onClick={() => { note('أُرسل اقتراح إنشاء تطبيق العائلة إلى مشرفيها'); banner('أُرسل اقتراحك', 'يصل إلى مشرفي العائلة'); }}>اقترح تطبيق العائلة على المشرفين</button></>}
        <button type="button" className={s.intent === 'app' && !mod ? 'btn quiet' : 'btn primary'} onClick={() => go('real:/tree')}>اعرض مكانك في الشجرة</button>
      </>}
      <Back />
    </section>
  );
}

const METHODS: { k: 'ged' | 'excel' | 'photo' | 'manual'; t: string; d: string }[] = [
  { k: 'ged', t: 'ملف GEDCOM', d: 'من برامج الأنساب. تُستورد الأسماء والصلات دون إعادة إدخال.' },
  { k: 'excel', t: 'ملف Excel', d: 'جدول بالأسماء والآباء. نزّل القالب إن لم يكن لديك ملف مرتب.' },
  { k: 'photo', t: 'صورة لشجرة العائلة', d: 'نساعدك في تحويلها إلى شجرة رقمية. ليست استيرادًا تلقائيًا.' },
  { k: 'manual', t: 'ابدأ بنفسك', d: 'أضف نفسك وأباك وجدك، ثم أكملها مع أقاربك.' },
];
export function Method() {
  const s = useStore();
  const pick = (m: (typeof METHODS)[number]['k']) => {
    set({ method: m }); note(`اختار طريقة: ${METHODS.find(x => x.k === m)!.t}`);
    const next = m === 'photo' ? 'photo' : m === 'manual' ? 'manual' : 'upload';
    go(get().account ? next : 'account');
  };
  return (
    <section className="r1 flow">
      <h1 className="title">انقل شجرة عائلتك إلى قُربى</h1>
      <p className="hint">عائلة {s.family}. اختر ما لديك:</p>
      {METHODS.map(m => <button key={m.k} type="button" className="fam-opt" onClick={() => pick(m.k)}><b>{m.t}</b><span>{m.d}</span></button>)}
      {s.draftSaved && <button type="button" className="btn quiet" onClick={() => go('draft')}>لديك مسودة استيراد محفوظة</button>}
      <Back />
    </section>
  );
}

/** The account is saved before anything is uploaded or written (U02). The intent survives the sign-in. */
export function Account() {
  const s = useStore();
  const done = (how: string) => {
    set({ account: true, signedIn: true }); note(`حُفظ الحساب (${how}) قبل الرفع — محاكاة`);
    go(s.method === 'photo' ? 'photo' : s.method === 'manual' ? 'manual' : 'upload');
  };
  return (
    <section className="r1 flow m-center">
      <h1 className="title">احفظ حسابك قبل أن نبدأ</h1>
      <p className="lead">احفظ حسابك لتعود إليه بسهولة من أي جوال، وتبقى أخبارك وعلاقاتك وبياناتك معك.</p>
      <p className="hint">نحفظ الشجرة باسمك، فتستطيع إكمالها لاحقًا من حيث توقفت.</p>
      <button type="button" className="btn primary" onClick={() => done('Google')}>المتابعة باستخدام Google</button>
      <button type="button" className="btn quiet" onClick={() => done('البريد')}>البريد الإلكتروني</button>
      <Back />
    </section>
  );
}

const SAMPLE = ['سليمان بن ناصر', 'عبدالرحمن بن سليمان', 'خالد بن سليمان', 'فيصل بن عبدالرحمن'];
const GARBLED = ['ÓáíãÇä Èä äÇÕÑ', 'ÚÈÏÇáÑÍãä Èä ÓáíãÇä', 'ÎÇáÏ Èä ÓáíãÇä', 'ÝíÕá Èä ÚÈÏÇáÑÍãä'];
/** Stage 1: upload and check (encoding confirmation for GEDCOM; the template for Excel). */
export function Upload() {
  const s = useStore();
  const [stage, setStage] = useState<'pick' | 'read' | 'names' | 'ok'>('pick');
  const [fixed, setFixed] = useState(false);
  const file = s.method === 'excel' ? `شجرة ${s.family}.xlsx` : `${s.family}.ged`;
  const read = () => { setStage('read'); note(`رُفع «${file}» (محاكاة منتقي الملفات)`); setTimeout(() => setStage(s.encoding === 'bad' && s.method !== 'excel' ? 'names' : 'ok'), 900); };
  return (
    <section className="r1 flow">
      <p className="r1-stage">المرحلة ١ من ٣ · ارفع الملف وافحصه</p>
      <h1 className="title">{s.method === 'excel' ? 'ارفع ملف Excel' : 'ارفع ملف GEDCOM'}</h1>
      {stage === 'pick' && <>
        {s.method === 'excel' && <button type="button" className="btn quiet small" onClick={() => banner('القالب', 'نُزّل قالب Excel (محاكاة)')}>نزّل قالب Excel</button>}
        <button type="button" className="fam-opt" onClick={read}><b>{file}</b><span>اختر الملف من جوالك <Sim>منتقي الملفات</Sim></span></button>
      </>}
      {stage === 'read' && <p className="note" role="status">نقرأ «{file}» ونفحصه…</p>}
      {stage === 'names' && <>
        <p className="lead">هل تظهر الأسماء صحيحة؟</p>
        <ul className="con-list">{(fixed ? SAMPLE : GARBLED).map(n => <li key={n} dir={fixed ? 'rtl' : 'ltr'}>{n}</li>)}</ul>
        {!fixed ? <button type="button" className="btn primary" onClick={() => { setFixed(true); note('أُعيدت القراءة بترميز Windows-1256'); }}>لا، الأسماء غير مقروءة</button>
          : <button type="button" className="btn primary" onClick={() => setStage('ok')}>نعم، الأسماء صحيحة الآن</button>}
        <p className="hint">قرأنا الملف أولًا بترميز UTF-8. إن لم تُقرأ الأسماء نعيد القراءة بترميز Windows-1256.</p>
      </>}
      {stage === 'ok' && <>
        <div className="con-card tone-ok"><b>الملف سليم</b><p>{ar(1264)} شخصًا · ٧ أجيال · ٣ ملاحظات للمراجعة</p></div>
        {s.method === 'excel' && <ul className="col-check" aria-label="أعمدة الملف"><li className="ok">الاسم ✓</li><li className="ok">اسم الأب ✓</li><li className="ok">الجنس ✓</li><li className="ok">اسم الأم ✓ <small>(اختياري)</small></li><li>تاريخ الميلاد — <small>غير موجود، يُكمل لاحقًا</small></li></ul>}
        <button type="button" className="btn primary" onClick={() => go('anchor')}>التالي: أين أنت في الشجرة؟</button>
      </>}
      <Back />
    </section>
  );
}

/** Stage 2: the anchor — where the founder is in the file (self, a verified relative, absent, ambiguous). */
export function Anchor() {
  const s = useStore();
  const [q, setQ] = useState('عبدالرحمن بن سليمان');
  const [rel, setRel] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const hits = s.similarNames ? ['عبدالرحمن بن سليمان بن ناصر (مواليد ١٣٩٥)', 'عبدالرحمن بن سليمان بن حمد (مواليد ١٤٠٢)'] : ['عبدالرحمن بن سليمان بن ناصر (مواليد ١٣٩٥)'];
  const anchor = (how: string) => { note(`ثُبّت موضع المؤسس: ${how}`); go('review'); };
  return (
    <section className="r1 flow">
      <p className="r1-stage">المرحلة ٢ من ٣ · مكانك في الشجرة{s.intoExisting ? ` · استيراد إلى ${famLabel(s)}` : ''}</p>
      <h1 className="title">أين أنت في شجرة العائلة؟</h1>
      <label className="field"><span>ابحث عن اسمك في الملف</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
      {hits.length > 1 && <p className="note">وجدنا أكثر من شخص بهذا الاسم. اختر بالجد وسنة الميلاد.</p>}
      <ul className="fam-list">{hits.map(h => <li key={h}><button type="button" className="fam-opt" onClick={() => anchor('نعم، هذا أنا')}><b>{h}</b><span>نعم، هذا أنا</span></button></li>)}</ul>
      {!rel ? <button type="button" className="btn quiet" onClick={() => setRel(true)}>لست في الملف، لكن قريبي فيه</button> : <div className="card flow">
        <p className="hint">اختر قريبًا موثّقًا في الملف وصلتك به، فنضيفك بعد الاعتماد.</p>
        <button type="button" className="fam-opt" onClick={() => anchor('عبر قريب موثّق (أبي: سليمان بن ناصر)')}><b>سليمان بن ناصر</b><span>أبي</span></button>
      </div>}
      {!blocked ? <button type="button" className="btn quiet small" onClick={() => s.intoExisting ? setBlocked(true) : anchor('لم يحدد مكانه (يُحدد لاحقًا)')}>لا أنا ولا أقاربي في الملف</button>
        : <div className="alert" role="alert"><b>لا يمكن ربط هذا الملف بشجرة {famLabel(s)} دون موضع موثّق.</b>
          <p>الاستيراد إلى عائلة قائمة يحتاج شخصًا موثّقًا في الشجرة يُربط عنده الملف (أنت أو قريب موثّق)، حتى لا تُنشأ فروع مكررة أو منفصلة.</p>
          <button type="button" className="btn quiet small" onClick={() => setBlocked(false)}>اختر قريبًا موثّقًا</button>
          <button type="button" className="btn quiet small" onClick={() => { note('أُرسل الملف إلى مشرفي العائلة ليحددوا موضعه (لم يُستورد شيء)'); banner('أُرسل إلى المشرفين', 'لم يُستورد شيء بعد'); }}>أرسله إلى مشرفي العائلة ليحددوا موضعه</button></div>}
      <Back />
    </section>
  );
}

const FN = ['سليمان', 'عبدالرحمن', 'خالد', 'فيصل', 'ناصر', 'محمد', 'عبدالله', 'سعد', 'إبراهيم', 'حمد', 'نورة', 'منيرة', 'سارة', 'هيا', 'لطيفة', 'مها'];
type Cat = 'ready' | 'matched' | 'review' | 'dup' | 'deferred' | 'excluded';
/** The categories of the review (the owner's list). Each says what it holds and what can be done with it. */
const CATS_R: { k: Cat | 'all'; t: string; d: string }[] = [
  { k: 'all', t: 'جميع الأسماء', d: 'كل من في الملف. للبحث عن اسم بعينه.' },
  { k: 'ready', t: 'جاهزون للإضافة', d: 'أسماء سليمة تُضاف كما هي. لا تحتاج مراجعتك، ويمكنك تأجيل أو استبعاد أي منها.' },
  { k: 'matched', t: 'مطابقون لسجلات موجودة', d: 'لهم سجل في قُربى من قبل، فيُربطون به بدل إنشاء سجل ثانٍ. أكّد المطابقة أو قل «ليس هو».' },
  { k: 'review', t: 'يحتاجون مراجعة', d: 'حالات تحتاج قرارك: اسم ناقص أو ملتبس، أو شخص من خارج النسب. أضفه أو أجّله أو استبعده.' },
  { k: 'dup', t: 'مكررون أو محتمل تكرارهم', d: 'اسمان متشابهان في الملف. ادمجهما، أو قل إنهما شخصان مختلفان.' },
  { k: 'deferred', t: 'مؤجلون', d: 'لا يُضافون الآن، ويبقون في المسودة لتراجعهم لاحقًا.' },
  { k: 'excluded', t: 'مستبعدون', d: 'لا يُستوردون. يمكنك إعادة أي منهم.' },
];
const REASONS = ['اسم الأب غير مكتمل', 'اسم ملتبس: يحتمل شخصين في الشجرة', 'زوجة من عائلة أخرى (ليست من النسب): تُضاف بعائلتها الأصلية، ولا تُنشأ عائلة جديدة', 'له ٣ أبناء في الملف يعتمدون عليه'];
// The synthetic file (D-057): 1264 rows = 1110 ready + 120 matched + 16 to review + 10 possible duplicates + 8 excluded.
const seedRows = (family: string): { id: number; n: string; k: Cat; why: string }[] => Array.from({ length: 1264 }, (_, i) => {
  const k: Cat = i % 158 === 7 ? 'excluded' : i % 79 === 3 ? 'review' : i % 126 === 6 ? 'dup' : i % 10 === 4 && i < 1234 ? 'matched' : 'ready';
  return { id: i, n: `${FN[i % 16]} بن ${FN[(i * 7 + 3) % 10]} ${family}`, k, why: k === 'review' ? REASONS[i % 4]! : k === 'dup' ? `يشبه «${FN[i % 16]} بن ${FN[(i * 7 + 3) % 10]}» في السطر ${ar(i + 2)}` : k === 'excluded' ? 'سطر فارغ أو بلا اسم' : k === 'matched' ? 'له سجل في قُربى (المطابقة بالأب والجد)' : '' };
});
type Row = ReturnType<typeof seedRows>[number];
const fixCount = (rows: Row[]) => { const c: Record<string, number> = rows.reduce<Record<string, number>>((a, r) => ((a[r.k] = (a[r.k] ?? 0) + 1), a), {}); c.all = rows.length; return c; };

/** Stage 3: a summary and categories; the review is for the cases that need a decision, not paging through every name. */
export function Review() {
  const s = useStore();
  const [rows, setRows] = useState(() => seedRows(s.family));
  const counts = useMemo(() => fixCount(rows), [rows]);
  const [cat, setCat] = useState<Cat | 'all' | null>(null);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(30);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState(true);
  const [last, setLast] = useState<{ ids: number[]; from: Record<number, Cat>; text: string } | null>(null);
  const decide = (r: Row, to: Cat, text: string) => {
    const ids = [r.id, ...(r.why.startsWith('له ٣ أبناء') && (to === 'excluded' || to === 'deferred') ? [r.id + 1, r.id + 2, r.id + 3] : [])];
    setLast({ ids, from: Object.fromEntries(rows.filter(x => ids.includes(x.id)).map(x => [x.id, x.k])), text }); setRows(rs => rs.map(x => ids.includes(x.id) ? { ...x, k: to } : x));
    note(`قرار في المراجعة: ${r.n} — ${text}${ids.length > 1 ? ` (ومعه ${ar(ids.length - 1)} يعتمدون عليه)` : ''}`);
  };
  const undo = () => { if (!last) return; setRows(rs => rs.map(x => last.ids.includes(x.id) ? { ...x, k: last.from[x.id] ?? x.k } : x)); note('تراجع عن آخر قرار'); setLast(null); };
  const list = rows.filter(r => cat && (cat === 'all' || r.k === cat) && (!q || r.n.includes(q)));
  const toDecide = (counts.review ?? 0) + (counts.dup ?? 0);
  const approve = () => {
    setBusy(true);
    setTimeout(() => {
      const imported = { total: rows.length, added: counts.ready ?? 0, linked: counts.matched ?? 0, deferred: (counts.deferred ?? 0) + toDecide, skipped: counts.excluded ?? 0 };
      set({ imported, treeReady: true, draftSaved: false }); note(`اعتُمد الاستيراد كاملًا: أُضيف ${imported.added}، رُبط ${imported.linked}، أُجّل ${imported.deferred}، استُبعد ${imported.skipped}`);
      go('import-done');
    }, 1200);
  };
  const Act = ({ r }: { r: Row }) => {
    const b = (t: string, to: Cat) => <button type="button" className="btn quiet small" onClick={() => decide(r, to, t)}>{t}</button>;
    if (r.k === 'matched') return <>{b('أكّد المطابقة', 'ready')}{b('ليس هو', 'review')}</>;
    if (r.k === 'review') return <>{b('أضفه', 'ready')}{b('أجّله', 'deferred')}{b('استبعده', 'excluded')}</>;
    if (r.k === 'dup') return <>{b('ادمجهما', 'excluded')}{b('شخصان مختلفان', 'ready')}</>;
    if (r.k === 'deferred' || r.k === 'excluded') return b(r.k === 'deferred' ? 'أعده إلى المراجعة' : 'أعده', r.k === 'deferred' ? 'review' : 'ready');
    return <>{b('أجّله', 'deferred')}{b('استبعده', 'excluded')}</>;
  };
  return (
    <section className="r1 flow">
      <p className="r1-stage">المرحلة ٣ من ٣ · راجع واعتمد</p>
      <h1 className="title">راجع واعتمد</h1>
      <p className="lead">{ar(counts.all ?? 0)} اسمًا في الملف. {toDecide ? <>تحتاج <b>{ar(toDecide)}</b> حالة قرارك فقط، والباقي جاهز.</> : 'لا حالات تنتظر قرارك.'}</p>
      <p className="hint">اخترنا لك الإعدادات الآمنة: لا يُستبدل أي سجل موجود، ويُربط المطابق، وما لم تقرر فيه يُؤجّل ولا يُضاف.</p>
      <div className="imp-cats" role="tablist" aria-label="فئات الأسماء">{CATS_R.map(c => (
        <button key={c.k} type="button" role="tab" aria-selected={cat === c.k} className={`imp-cat${(c.k === 'review' || c.k === 'dup') && counts[c.k] ? ' need' : ''}`} onClick={() => { setCat(c.k); setQ(''); setShown(30); }}>
          <b>{ar(counts[c.k] ?? 0)}</b><span>{c.t}</span></button>))}</div>
      {!cat && <p className="note">{toDecide ? 'ابدأ بفئتي «يحتاجون مراجعة» و«مكررون»؛ لا يلزمك مراجعة الأسماء السليمة.' : 'كل الأسماء جاهزة. اعتمد الاستيراد، أو اختر فئة لتطّلع عليها.'}</p>}
      {cat && <div className="card flow imp-panel">
        <p className="hint"><b>{CATS_R.find(c => c.k === cat)!.t}:</b> {CATS_R.find(c => c.k === cat)!.d}</p>
        <label className="field"><span>ابحث في هذه الفئة</span><input value={q} onChange={e => { setQ(e.target.value); setShown(30); }} /></label>
        <p className="hint" role="status">{ar(list.length)} اسمًا{list.length > shown ? ` · يظهر أول ${ar(shown)}` : ''}</p>
        {list.length === 0 && <p className="hint">لا أسماء في هذه الفئة.</p>}
        <ul className="imp-rows">{list.slice(0, shown).map(r => <li key={r.id}><div><span>{r.n}</span>{r.why && <small>{r.why}</small>}{cat === 'all' && <small className="tag">{CATS_R.find(c => c.k === r.k)!.t}</small>}</div><div className="row-actions"><Act r={r} /></div></li>)}</ul>
        {list.length > shown && <button type="button" className="btn quiet small" onClick={() => setShown(n => n + 100)}>اعرض المزيد</button>}
      </div>}
      {last && <p className="note" role="status">{last.text}{last.ids.length > 1 ? ` ومعه ${ar(last.ids.length - 1)} يعتمدون عليه` : ''}. الخطة محدّثة. <button type="button" className="btn quiet small" onClick={undo}>تراجع</button></p>}
      <details className="r1-adv"><summary>ماذا يحدث لكل شخص بعد الاعتماد؟</summary>
        <ul className="hint"><li><b>جديد:</b> يُنشأ سجله من الملف مباشرة، دون أن يُطلب من الأقارب تأكيده واحدًا واحدًا.</li>
          <li><b>مطابق:</b> يُربط بسجله الموجود، ولا يُنسخ.</li>
          <li><b>عند انضمامه:</b> يطالب كل شخص بمكانه وحسابه بعد التحقق منه.</li>
          <li><b>من ليس في الشجرة:</b> يمر نسبه بحوكمة العائلة قبل إثباته.</li></ul></details>
      <details className="r1-adv"><summary>خيارات متقدمة</summary>
        <label className="choice-item"><input type="checkbox" checked={dup} onChange={e => { setDup(e.target.checked); setStale(true); }} />استبعد التكرارات المتطابقة داخل الملف</label>
      </details>
      {stale && <div className="alert" role="alert">تغيّرت الخيارات، فالخطة المعروضة قديمة. حدّثها قبل الاعتماد.
        <button type="button" className="btn quiet small" onClick={() => { setStale(false); note('حُدّثت خطة الاستيراد'); }}>حدّث الخطة</button></div>}
      <div className="r1-next sticky">
        <p className="hint" role="status">الخطة: يُضاف {ar(counts.ready ?? 0)} · يُربط {ar(counts.matched ?? 0)} · يُؤجّل {ar((counts.deferred ?? 0) + toDecide)} · يُستبعد {ar(counts.excluded ?? 0)}</p>
        <button type="button" className="btn primary" disabled={stale || busy} onClick={approve}>{busy ? 'نعتمد الاستيراد…' : 'اعتمد الاستيراد'}</button>
        <button type="button" className="btn quiet small" disabled={busy} onClick={() => { set({ draftSaved: true }); note('حُفظت مسودة الاستيراد على الخادم (لا تُحفظ الأسماء في المتصفح)'); go('draft'); }}>احفظ مسودة وأكمل لاحقًا</button>
        <p className="hint">يُعتمد الاستيراد كاملًا أو لا يُعتمد منه شيء.</p>
      </div>
    </section>
  );
}

export function Draft() {
  const s = useStore();
  const [expired, setExpired] = useState(false);
  const [ask, setAsk] = useState(false);
  return (
    <section className="r1 flow m-center">
      {!expired ? <>
        <h1 className="title">حُفظت مسودة الاستيراد</h1>
        <p className="lead">استكملها خلال ١٤ يومًا.</p>
        <button type="button" className="btn primary" onClick={() => go('review')}>أكمل المراجعة</button>
        <button type="button" className="btn quiet" onClick={() => setAsk(true)}>احذف المسودة</button>
        <button type="button" className="btn quiet small" onClick={() => setExpired(true)}><Sim>مرور ١٤ يومًا</Sim></button>
      </> : <>
        <h1 className="title">انتهت مدة المسودة</h1>
        <p className="lead">حُذفت المسودة بعد ١٤ يومًا. ارفع الملف من جديد متى شئت.</p>
        <button type="button" className="btn primary" onClick={() => { set({ draftSaved: false }); go('method'); }}>ارفع الملف من جديد</button>
      </>}
      {ask && <Confirm title="حذف مسودة الاستيراد؟" yes="احذف" danger onNo={() => setAsk(false)} onYes={() => { set({ draftSaved: false }); note('حُذفت مسودة الاستيراد'); setAsk(false); go('method'); }}>
        <p className="hint">لن يُحذف شيء من شجرة عائلة {s.family}، فقط هذه المسودة.</p></Confirm>}
    </section>
  );
}

/** The end of the tree step: the real counts, a safe undo, and the next step by the intent. */
export function ImportDone() {
  const s = useStore();
  const im = s.imported;
  const [undo, setUndo] = useState(false);
  if (!im) return <section className="r1 flow"><p className="alert">لم يُعتمد استيراد بعد.</p><Back /></section>;
  return (
    <section className="r1 flow">
      <h1 className="title">{im.manual ? `بدأت شجرة ${famLabel(s)}` : `انتقلت شجرة ${famLabel(s)} إلى قُربى`}</h1>
      <div className="con-grid">
        <div className="con-stat"><b>{ar(im.added)}</b><span>أُضيفوا</span></div>
        {!im.manual && <><div className="con-stat"><b>{ar(im.linked)}</b><span>رُبطوا بسجلات موجودة</span></div>
          <div className="con-stat"><b>{ar(im.deferred)}</b><span>أُجّلوا للمراجعة</span></div>
          <div className="con-stat"><b>{ar(im.skipped)}</b><span>لم يُستوردوا</span></div></>}
      </div>
      {!im.manual && im.deferred > 0 && <p className="hint">المؤجلون محفوظون في المسودة، تراجعهم متى شئت من «اكتمال بياناتك».</p>}
      {s.intent === 'app' ? <>
        <button type="button" className="btn primary" onClick={() => go('app-choice')}>التالي: تطبيق العائلة</button>
        <button type="button" className="btn quiet" onClick={() => go('real:/tree')}>اعرض الشجرة</button>
      </> : <>
        <p className="lead">الخطوة التالية: ادعُ عائلتك برابط واحد.</p>
        <button type="button" className="btn primary" onClick={() => { set({ appChoice: s.published ? 'app' : 'general' }); go('invite-kit'); }}>ادعُ عائلتك برابط واحد</button>
        <button type="button" className="btn quiet" onClick={() => go('invite-list')}>دعوات شخصية لأقارب محددين</button>
        <button type="button" className="btn quiet" onClick={() => go('relatives')}>أكمل أقاربك المباشرين</button>
        <button type="button" className="btn quiet small" onClick={() => go('real:/tree')}>اعرض الشجرة</button>
        <div className="card flow r1-appcard"><b>لعائلتكم تطبيق خاص باسمها (اختياري)</b><p className="hint">أنت مشرف هذه الشجرة، فتستطيع إنشاء تطبيقها متى شئت.</p>
          <button type="button" className="btn gold small" onClick={() => { set({ intent: 'app', journey: 'A' }); go('app-choice'); }}>أنشئ تطبيق عائلتكم</button></div>
      </>}
      {!im.manual && <button type="button" className="btn quiet small danger-text" onClick={() => setUndo(true)}>تراجع عن هذا الاستيراد</button>}
      {undo && <Confirm title="التراجع عن الاستيراد؟" yes="تراجع عن الاستيراد" danger onNo={() => setUndo(false)} onYes={() => { setUndo(false); set({ imported: null, treeReady: false }); note(`تراجع عن الاستيراد: حُذف ${im.added} سجلًا أنشأها هذا الاستيراد، وفُكّ ربط ${im.linked} (لم يُمس أي سجل كان موجودًا)`); go('method'); }}>
        <p className="hint">يُحذف ما أنشأه هذا الاستيراد فقط ({ar(im.added)} سجلًا)، ويُفك ربط {ar(im.linked)} سجلًا دون المساس بها. لا يُمس أي سجل كان موجودًا قبله أو عدّله أحد بعده.</p></Confirm>}
    </section>
  );
}

/** After the tree: the standalone family app or general Qorbaa. The app is never mandatory; invites go on either way. */
export function AppChoice() {
  const s = useStore();
  return (
    <section className="r1 flow">
      <h1 className="title">شجرة {famLabel(s)} جاهزة</h1>
      <p className="lead">كيف تريد أن يجتمع أفراد عائلتكم؟</p>
      <button type="button" className="fam-opt choice-card" onClick={() => { set({ appChoice: 'app' }); note('اختار: تطبيق العائلة المستقل'); go('wizard'); }}>
        <AppIcon c={s.draft} size={44} /><b>خصص تطبيق العائلة المستقل</b><span>تطبيق باسم عائلتكم وأيقونتها على جوالاتهم. جاهز بإعدادات مناسبة، تعتمده كما هو أو تخصصه.</span></button>
      <button type="button" className="fam-opt choice-card" onClick={() => { set({ appChoice: 'general' }); note('اختار: البقاء على قُربى العام (يمكن إنشاء التطبيق لاحقًا)'); go('invite-kit'); }}>
        <b>اكتفِ بقُربى العام الآن</b><span>تجتمع عائلتكم في قُربى بكل خدماته. تستطيع إنشاء التطبيق المستقل لاحقًا من إعدادات العائلة.</span></button>
      <p className="hint">في الحالتين تدعو عائلتك برابط واحد، ويجد كل قريب مكانه في الشجرة.</p>
      <Back />
    </section>
  );
}

export function Photo() {
  const s = useStore();
  return (
    <section className="r1 flow">
      <h1 className="title">صورة لشجرة العائلة</h1>
      <p className="lead">نساعدك في تحويلها إلى شجرة رقمية. يراجعها فريق مختص، ثم تعتمد النتيجة قبل إضافتها.</p>
      <button type="button" className="fam-opt" onClick={() => { set({ photoPending: true }); note('أُرسلت صورة الشجرة لطلب المساعدة (لم يُستورد أحد)'); go('photo-pending'); }}><b>شجرة {s.family}.jpg</b><span>اختر الصورة <Sim>منتقي الصور</Sim></span></button>
      <Back />
    </section>
  );
}
export function PhotoPending() {
  return (
    <section className="r1 flow m-center">
      <h1 className="title">استلمنا صورة الشجرة</h1>
      <p className="note">الطلب قيد المعالجة. لم يُضف أحد إلى الشجرة بعد، ونخبرك حين تجهز النتيجة لتراجعها.</p>
      <button type="button" className="btn primary" onClick={() => go('manual')}>ابدأ بنفسك في الأثناء</button>
      <button type="button" className="btn quiet" onClick={() => go('public')}>أكمل لاحقًا</button>
    </section>
  );
}

export function Manual() {
  const s = useStore();
  const [me, setMe] = useState('عبدالرحمن');
  const [f, setF] = useState('سليمان');
  const [g, setG] = useState('');
  const create = () => {
    const n = 2 + (g.trim() ? 1 : 0);
    set({ imported: { total: n, added: n, linked: 0, deferred: 0, skipped: 0, manual: true }, treeReady: true });
    note(`أُنشئت شجرة عائلة ${s.family} يدويًا (${n} أفراد)`); go('import-done');
  };
  return (
    <section className="r1 flow">
      <h1 className="title">ابدأ شجرة عائلة {s.family}</h1>
      <p className="hint">ابدأ بنفسك وأبيك، ثم يكمل أقاربك ما يعرفون.</p>
      <label className="field"><span>اسمك</span><input value={me} onChange={e => setMe(e.target.value)} /></label>
      <label className="field"><span>اسم والدك</span><input value={f} onChange={e => setF(e.target.value)} /></label>
      <label className="field"><span>اسم جدك <small className="hint">(اختياري)</small></span><input value={g} onChange={e => setG(e.target.value)} /></label>
      <button type="button" className="btn primary" disabled={!me.trim() || !f.trim()} onClick={create}>أنشئ الشجرة</button>
      <Back />
    </section>
  );
}

/** Publishing (simulated server): a new version; the first publish leads to the congratulations. */
export function publishNow() {
  const x = get();
  const first = !x.published;
  const v = (x.versions[0]?.v ?? 0) + 1;
  set({ live: x.draft, published: true, versions: [{ v, at: 'اليوم', by: 'عبدالرحمن', note: first ? 'النشر الأول' : 'تعديل الهوية', config: x.draft }, ...x.versions] });
  note(first ? `نُشر التطبيق على ${x.draft.slug}.qorbaa.com (النسخة ${v})` : `نُشرت التعديلات (النسخة ${v})`);
  go(first ? 'published' : 'console');
}
export function PublishPending() {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  return (
    <section className="r1 flow m-center" style={brandVars(s.draft)}>
      <AppIcon c={s.draft} size={80} />
      <h1 className="title">طلب النشر قيد المعالجة</h1>
      <p className="note">لم يُنشر التطبيق بعد. نجهّز عنوانه وأيقوناته، ونخبرك عند الجاهزية.</p>
      <button type="button" className="btn primary" disabled={busy} onClick={() => { setBusy(true); setTimeout(() => { set({ publishResult: 'ok' }); publishNow(); }, 900); }}>{busy ? 'نتحقق…' : 'تحقق من الحالة'}</button>
    </section>
  );
}

/** «ادخل إلى تطبيق عائلتكم»: the family community itself (admins reach the console from inside it). */
export function enterApp() {
  const x = get();
  if (x.published) { set({ host: 'family', chrome: 'standalone', previewing: false }); note('دخل إلى تطبيق عائلته'); }
  else { set({ host: 'qorbaa', chrome: 'browser' }); note('دخل إلى مجتمع عائلته في قُربى'); }
  go('real:/feed');
}

export function Published() {
  const s = useStore();
  const c = s.live;
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <div className="r1-done"><AppIcon c={c} size={96} />
        <h1 className="title">مبروك! أصبح لعائلتكم تطبيقها الخاص</h1>
        <p className="lead">أنت بدأت المبادرة، والآن حان وقت جمع أفراد عائلتكم.</p>
        <p className="hint" dir="ltr">{c.slug}.qorbaa.com</p></div>
      <button type="button" className="btn primary" onClick={() => go('invite-kit')}>التالي: ادعُ أفراد العائلة</button>
      <button type="button" className="btn quiet" onClick={enterApp}>ادخل إلى تطبيق عائلتكم</button>
    </section>
  );
}

const QurbaMarkBox = () => <span className="qm-box" aria-hidden="true">قُربى</span>;
export const PUBLIC_INVITE = 'السلام عليكم ورحمة الله وبركاته 🌹 أبشركم، أصبح لعائلتنا تطبيق خاص باسمها، يجمع شجرة العائلة وأخبارنا ومناسباتنا ولقاءاتنا. لكل واحد منكم حسابه الخاص، يشارك من خلاله أخباره، ويتواصل مع أقاربه ويساهم في استكمال شجرة العائلة. حياكم الله جميعًا.';
/** Sharing never sends by itself: WhatsApp opens with the editable text; opening the share is not «sent». */
export function InviteKit() {
  const s = useStore();
  const c = s.live;
  const app = s.published;
  const link = app ? `https://${c.slug}.qorbaa.com/f/${c.slug}` : `https://qorbaa.com/j/${c.slug}`;
  const [text, setText] = useState(app ? c.message : PUBLIC_INVITE.replace('أصبح لعائلتنا تطبيق خاص باسمها، يجمع', 'أصبحت شجرة عائلتنا في قُربى، تجمع'));
  const [qr, setQr] = useState('');
  useEffect(() => { void QRCode.toString(link, { type: 'svg', margin: 1, color: { dark: c.primary, light: '#FFFFFF' } }).then(setQr); }, [link, c.primary]);
  const opened = s.shared.includes('family-link');
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <h1 className="title">ادعُ أفراد العائلة</h1>
      <p className="hint">رابط واحد للعائلة: يفتحه القريب، {app ? 'فيثبّت التطبيق ' : ''}ويجد مكانه في الشجرة بعد التحقق.</p>
      <label className="field"><span>نص الدعوة <small className="hint">(عدّله كما تشاء)</small></span><textarea className="textarea" rows={5} value={text} onChange={e => setText(e.target.value)} /></label>
      <p className="subtitle">كيف يظهر الرابط في واتساب</p>
      {app ? <div className="wa-preview"><AppIcon c={c} size={56} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
        : <div className="wa-preview"><QurbaMarkBox /><div><b>عائلة {s.family} في قُربى</b><span>انضم إلى شجرة عائلتك ومجتمعها</span><small dir="ltr">qorbaa.com</small></div></div>}
      <p className="hint">معاينة الرابط: {app ? 'اسم التطبيق وشعاره' : 'اسم العائلة وشعار قُربى'} فقط، دون أي اسم أو بيانات شخصية.</p>
      <button type="button" className="btn primary" onClick={() => { set(x => ({ shared: [...new Set([...x.shared, 'family-link'])] })); note('فُتحت نافذة المشاركة في واتساب بالنص والرابط (لا يعني أنها أُرسلت)'); banner('واتساب', 'تُفتح نافذة المشاركة بالنص، وأنت من يختار ويرسل (محاكاة)'); }}>شارك عبر واتساب</button>
      {opened && <><p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت؛ يظهر أثرها حين ينضم أقاربك.</p>
        <button type="button" className="btn primary" onClick={enterApp}>{app ? 'ادخل إلى تطبيق عائلتكم' : 'ادخل إلى مجتمع عائلتكم'}</button></>}
      <button type="button" className="btn quiet" onClick={() => { note('نُسخ نص الدعوة والرابط'); banner('نُسخ', 'النص والرابط في الحافظة'); }}>انسخ النص والرابط</button>
      <div className="r1-qr" dangerouslySetInnerHTML={{ __html: qr }} role="img" aria-label="رمز QR لرابط العائلة" />
      <button type="button" className="btn quiet" onClick={() => banner('تنزيل', 'حُفظ رمز QR صورةً للطباعة (محاكاة)')}>نزّل رمز QR للطباعة</button>
      <button type="button" className="btn quiet" onClick={() => go('invite-list')}>دعوات شخصية لأقارب محددين</button>
      {app && <div className="card flow"><b>جرّب ما يراه القريب</b><p className="hint">افتح الرابط كما يفتحه أول قريب من واتساب حتى ينضم.</p>
        <button type="button" className="btn quiet small" onClick={() => start('C')}>افتح الرابط كما يراه القريب</button></div>}
      <button type="button" className="btn quiet small" onClick={() => go('setup')}>أنت تجمع عائلتكم: ما الخطوة التالية؟</button>
    </section>
  );
}

/** Journey B: an existing moderator meets the offer inside the family's settings (no tree or members redone). */
export function ModeratorOffer() {
  const s = useStore();
  if (s.journey !== 'B' || s.published || s.screen !== 'real' || s.previewing) return null;
  return (
    <div className="r1 r1-offer" role="region" aria-label="تطبيق العائلة">
      <AppIcon c={s.draft} size={48} />
      <div><b>كن صاحب المبادرة: تطبيق باسم عائلة {s.draft.short}</b><span>شجرتكم وأعضاؤكم جاهزون. عاين التطبيق وانشره، ولا يُعاد شيء.</span></div>
      <button type="button" className="btn gold small" onClick={() => { note('بدأ المشرف تطبيق العائلة من إعدادات العائلة'); go('wizard'); }}>أنشئ تطبيق عائلتكم</button>
    </div>
  );
}
