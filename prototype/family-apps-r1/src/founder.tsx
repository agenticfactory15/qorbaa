// U02, U05 (publish and share) and U07: the founder's intents (app / tree / join), the family search before anything is
// created, the existing-family branch (#234), the methods (GEDCOM, Excel, photo help, manual), the three import stages
// (check → anchor → review and approve, with a draft), real counts at the end, and publishing and inviting.
import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { AppIcon, Back, Confirm, Sim, ar, brandVars } from './ui';
import { banner } from './device';
import { get, go, note, set, start, useStore } from './store';

const STEPS = ['جهّز شجرة العائلة', 'خصص تطبيق العائلة', 'ادعُ أفراد العائلة'];
const FOUNDER = ['family', 'results', 'existing', 'method', 'account', 'upload', 'anchor', 'review', 'draft', 'import-done', 'photo', 'photo-pending', 'manual', 'wizard', 'publish-pending', 'published', 'invite-kit'];
/** Fixed from the first screen of the app intent; a step is done only by the real state (tree ready, app published). */
export function Stepper() {
  const s = useStore();
  if (s.intent !== 'app' || s.journey !== 'A' || s.previewing || !FOUNDER.includes(s.screen)) return null;
  const at = !s.treeReady ? 1 : !s.published ? 2 : 3;
  return (
    <ol className="r1-steps" aria-label={`الخطوة ${ar(at)} من ٣`}>{STEPS.map((l, i) => (
      <li key={l} className={i + 1 < at ? 'done' : undefined} aria-current={i + 1 === at ? 'step' : undefined}><b>{i + 1 < at ? '✓' : '١٢٣'[i]}</b>{l}</li>
    ))}</ol>
  );
}

const FAMILIES = [
  { id: 'w1', name: 'الوادي', where: 'القصيم', root: 'سليمان بن ناصر', count: 248 },
  { id: 'w2', name: 'الوادي', where: 'الرياض', root: 'حمد بن علي', count: 61 },
  { id: 'w3', name: 'آل وادي', where: 'الأحساء', root: 'محمد بن صالح', count: 19 },
];

/** U02 first screen: the family's name (and tribe, optional). Searching needs no account. */
export function Family() {
  const s = useStore();
  const [name, setName] = useState(s.family);
  const [tribe, setTribe] = useState('');
  const title = s.intent === 'app' ? 'لنبدأ بعائلتك' : s.intent === 'tree' ? 'شجرة عائلتك' : 'ابحث عن عائلتك';
  return (
    <section className="r1 flow">
      <h1 className="title">{title}</h1>
      <p className="hint">نبحث أولًا: قد تكون عائلتك في قُربى من قبل، فلا تُنشأ مرتين. البحث لا يحتاج إلى حساب.</p>
      <label className="field"><span>اسم العائلة</span><input value={name} onChange={e => setName(e.target.value)} autoComplete="off" /></label>
      <label className="field"><span>القبيلة <small className="hint">(اختياري)</small></span><input value={tribe} onChange={e => setTribe(e.target.value)} autoComplete="off" /></label>
      <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => { set({ family: name.trim() }); note(`بحث عن عائلة «${name.trim()}»`); go('results'); }}>ابحث عن عائلتك</button>
      <Back />
    </section>
  );
}

export function Results() {
  const s = useStore();
  const [busy, setBusy] = useState(true);
  const [tries, setTries] = useState(0);
  useEffect(() => { setBusy(true); const t = setTimeout(() => setBusy(false), 700); return () => clearTimeout(t); }, [tries]);
  const result = s.searchResult === 'error' && tries > 0 ? 'none' : s.searchResult;
  const newTree = () => { note('لم يجد عائلته؛ يبدأ شجرة جديدة'); go('method'); };
  if (busy) return <section className="r1 flow m-center"><p className="lead" role="status">نبحث عن عائلة {s.family}…</p></section>;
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
      {(result === 'one' || result === 'multi') && <>
        <h1 className="title">{result === 'one' ? 'وجدنا عائلتك' : 'وجدنا أكثر من عائلة بهذا الاسم'}</h1>
        <p className="hint">اختر عائلتك بالمنطقة والجد الأعلى. لا تظهر هنا أسماء الأفراد.</p>
        <ul className="fam-list">{FAMILIES.slice(0, result === 'one' ? 1 : 3).map(f => (
          <li key={f.id}><button type="button" className="fam-opt" onClick={() => { note(`اختار عائلة ${f.name} (${f.where})`); go('existing'); }}>
            <b>عائلة {f.name}</b><span>{f.where} · الجد الأعلى: {f.root} · {ar(f.count)} فردًا</span></button></li>))}</ul>
        <button type="button" className="btn quiet" onClick={newTree}>ليست عائلتي، أنشئ شجرة جديدة</button>
      </>}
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
      <h1 className="title">عائلة {s.family} في قُربى</h1>
      {state !== 'done' ? <>
        <p className="lead">لنتعرف عليك — اكتب اسمك واسم والدك لنعثر على مكانك بين أقاربك.</p>
        <label className="field"><span>اسمك الأول</span><input value={first} onChange={e => setFirst(e.target.value)} /></label>
        <label className="field"><span>اسم والدك</span><input value={father} onChange={e => setFather(e.target.value)} /></label>
        <button type="button" className="btn primary" disabled={!first.trim() || !father.trim() || state === 'busy'} onClick={check}>{state === 'busy' ? 'نتحقق…' : 'تحقق'}</button>
        <p className="hint">لا نعرض من في الشجرة قبل التحقق.</p>
      </> : mod && s.intent === 'app' ? <>
        <p className="note">أنت مشرف في عائلة {s.family}، وشجرتها وأعضاؤها جاهزون. ليس للعائلة تطبيق بعد.</p>
        <button type="button" className="btn primary" onClick={() => go('wizard')}>خصص تطبيق العائلة</button>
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
  const hits = s.similarNames ? ['عبدالرحمن بن سليمان بن ناصر (مواليد ١٣٩٥)', 'عبدالرحمن بن سليمان بن حمد (مواليد ١٤٠٢)'] : ['عبدالرحمن بن سليمان بن ناصر (مواليد ١٣٩٥)'];
  const anchor = (how: string) => { note(`ثُبّت موضع المؤسس: ${how}`); go('review'); };
  return (
    <section className="r1 flow">
      <p className="r1-stage">المرحلة ٢ من ٣ · مكانك في الشجرة</p>
      <h1 className="title">أين أنت في شجرة العائلة؟</h1>
      <label className="field"><span>ابحث عن اسمك في الملف</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
      {hits.length > 1 && <p className="note">وجدنا أكثر من شخص بهذا الاسم. اختر بالجد وسنة الميلاد.</p>}
      <ul className="fam-list">{hits.map(h => <li key={h}><button type="button" className="fam-opt" onClick={() => anchor('نعم، هذا أنا')}><b>{h}</b><span>نعم، هذا أنا</span></button></li>)}</ul>
      {!rel ? <button type="button" className="btn quiet" onClick={() => setRel(true)}>لست في الملف، لكن قريبي فيه</button> : <div className="card flow">
        <p className="hint">اختر قريبًا موثّقًا في الملف وصلتك به، فنضيفك بعد الاعتماد.</p>
        <button type="button" className="fam-opt" onClick={() => anchor('عبر قريب موثّق (أبي: سليمان بن ناصر)')}><b>سليمان بن ناصر</b><span>أبي</span></button>
      </div>}
      <button type="button" className="btn quiet small" onClick={() => anchor('لم يحدد مكانه (يُحدد لاحقًا)')}>لا أنا ولا أقاربي في الملف</button>
      <Back />
    </section>
  );
}

const FN = ['سليمان', 'عبدالرحمن', 'خالد', 'فيصل', 'ناصر', 'محمد', 'عبدالله', 'سعد', 'إبراهيم', 'حمد', 'نورة', 'منيرة', 'سارة', 'هيا', 'لطيفة', 'مها'];
// The synthetic file's plan (the reference example): 1264 rows = 1120 new + 120 existing + 16 to review + 8 excluded.
const PLAN = (() => { const a: string[] = Array(1264).fill('جديد'); let l = 0; for (let i = 0; i < 1264; i++) { if (i % 158 === 7) a[i] = 'مستبعد'; else if (i % 79 === 3) a[i] = 'يحتاج مراجعة'; else if (i % 10 === 4 && l < 120) { a[i] = 'موجود سابقًا'; l++; } } return a; })();
const KIND = (i: number) => PLAN[i]!;
const KINDS = ['جديد', 'موجود سابقًا', 'يحتاج مراجعة', 'مستبعد'];
/** Stage 3: review and approve. Safe defaults; advanced options collapsed; search and pages over every row, no cap. */
export function Review() {
  const s = useStore();
  const rows = useMemo(() => Array.from({ length: 1264 }, (_, i) => ({ n: `${FN[i % 16]} بن ${FN[(i * 7 + 3) % 10]} ${s.family}`, k: KIND(i) })), [s.family]);
  const counts = useMemo(() => rows.reduce<Record<string, number>>((a, r) => ((a[r.k] = (a[r.k] ?? 0) + 1), a), {}), [rows]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState(true);
  const list = rows.filter(r => !q || r.n.includes(q) || r.k.includes(q));
  const pages = Math.max(1, Math.ceil(list.length / 50));
  const approve = () => {
    setBusy(true);
    setTimeout(() => {
      const imported = { total: rows.length, added: counts['جديد'] ?? 0, linked: counts['موجود سابقًا'] ?? 0, deferred: counts['يحتاج مراجعة'] ?? 0, skipped: counts['مستبعد'] ?? 0 };
      set({ imported, treeReady: true, draftSaved: false }); note(`اعتُمد الاستيراد كاملًا: أُضيف ${imported.added}، رُبط ${imported.linked}، أُجّل ${imported.deferred}، استُبعد ${imported.skipped}`);
      go('import-done');
    }, 1200);
  };
  return (
    <section className="r1 flow">
      <p className="r1-stage">المرحلة ٣ من ٣ · راجع واعتمد</p>
      <h1 className="title">راجع واعتمد</h1>
      <div className="con-grid">{KINDS.map(k => <div key={k} className="con-stat"><b>{ar(counts[k] ?? 0)}</b><span>{k}</span></div>)}</div>
      <p className="hint">اخترنا لك الإعدادات الآمنة: لا يُستبدل أي سجل موجود، ويُربط المطابق، ويُؤجّل المشكوك فيه للمراجعة.</p>
      <details className="r1-adv"><summary>خيارات متقدمة</summary>
        <label className="choice-item"><input type="checkbox" checked={dup} onChange={e => { setDup(e.target.checked); setStale(true); }} />استبعد التكرارات المتطابقة داخل الملف</label>
      </details>
      {stale && <div className="alert" role="alert">تغيّرت الخيارات، فالخطة المعروضة قديمة. حدّثها قبل الاعتماد.
        <button type="button" className="btn quiet small" onClick={() => { setStale(false); note('حُدّثت خطة الاستيراد'); }}>حدّث الخطة</button></div>}
      <label className="field"><span>ابحث في الأسماء أو الحالة</span><input value={q} onChange={e => { setQ(e.target.value); setPage(0); }} /></label>
      <p className="hint" role="status">{ar(list.length)} صفًا · صفحة {ar(page + 1)} من {ar(pages)}</p>
      <ul className="imp-rows">{list.slice(page * 50, page * 50 + 50).map((r, i) => <li key={i}><span>{r.n}</span><small>{r.k}</small></li>)}</ul>
      <div className="row-actions"><button type="button" className="btn quiet small" disabled={page === 0} onClick={() => setPage(p => p - 1)}>الصفحة السابقة</button>
        <button type="button" className="btn quiet small" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>الصفحة التالية</button></div>
      <div className="r1-next sticky">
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

/** The end of the tree step: the real counts, and the next step by the intent. */
export function ImportDone() {
  const s = useStore();
  const im = s.imported;
  if (!im) return <section className="r1 flow"><p className="alert">لم يُعتمد استيراد بعد.</p><Back /></section>;
  return (
    <section className="r1 flow">
      <h1 className="title">{im.manual ? `بدأت شجرة عائلة ${s.family}` : `انتقلت شجرة عائلة ${s.family} إلى قُربى`}</h1>
      <div className="con-grid">
        <div className="con-stat"><b>{ar(im.added)}</b><span>أُضيفوا</span></div>
        {!im.manual && <><div className="con-stat"><b>{ar(im.linked)}</b><span>رُبطوا بسجلات موجودة</span></div>
          <div className="con-stat"><b>{ar(im.deferred)}</b><span>أُجّلوا للمراجعة</span></div>
          <div className="con-stat"><b>{ar(im.skipped)}</b><span>لم يُستوردوا</span></div></>}
      </div>
      {s.intent === 'app' ? <>
        <button type="button" className="btn primary" onClick={() => go('wizard')}>التالي: خصص تطبيق العائلة</button>
        <button type="button" className="btn quiet" onClick={() => go('real:/tree')}>اعرض الشجرة</button>
      </> : <>
        <button type="button" className="btn primary" onClick={() => go('invite-list')}>ادعُ أقاربك</button>
        <button type="button" className="btn quiet" onClick={() => go('real:/tree')}>اعرض الشجرة</button>
        <div className="card flow r1-appcard"><b>لعائلتكم تطبيق خاص باسمها</b><p className="hint">أنت مشرف هذه الشجرة، فتستطيع إنشاء تطبيقها متى شئت.</p>
          <button type="button" className="btn gold small" onClick={() => { set({ intent: 'app', journey: 'A' }); go('wizard'); }}>أنشئ تطبيق عائلتكم</button></div>
      </>}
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

export function Published() {
  const s = useStore();
  const c = s.live;
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <div className="r1-done"><AppIcon c={c} size={96} />
        <h1 className="title">مبروك! أصبح لعائلتكم تطبيقها الخاص</h1>
        <p className="lead">أنت بدأت المبادرة، والآن حان وقت جمع أفراد عائلتكم.</p>
        <p className="hint" dir="ltr">{c.slug}.qorbaa.com</p>
        <p className="hint">الاشتراك: {s.entitlement === 'trial' ? 'فترة تجريبية' : 'مفعّل'}</p></div>
      <button type="button" className="btn primary" onClick={() => go('invite-kit')}>ادعُ أفراد العائلة</button>
      <button type="button" className="btn quiet" onClick={() => { set({ host: 'family', chrome: 'standalone' }); go('real:/tree'); }}>افتح التطبيق كما يراه أفراد العائلة</button>
      <button type="button" className="btn quiet" onClick={() => go('console')}>لوحة إدارة التطبيق</button>
    </section>
  );
}

export const PUBLIC_INVITE = 'السلام عليكم ورحمة الله وبركاته 🌹 أبشركم، أصبح لعائلتنا تطبيق خاص باسمها، يجمع شجرة العائلة وأخبارنا ومناسباتنا ولقاءاتنا. لكل واحد منكم حسابه الخاص، يشارك من خلاله أخباره، ويتواصل مع أقاربه ويساهم في استكمال شجرة العائلة. حياكم الله جميعًا.';
/** Sharing never sends by itself: WhatsApp opens with the editable text; opening the share is not «sent». */
export function InviteKit() {
  const s = useStore();
  const c = s.live;
  const link = `https://${c.slug}.qorbaa.com/f/${c.slug}`;
  const [text, setText] = useState(PUBLIC_INVITE);
  const [qr, setQr] = useState('');
  useEffect(() => { void QRCode.toString(link, { type: 'svg', margin: 1, color: { dark: c.primary, light: '#FFFFFF' } }).then(setQr); }, [link, c.primary]);
  const opened = s.shared.includes('family-link');
  return (
    <section className="r1 flow" style={brandVars(c)}>
      <h1 className="title">ادعُ أفراد العائلة</h1>
      <p className="hint">رابط واحد للعائلة: يفتحه القريب، فيثبّت التطبيق ويجد مكانه في الشجرة بعد التحقق.</p>
      <label className="field"><span>نص الدعوة <small className="hint">(عدّله كما تشاء)</small></span><textarea className="textarea" rows={5} value={text} onChange={e => setText(e.target.value)} /></label>
      <div className="wa-preview"><AppIcon c={c} size={56} /><div><b>{c.name}</b><span>{c.invite}</span><small dir="ltr">{c.slug}.qorbaa.com</small></div></div>
      <p className="hint">معاينة الرابط في واتساب: اسم التطبيق وشعاره فقط، دون أي اسم أو بيانات شخصية.</p>
      <button type="button" className="btn primary" onClick={() => { set(x => ({ shared: [...new Set([...x.shared, 'family-link'])] })); note('فُتحت نافذة المشاركة في واتساب بالنص والرابط (لا يعني أنها أُرسلت)'); banner('واتساب', 'تُفتح نافذة المشاركة بالنص، وأنت من يختار ويرسل (محاكاة)'); }}>شارك عبر واتساب</button>
      {opened && <p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت؛ يظهر أثرها حين ينضم أقاربك.</p>}
      <button type="button" className="btn quiet" onClick={() => { note('نُسخ نص الدعوة والرابط'); banner('نُسخ', 'النص والرابط في الحافظة'); }}>انسخ النص والرابط</button>
      <div className="r1-qr" dangerouslySetInnerHTML={{ __html: qr }} role="img" aria-label="رمز QR لرابط العائلة" />
      <button type="button" className="btn quiet" onClick={() => banner('تنزيل', 'حُفظ رمز QR صورةً للطباعة (محاكاة)')}>نزّل رمز QR للطباعة</button>
      <button type="button" className="btn quiet" onClick={() => go('invite-list')}>دعوات شخصية لأقارب محددين</button>
      <div className="card flow"><b>جرّب ما يراه القريب</b><p className="hint">افتح الرابط كما يفتحه أول قريب من واتساب حتى ينضم.</p>
        <button type="button" className="btn quiet small" onClick={() => start('C')}>افتح الرابط كما يراه القريب</button></div>
      {s.journey === 'A' && <button type="button" className="btn quiet small" onClick={() => go('setup')}>أنت تجمع عائلتكم: ما الخطوة التالية؟</button>}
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
