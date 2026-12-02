import { useEffect, useState } from 'react';
import { governed } from '../tree/api';
import { toArabicDigits } from '@qurba/calendar';
import { openThread } from '../messages/api';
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
  return governed<T>(json);
}

export interface Nomination { id: string; name: string; title: string | null; confirms: number; objections: number; mine: 'confirm' | 'not_him' | null; accepted: boolean; isNominee: boolean }
export interface FundStatus { family: string; state: 'not_activated' | 'awaiting_activation' | 'enabled'; isTreasurer: boolean; needed: number; nominations: Nomination[]; invitations: Invitation[]; pendingTreasurers?: { id: string; name: string; invitedBy: string | null }[] }
export interface Invitation { id: string; via: 'family' | 'treasurer'; invitedBy?: string | null }
export interface Summary { entered: { balance: number | null; contributions: number | null; disbursements: number | null; asOf: string; source: string; updatedAt: string; manual: true } | null; recorded: { contributions: number; disbursements: number } }
export interface DirectHelp { id: string; requester: string; title: string | null; biller: string; amount: number; state: string; stateText: string; reference: string | null; mine: boolean; helping: boolean; showName?: boolean; note?: string | null; household?: number | null; orphans?: number | null; received?: number; remaining?: number; payments?: { id: string; declared: number; answer: string; received: number | null; mine: boolean; helper?: string }[] }

export const getFundStatus = () => call<FundStatus>('ihsan/fund-status');
const nominate = (personId: string) => call<{ id: string }>('ihsan/nominations', 'POST', { personId });
const vote = (id: string, answer: 'confirm' | 'not_him') => call<{ state: string }>(`ihsan/nominations/${id}/vote`, 'POST', { answer });
const unvote = (id: string) => call<{ state: string }>(`ihsan/nominations/${id}/vote`, 'DELETE');
const answer = (id: string, accept: boolean) => call<{ state: string }>(`ihsan/nominations/${id}/answer`, 'POST', { accept });
const activate = (b: { legalName: string; accounts: { purpose: 'sadaqa' | 'zakat'; bank: string; iban: string }[] }) => call<{ status: string }>('fund/activate', 'POST', b);
const setFigures = (b: Record<string, string>) => call<Summary>('fund/figures', 'POST', b);
const addTreasurer = (personId: string) => call<{ id: string; name: string; already: boolean }>('fund/treasurers', 'POST', { personId });
const directList = () => call<DirectHelp[]>('ihsan/direct');
const directCreate = (b: { biller: string; reference: string; amount: string; audience: 'close' | 'verified'; showName: boolean; note: string; household: string; orphans: string }) => call<{ id: string }>('ihsan/direct', 'POST', b);
const directPledge = (id: string) => call<{ state: string; reference: string }>(`ihsan/direct/${id}/pledge`, 'POST');
const directStep = (id: string, step: 'paid' | 'confirm' | 'answer' | 'release' | 'withdraw', extra: { amount?: string; answer?: 'received' | 'partial' | 'not_received'; showName?: boolean } = {}) => call<{ state: string }>(`ihsan/direct/${id}/step`, 'POST', { step, ...extra });

const ERR: Record<string, string> = {
  gov_pending: 'أُرسلت للمراجعة: يوافق أمين الصندوق على نشرها حسب إعدادات العائلة (أو المشرف إن لم يوجد أمين). تابعها في «طلباتي».',
  self_nomination: 'لا ترشّح نفسك. يرشّحك غيرك من أفراد العائلة.', not_registered: 'رشّح قريبًا انضم إلى قُربى، ليقبل المهمة بنفسه.',
  not_in_family: 'اختر فردًا من عائلتك نفسها.', already_treasurer: 'هو أمين للصندوق من قبل.', person_invalid: 'اختر قريبًا من الشجرة.', fund_has_treasurer: 'للصندوق أمين معتمد. هو من يضيف الأمناء الآخرين.', nomination_closed: 'انتهى هذا الترشيح.',
  own_nomination: 'لا تؤكد ترشيحك أنت. اقبل المهمة أو اعتذر عنها.', already_taken: 'تكفّل بها قريب آخر.', wrong_state: 'تغيّرت حالتها. حدّث الصفحة.',
  legal_name_invalid: 'أدخل الاسم النظامي الفعلي للصندوق (حرفان إلى ١٢٠ حرفًا، دون رموز).',
  sadaqa_account_required: 'أدخل حساب الصدقات.', account_invalid: 'تحقق من اسم البنك والآيبان (SA ثم ٢٢ رقمًا).', zakat_needs_own_account: 'حساب الزكاة يكون مستقلًا عن حساب الصدقات.',
  amount_invalid: 'اكتب مبلغًا صحيحًا لا يتجاوز المتبقي.', received_invalid: 'المبلغ الذي وصل لا يزيد على ما سُدّد.', number_invalid: 'عدد أفراد الأسرة والأيتام أرقام صغيرة.', note_invalid: 'الشرح ٣٠٠ حرف على الأكثر.', answer_invalid: 'اختر جوابًا.', date_invalid: 'اختر تاريخًا لا يتجاوز اليوم.', source_required: 'اكتب مصدر الأرقام (مثلًا: كشف حساب الصندوق).',
  reference_invalid: 'رقم الفاتورة أحرف لاتينية وأرقام (٤ إلى ٤٠).', biller_invalid: 'اكتب جهة الفاتورة.', audience_invalid: 'اختر من يراها.',
};
const errText = (e: unknown) => ERR[codeOf(e)] ?? 'تعذّر الحفظ. أعد المحاولة.';

export function PickRelative({ label, action, onPick }: { label: string; action: string; onPick: (h: SearchHit) => Promise<void> }) {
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
      {s.invitations.map(i => <InvitationCard key={i.id} i={i} needed={s.needed} act={act} />)}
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
  const [f, setF] = useState({ legalName: '', bank: '', iban: '', zbank: '', ziban: '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card flow" onSubmit={async e => {
      e.preventDefault(); setErr(null);
      const accounts = [{ purpose: 'sadaqa' as const, bank: f.bank, iban: f.iban }, ...(f.ziban.trim() ? [{ purpose: 'zakat' as const, bank: f.zbank, iban: f.ziban }] : [])];
      try { await activate({ legalName: f.legalName, accounts }); onDone(); } catch (x) { setErr(errText(x)); }
    }} noValidate>
      <p className="subtitle">فعّل صندوق العائلة في قُربى</p>
      <p className="hint">أدخل بيانات الصندوق القائم كما هي. لا يمر أي مال عبر قُربى.</p>
      <label className="field"><span>الاسم النظامي للصندوق</span><input value={f.legalName} onChange={set('legalName')} maxLength={120} aria-describedby="fund-name-hint" /></label>
      <p className="hint" id="fund-name-hint">أدخل الاسم النظامي الفعلي للصندوق</p>
      <label className="field"><span>بنك حساب الصدقات</span><input value={f.bank} onChange={set('bank')} /></label>
      <label className="field"><span>آيبان حساب الصدقات</span><input dir="ltr" value={f.iban} onChange={set('iban')} /></label>
      <label className="field"><span>بنك حساب الزكاة (إن وُجد)</span><input value={f.zbank} onChange={set('zbank')} /></label>
      <label className="field"><span>آيبان حساب الزكاة (إن وُجد)</span><input dir="ltr" value={f.ziban} onChange={set('ziban')} /></label>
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

/** An invitation to this member to be the fund's treasurer: who asked, and the answer (#31). */
function InvitationCard({ i, needed, act }: { i: Invitation; needed: number; act: (p: Promise<unknown>, ok?: string) => unknown }) {
  return (
    <div className="card flow" role="region" aria-label="دعوة لأمانة الصندوق" id="treasurer-invite">
      <p className="lead">{i.via === 'family' ? 'رشّحك أفراد عائلتك أمينًا لصندوق العائلة.' : <>دعاك {i.invitedBy ? <b>{i.invitedBy}</b> : 'أمين الصندوق'} لتكون أمينًا لصندوق العائلة معه.</>} هل تقبل المهمة؟</p>
      <p className="hint">{i.via === 'family' ? `لا تُمنح الصلاحية إلا بعد تأكيد ${num(needed)} من أفراد العائلة وقبولك.` : 'تُمنح الصلاحية بقبولك.'}</p>
      <button type="button" className="btn primary" onClick={() => void act(answer(i.id, true), 'سُجّل قبولك.')}>أقبل المهمة</button>
      <button type="button" className="btn quiet" onClick={() => void act(answer(i.id, false), 'سُجّل اعتذارك.')}>أعتذر</button>
    </div>
  );
}

/**
 * Once the fund is enabled, Ihsan shows its page rather than the status section: an invitation to be a treasurer
 * still has to reach its person there, or he could never accept it (owner, 2026-11-24).
 */
export function TreasurerInvitations({ onAccepted }: { onAccepted?: () => void }) {
  const [s, setS] = useState<FundStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getFundStatus().then(setS, () => setS(null));
  useEffect(() => { void load(); }, []);
  const act = (p: Promise<unknown>, ok?: string) => p.then(() => { setMsg(ok ?? null); void load(); onAccepted?.(); }, e => setMsg(errText(e)));
  if (!s?.invitations?.length && !msg) return null;
  return <>{s?.invitations?.map(i => <InvitationCard key={i.id} i={i} needed={s.needed} act={act} />)}{msg && <p className="note" role="status">{msg}</p>}</>;
}

/**
 * An enabled treasurer adds another. The chosen person's full name is shown before sending and after, and the
 * invitations still waiting are listed by name; the invitee gets it in his notifications (owner, 2026-11-24).
 */
export function AddTreasurer() {
  const [msg, setMsg] = useState<string | null>(null);
  const [pick, setPick] = useState<SearchHit | null>(null);
  const [pending, setPending] = useState<NonNullable<FundStatus['pendingTreasurers']>>([]);
  const load = () => getFundStatus().then(s => setPending(s.pendingTreasurers ?? []), () => undefined);
  useEffect(() => { void load(); }, []);
  return (
    <div className="card flow">
      <p className="subtitle">أضف أمينًا آخر</p>
      <p className="hint">تصله دعوة في تنبيهاته، ويصبح أمينًا بقبوله.</p>
      {pick ? (
        <div className="flow" role="group" aria-label="تأكيد الدعوة">
          <p className="lead">ادعُ <b>{pick.nasab}</b>{pick.title ? ` (${pick.title})` : ''} ليكون أمينًا لصندوق العائلة معك؟</p>
          <div className="row-btns">
            <button type="button" className="btn primary small" onClick={() => addTreasurer(pick.id).then(r => { setMsg(r.already ? `دعوة ${r.name} قائمة، ولم يُجب بعد.` : `أُرسلت الدعوة إلى ${r.name}، وتصله في تنبيهاته.`); setPick(null); void load(); }, e => setMsg(errText(e)))}>أرسل الدعوة</button>
            <button type="button" className="btn quiet small" onClick={() => setPick(null)}>تراجع</button>
          </div>
        </div>
      ) : <PickRelative label="ابحث عنه في الشجرة" action="اختره" onPick={async h => { setMsg(null); setPick(h); }} />}
      {msg && <p className="note" role="status">{msg}</p>}
      {pending.length > 0 && <>
        <p className="hint">دعوات لم يُجب عنها بعد:</p>
        <ul className="issue-list">{pending.map(p => <li key={p.id}><b>{p.name}</b>{p.invitedBy ? <small className="hint"> · دعاه {p.invitedBy}</small> : null}</li>)}</ul>
      </>}
    </div>
  );
}

/** Direct help without the fund: a bill shared with chosen relatives, paid outside Qurba by one of them. */
const ANSWER_TEXT: Record<string, string> = { pending: 'بانتظار جواب صاحبها', received: 'وصل كاملًا', partial: 'وصل جزء منه', not_received: 'لم يصل' };
const pendingOf = (d: DirectHelp) => d.payments?.find(p => p.answer === 'pending')?.declared ?? d.remaining ?? d.amount;
const EMPTY = { biller: '', reference: '', amount: '', audience: 'close' as 'close' | 'verified', showName: false, note: '', household: '', orphans: '' };

/**
 * Direct help (bills) inside the Ihsan tabs (D-124): «أساعد» lists relatives' bills (show="others"), «أحتاج» lists mine
 * (show="mine") and holds the form (form). Without props it shows everything with its own heading, as before.
 */
export function DirectHelpSection({ show = 'all', form = false, onDone }: { show?: 'all' | 'others' | 'mine'; form?: boolean; onDone?: () => void } = {}) {
  const [list, setList] = useState<DirectHelp[]>([]);
  const [open, setOpen] = useState(form);
  const [f, setF] = useState(EMPTY);
  const [msg, setMsg] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ id: string; amount: string; showName: boolean } | null>(null);
  const [partial, setPartial] = useState<{ id: string; amount: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [home, setHome] = useState<{ household: number; orphans: number } | null>(null);
  const load = () => directList().then(v => setList(Array.isArray(v) ? v : []), () => setList([]));
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (open) void call<{ household: number; orphans: number }>('ihsan/direct/household').then(setHome, () => setHome(null)); }, [open]);
  // Owner's note 25: one request at a time (a second tap used to answer «تغيّرت حالتها»), and a changed state reloads
  // the list instead of leaving old buttons on screen.
  const act = (p: () => Promise<unknown>, ok: string) => {
    if (busy) return Promise.resolve(false);
    setBusy(true); setMsg(null);
    return p().then(async () => { setMsg(ok); setPaying(null); setPartial(null); await load(); return true; },
      async e => { if (e instanceof ApiError && e.code === 'wrong_state') { setMsg('تغيّرت حالتها قبل قليل، وحدّثناها لك.'); setPaying(null); setPartial(null); await load(); } else setMsg(errText(e)); return false; })
      .finally(() => setBusy(false));
  };
  const family = (d: DirectHelp) => [d.household ? `أسرة من ${num(d.household)}` : '', d.orphans ? `فيها ${num(d.orphans)} ${d.orphans === 1 ? 'يتيم' : 'أيتام'}` : ''].filter(Boolean).join('، ');
  const shown = list.filter(d => show === 'all' || (show === 'mine' ? d.mine : !d.mine));
  const pct = (d: DirectHelp) => Math.min(100, Math.round(100 * (d.received ?? 0) / Math.max(1, d.amount)));
  if (form) return (
    <section className="flow" aria-label="اطلب سداد فاتورة">
      {renderForm()}
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  );
  function renderForm() {
    return (
        <form className="card flow" onSubmit={e => { e.preventDefault(); void act(() => directCreate(f), 'أُضيفت. يراها من اخترتهم.').then(done => { if (done) { setOpen(form); setF(EMPTY); onDone?.(); } }); }} noValidate>
          <label className="field"><span>جهة الفاتورة</span><input value={f.biller} onChange={e => setF({ ...f, biller: e.target.value })} placeholder="الكهرباء" /></label>
          <label className="field"><span>رقم الفاتورة أو الحساب</span><input dir="ltr" value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></label>
          <label className="field"><span>المبلغ (ريال)</span><input inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></label>
          <label className="field"><span>اشرح الحاجة باختصار (اختياري)</span><textarea className="textarea" rows={2} maxLength={300} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></label>
          {home && <p className="hint">يظهر لأقاربك من شجرتك: أسرة من {num(home.household)}{home.orphans ? `، فيها ${num(home.orphans)} ${home.orphans === 1 ? 'يتيم' : 'أيتام'}` : ''}.</p>}
          <label className="field"><span>من يراها؟</span>
            <select className="select" value={f.audience} onChange={e => setF({ ...f, audience: e.target.value as 'close' | 'verified' })}>
              <option value="close">أقاربي المقرّبون</option><option value="verified">أقاربي الموثّقون</option>
            </select>
          </label>
          <label className="choice-item"><input type="checkbox" checked={f.showName} onChange={e => setF({ ...f, showName: e.target.checked })} /><span>أظهر اسمي لهم</span></label>
          <p className="hint">{f.showName ? 'يظهر اسمك وصلتك بهم.' : 'لن يظهر اسمك: يرونها من «أحد أقاربك».'} لا يظهر رقم الفاتورة إلا لمن تكفّل بها، فيسددها من بنكه. لا يمر أي مال عبر قُربى.</p>
          <button type="submit" className="btn primary">أضف الفاتورة</button>
          {!form && <button type="button" className="btn quiet" onClick={() => setOpen(false)}>تراجع</button>}
        </form>
    );
  }
  return (
    <section className="flow" aria-labelledby={show === 'all' ? 'direct-h' : undefined} aria-label={show === 'all' ? undefined : show === 'mine' ? 'فواتيري' : 'فواتير أقاربك'}>
      {show === 'all' && <h2 id="direct-h" className="subtitle">مساعدة مباشرة دون الصندوق</h2>}
      {/* Owner's notes 9 and 26: how it works, for the one in need and for the one who pays. */}
      {show !== 'mine' && <details className="card how">
        <summary>كيف تعمل؟</summary>
        <ol className="steps-list">
          <li>صاحب الحاجة يضيف الفاتورة (الجهة ورقمها والمبلغ)، ويختار من يراها من أقاربه. <b>لا يظهر اسمه إلا إن اختار</b>، وإلا يظهر «أحد أقاربك».</li>
          <li>يتكفّل بها قريب واحد، فيظهر له رقم الفاتورة وحده.</li>
          <li>يسددها من تطبيق بنكه عبر «سداد» أو «دفع الفواتير» باسم الجهة ورقم الفاتورة، كلها أو جزءًا منها. لا يمر أي مال عبر قُربى.</li>
          <li>يجيب صاحبها: وصل كاملًا، أو وصل جزء (ويكتب كم)، أو لم يصل. ما بقي يعود ظاهرًا لأقاربه.</li>
        </ol>
      </details>}
      {show !== 'all' && shown.length === 0 && <p className="hint">{show === 'mine' ? 'لا فواتير لك.' : 'لا فواتير مفتوحة لأقاربك الآن.'}</p>}
      {shown.map(d => (
        // Owner, 2026-11-17: one compact card, like an app: what, how much is left, who, and one line of state.
        <article key={d.id} className="case-card">
          <div className="top"><span className="type-chip bill">فاتورة</span><b>{d.biller}</b><span className="money">{num(d.state === 'confirmed' ? d.amount : d.remaining ?? d.amount)} ر.س</span></div>
          {(d.received ?? 0) > 0 && <span className="bar-p" role="img" aria-label={`وصل ${num(pct(d))}٪`}><i style={{ width: `${pct(d)}%` }} /></span>}
          <small className="meta">{[d.mine ? (d.showName ? 'باسمك' : 'دون اسمك') : `${d.requester}${d.title ? ` (${d.title})` : ''}`, family(d), (d.received ?? 0) > 0 && d.state !== 'confirmed' ? `وصل ${num(d.received!)} من ${num(d.amount)}` : ''].filter(Boolean).join(' · ')}</small>
          {d.note && <p className="note-line">{d.note}</p>}
          <small className="state">{d.stateText}{d.reference ? <> · رقم الفاتورة <bdi dir="ltr">{d.reference}</bdi></> : null}</small>
          {(d.payments ?? []).length > 0 && <ul className="pay-list">{d.payments!.map(p => <li key={p.id}>{p.mine ? 'سددت' : `سدّد ${p.helper ?? 'فاعل خير من أقاربك'}`} {num(p.declared)} ريال · {ANSWER_TEXT[p.answer]}{p.answer === 'partial' && p.received != null ? ` (${num(p.received)} ريال)` : ''}</li>)}</ul>}
          <div className="row-btns">
            {!d.mine && d.state === 'open' && <button type="button" className="btn primary small" onClick={() => void act(() => directPledge(d.id), 'تكفّلت بها. سددها من تطبيق بنكك برقم الفاتورة، ثم أخبر صاحبها هنا.')}>سأسددها</button>}
            {d.helping && d.state === 'pledged' && (paying?.id === d.id ? (
              <form className="form-card flow" onSubmit={e => { e.preventDefault(); void act(() => directStep(d.id, 'paid', { amount: paying.amount, showName: paying.showName }), 'سُجّل سدادك، وينتظر جواب صاحبها.'); }}>
                {/* Owner's notes 21 and 22: paying part is allowed, and the payer decides whether he is named. */}
                <label className="field"><span>المبلغ الذي سددته (ريال)</span><input inputMode="decimal" value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} aria-describedby={`pay-h-${d.id}`} /></label>
                <p id={`pay-h-${d.id}`} className="hint">المتبقي {num(d.remaining ?? d.amount)} ريال. يمكنك سداد جزء منه، ويبقى الباقي ظاهرًا لأقاربه.</p>
                <label className="choice-item"><input type="checkbox" checked={paying.showName} onChange={e => setPaying({ ...paying, showName: e.target.checked })} /><span>أظهر اسمي لصاحب الحاجة وحده</span></label>
                <p className="hint">{paying.showName ? 'يعرف أنك أنت من سدّد. لا يظهر اسمك لغيره.' : 'يراك «فاعل خير من أقاربك» ولا يعرف من أنت.'}</p>
                <button type="submit" className="btn primary small" disabled={busy}>سجّل السداد</button>
                <button type="button" className="btn quiet small" onClick={() => setPaying(null)}>تراجع</button>
              </form>
            ) : <><button type="button" className="btn primary small" onClick={() => setPaying({ id: d.id, amount: String(d.remaining ?? d.amount), showName: false })}>سددتها كلها أو جزءًا منها</button>
              <button type="button" className="btn quiet small" onClick={() => void act(() => directStep(d.id, 'release'), 'تركتها لغيرك.')}>لن أستطيع</button></>)}
            {/* Owner's note 25: received, partly received, or not received. */}
            {d.mine && d.state === 'declared_paid' && (partial?.id === d.id ? (
              <form className="form-card flow" onSubmit={e => { e.preventDefault(); void act(() => directStep(d.id, 'answer', { answer: 'partial', amount: partial.amount }), 'سُجّل ما وصل، والباقي ظاهر لأقاربك.'); }}>
                <label className="field"><span>المبلغ الذي وصل (ريال)</span><input inputMode="decimal" value={partial.amount} onChange={e => setPartial({ id: d.id, amount: e.target.value })} /></label>
                <p className="hint">من {num(pendingOf(d))} ريال أُعلن سدادها.</p>
                <button type="submit" className="btn primary small" disabled={busy}>سجّل</button>
                <button type="button" className="btn quiet small" onClick={() => setPartial(null)}>تراجع</button>
              </form>
            ) : <>
              <p className="hint">أُعلن سداد {num(pendingOf(d))} ريال. هل وصل؟</p>
              <button type="button" className="btn primary small" onClick={() => void act(() => directStep(d.id, 'answer', { answer: 'received' }), 'شكرًا لك. سُجّل الوصول.')}>وصل كاملًا</button>
              <button type="button" className="btn quiet small" onClick={() => setPartial({ id: d.id, amount: String(pendingOf(d)) })}>وصل جزء</button>
              <button type="button" className="btn quiet small" onClick={() => void act(() => directStep(d.id, 'answer', { answer: 'not_received' }), 'سُجّل أنه لم يصل، وعادت الفاتورة لأقاربك.')}>لم يصل</button>
            </>)}
            {d.mine && (d.state === 'open' || d.state === 'pledged') && <button type="button" className="btn quiet small" onClick={() => void act(() => directStep(d.id, 'withdraw'), 'سُحبت.')}>اسحبها</button>}
          </div>
          {/* D-124: talk about this bill without names unless chosen. */}
          {!d.mine && (d.state === 'open' || d.helping) && <button type="button" className="link-btn" onClick={() => void openThread('direct', d.id).then(t => location.assign(`/messages/${t.id}`), () => setMsg('تعذّر فتح المحادثة.'))}>راسل صاحب الحاجة</button>}
        </article>
      ))}
      {show === 'all' && (open ? renderForm() : <button type="button" className="btn quiet" onClick={() => setOpen(true)}>اطلب سداد فاتورة من أقاربك</button>)}
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  );
}
