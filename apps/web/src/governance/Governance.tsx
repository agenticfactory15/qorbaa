// #152 phase 1 screens (docs/ux/governance-152): «إعدادات العائلة», «طلباتي», «الموافقات», and the sheet shown when a
// save is sent for approval. The server decides everything; these screens only show its answers.
import { useEffect, useState } from 'react';
import { toArabicDigits as AR } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { Icon } from '../frame/Icon';
import { GOV_PENDING_EVENT, type GovPending } from '../tree/api';
import {
  APPROVAL_LABEL, CATEGORY_LABEL, describe, FIXED, getSettings, governanceErrorText, MODE_TEXT, myRequests, saveSettings, SCOPE_LABEL, toApprove, vote, withdraw,
  type Approval, type Mode, type MyRequest, type Rules, type Scope, type Settings, type ToApprove,
} from './api';
import { FamilyModeratorsSection } from './FamilyModerators';
import { disputedClaims, unlinkedClaims, type ClaimQueueItem } from '../join/api';
import { RecentJoins } from '../join/RecentJoins';

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');
const stamp = (iso: string) => new Date(iso).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long' });
const waitText = (approval: Approval) => approval === 'MODERATOR_APPROVAL' ? 'ينتظر اعتماد أحد مشرفي العائلة.' : 'ينتظر موافقة قريبين مؤهلين، أو المشرف إن لم يوجدا.';

/** «أُرسل للمراجعة»: once per save the family's rules sent for approval, wherever it was made. */
export function GovPendingSheet() {
  const [p, setP] = useState<GovPending | null>(null);
  useEffect(() => {
    const on = (e: Event) => setP((e as CustomEvent<GovPending>).detail);
    window.addEventListener(GOV_PENDING_EVENT, on);
    return () => window.removeEventListener(GOV_PENDING_EVENT, on);
  }, []);
  if (!p) return null;
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="gov-sent" onKeyDown={e => e.key === 'Escape' && setP(null)}>
      <div className="sheet-head"><h2 className="subtitle sheet-title" id="gov-sent">أُرسل للمراجعة</h2>
        <button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={() => setP(null)}><Icon name="close" /></button></div>
      <div className="res flow">
        <p>إعدادات عائلتك تجعل هذا التعديل بموافقة قبل تنفيذه. {waitText(p.approval)}</p>
        <p className="hint">لا يظهر في الشجرة قبل اعتماده، ونخبرك بالنتيجة. يمكنك سحبه ما دام ينتظر.</p>
        <a className="btn primary" href="/requests">طلباتي</a>
        <button type="button" className="btn quiet" onClick={() => setP(null)}>حسنًا</button>
      </div>
    </div>
  );
}

function Changes({ s }: { s: MyRequest['summary'] }) {
  if (!s.changes?.length && !s.reason) return null;
  return (
    <dl className="readout">
      {s.changes?.map(c => <div key={c.field}><dt>{c.field}</dt><dd>{c.before ?? '—'} ← {c.after ?? '—'}</dd></div>)}
      {s.reason && <div><dt>السبب</dt><dd>{s.reason}</dd></div>}
    </dl>
  );
}

const STATE: Record<MyRequest['state'], { label: string; cls: string }> = {
  pending: { label: 'ينتظر الموافقة', cls: 'pending' }, executing: { label: 'يُنفّذ الآن', cls: 'pending' }, applied: { label: 'اعتُمد ونُفّذ', cls: 'applied' },
  rejected: { label: 'لم يُعتمد', cls: 'rejected' }, withdrawn: { label: 'سحبته', cls: '' }, failed: { label: 'تعذّر تنفيذه', cls: 'rejected' },
};

/** «طلباتي»: what I asked for under the family's rules, where each stands. */
export function RequestsPage() {
  const [items, setItems] = useState<MyRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => myRequests().then(setItems, e => setError(governanceErrorText(codeOf(e))));
  useEffect(() => { void load(); }, []);
  return (
    <section className="card flow" aria-labelledby="my-requests">
      <h1 className="title" id="my-requests">طلباتي</h1>
      <p className="hint">التعديلات التي أرسلتها للموافقة حسب إعدادات العائلة.</p>
      {error && <p className="alert" role="alert">{error}</p>}
      {!items && !error && <p className="hint" aria-busy="true">لحظة…</p>}
      {items?.length === 0 && <p className="hint">لا طلبات. تعديلاتك تُنفّذ مباشرة ما دامت إعدادات العائلة تسمح بذلك.</p>}
      {items && items.length > 0 && <ul className="edits">{items.map(x => {
        const unconfirmed = x.state === 'executing' && x.failure === 'execution_outcome_unconfirmed';
        return <li key={x.id} className={`edit ${STATE[x.state].cls}`}>
          <div className="edit-head"><b>{describe(x.summary)}</b><span className={`state ${STATE[x.state].cls}`}>{unconfirmed ? 'نتيجة التنفيذ غير مؤكدة' : STATE[x.state].label}</span></div>
          <small className="hint">{stamp(x.at)} · {CATEGORY_LABEL[x.category] ?? ''}</small>
          <Changes s={x.summary} />
          {x.state === 'pending' && x.progress && <p className="hint">
            {x.approval === 'MODERATOR_APPROVAL' || x.progress.escalated ? 'ينتظر اعتماد أحد مشرفي العائلة.' : `وافق ${AR(x.progress.yes)} من ${AR(x.progress.need)}.`}
          </p>}
          {unconfirmed && <p className="hint">إذا استمرت هذه الحالة، تواصل مع الدعم قبل إعادة الطلب. مرجع الطلب: <bdi>{x.id}</bdi></p>}
          {x.clarificationPending && <p className="hint">يبقى الطلب معلقًا إذا تعذّر الاطلاع على تفاصيله. أعد إرسال التعديل نفسه لتوضيحه، أو قدّم طلبًا جديدًا إذا تغيّر الإجراء.</p>}
          {x.state === 'failed' && <p className="hint">تغيّرت البيانات أو القيود قبل التنفيذ، فلم يُطبّق شيء. أعد المحاولة من الشجرة إن لزم.</p>}
          {x.state === 'pending' && <button type="button" className="btn quiet small" onClick={() => void withdraw(x.id).then(load, e => setError(governanceErrorText(codeOf(e))))}>اسحب الطلب</button>}
        </li>;
      })}</ul>}
    </section>
  );
}

/** «الموافقات»: requests I may approve (as an eligible relative or the moderator). One «لا» declines a request. */
export function ApprovalsPage() {
  const [items, setItems] = useState<ToApprove[] | null>(null);
  const [disputes, setDisputes] = useState<ClaimQueueItem[]>([]);
  const [unlinked, setUnlinked] = useState<ClaimQueueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const load = () => toApprove().then(setItems, e => setError(governanceErrorText(codeOf(e))));
  useEffect(() => {
    void load();
    disputedClaims().then(r => setDisputes(Array.isArray(r) ? r : []), () => setDisputes([]));
    unlinkedClaims().then(r => setUnlinked(Array.isArray(r) ? r : []), () => setUnlinked([]));
  }, []);
  async function answer(id: string, a: 'yes' | 'no') {
    setError(null); setAsking(null);
    try {
      const r = await vote(id, a);
      setDone(r.state === 'applied' ? 'اعتُمد التعديل ونُفّذ.' : r.state === 'rejected' ? 'لم يُعتمد التعديل.' : r.state === 'failed' ? 'اعتُمد لكن تعذّر تنفيذه لتغيّر البيانات.' : 'سُجّلت موافقتك.');
      await load();
    } catch (e) { setError(governanceErrorText(codeOf(e))); }
  }
  return (
    <section className="card flow" aria-labelledby="approvals">
      <h1 className="title" id="approvals">الموافقات</h1>
      <p className="hint">تعديلات في شجرة العائلة تنتظر موافقتك قبل تنفيذها. وتأكيدات النسب والصلات في <a href="/confirmations">تأكيدات بانتظارك</a>.</p>
      {done && <p className="note" role="status">{done}</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      {!items && !error && <p className="hint" aria-busy="true">لحظة…</p>}
      {items?.length === 0 && <p className="hint">لا شيء ينتظر موافقتك.</p>}
      {items && items.length > 0 && <ul className="edits">{items.map(x => (
        <li key={x.id} className="edit pending">
          <div className="edit-head"><b>{describe(x.summary)}</b><span className="state pending">{APPROVAL_LABEL[x.approval]}</span></div>
          <small className="hint">{x.author ? `طلبه ${x.author}` : 'طلبه أحد الأعضاء'} · {stamp(x.at)}</small>
          <Changes s={x.summary} />
          <p className="hint">{x.approval === 'MODERATOR_APPROVAL' || x.progress.escalated ? 'يعتمده أحد المشرفين.' : `وافق ${AR(x.progress.yes)} من ${AR(x.progress.need)}.`}
            {x.mine === 'yes' ? ' وافقت عليه.' : ''}</p>
          {x.partiallyApproved && <p className="hint">موافقتك السابقة ما زالت سارية لنطاقها، ويلزم قرار جديد لنطاق المراجعة الإضافي.</p>}
          {(x.canDecide === false || x.summary.action === 'family_scope') && <p className="hint">لا تتوفر تفاصيل موثوقة ضمن صلاحيتك لاتخاذ قرار بشأن هذا الطلب.</p>}
          {x.canDecide !== false && x.summary.action !== 'family_scope' && x.mine !== 'yes' && <div className="row-actions">
            <button type="button" className="btn primary small" onClick={() => void answer(x.id, 'yes')}>أوافق</button>
            {asking === x.id
              ? <button type="button" className="btn quiet small" onClick={() => void answer(x.id, 'no')}>تأكيد: لا أوافق</button>
              : <button type="button" className="btn quiet small" onClick={() => setAsking(x.id)}>لا أوافق</button>}
          </div>}
          {x.canDecide !== false && x.summary.action !== 'family_scope' && asking === x.id && <p className="hint">رفضك يُنهي الطلب فلا يُنفّذ.</p>}
        </li>
      ))}</ul>}
      <RecentJoins />
      {disputes.length > 0 && (
        <section className="flow" aria-label="اعتراضات الانتساب">
          <h2 className="subtitle">اعتراضات الانتساب ({AR(disputes.length)})</h2>
          <ul className="edits">{disputes.map(c => (
            <li key={c.id} className="edit pending">
              <div className="edit-head"><b>{c.nasab}</b><span className="state rejected">معترض عليه</span></div>
              {c.relation && <small className="hint">{c.relation}</small>}
              <small className="hint">{[c.family, (c.disputedAt ?? c.openedAt) ? stamp(c.disputedAt ?? c.openedAt!) : null].filter(Boolean).join(' · ')}</small>
              <a className="btn quiet small" href={`/tree/${c.targetId}`}>عرض المرجع في الشجرة</a>
            </li>
          ))}</ul>
        </section>
      )}
      {unlinked.length > 0 && (
        <section className="flow" aria-label="طلبات لم يكتمل تأكيدها">
          <h2 className="subtitle">طلبات لم يكتمل تأكيدها ({AR(unlinked.length)})</h2>
          <ul className="edits">{unlinked.map(c => (
            <li key={c.id} className="edit pending">
              <div className="edit-head"><b>{c.nasab}</b><span className="state">انتهت الموجتان</span></div>
              {c.relation && <small className="hint">{c.relation}</small>}
              <small className="hint">{[c.family, (c.expiredAt ?? c.openedAt) ? stamp(c.expiredAt ?? c.openedAt!) : null].filter(Boolean).join(' · ')}</small>
              <a className="btn quiet small" href={`/tree/${c.targetId}`}>عرض المرجع في الشجرة</a>
            </li>
          ))}</ul>
        </section>
      )}
    </section>
  );
}

const ORDER = ['add_paternal', 'add_completion', 'name_paternal', 'name_completion', 'facts', 'status_first', 'status_sensitive', 'relation_change', 'remove', 'merge', 'content', 'direct_help', 'family_name', 'import'];
const SCOPES: Scope[] = ['SELF', 'DEGREE_1', 'DEGREE_2', 'CLOSE', 'ALL', 'MODERATOR'];
const APPROVALS: Approval[] = ['DIRECT', 'TWO_RELATIVES', 'MODERATOR_APPROVAL'];

/** «إعدادات العائلة»: three modes, «مرنة» by default; the advanced rules folded; any change of one rule keeps the others. */
export function FamilySettingsPage({ search }: { search: string }) {
  const family = new URLSearchParams(search).get('family');
  const [s, setS] = useState<Settings | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (family) getSettings(family).then(x => { setS(x); setRules(x.rules); }, e => setError(governanceErrorText(codeOf(e)))); }, [family]);
  if (!family) return <p className="alert" role="alert">لم نجد العائلة.</p>;
  if (!s || !rules) return <section className="card flow">{error ? <p className="alert" role="alert">{error}</p> : <p className="hint" aria-busy="true">لحظة…</p>}</section>;
  const same = (a: Rules, b: Rules) => ORDER.every(k => a[k]?.scope === b[k]?.scope && a[k]?.approval === b[k]?.approval);
  const mode: Mode = (['flexible', 'balanced', 'conservative'] as const).find(m => same(rules, s.templates[m])) ?? 'custom';
  const dirty = !same(rules, s.rules);
  async function save() {
    setBusy(true); setError(null); setSaved(false);
    try { const x = await saveSettings(family!, rules!, undefined, s!.version); setS(x); setRules(x.rules); setSaved(true); }
    catch (e) {
      setError(governanceErrorText(codeOf(e)));
      // D-299: another moderator saved first; load his version so this one is reviewed, never silently overwritten.
      if (codeOf(e) === 'policy_changed') await getSettings(family!).then(x => { setS(x); setRules(x.rules); }, () => undefined);
    } finally { setBusy(false); }
  }
  const set = (k: string, part: Partial<{ scope: Scope; approval: Approval }>) => {
    const next = { ...rules[k]!, ...part };
    if (next.scope === 'MODERATOR') next.approval = 'DIRECT'; // the moderator acts directly: the only workable pairing
    setRules({ ...rules, [k]: next }); setSaved(false);
  };
  return (
    <section className="flow">
      <div className="card flow">
        <h1 className="title">إعدادات العائلة</h1>
        <p className="hint">كيف تُعتمد التعديلات في شجرة {s.name}. النمط الحالي: <b>{mode === 'custom' ? 'مخصص' : MODE_TEXT[mode].title}</b>.</p>
        {!s.canEdit && <p className="note">يغيّر هذه الإعدادات مشرفو العائلة. يمكنك الاطلاع عليها.</p>}
        <fieldset className="choice" disabled={!s.canEdit}>
          <legend>النمط</legend>
          {(['flexible', 'balanced', 'conservative'] as const).map(m => (
            <label key={m} className="choice-item mode-item">
              <input type="radio" name="gov-mode" disabled={!s.canEdit} checked={mode === m} onChange={() => { setRules(s.templates[m]); setSaved(false); }} />
              <span><b>{MODE_TEXT[m].title}</b>{m === 'flexible' && <small className="muted"> (الافتراضي)</small>}<br /><small className="hint">{MODE_TEXT[m].text}</small></span>
            </label>
          ))}
          {mode === 'custom' && <p className="hint">النمط «مخصص»: بدأ من نمط ثم غُيّرت بعض قواعده.</p>}
        </fieldset>
        <details>
          <summary>تخصيص متقدم</summary>
          <p className="hint">لكل نوع من التعديلات: من يستطيع تقديمه، وكيف يُعتمد. تغيير قاعدة واحدة يُبقي بقية القواعد كما هي.</p>
          <ul className="rules">{ORDER.map(k => {
            const r = rules[k] ?? s.templates.flexible[k]; const fixed = FIXED.includes(k);
            if (!r) return null;
            return (
              <li key={k} className="flow">
                <b>{CATEGORY_LABEL[k]}</b>
                {fixed ? <small className="hint">للمشرف في كل الأنماط.</small> : <div className="row-actions">
                  <label className="field"><small className="hint">من يقدّمه</small>
                    <select className="select" disabled={!s.canEdit} value={r.scope} onChange={e => set(k, { scope: e.target.value as Scope })}>
                      {SCOPES.filter(x => (k === 'content' || k === 'direct_help') ? x !== 'SELF' : true).map(x => <option key={x} value={x}>{SCOPE_LABEL[x]}</option>)}
                    </select></label>
                  <label className="field"><small className="hint">كيف يُعتمد</small>
                    <select className="select" disabled={!s.canEdit || r.scope === 'MODERATOR'} value={r.approval} onChange={e => set(k, { approval: e.target.value as Approval })}>
                      {APPROVALS.filter(x => (k === 'content' || k === 'direct_help') ? x !== 'TWO_RELATIVES' : true).map(x => <option key={x} value={x}>{APPROVAL_LABEL[x]}</option>)}
                    </select></label>
                </div>}
              </li>
            );
          })}</ul>
        </details>
        {error && <p className="alert" role="alert">{error}</p>}
        {saved && <p className="note" role="status">حُفظت الإعدادات. الطلبات المرسلة قبل الحفظ تبقى على قواعدها السابقة.</p>}
        {s.canEdit && <button type="button" className="btn primary" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'لحظة…' : 'احفظ الإعدادات'}</button>}
      </div>
      <FamilyModeratorsSection family={family} onChange={() => void getSettings(family).then(x => { setS(x); setRules(x.rules); }, () => undefined)} />
      {s.canEdit && <a className="btn quiet" href={`/family-app/console?groupId=${encodeURIComponent(family)}`}>إدارة تطبيق العائلة</a>}
      <a className="btn quiet" href="/fund/settings">إعدادات الصندوق</a>
      <a className="btn quiet" href="/tree">رجوع إلى الشجرة</a>
    </section>
  );
}
