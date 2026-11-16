import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { searchTree, type SearchHit } from '../tree/api';

// #31: enabling the family's existing fund through its treasurer (three confirmations and his acceptance), the summary
// every verified member sees, adding treasurers, and direct help without the fund. Nothing here founds a fund or moves money.

const num = (n: number) => toArabicDigits(n.toLocaleString('en-US'));
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}

export interface Nomination { id: string; name: string; title: string | null; confirms: number; objections: number; mine: 'confirm' | 'not_him' | null; accepted: boolean; isNominee: boolean }
export interface FundStatus { family: string; state: 'not_activated' | 'awaiting_activation' | 'enabled'; isTreasurer: boolean; needed: number; nominations: Nomination[]; invitations: { id: string; via: 'family' | 'treasurer' }[] }
export interface Summary { entered: { balance: number | null; contributions: number | null; disbursements: number | null; asOf: string; source: string; updatedAt: string; manual: true } | null; recorded: { contributions: number; disbursements: number } }
export interface DirectHelp { id: string; requester: string; title: string | null; biller: string; amount: number; state: string; stateText: string; reference: string | null; mine: boolean; helping: boolean }

export const getFundStatus = () => call<FundStatus>('ihsan/fund-status');
const nominate = (personId: string) => call<{ id: string }>('ihsan/nominations', 'POST', { personId });
const vote = (id: string, answer: 'confirm' | 'not_him') => call<{ state: string }>(`ihsan/nominations/${id}/vote`, 'POST', { answer });
const unvote = (id: string) => call<{ state: string }>(`ihsan/nominations/${id}/vote`, 'DELETE');
const answer = (id: string, accept: boolean) => call<{ state: string }>(`ihsan/nominations/${id}/answer`, 'POST', { accept });
const activate = (b: { legalName: string; accounts: { purpose: 'sadaqa' | 'zakat'; bank: string; iban: string }[]; licenceNo?: string }) => call<{ status: string }>('fund/activate', 'POST', b);
const setFigures = (b: Record<string, string>) => call<Summary>('fund/figures', 'POST', b);
const addTreasurer = (personId: string) => call<{ id: string }>('fund/treasurers', 'POST', { personId });
const directList = () => call<DirectHelp[]>('ihsan/direct');
const directCreate = (b: { biller: string; reference: string; amount: string; audience: 'close' | 'verified' }) => call<{ id: string }>('ihsan/direct', 'POST', b);
const directPledge = (id: string) => call<{ state: string; reference: string }>(`ihsan/direct/${id}/pledge`, 'POST');
const directStep = (id: string, step: 'paid' | 'confirm' | 'release' | 'withdraw') => call<{ state: string }>(`ihsan/direct/${id}/step`, 'POST', { step });

const ERR: Record<string, string> = {
  self_nomination: 'لا ترشّح نفسك. يرشّحك غيرك من أفراد العائلة.', not_registered: 'رشّح قريبًا انضم إلى قُربى، ليقبل المهمة بنفسه.',
  not_in_family: 'رشّح فردًا من عائلتك نفسها.', fund_has_treasurer: 'للصندوق أمين معتمد. هو من يضيف الأمناء الآخرين.', nomination_closed: 'انتهى هذا الترشيح.',
  own_nomination: 'لا تؤكد ترشيحك أنت. اقبل المهمة أو اعتذر عنها.', already_taken: 'تكفّل بها قريب آخر.', wrong_state: 'تغيّرت حالتها. حدّث الصفحة.',
  legal_name_family: 'اسم الصندوق النظامي لا يكون باسم العائلة أو القبيلة (القرار D-023).', legal_name_triple: 'اكتب الاسم النظامي ثلاثيًا على الأقل.',
  sadaqa_account_required: 'أدخل حساب الصدقات.', account_invalid: 'تحقق من اسم البنك والآيبان (SA ثم ٢٢ رقمًا).', zakat_needs_own_account: 'حساب الزكاة يكون مستقلًا عن حساب الصدقات.',
  amount_invalid: 'اكتب المبلغ أرقامًا.', date_invalid: 'اختر تاريخًا لا يتجاوز اليوم.', source_required: 'اكتب مصدر الأرقام (مثلًا: كشف حساب الصندوق).',
  reference_invalid: 'رقم الفاتورة أحرف لاتينية وأرقام (٤ إلى ٤٠).', biller_invalid: 'اكتب جهة الفاتورة.', audience_invalid: 'اختر من يراها.',
};
const errText = (e: unknown) => ERR[codeOf(e)] ?? 'تعذّر الحفظ. أعد المحاولة.';

function PickRelative({ label, action, onPick }: { label: string; action: string; onPick: (h: SearchHit) => Promise<void> }) {
  const [q, setQ] = useState(''); const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => { searchTree(q).then(setHits, () => setHits([])); }, 200); return () => clearTimeout(t); }, [q]);
  return (
    <div className="flow">
      <label className="field"><span>{label}</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
      {hits.length > 0 && <ul className="kids">{hits.slice(0, 6).map(h => (
        <li key={h.id}><button type="button" onClick={() => { void onPick(h).then(() => { setQ(''); setHits([]); }); }}><span className="nm">{h.nasab}<small>{h.title} · {action}</small></span></button></li>
      ))}</ul>}
    </div>
  );
}

/** Before the fund is enabled in Qurba: name its treasurer, confirm, accept; then the treasurer enables it. */
export function FundStatusSection({ onEnabled }: { onEnabled: () => void }) {
  const [s, setS] = useState<FundStatus | null | 'x'>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getFundStatus().then(setS, () => setS('x'));
  useEffect(() => { void load(); }, []);
  const act = (p: Promise<unknown>, ok?: string) => p.then(() => { setMsg(ok ?? null); void load(); }, e => setMsg(errText(e)));
  if (s === 'x') return <p className="hint">انضم إلى شجرة عائلتك لترى صندوقها.</p>;
  if (!s) return <p className="muted" role="status">لحظة…</p>;
  return (
    <div className="flow">
      <div className="card flow">
        <p className="subtitle">{s.state === 'awaiting_activation' ? 'اعتُمد أمين صندوق العائلة، وينتظر تفعيله في قُربى' : 'صندوق العائلة لم يُفعّل في قُربى بعد'}</p>
        <p className="hint">إن كان لعائلتكم صندوق قائم، فرشّحوا أمينه: يؤكده {num(s.needed)} من أفراد العائلة ويقبل المهمة، ثم يفعّله هنا ويعرض ملخصه للجميع.</p>
      </div>
      {s.invitations.map(i => (
        <div key={i.id} className="card flow" role="region" aria-label="دعوة لأمانة الصندوق">
          <p className="lead">{i.via === 'family' ? 'رشّحك أفراد عائلتك أمينًا لصندوق العائلة.' : 'دعاك أمين الصندوق لتكون أمينًا معه.'} هل تقبل المهمة؟</p>
          <p className="hint">{i.via === 'family' ? `لا تُمنح الصلاحية إلا بعد تأكيد ${num(s.needed)} من أفراد العائلة وقبولك.` : 'تُمنح الصلاحية بقبولك.'}</p>
          <button type="button" className="btn primary" onClick={() => void act(answer(i.id, true), 'سُجّل قبولك.')}>أقبل المهمة</button>
          <button type="button" className="btn quiet" onClick={() => void act(answer(i.id, false), 'سُجّل اعتذارك.')}>أعتذر</button>
        </div>
      ))}
      {s.nominations.map(n => (
        <div key={n.id} className="card flow">
          <p className="lead">تم ترشيح <b>{n.name}</b>{n.title && n.title !== 'أنت' ? ` (${n.title})` : ''} أمينًا لصندوق العائلة.{n.isNominee || n.mine ? '' : ' هل تؤكد أنه أمين الصندوق؟'}</p>
          <p className="hint">التأكيدات: {num(Math.min(n.confirms, s.needed))}/{num(s.needed)}{n.objections ? ` · اعتراضات: ${num(n.objections)}` : ''} · {n.accepted ? 'قبل المهمة' : 'لم يقبل المهمة بعد'}</p>
          {!n.isNominee && (n.mine ? (
            <p className="hint">{n.mine === 'confirm' ? 'أكّدتَ.' : 'قلتَ: ليس هو.'} <button type="button" className="link-btn" onClick={() => void act(unvote(n.id))}>اسحب جوابك</button></p>
          ) : (
            <div className="row-btns">
              <button type="button" className="btn primary small" onClick={() => void act(vote(n.id, 'confirm'), 'سُجّل تأكيدك.')}>أؤكد</button>
              <button type="button" className="btn quiet small" onClick={() => void act(vote(n.id, 'not_him'), 'سُجّل اعتراضك.')}>ليس هو</button>
            </div>
          ))}
        </div>
      ))}
      {s.state === 'not_activated' && (
        <div className="card flow">
          <p className="subtitle">رشّح أمين صندوق العائلة</p>
          <PickRelative label="ابحث عنه في الشجرة" action="رشّحه" onPick={h => act(nominate(h.id), `رُشّح ${h.name}. ننتظر تأكيد أفراد العائلة وقبوله.`)} />
        </div>
      )}
      {s.isTreasurer && s.state !== 'enabled' && <ActivateForm onDone={() => { void load(); onEnabled(); }} />}
      {msg && <p className="note" role="status">{msg}</p>}
    </div>
  );
}

function ActivateForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ legalName: '', bank: '', iban: '', zbank: '', ziban: '', licence: '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card flow" onSubmit={async e => {
      e.preventDefault(); setErr(null);
      const accounts = [{ purpose: 'sadaqa' as const, bank: f.bank, iban: f.iban }, ...(f.ziban.trim() ? [{ purpose: 'zakat' as const, bank: f.zbank, iban: f.ziban }] : [])];
      try { await activate({ legalName: f.legalName, accounts, ...(f.licence.trim() ? { licenceNo: f.licence } : {}) }); onDone(); } catch (x) { setErr(errText(x)); }
    }} noValidate>
      <p className="subtitle">فعّل صندوق العائلة في قُربى</p>
      <p className="hint">أدخل بيانات الصندوق القائم كما هي. لا يمر أي مال عبر قُربى.</p>
      <label className="field"><span>الاسم النظامي للصندوق</span><input value={f.legalName} onChange={set('legalName')} /></label>
      <label className="field"><span>بنك حساب الصدقات</span><input value={f.bank} onChange={set('bank')} /></label>
      <label className="field"><span>آيبان حساب الصدقات</span><input dir="ltr" value={f.iban} onChange={set('iban')} /></label>
      <label className="field"><span>بنك حساب الزكاة (إن وُجد)</span><input value={f.zbank} onChange={set('zbank')} /></label>
      <label className="field"><span>آيبان حساب الزكاة (إن وُجد)</span><input dir="ltr" value={f.ziban} onChange={set('ziban')} /></label>
      <label className="field"><span>رقم الترخيص (إن وُجد)</span><input value={f.licence} onChange={set('licence')} /></label>
      {err && <p className="alert" role="alert">{err}</p>}
      <button type="submit" className="btn primary">فعّل الصندوق</button>
    </form>
  );
}

/** The summary every verified member sees, marked as entered by hand, with its date and source. */
export function SummaryCard({ s, isTreasurer, onChanged }: { s: Summary; isTreasurer: boolean; onChanged: () => void }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ balance: '', contributions: '', disbursements: '', asOf: '', source: '' });
  const [err, setErr] = useState<string | null>(null);
  const e = s.entered;
  const v = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${num(n)} ريال`);
  return (
    <div className="card flow" aria-label="ملخص الصندوق">
      <p className="subtitle">ملخص الصندوق</p>
      {e ? (
        <>
          <div className="stat-tiles">
            <p><b>{v(e.balance)}</b><span>الرصيد الحالي</span></p>
            <p><b>{v(e.contributions)}</b><span>إجمالي المساهمات</span></p>
            <p><b>{v(e.disbursements)}</b><span>إجمالي المصروفات</span></p>
          </div>
          <p className="hint">حتى {toArabicDigits(e.asOf)} · المصدر: {e.source} · أدخلها أمين الصندوق يدويًا، ولم تتحقق منها قُربى.</p>
        </>
      ) : <p className="hint">لم يُدخل أمين الصندوق الأرقام بعد.</p>}
      <p className="hint">المسجّل في قُربى: مساهمات {v(s.recorded.contributions)} · مصروفات {v(s.recorded.disbursements)}.</p>
      {isTreasurer && (edit ? (
        <form className="flow" onSubmit={async x => { x.preventDefault(); setErr(null); try { await setFigures(f); setEdit(false); onChanged(); } catch (y) { setErr(errText(y)); } }} noValidate>
          {([['balance', 'الرصيد الحالي'], ['contributions', 'إجمالي المساهمات'], ['disbursements', 'إجمالي المصروفات']] as const).map(([k, l]) => (
            <label key={k} className="field"><span>{l} (ريال)</span><input inputMode="decimal" value={f[k]} onChange={y => setF({ ...f, [k]: y.target.value })} /></label>
          ))}
          <label className="field"><span>حتى تاريخ</span><input type="date" value={f.asOf} onChange={y => setF({ ...f, asOf: y.target.value })} /></label>
          <label className="field"><span>المصدر</span><input value={f.source} onChange={y => setF({ ...f, source: y.target.value })} placeholder="كشف حساب الصندوق" /></label>
          {err && <p className="alert" role="alert">{err}</p>}
          <button type="submit" className="btn primary">احفظ الأرقام</button>
          <button type="button" className="btn quiet" onClick={() => setEdit(false)}>تراجع</button>
        </form>
      ) : <button type="button" className="btn quiet small" onClick={() => setEdit(true)}>حدّث الأرقام</button>)}
    </div>
  );
}

export function AddTreasurer() {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="card flow">
      <p className="subtitle">أضف أمينًا آخر</p>
      <p className="hint">تصله دعوة، ويصبح أمينًا بقبوله.</p>
      <PickRelative label="ابحث عنه في الشجرة" action="ادعُه" onPick={h => addTreasurer(h.id).then(() => setMsg(`أُرسلت الدعوة إلى ${h.name}.`), e => setMsg(errText(e)))} />
      {msg && <p className="note" role="status">{msg}</p>}
    </div>
  );
}

/** Direct help without the fund: a bill shared with chosen relatives, paid outside Qurba by one of them. */
export function DirectHelpSection() {
  const [list, setList] = useState<DirectHelp[]>([]);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ biller: '', reference: '', amount: '', audience: 'close' as 'close' | 'verified' });
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => directList().then(v => setList(Array.isArray(v) ? v : []), () => setList([]));
  useEffect(() => { void load(); }, []);
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); void load(); }, e => setMsg(errText(e)));
  return (
    <section className="flow" aria-labelledby="direct-h">
      <h2 id="direct-h" className="subtitle">مساعدة مباشرة دون الصندوق</h2>
      <p className="hint">فاتورة تحتاج من يسددها؟ يراها من تختارهم من أقاربك، ويتكفّل بها أحدهم ويسددها بنفسه خارج قُربى. لا تدفع قُربى شيئًا ولا تتحقق من السداد.</p>
      {list.map(d => (
        <div key={d.id} className="card flow">
          <p><b>{d.biller}</b> · {num(d.amount)} ريال{d.mine ? '' : ` · ${d.requester}${d.title ? ` (${d.title})` : ''}`}</p>
          <p className="hint">{d.stateText}</p>
          {d.reference && <p className="hint">رقم الفاتورة: <bdi dir="ltr">{d.reference}</bdi></p>}
          <div className="row-btns">
            {!d.mine && d.state === 'open' && <button type="button" className="btn primary small" onClick={() => void act(directPledge(d.id), 'تكفّلت بها. سددها من تطبيق السداد ثم أخبر صاحبها هنا.')}>سأسددها</button>}
            {d.helping && d.state === 'pledged' && <><button type="button" className="btn primary small" onClick={() => void act(directStep(d.id, 'paid'), 'أُبلغ صاحبها، وينتظر تأكيده.')}>سددتها</button>
              <button type="button" className="btn quiet small" onClick={() => void act(directStep(d.id, 'release'), 'تركتها لغيرك.')}>لن أستطيع</button></>}
            {d.mine && d.state === 'declared_paid' && <button type="button" className="btn primary small" onClick={() => void act(directStep(d.id, 'confirm'), 'شكرًا لك. أُغلقت.')}>وصل السداد</button>}
            {d.mine && (d.state === 'open' || d.state === 'pledged') && <button type="button" className="btn quiet small" onClick={() => void act(directStep(d.id, 'withdraw'), 'سُحبت.')}>اسحبها</button>}
          </div>
        </div>
      ))}
      {open ? (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void act(directCreate(f), 'أُضيفت. يراها من اخترتهم.').then(() => { setOpen(false); setF({ biller: '', reference: '', amount: '', audience: 'close' }); }); }} noValidate>
          <label className="field"><span>جهة الفاتورة</span><input value={f.biller} onChange={e => setF({ ...f, biller: e.target.value })} placeholder="الكهرباء" /></label>
          <label className="field"><span>رقم الفاتورة أو الحساب</span><input dir="ltr" value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></label>
          <label className="field"><span>المبلغ (ريال)</span><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></label>
          <label className="field"><span>من يراها؟</span>
            <select className="select" value={f.audience} onChange={e => setF({ ...f, audience: e.target.value as 'close' | 'verified' })}>
              <option value="close">أقاربي المقرّبون</option><option value="verified">أقاربي الموثّقون</option>
            </select>
          </label>
          <p className="hint">لا يظهر رقم الفاتورة إلا لمن تكفّل بها.</p>
          <button type="submit" className="btn primary">أضف الفاتورة</button>
          <button type="button" className="btn quiet" onClick={() => setOpen(false)}>تراجع</button>
        </form>
      ) : <button type="button" className="btn quiet" onClick={() => setOpen(true)}>اطلب سداد فاتورة من أقاربك</button>}
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  );
}
