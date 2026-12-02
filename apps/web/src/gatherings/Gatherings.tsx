import { useEffect, useRef, useState } from 'react';
import { governed } from '../tree/api';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { ShareChoice, ShareStatus, type ShareAudience } from '../timeline/Share';
import { openThread } from '../messages/api';
import { WriteTo } from '../messages/WriteTo';
import { askPush } from '../notifications/push';

// Family gatherings, first version (#30, D-118 §2): an idea and a poll before any date, aimed at confirmed relatives
// (common grandfather, city as you may see it, men or women, adults unless you include minors); then a date and place,
// an update or a cancellation, and «تم اللقاء». Participants see counts, never names. No calendar, no reminders.

const AR = (n: number) => toArabicDigits(n);
type Kind = 'sport' | 'coffee' | 'gathering' | 'trip' | 'other';
const KINDS: [Kind, string][] = [['gathering', 'اجتماع'], ['coffee', 'جلسة قهوة'], ['sport', 'رياضة'], ['trip', 'رحلة'], ['other', 'غير ذلك']];
const DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
type AgeBand = 'youth' | 'middle' | 'elders';
const AGE_LABEL: Record<AgeBand, string> = { youth: 'الشباب (١٨–٣٩)', middle: 'أهل الخبرة (٤٠–٥٩)', elders: 'الأجداد (٦٠ فأكثر)' };
interface Target { ancestorId: string | null; city: string | null; gender: 'm' | 'f' | null; minors: boolean; ages: AgeBand[] }
interface Options { grandfathers: { id: string; name: string; level: number }[]; cities: string[]; reach: number; myGender: 'm' | 'f' }
interface Item { id: string; kindName: string; title: string; state: State; date: string | null; organizer: Organizer; mine: boolean; answered: boolean; invited: number }
/** personId, gender and canMessage only when he did not hide his name; canMessage is the server's answer. */
interface Organizer { name: string; title: string | null; personId?: string; gender?: 'm' | 'f'; canMessage?: boolean }
type State = 'idea' | 'confirmed' | 'done' | 'cancelled';
interface Question { id: string; text: string; multi: boolean; options: string[]; counts: number[]; mine: number[] | null }
export interface Gathering {
  id: string; kindName: string; title: string; idea: string | null; state: State; mine: boolean; hideOrganizer: boolean;
  organizer: Organizer;
  target: { ancestor: string | null; city: string | null; gender: 'm' | 'f' | null; minors: boolean; ages?: AgeBand[] | null; invited: number };
  when: { date: string | null; time: string | null; place: string | null; details: string | null } | null;
  cancelReason: string | null; attended: number | null; questions: Question[]; responses: number; help: number; helpers: string[];
  coming: { yes: number; maybe: number; no: number }; me: { help: boolean; name_to_organizer: boolean; coming: string | null } | null;
  share: { id: string; audience: ShareAudience } | null;
}
interface Summary { lately: { total: number; byKind: { kind: string; name: string; n: number }[] } | null; mine: { id: string; title: string; kindName: string }[] }

const call = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
  const r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!r?.ok) throw new ApiError(r?.status ?? 0, (j as { error?: string } | null)?.error ?? 'failed');
  return governed<T>(j);
};
const ERR: Record<string, string> = {
gov_pending: 'أُرسل للمراجعة حسب إعدادات العائلة، ويُنشر بعد اعتماد المشرف. تابعه في «طلباتي».',   title_invalid: 'اكتب عنوانًا للقاء (٣ أحرف على الأقل).', questions_invalid: 'لكل سؤال نص وخياران على الأقل (حتى ٨).', nobody_reached: 'لا يصل هذا الاختيار إلى أحد من أقاربك المنضمين. وسّع الاختيار.',
  women_only_by_women: 'لقاءات النساء تنظمها النساء.', target_invalid: 'اختر جدًّا من أجدادك.', date_invalid: 'اختر تاريخًا قادمًا.', place_invalid: 'اكتب المكان.',
  reason_required: 'اكتب سبب الإلغاء ليعرفه المدعوون.', closed: 'هذا اللقاء انتهى أو أُلغي.', answer_invalid: 'اختر إجابة لكل سؤال (خيارًا واحدًا حيث يُطلب ذلك).', not_confirmed: 'لم يُحدد موعد اللقاء بعد.',
};
const msg = (e: unknown, f = 'تعذّر الحفظ.') => ERR[e instanceof ApiError ? e.code : ''] ?? (e instanceof ApiError && e.status === 0 ? 'لا يوجد اتصال الآن.' : f);
const STATE: Record<State, string> = { idea: 'فكرة واستفتاء', confirmed: 'موعد مؤكد', done: 'تم اللقاء', cancelled: 'أُلغي' };
const dateAr = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-arab', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y!, m! - 1, dd!))) + ' م'; };
const people = (n: number) => (n === 1 ? 'قريب واحد' : n === 2 ? 'قريبان' : `${AR(n)} ${n <= 10 ? 'أقارب' : 'قريبًا'}`);

// ───────────── List ─────────────
export function GatheringsPage() {
  const [list, setList] = useState<Item[] | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { call<Item[]>('gatherings').then(setList, e => setErr(msg(e, 'تعذّر التحميل.'))); call<Summary>('gatherings/summary').then(setSum, () => undefined); }, []);
  const open = list?.filter(g => g.state === 'idea' || g.state === 'confirmed') ?? [];
  const past = list?.filter(g => g.state === 'done' || g.state === 'cancelled') ?? [];
  return (
    <main className="screen flow">
      <h1 className="title">لقاءات العائلة</h1>
      <p className="hint">اقترح فكرة لقاء، واسأل أقاربك عن رغبتهم واليوم المناسب، ثم حدد الموعد والمكان.</p>
      <a className="btn primary" href="/gatherings/new">اقترح لقاءً</a>
      {sum?.lately && <section className="card gt-lately"><b>اجتمع أقاربك {AR(sum.lately.total)} {sum.lately.total <= 10 ? 'مرات' : 'مرة'} في الأشهر الستة الأخيرة</b><p className="hint">{sum.lately.byKind.map(k => `${k.name}: ${AR(k.n)}`).join(' · ')}</p></section>}
      {err && <p className="alert" role="alert">{err}</p>}
      {!list && !err && <p className="hint" aria-busy="true">جارٍ التحميل…</p>}
      {list && list.length === 0 && <p className="hint">لا لقاءات بعد. كن أول من يقترح.</p>}
      {open.length > 0 && <section className="flow" aria-labelledby="gt-open"><h2 id="gt-open" className="subtitle">قائمة</h2><GList items={open} /></section>}
      {past.length > 0 && <section className="flow" aria-labelledby="gt-past"><h2 id="gt-past" className="subtitle">سابقة</h2><GList items={past} /></section>}
    </main>
  );
}

function GList({ items }: { items: Item[] }) {
  return (
    <ul className="gt-list">
      {items.map(g => (
        <li key={g.id}><a href={`/gatherings/${g.id}`} className="gt-row">
          <span className={`gt-state s-${g.state}`}>{STATE[g.state]}</span>
          <b>{g.title}</b>
          <small>{g.kindName} · {g.mine ? 'اقترحته أنت' : `اقترحه ${g.organizer.title ? `${g.organizer.title} ` : ''}${g.organizer.name}`}{g.date && g.state !== 'cancelled' ? ` · ${dateAr(g.date)}` : ''}{g.state === 'idea' && !g.mine && !g.answered ? ' · ينتظر رأيك' : ''}</small>
        </a></li>
      ))}
    </ul>
  );
}

// ───────────── New ─────────────
interface QDraft { text: string; multi: boolean; options: string[] }
const PRESET: QDraft[] = [
  { text: 'هل ترغب في المشاركة؟', multi: false, options: ['نعم', 'ربما', 'لا'] },
  { text: 'أي الأيام تناسبك؟', multi: true, options: DAYS.slice(4, 7).concat(['السبت']) },
];

export function NewGathering({ search }: { search: string }) {
  const withId = new URLSearchParams(search).get('with');
  const [opts, setOpts] = useState<Options | null>(null);
  const [kind, setKind] = useState<Kind>('gathering');
  const [title, setTitle] = useState('');
  const [idea, setIdea] = useState('');
  const [qs, setQs] = useState<QDraft[]>(PRESET);
  const [t, setT] = useState<Target>({ ancestorId: null, city: null, gender: null, minors: false, ages: ['youth', 'middle', 'elders'] });
  const titleRef = useRef<HTMLInputElement>(null);
  const [titleErr, setTitleErr] = useState<string | null>(null);
  const [reach, setReach] = useState<number | null>(null);
  const [hide, setHide] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call<Options>('gatherings/options', 'POST', {}).then(setOpts, e => setErr(msg(e, 'تعذّر التحميل.')));
    // «ادعُه إلى لقاء» from a relative's page: start from the grandfather you share.
    if (withId) call<{ ancestorId: string | null }>(`gatherings/common/${withId}`).then(r => r.ancestorId && setT(x => ({ ...x, ancestorId: r.ancestorId })), () => undefined);
  }, []);
  useEffect(() => {
    if (!opts) return; setReach(null);
    const h = setTimeout(() => { call<Options>('gatherings/options', 'POST', { target: t }).then(o => setReach(o.reach), () => setReach(null)); }, 250);
    return () => clearTimeout(h);
  }, [t, opts]);
  const setQ = (i: number, q: QDraft) => setQs(qs.map((x, j) => (j === i ? q : x)));
  const submit = async () => {
    setErr(null); setTitleErr(null);
    // #68-13: the title's rule is checked at the title, and the focus goes there.
    if (title.trim().length < 3) { setTitleErr(ERR.title_invalid!); titleRef.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await call<{ id: string }>('gatherings', 'POST', { kind, title, idea, target: t, hideOrganizer: hide, questions: qs.map(q => ({ ...q, options: q.options.filter(o => o.trim()) })) });
      askPush('نُخبرك حين يردّ أقاربك على دعوتك'); // D-131: shown on the gathering's page
      location.assign(`/gatherings/${r.id}`);
    } catch (e) { if (e instanceof ApiError && e.code === 'title_invalid') { setTitleErr(ERR.title_invalid!); titleRef.current?.focus(); } else setErr(msg(e)); setBusy(false); }
  };
  if (!opts) return <main className="screen flow"><a className="back-link" href="/gatherings">لقاءات العائلة</a>{err ? <p className="alert" role="alert">{err}</p> : <p className="hint" aria-busy="true">جارٍ التحميل…</p>}</main>;
  return (
    <main className="screen flow">
      <a className="back-link" href="/gatherings">لقاءات العائلة</a>
      <h1 className="title">اقترح لقاءً</h1>
      <p className="hint">ابدأ بالفكرة واسأل أقاربك. تحدد الموعد والمكان لاحقًا بعد أن ترى رغبتهم.</p>
      <form className="flow" onSubmit={e => { e.preventDefault(); void submit(); }} noValidate>
        <fieldset className="choice chips"><legend>نوع اللقاء</legend>
          {KINDS.map(([k, l]) => <label key={k} className="chip-item"><input type="radio" name="gt-kind" checked={kind === k} onChange={() => setKind(k)} /><span>{l}</span></label>)}
        </fieldset>
        <label className="field"><span>العنوان <small className="hint">(٣ أحرف على الأقل)</small></span><input ref={titleRef} value={title} maxLength={120} aria-invalid={!!titleErr} aria-describedby={titleErr ? 'gt-title-err' : undefined} onChange={e => { setTitle(e.target.value); setTitleErr(null); }} placeholder="مثل: مباراة كرة قدم لأحفاد الجد" /></label>
        {titleErr && <p id="gt-title-err" className="alert" role="alert">{titleErr}</p>}
        <label className="field"><span>الفكرة (اختياري)</span><textarea className="textarea" rows={3} maxLength={1000} value={idea} onChange={e => setIdea(e.target.value)} /></label>

        <fieldset className="card flow gt-target"><legend>من تدعو؟</legend>
          <label className="field"><span>أحفاد الجد</span>
            <select className="select" value={t.ancestorId ?? ''} onChange={e => setT({ ...t, ancestorId: e.target.value || null })}>
              <option value="">كل أقاربي المنضمين</option>
              {opts.grandfathers.map(g => <option key={g.id} value={g.id}>{g.level === 1 ? `أبناء أبي ${g.name}` : `أحفاد جدي ${g.name}`}</option>)}
            </select>
          </label>
          {/* #68-12: the short form first; narrowing by city, men or women and age is folded. */}
          <details className="gt-more" open={t.city !== null || t.gender !== null || t.minors || t.ages.length < 3}>
            <summary>تضييق الدعوة: المدينة والفئة والعمر</summary>
            <div className="flow">
          {opts.cities.length > 0 && <label className="field"><span>المدينة</span>
            <select className="select" value={t.city ?? ''} onChange={e => setT({ ...t, city: e.target.value || null })}>
              <option value="">كل المدن</option>
              {opts.cities.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <small className="hint">من شارك مدينته معك فقط.</small>
          </label>}
          <fieldset className="choice chips"><legend>الفئة</legend>
            <label className="chip-item"><input type="radio" name="gt-g" checked={t.gender === null} onChange={() => setT({ ...t, gender: null })} /><span>الجميع</span></label>
            <label className="chip-item"><input type="radio" name="gt-g" checked={t.gender === 'm'} onChange={() => setT({ ...t, gender: 'm' })} /><span>الرجال</span></label>
            {opts.myGender === 'f' && <label className="chip-item"><input type="radio" name="gt-g" checked={t.gender === 'f'} onChange={() => setT({ ...t, gender: 'f' })} /><span>النساء</span></label>}
          </fieldset>
          {/* Owner's note 20: by age band; a band matches only a birth year the organiser may see. */}
          <fieldset className="choice chips"><legend>الفئة العمرية</legend>
            <label className="chip-item"><input type="checkbox" checked={t.minors} onChange={e => setT({ ...t, minors: e.target.checked })} /><span>الناشئة (دون ١٨)</span></label>
            {(Object.keys(AGE_LABEL) as AgeBand[]).map(a => <label key={a} className="chip-item"><input type="checkbox" checked={t.ages.includes(a)} onChange={e => setT({ ...t, ages: e.target.checked ? [...t.ages, a] : t.ages.filter(x => x !== a) })} /><span>{AGE_LABEL[a]}</span></label>)}
          </fieldset>
          {t.ages.length > 0 && t.ages.length < 3 && <p className="hint">تحديد فئة عمرية يصل إلى من أظهر سنة ميلاده لك فقط.</p>}
            </div>
          </details>
          <p className="gt-reach" aria-live="polite">{reach === null ? 'نحسب من يصله…' : reach === 0 ? 'لا يصل إلى أحد من أقاربك المنضمين.' : `يصل إلى ${people(reach)} من أقاربك المنضمين.`}</p>
        </fieldset>

        <details className="card flow gt-poll">
          <summary>أسئلة الاستفتاء ({AR(qs.length)}): {qs.map(q => q.text || '…').join('، ')}</summary>
          <fieldset className="flow"><legend className="sr">الاستفتاء</legend>
          {qs.map((q, i) => (
            <div key={i} className="gt-q flow">
              <label className="field"><span>السؤال {AR(i + 1)}</span><input value={q.text} onChange={e => setQ(i, { ...q, text: e.target.value })} /></label>
              <label className="choice-item"><input type="checkbox" checked={q.multi} onChange={e => setQ(i, { ...q, multi: e.target.checked })} /><span>يسمح باختيار أكثر من إجابة</span></label>
              <div className="gt-opts">
                {q.options.map((o, j) => (
                  <span key={j} className="gt-opt">
                    <input aria-label={`الخيار ${AR(j + 1)} للسؤال ${AR(i + 1)}`} value={o} onChange={e => setQ(i, { ...q, options: q.options.map((x, k) => (k === j ? e.target.value : x)) })} />
                    {q.options.length > 2 && <button type="button" className="icon-x" aria-label={`احذف الخيار ${o}`} onClick={() => setQ(i, { ...q, options: q.options.filter((_, k) => k !== j) })}>×</button>}
                  </span>
                ))}
              </div>
              <div className="row-btns">
                {q.options.length < 8 && <button type="button" className="link-btn" onClick={() => setQ(i, { ...q, options: [...q.options, ''] })}>أضف خيارًا</button>}
                {qs.length > 1 && <button type="button" className="link-btn muted-link" onClick={() => setQs(qs.filter((_, k) => k !== i))}>احذف السؤال</button>}
              </div>
            </div>
          ))}
          {qs.length < 10 && <div className="row-btns">
            <button type="button" className="link-btn" onClick={() => setQs([...qs, { text: '', multi: false, options: ['', ''] }])}>أضف سؤالًا</button>
            {!qs.some(q => q.text === 'أي الأيام تناسبك؟') && <button type="button" className="link-btn" onClick={() => setQs([...qs, { text: 'أي الأيام تناسبك؟', multi: true, options: DAYS }])}>سؤال أيام الأسبوع</button>}
          </div>}
          <p className="hint">يرى المدعوون عدد كل إجابة فقط، لا أسماء من أجاب.</p>
          </fieldset>
        </details>

        <label className="choice-item"><input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} /><span>أخفِ اسمي عن المدعوين</span></label>
        {hide && <p className="hint">يظهر لهم «أحد أقاربك». يبقى اسمك محفوظًا لدى إدارة قُربى للمساءلة.</p>}
        {err && <p className="alert" role="alert">{err}</p>}
        <button type="submit" className="btn primary" disabled={busy || reach === 0}>أرسل الفكرة{reach ? ` إلى ${people(reach)}` : ''}</button>
        <p className="hint">يصل كل مدعو إشعار واحد، دون تذكير.</p>
      </form>
    </main>
  );
}

// ───────────── View ─────────────
export function GatheringView({ id }: { id: string }) {
  const [g, setG] = useState<Gathering | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => { call<Gathering>(`gatherings/${id}`).then(setG, e => (e instanceof ApiError && e.status === 404 ? setNotFound(true) : setErr(msg(e, 'تعذّر التحميل.')))); }, [id]);
  if (notFound) return <main className="screen flow"><a className="back-link" href="/gatherings">لقاءات العائلة</a><p className="alert" role="alert">هذا اللقاء غير موجود أو لم تُدعَ إليه.</p></main>;
  if (!g) return <main className="screen flow"><a className="back-link" href="/gatherings">لقاءات العائلة</a>{err ? <p className="alert" role="alert">{err}</p> : <p className="hint" aria-busy="true">جارٍ التحميل…</p>}</main>;
  const t = g.target;
  const who = [t.ancestor ? `أحفاد ${t.ancestor}` : 'الأقارب', t.gender === 'm' ? 'الرجال' : t.gender === 'f' ? 'النساء' : null, t.city ? `في ${t.city}` : null, t.ages?.length ? t.ages.map(a => AGE_LABEL[a].replace(/ \(.*\)$/, '')).join(' و') : null, t.minors ? 'ومن دون ١٨' : null].filter(Boolean).join(' · ');
  return (
    <main className="screen flow">
      <a className="back-link" href="/gatherings">لقاءات العائلة</a>
      <section className="card flow">
        <span className={`gt-state s-${g.state}`}>{STATE[g.state]}</span>
        <h1 className="title">{g.title}</h1>
        <p className="hint">{g.kindName} · {g.mine ? `اقترحته أنت${g.hideOrganizer ? ' (اسمك مخفي عن المدعوين)' : ''}` : `اقترحه ${g.organizer.title ? `${g.organizer.title} ` : ''}${g.organizer.name}`}</p>
        {!g.mine && !g.hideOrganizer && g.organizer.canMessage && g.organizer.personId && <WriteTo personId={g.organizer.personId} gender={g.organizer.gender ?? 'm'} />}
        {g.idea && <p>{g.idea}</p>}
        <p className="hint">المدعوون: {who} ({people(t.invited)})</p>
        {g.when && g.state !== 'cancelled' && <dl className="gt-when">
          {g.when.date && <><dt>الموعد</dt><dd>{dateAr(g.when.date)}{g.when.time ? ` · ${g.when.time}` : ''}</dd></>}
          {g.when.place && <><dt>المكان</dt><dd>{g.when.place}</dd></>}
          {g.when.details && <><dt>تفاصيل</dt><dd>{g.when.details}</dd></>}
        </dl>}
        {g.state === 'cancelled' && <p className="alert">أُلغي: {g.cancelReason}</p>}
        {g.state === 'done' && <p className="gt-done">تم اللقاء{g.attended ? `، واجتمع ${people(g.attended)}` : ''}. الحمد لله.</p>}
      </section>
      {g.mine ? <Organizer g={g} onChange={setG} /> : <Participant g={g} onChange={setG} />}
      {/* D-124: an invitee may write to the organiser about this gathering (no mailbox between members). */}
      {!g.mine && <button type="button" className="btn quiet small" onClick={() => void openThread('gathering', id).then(t => location.assign(`/messages/${t.id}`), () => undefined)}>راسل المنظّم</button>}
    </main>
  );
}

function Results({ g }: { g: Gathering }) {
  return (
    <section className="card flow" aria-labelledby="gt-res">
      <h2 id="gt-res" className="subtitle">الإجابات حتى الآن</h2>
      <p className="hint">أجاب {AR(g.responses)} من {AR(g.target.invited)} مدعوين{g.help ? ` · مستعدون للمساعدة في التنظيم: ${AR(g.help)}` : ''}.</p>
      {g.questions.map(q => {
        const max = Math.max(1, ...q.counts);
        return (
          <div key={q.id} className="flow gt-result">
            <b>{q.text}</b>
            <ul className="gt-bars">{q.options.map((o, i) => <li key={i}><span className="lbl">{o}</span><span className="bar" aria-hidden="true"><i style={{ width: `${(100 * q.counts[i]!) / max}%` }} /></span><span className="n">{AR(q.counts[i]!)}</span></li>)}</ul>
          </div>
        );
      })}
      {g.state === 'confirmed' && <p className="hint">سيحضر {AR(g.coming.yes)} · ربما {AR(g.coming.maybe)} · لن يحضر {AR(g.coming.no)}</p>}
    </section>
  );
}

function Participant({ g, onChange }: { g: Gathering; onChange: (g: Gathering) => void }) {
  const [ans, setAns] = useState<Record<string, number[]>>(() => Object.fromEntries(g.questions.map(q => [q.id, q.mine ?? []])));
  const [help, setHelp] = useState(g.me?.help ?? false);
  const [named, setNamed] = useState(g.me?.name_to_organizer ?? false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const open = g.state === 'idea' || g.state === 'confirmed';
  const pick = (q: Question, i: number) => setAns(a => ({ ...a, [q.id]: q.multi ? (a[q.id]!.includes(i) ? a[q.id]!.filter(x => x !== i) : [...a[q.id]!, i]) : [i] }));
  const send = async (extra: Record<string, unknown> = {}) => {
    setErr(null); setSaved('');
    try {
      const answers = g.questions.filter(q => ans[q.id]!.length).map(q => ({ questionId: q.id, choices: ans[q.id] }));
      onChange(await call<Gathering>(`gatherings/${g.id}/answers`, 'PUT', { answers, help, nameToOrganizer: help && named, ...extra })); setSaved('حُفظ رأيك.');
    } catch (e) { setErr(msg(e)); }
  };
  return (
    <>
      {open && g.state === 'confirmed' && (
        <section className="card flow" aria-labelledby="gt-come"><h2 id="gt-come" className="subtitle">هل ستحضر؟</h2>
          <div className="row-btns">{([['yes', 'سأحضر'], ['maybe', 'ربما'], ['no', 'لن أستطيع']] as const).map(([k, l]) => <button key={k} type="button" className={`btn small ${g.me?.coming === k ? 'primary' : 'quiet'}`} aria-pressed={g.me?.coming === k} onClick={() => void send({ coming: k })}>{l}</button>)}</div>
        </section>
      )}
      {open && (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void send(); }} aria-labelledby="gt-poll">
          <h2 id="gt-poll" className="subtitle">رأيك</h2>
          {g.questions.map(q => (
            <fieldset key={q.id} className="choice"><legend>{q.text}{q.multi && <small className="hint"> (اختر ما يناسبك)</small>}</legend>
              {q.options.map((o, i) => <label key={i} className="choice-item"><input type={q.multi ? 'checkbox' : 'radio'} name={`q-${q.id}`} checked={ans[q.id]!.includes(i)} onChange={() => pick(q, i)} /><span>{o}</span></label>)}
            </fieldset>
          ))}
          <label className="choice-item"><input type="checkbox" checked={help} onChange={e => setHelp(e.target.checked)} /><span>أستطيع المساعدة في التنظيم</span></label>
          {help && <label className="choice-item"><input type="checkbox" checked={named} onChange={e => setNamed(e.target.checked)} /><span>أظهر اسمي لمن اقترح اللقاء ليتواصل معي</span></label>}
          <p className="hint">لا يرى أقاربك إجابتك باسمك، يرون الأعداد فقط.</p>
          {err && <p className="alert" role="alert">{err}</p>}
          <p className="sr" role="status">{saved}</p>
          {saved && <p className="hint">{saved}</p>}
          <button type="submit" className="btn primary">{g.me ? 'حدّث رأيك' : 'أرسل رأيك'}</button>
          {g.me && <button type="button" className="btn quiet" onClick={() => call<Gathering>(`gatherings/${g.id}/answers`, 'DELETE').then(x => { onChange(x); setAns(Object.fromEntries(g.questions.map(q => [q.id, []]))); setHelp(false); setNamed(false); setSaved('سُحبت إجابتك.'); }, e => setErr(msg(e)))}>انسحب واحذف إجابتي</button>}
        </form>
      )}
      <Results g={g} />
    </>
  );
}

function Organizer({ g, onChange }: { g: Gathering; onChange: (g: Gathering) => void }) {
  const [mode, setMode] = useState<'confirm' | 'cancel' | 'done' | null>(null);
  const [f, setF] = useState({ date: g.when?.date ?? '', time: g.when?.time ?? '', place: g.when?.place ?? '', details: g.when?.details ?? '', reason: '', attended: '' });
  const [share, setShare] = useState<ShareAudience | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const act = async (path: string, body: unknown) => { setErr(null); try { onChange(await call<Gathering>(`gatherings/${g.id}/${path}`, 'POST', body)); setMode(null); } catch (e) { setErr(msg(e)); } };
  const today = new Date().toISOString().slice(0, 10);
  const open = g.state === 'idea' || g.state === 'confirmed';
  return (
    <>
      <Results g={g} />
      {g.helpers.length > 0 && <section className="card flow"><b>مستعدون للمساعدة وأظهروا أسماءهم لك</b><p>{g.helpers.join('، ')}</p></section>}
      {open && !mode && (
        <div className="row-btns stack">
          <button type="button" className="btn primary" onClick={() => setMode('confirm')}>{g.state === 'idea' ? 'حدد الموعد والمكان' : 'عدّل الموعد أو المكان'}</button>
          {g.state === 'confirmed' && <button type="button" className="btn quiet" onClick={() => setMode('done')}>تم اللقاء</button>}
          <button type="button" className="btn quiet danger" onClick={() => setMode('cancel')}>ألغِ اللقاء</button>
        </div>
      )}
      {mode === 'confirm' && (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void act('confirm', { date: f.date, time: f.time, place: f.place, details: f.details }); }} noValidate>
          <h2 className="subtitle">الموعد والمكان</h2>
          <label className="field"><span>التاريخ</span><input type="date" min={today} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
          <label className="field"><span>الوقت (اختياري)</span><input value={f.time} maxLength={40} onChange={e => setF({ ...f, time: e.target.value })} placeholder="مثل: بعد صلاة العصر" /></label>
          <label className="field"><span>المكان</span><input value={f.place} maxLength={200} onChange={e => setF({ ...f, place: e.target.value })} /></label>
          <label className="field"><span>تفاصيل (اختياري)</span><textarea className="textarea" rows={3} maxLength={1000} value={f.details} onChange={e => setF({ ...f, details: e.target.value })} /></label>
          <p className="hint">يصل كل مدعو إشعار واحد بالموعد{g.state === 'confirmed' ? ' الجديد' : ''}.</p>
          {err && <p className="alert" role="alert">{err}</p>}
          <button type="submit" className="btn primary">أرسل الموعد</button>
          <button type="button" className="btn quiet" onClick={() => setMode(null)}>تراجع</button>
        </form>
      )}
      {mode === 'cancel' && (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void act('cancel', { reason: f.reason }); }}>
          <label className="field"><span>سبب الإلغاء (يراه المدعوون)</span><input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></label>
          {err && <p className="alert" role="alert">{err}</p>}
          <button type="submit" className="btn quiet danger" disabled={f.reason.trim().length < 3}>ألغِ اللقاء</button>
          <button type="button" className="btn quiet" onClick={() => setMode(null)}>تراجع</button>
        </form>
      )}
      {mode === 'done' && (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void act('done', { attended: f.attended ? Number(f.attended.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))) : null, ...(share ? { share } : {}) }); }}>
          <label className="field"><span>كم اجتمع؟ (اختياري)</span><input inputMode="numeric" value={f.attended} onChange={e => setF({ ...f, attended: e.target.value })} /></label>
          <ShareChoice name="gt-share" value={share} onChange={setShare} />
          <p className="hint">في خط الزمن يظهر العنوان وعدد من اجتمعوا فقط، دون المكان أو الأسماء.</p>
          {err && <p className="alert" role="alert">{err}</p>}
          <button type="submit" className="btn primary">تم اللقاء</button>
          <button type="button" className="btn quiet" onClick={() => setMode(null)}>تراجع</button>
        </form>
      )}
      {g.share && <ShareStatus share={g.share} onChanged={() => call<Gathering>(`gatherings/${g.id}`).then(onChange, () => undefined)} />}
      {!g.share && g.state === 'done' && <p className="hint">لم يُنشر في خط الزمن.</p>}
    </>
  );
}
