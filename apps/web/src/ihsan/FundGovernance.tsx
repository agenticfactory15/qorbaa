// #152 phase 3 screens (D-221 to D-224): spending requests and their independent approval, the record of a transfer made
// outside Qurba, bank account changes after re-authentication, and the fund's own settings and succession for the
// family's moderator. The server decides and checks everything again; these screens show its answers.
import { useEffect, useRef, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import type { SearchHit } from '../tree/api';
import { PickRelative } from './Fund';

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }); } catch { throw new ApiError(0, 'offline'); }
  const j = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, j?.error ?? `http_${r.status}`);
  return j as T;
}
const sar = (n: number) => `${AR(n.toLocaleString('en-US'))} ريال`;
export function fundErrorText(code: string): string {
  switch (code) {
    case 'self_approval': return 'لا يعتمد الطلب من قدّمه. يعتمده أمين آخر أو المراجع المالي.';
    case 'not_approved': return 'يُسجَّل الصرف بعد اعتماده.';
    case 'approval_stale': return 'من اعتمد الطلب لم يعد مخوّلًا، فعاد الطلب للاعتماد من جديد.';
    case 'insufficient_balance': return 'الرصيد في هذا الحساب لا يكفي. الزكاة تُصرف من الزكاة والصدقة من الصدقة.';
    case 'reauth_required': return 'أكّد هويتك بكلمة المرور أولًا.';
    case 'reauth_failed': return 'كلمة المرور غير صحيحة.';
    case 'zakat_needs_own_account': return 'للزكاة حساب مستقل عن حساب الصدقات.';
    case 'account_invalid': return 'اكتب اسم البنك ورقم آيبان سعوديًا صحيحًا (SA ثم ٢٢ رقمًا).';
    case 'change_pending': return 'يوجد تغيير ينتظر الاعتماد لهذا الحساب.';
    case 'single_not_permitted': return 'الاعتماد المنفرد غير مفعّل في قُربى حتى تثبت مطابقته للضوابط. يبقى الاعتماد مزدوجًا.';
    case 'not_moderator': return 'إعدادات الصندوق لمشرفي العائلة.';
    case 'selection_by_family': return 'العائلة هي من ترشّح الأمين في الإعداد الحالي.';
    case 'fund_has_treasurer': return 'للصندوق أمين. يضيف الأمين أمناء آخرين، أو يبدأ المشرف الاستبدال.';
    case 'not_in_family': case 'not_registered': return 'اختر قريبًا مسجّلًا في قُربى من العائلة نفسها.';
    case 'treasurer_only': return 'هذه للأمين المخوّل.';
    case 'policy_changed': return 'غيّر مشرف آخر إعدادات الصندوق قبل قليل. حُمّلت أحدث نسخة؛ راجعها ثم احفظ.';
    default: return 'تعذّر الحفظ. أعد المحاولة.';
  }
}

interface Disb { id: string; purpose: 'sadaqa' | 'zakat'; amount: number; note: string | null; mode: string; state: string; requestedBy: string | null; approvedBy: string | null; mine: boolean; canApprove: boolean; canRecord: boolean; transferRef: string | null }
const DSTATE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'ينتظر الاعتماد', cls: 'pending' }, approved: { label: 'معتمد، لم يُسجّل صرفه', cls: 'pending' }, recorded: { label: 'سُجّل الصرف', cls: 'applied' },
  rejected: { label: 'لم يُعتمد', cls: 'rejected' }, cancelled: { label: 'أُلغي', cls: '' },
};

/** «طلبات الصرف»: for the fund's treasurers and reviewers. The ledger changes only when a transfer is recorded. */
export function DisbursementsPanel() {
  const [list, setList] = useState<Disb[] | null | 'x'>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [staleIds, setStaleIds] = useState<Record<string, true>>({});
  const [refreshErr, setRefreshErr] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const hasListRef = useRef(false);
  const load = async () => {
    setRefreshing(true);
    try {
      const next = await call<Disb[]>('fund/disbursements');
      hasListRef.current = true;
      setList(next);
      setRefreshErr(false);
      setStaleIds({});
    } catch {
      if (hasListRef.current) setRefreshErr(true);
      else setList('x');
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); void load(); }, e => setMsg(fundErrorText(codeOf(e))));
  const record = async (id: string) => {
    try {
      await call(`fund/disbursements/${id}/record`, 'POST', { transferRef: refs[id] ?? '' });
      setMsg('سُجّل الصرف.');
      void load();
    } catch (e) {
      const code = codeOf(e);
      setMsg(fundErrorText(code));
      if (code === 'approval_stale') {
        setStaleIds(s => ({ ...s, [id]: true }));
        void load();
      }
    }
  };
  if (list === 'x') return <p className="hint">طلبات الصرف لأمناء الصندوق ومراجعه المالي.</p>;
  if (!list) return <p className="hint" aria-busy="true">لحظة…</p>;
  return (
    <section className="flow" aria-labelledby="disb-h">
      <h2 className="subtitle" id="disb-h">طلبات الصرف</h2>
      <p className="hint">يُقدَّم الطلب، ثم يعتمده حساب مخوّل آخر، ثم يُسجَّل الصرف بعد التحويل من البنك. قُربى لا تحوّل المال.</p>
      {msg && <p className="note" role="status">{msg}</p>}
      {refreshErr && (
        <div className="row-actions">
          <p className="alert" role="alert">تعذّر تحديث قائمة الطلبات.</p>
          <button type="button" className="btn quiet small" disabled={refreshing} onClick={() => void load()}>أعد تحميل القائمة</button>
        </div>
      )}
      {list.length === 0 && <p className="hint">لا طلبات صرف بعد.</p>}
      <ul className="edits">{list.map(d => (
        <li key={d.id} className={`edit ${DSTATE[d.state]?.cls ?? ''} flow`}>
          <div className="edit-head"><b>{sar(d.amount)} من {d.purpose === 'zakat' ? 'الزكاة' : 'الصدقات'}</b><span className={`state ${DSTATE[d.state]?.cls ?? ''}`}>{DSTATE[d.state]?.label ?? d.state}</span></div>
          <small className="hint">طلبه {d.mine ? 'أنت' : d.requestedBy ?? '—'}{d.approvedBy ? ` · اعتمده ${d.approvedBy}` : ''}{d.mode === 'single' ? ' · اعتماد منفرد' : ''}{d.note ? ` · ${d.note}` : ''}</small>
          {d.canApprove && <div className="row-actions">
            <button type="button" className="btn primary small" onClick={() => void act(call(`fund/disbursements/${d.id}/approve`, 'POST'), 'اعتُمد الطلب.')}>اعتمد</button>
            <button type="button" className="btn quiet small" onClick={() => void act(call(`fund/disbursements/${d.id}/reject`, 'POST', {}), 'لم يُعتمد.')}>لا يُعتمد</button>
          </div>}
          {d.mine && d.state === 'pending' && <button type="button" className="btn quiet small" onClick={() => void act(call(`fund/disbursements/${d.id}/reject`, 'POST', {}), 'أُلغي الطلب.')}>ألغِ الطلب</button>}
          {d.canRecord && !staleIds[d.id] && <div className="flow">
            <label className="field"><span>مرجع التحويل البنكي <small className="hint">(اختياري)</small></span><input dir="ltr" maxLength={80} value={refs[d.id] ?? ''} onChange={e => setRefs(r => ({ ...r, [d.id]: e.target.value }))} /></label>
            <button type="button" className="btn primary small" onClick={() => void record(d.id)}>سجّل الصرف الذي تم خارج قربى</button>
          </div>}
        </li>
      ))}</ul>
    </section>
  );
}

interface Change { id: string; purpose: string; bank: string; oldBank: string | null; mine: boolean; createdAt: string }
/** D-223: a bank account changes only after re-authentication and, in the dual mode, another account's approval. */
export function AccountChangePanel() {
  const [list, setList] = useState<Change[] | null>(null);
  const [f, setF] = useState({ purpose: 'sadaqa' as 'sadaqa' | 'zakat', bank: '', iban: '' });
  const [pw, setPw] = useState('');
  const [needAuth, setNeedAuth] = useState<null | (() => Promise<unknown>)>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => call<Change[]>('fund/account-changes').then(setList, () => setList([]));
  useEffect(() => { void load(); }, []);
  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try { await fn(); setMsg(ok); setNeedAuth(null); void load(); }
    catch (e) { if (codeOf(e) === 'reauth_required') { setNeedAuth(() => fn); setMsg(fundErrorText('reauth_required')); } else setMsg(fundErrorText(codeOf(e))); }
  }
  const submit = () => run(() => call<{ state: string }>('fund/account-changes', 'POST', f).then(r => { setF({ ...f, bank: '', iban: '' }); return r; }), 'أُرسل التغيير للاعتماد. يبقى الحساب الحالي حتى يُعتمد.');
  return (
    <section className="flow" aria-labelledby="acc-h">
      <h2 className="subtitle" id="acc-h">تغيير حساب بنكي</h2>
      <p className="hint">يُطلب تأكيد هويتك، ثم يعتمد التغيير أمين آخر أو المراجع المالي. لا يظهر رقم الحساب في السجل العام.</p>
      <label className="field"><span>الحساب</span><select className="select" value={f.purpose} onChange={e => setF({ ...f, purpose: e.target.value as 'sadaqa' | 'zakat' })}><option value="sadaqa">الصدقات</option><option value="zakat">الزكاة</option></select></label>
      <label className="field"><span>البنك</span><input value={f.bank} maxLength={60} onChange={e => setF({ ...f, bank: e.target.value })} /></label>
      <label className="field"><span>رقم الآيبان</span><input dir="ltr" value={f.iban} onChange={e => setF({ ...f, iban: e.target.value })} placeholder="SA…" /></label>
      <button type="button" className="btn quiet" disabled={!f.bank.trim() || !f.iban.trim()} onClick={() => void submit()}>اطلب التغيير</button>
      {needAuth && <div className="card flow">
        <label className="field"><span>كلمة المرور</span><input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} /></label>
        <button type="button" className="btn primary small" disabled={!pw} onClick={() => void call('fund/reauth', 'POST', { password: pw }).then(() => { setPw(''); return run(needAuth, 'تم.'); }, e => setMsg(fundErrorText(codeOf(e))))}>أكّد هويتي وتابع</button>
        <small className="hint">إن دخلت بحساب Google فقط، فادخل من جديد ثم أعد المحاولة خلال دقائق.</small>
      </div>}
      {msg && <p className="note" role="status">{msg}</p>}
      {list && list.length > 0 && <ul className="edits">{list.map(c => (
        <li key={c.id} className="edit pending flow">
          <div className="edit-head"><b>{c.purpose === 'zakat' ? 'حساب الزكاة' : 'حساب الصدقات'}: {c.oldBank ?? '—'} ← {c.bank}</b><span className="state pending">ينتظر الاعتماد</span></div>
          {c.mine
            ? <button type="button" className="btn quiet small" onClick={() => void run(() => call(`fund/account-changes/${c.id}`, 'POST', { approve: false }), 'أُلغي التغيير.')}>ألغِ التغيير</button>
            : <div className="row-actions">
              <button type="button" className="btn primary small" onClick={() => void run(() => call(`fund/account-changes/${c.id}`, 'POST', { approve: true }), 'اعتُمد التغيير.')}>اعتمد التغيير</button>
              <button type="button" className="btn quiet small" onClick={() => void run(() => call(`fund/account-changes/${c.id}`, 'POST', { approve: false }), 'لم يُعتمد.')}>لا يُعتمد</button>
            </div>}
        </li>
      ))}</ul>}
    </section>
  );
}

/** «طلبات الصرف» as a page, for financial reviewers too (who have no treasurer console). */
export function FundApprovalsPage() {
  return <section className="flow"><div className="card flow"><h1 className="title">اعتمادات الصندوق</h1><DisbursementsPanel /></div><div className="card flow"><AccountChangePanel /></div></section>;
}

interface Policy { selection: 'family' | 'moderator'; approval: 'dual' | 'single'; version: number; canEdit: boolean; singleAllowed: boolean }
/** «إعدادات الصندوق»: the fund's own rules (separate from the family's), designation and succession, for the moderator. */
export function FundSettingsPage() {
  const [p, setP] = useState<Policy | null>(null);
  const [draft, setDraft] = useState<Pick<Policy, 'selection' | 'approval'> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState<'death' | 'resignation' | 'term_end'>('resignation');
  useEffect(() => { call<Policy>('fund/policy').then(x => { setP(x); setDraft({ selection: x.selection, approval: x.approval }); }, () => setMsg('تعذّر التحميل.')); }, []);
  if (!p || !draft) return <section className="card flow">{msg ? <p className="alert" role="alert">{msg}</p> : <p className="hint" aria-busy="true">لحظة…</p>}</section>;
  const dirty = draft.selection !== p.selection || draft.approval !== p.approval;
  // D-299: the save names the version edited; if another moderator saved first, his version is loaded for review.
  const save = () => call<Policy>('fund/policy', 'POST', { ...draft, expectedVersion: p.version }).then(x => { setP(x); setMsg('حُفظت إعدادات الصندوق.'); }, e => {
    setMsg(fundErrorText(codeOf(e)));
    if (codeOf(e) === 'policy_changed') void call<Policy>('fund/policy').then(x => { setP(x); setDraft({ selection: x.selection, approval: x.approval }); }, () => undefined);
  });
  return (
    <section className="flow">
      <div className="card flow">
        <h1 className="title">إعدادات الصندوق</h1>
        <p className="hint">مستقلة عن إعدادات العائلة. التفعيل وإدارة المال للأمين المخوّل وحده.</p>
        {!p.canEdit && <p className="note">يغيّر هذه الإعدادات مشرفو العائلة.</p>}
        <fieldset className="choice" disabled={!p.canEdit}>
          <legend>اختيار الأمين الأول</legend>
          <label className="choice-item"><input type="radio" name="sel" disabled={!p.canEdit} checked={draft.selection === 'family'} onChange={() => setDraft({ ...draft, selection: 'family' })} /><span>ترشّحه العائلة ويؤكده ثلاثة من أفرادها <small className="muted">(المرن)</small></span></label>
          <label className="choice-item"><input type="radio" name="sel" disabled={!p.canEdit} checked={draft.selection === 'moderator'} onChange={() => setDraft({ ...draft, selection: 'moderator' })} /><span>يحدّده أحد مشرفي العائلة <small className="muted">(المتوازن والمحافظ)</small></span></label>
          <small className="hint">وفي الحالتين يقبل المرشّح بنفسه.</small>
        </fieldset>
        <fieldset className="choice" disabled={!p.canEdit}>
          <legend>اعتماد المصروف</legend>
          <label className="choice-item"><input type="radio" name="appr" disabled={!p.canEdit} checked={draft.approval === 'dual'} onChange={() => setDraft({ ...draft, approval: 'dual' })} /><span>مزدوج: أمين يطلب وحساب مخوّل آخر يعتمد <small className="muted">(الافتراضي)</small></span></label>
          <label className="choice-item"><input type="radio" name="appr" disabled={!p.canEdit || !p.singleAllowed} checked={draft.approval === 'single'} onChange={() => setDraft({ ...draft, approval: 'single' })} /><span>منفرد: يعتمد الأمين المخوّل وحده</span></label>
          {!p.singleAllowed && <small className="hint">المنفرد غير متاح حتى تثبت مطابقته للضوابط الملزمة.</small>}
        </fieldset>
        {msg && <p className="note" role="status">{msg}</p>}
        {p.canEdit && <button type="button" className="btn primary" disabled={!dirty} onClick={() => void save()}>احفظ إعدادات الصندوق</button>}
      </div>
      {p.canEdit && p.selection === 'moderator' && <div className="card flow">
        <h2 className="subtitle">تحديد الأمين</h2>
        <PickRelative label="ابحث عن القريب" action="حدّده أمينًا" onPick={(h: SearchHit) => call('fund/designate', 'POST', { personId: h.id }).then(() => setMsg(`أُرسل التحديد إلى ${h.name}، ويصير أمينًا حين يقبل.`), e => setMsg(fundErrorText(codeOf(e))))} />
      </div>}
      {p.canEdit && <div className="card flow">
        <h2 className="subtitle">استبدال أمين</h2>
        <p className="hint">عند الوفاة أو الاعتذار أو انتهاء المهمة. تنتهي صلاحياته، وتُلغى طلباته المعلقة، وتبقى سجلاته باسمه. لا تنتقل صلاحية مالية إلى المشرف.</p>
        <label className="field"><span>السبب</span><select className="select" value={reason} onChange={e => setReason(e.target.value as typeof reason)}><option value="resignation">اعتذار</option><option value="term_end">انتهاء المهمة</option><option value="death">وفاة</option></select></label>
        <PickRelative label="ابحث عن الأمين" action="أنهِ مهمته" onPick={(h: SearchHit) => call<{ remaining: number }>('fund/succession', 'POST', { personId: h.id, reason }).then(r => setMsg(r.remaining ? 'انتهت مهمته. يضيف الأمناء الباقون أمينًا جديدًا إن احتاجوا.' : 'انتهت مهمته. اختر الأمين الجديد وفق إعدادات الصندوق.'), e => setMsg(e instanceof ApiError && e.code === 'not_treasurer' ? 'هذا القريب ليس أمينًا للصندوق.' : fundErrorText(codeOf(e))))} />
      </div>}
    </section>
  );
}
