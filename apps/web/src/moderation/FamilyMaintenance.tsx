import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../auth/api';
import { FactsSheet } from '../tree/TreeActions';
import { relativesErrorText } from '../tree/api';
import {
  adminAbout, adminErrorText, adminFamilyPeople, adminRelations, adminPersonDetails, adminPersonFacts, aSetAppEntitlement, aSuspend, editAdminAbout,
  aRemoveModerator, aSetModerator, deleteAdminFamily, editAdminFamily, editAdminPersonFacts, manageAdminPerson,
  type AdminAbout, type AdminFamily, type AdminFamilyApp, type AdminFamilyPerson, type AdminPersonAction, type AdminPersonDetails,
} from './api';
import { toArabicDigits } from '@qurba/calendar';

const errorCode = (error: unknown) => error instanceof ApiError ? error.code : 'unknown';
const printName = (person: AdminFamilyPerson) => person.fullName || [person.name, person.father].filter(Boolean).join(' ');
const factsErrorText = (code: string) => ['not_found', 'not_admin', 'step_up_required', 'phone_invalid', 'reason_invalid'].includes(code)
  ? adminErrorText(code) : relativesErrorText(code);

export function FamilyMaintenance({ family, onChange }: { family: AdminFamily; onChange: (message: string) => void }) {
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <>
      <FamilyIdentityEditor family={family} onChange={onChange} />
      <FamilyAboutEditor groupId={family.id} />
      <FamilyAppAdmin family={family} onChange={onChange} />
      <FamilyModeratorsAdmin family={family} onChange={onChange} onOpen={setOpened} />
      <FamilyPeopleEditor groupId={family.id} onChange={onChange} onOpen={setOpened} />
      {opened && <PersonDetailsPanel key={opened} groupId={family.id} personId={opened} onClose={() => setOpened(null)} onChange={onChange} />}
    </>
  );
}

/** D-299, D-304: the family's moderators (no maximum); the platform admin may end any of them, the last one included. */
function FamilyModeratorsAdmin({ family, onChange, onOpen }: { family: AdminFamily; onChange: (message: string) => void; onOpen: (personId: string) => void }) {
  const [confirm, setConfirm] = useState<{ personId: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = family.moderators ?? [];
  if (!list.length) return null;
  async function remove() {
    if (!confirm) return;
    setBusy(true); setError('');
    try { await aRemoveModerator(family.id, confirm.personId); setConfirm(null); onChange(`انتهى إشراف ${confirm.name}.`); }
    catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }
  return (
    <div className="flow">
      <p className="subtitle">مشرفو العائلة</p>
      <ul className="flow">{list.map(m => (
        <li key={m.personId} className="chips-row">
          <button type="button" className="link-btn" aria-label={`تفاصيل ${m.fullName || m.name}`} onClick={() => onOpen(m.personId)}>{m.fullName || m.name}</button>
          <button type="button" className="btn quiet small danger" disabled={busy} onClick={() => { setConfirm({ personId: m.personId, name: m.fullName || m.name }); setError(''); }}>أنهِ إشرافه</button>
        </li>
      ))}</ul>
      {confirm && (
        <div className="flow">
          <p className="note">{list.length === 1 ? `${confirm.name} هو المشرف الوحيد. إنهاء إشرافه يترك العائلة بلا مشرف، وتصل بلاغاتها إليك.` : `ينتهي إشراف ${confirm.name}، ويُبلَّغ هو وبقية المشرفين.`}</p>
          <div className="chips-row">
            <button type="button" className="btn quiet danger" disabled={busy} onClick={() => void remove()}>أكّد إنهاء الإشراف</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => setConfirm(null)}>تراجع</button>
          </div>
        </div>
      )}
      {error && <p className="alert" role="alert">{error}</p>}
    </div>
  );
}

function FamilyIdentityEditor({ family, onChange }: { family: AdminFamily; onChange: (message: string) => void }) {
  const [mode, setMode] = useState<'edit' | 'delete' | null>(null);
  const [name, setName] = useState('');
  const [tribe, setTribe] = useState('');
  const [editTribe, setEditTribe] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function open(next: 'edit' | 'delete') {
    setName(next === 'edit' ? family.name : ''); setTribe(family.tribe ?? ''); setEditTribe(false);
    setReason(''); setError(''); setMode(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!mode || busy) return;
    setBusy(true); setError('');
    try {
      if (mode === 'edit') {
        await editAdminFamily(family, { name, ...(editTribe ? { tribe: tribe.trim() || null } : {}), reason });
        onChange('حُفظت بيانات العائلة.');
      } else {
        const { removedPeople } = await deleteAdminFamily(family, name, reason);
        onChange(`حُذفت العائلة. أُزيل ${toArabicDigits(removedPeople)} من سجلات الأفراد من الشجرة النشطة.`);
      }
      setMode(null);
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  return mode ? (
    <form className="flow" onSubmit={save}>
      {mode === 'delete' && (
        <p className="note">سيختفي سجل العائلة وتتوقف روابط دعوتها. تُزال سجلات أفرادها من الشجرة، ويظل من ينتمي أيضًا إلى عائلة أخرى في تلك العائلة. يستطيع أصحاب الحسابات الدخول بحساباتهم ولا تبقى مرتبطة بالسجلات المحذوفة.</p>
      )}
      <label className="field">
        <span>{mode === 'edit' ? 'اسم العائلة' : `اكتب «${family.name}» لتأكيد الحذف`}</span>
        <input value={name} onChange={e => setName(e.target.value)} required maxLength={Math.max(40, family.name.length)} disabled={busy} />
      </label>
      {mode === 'edit' && <>
        <label className="choice-item"><input type="checkbox" checked={editTribe} onChange={e => setEditTribe(e.target.checked)} disabled={busy} /><span>تغيير القبيلة</span></label>
        {editTribe && <>
          <label className="field"><span>اسم القبيلة</span><input value={tribe} onChange={e => setTribe(e.target.value)} maxLength={40} disabled={busy} /></label>
          <p className="hint">اترك اسم القبيلة فارغًا لإزالة ارتباط العائلة بها.</p>
        </>}
      </>}
      <label className="field"><span>السبب</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></label>
      <div className="chips-row">
        <button type="submit" className={mode === 'edit' ? 'btn primary' : 'btn quiet danger'}
          disabled={busy || reason.trim().length < 3 || (mode === 'edit' ? name.trim().length < 2 : name !== family.name)}>
          {mode === 'edit' ? 'احفظ بيانات العائلة' : 'أكّد حذف العائلة'}
        </button>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => setMode(null)}>تراجع</button>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
    </form>
  ) : (
    <div className="chips-row">
      <button type="button" className="btn quiet" onClick={() => open('edit')}>عدّل الاسم أو القبيلة</button>
      <button type="button" className="btn quiet danger" onClick={() => open('delete')}>احذف العائلة</button>
    </div>
  );
}

function FamilyAboutEditor({ groupId }: { groupId: string }) {
  const [about, setAbout] = useState<AdminAbout | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function open() {
    setBusy(true); setError(''); setMessage('');
    try { setAbout(await adminAbout(groupId)); }
    catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!about) return;
    setBusy(true); setError(''); setMessage('');
    try {
      setAbout(await editAdminAbout(groupId, about, reason));
      setReason('');
      setMessage('حُفظت نبذة العائلة.');
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  return (
    <div className="flow">
      {about ? (
        <form className="flow" onSubmit={save}>
          <label className="field"><span>نبذة العائلة</span><textarea rows={5} maxLength={10000} value={about.body} onChange={e => setAbout({ ...about, body: e.target.value })} /></label>
          <p className="hint">لنشر هذه النسخة على صفحة الدعوة العامة، راجع إعدادات رابط دعوة العائلة.</p>
          <label className="field"><span>سبب التعديل</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <div className="chips-row">
            <button type="submit" className="btn primary" disabled={busy || reason.trim().length < 3}>احفظ النبذة</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => { setAbout(null); setError(''); setReason(''); }}>أغلق النبذة</button>
          </div>
        </form>
      ) : <button type="button" className="btn quiet" disabled={busy} onClick={() => void open()}>عدّل نبذة العائلة</button>}
      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p className="note" role="status">{message}</p>}
    </div>
  );
}

function FamilyPeopleEditor({ groupId, onChange, onOpen }: { groupId: string; onChange: (message: string) => void; onOpen: (personId: string) => void }) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<AdminFamilyPerson[] | null>(null);
  const [editing, setEditing] = useState<AdminFamilyPerson | null>(null);
  const [confirm, setConfirm] = useState<{ person: AdminFamilyPerson; action: AdminPersonAction | 'assign_moderator' } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const facts = useMemo(() => ({
    load: (id: string) => adminPersonFacts(groupId, id),
    save: (id: string, values: unknown) => editAdminPersonFacts(groupId, id, values),
    errorText: factsErrorText,
    relations: adminRelations(groupId),
  }), [groupId]);

  async function search(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setMessage(''); setConfirm(null); setMatches(null);
    try { setMatches(await adminFamilyPeople(groupId, query)); }
    catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  async function apply(e: FormEvent) {
    e.preventDefault();
    if (!confirm) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (confirm.action === 'assign_moderator') {
        await aSetModerator(groupId, confirm.person.id);
        setConfirm(null);
        onChange('أُضيف إلى مشرفي العائلة.');
        return;
      }
      const { state } = await manageAdminPerson(groupId, confirm.person, confirm.action, reason);
      setMatches(rows => rows?.flatMap(p => p.id !== confirm.person.id ? [p] : state === 'removed' ? [] : [{ ...p, accountId: null }]) ?? null);
      setMessage(state === 'removed' ? 'أُزيل السجل من الشجرة.' : 'أُلغي الحساب وبقي الشخص في الشجرة. يمكنه التسجيل من جديد أو استخدام دعوة شخصية جديدة.');
      setConfirm(null);
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  function choose(person: AdminFamilyPerson, action: AdminPersonAction | 'assign_moderator') {
    setConfirm({ person, action }); setReason(''); setError(''); setMessage('');
  }

  return (
    <details>
      <summary className="btn quiet">ابحث عن فرد في العائلة</summary>
      <div className="flow">
        <form className="flow" onSubmit={search}>
          <label className="field"><span>اسم الشخص أو اسمه واسم أبيه</span><input type="search" value={query} maxLength={120} disabled={busy} onChange={e => setQuery(e.target.value)} /></label>
          <button type="submit" className="btn quiet" disabled={busy || query.trim().length < 2}>ابحث في العائلة</button>
        </form>
        {matches?.length === 0 && <p className="hint">لم يُعثر على سجل مطابق.</p>}
        {matches?.map(person => (
          <div key={person.id} className="flow">
            <p>{person.elsewhere ? printName(person) : <button type="button" className="link-btn" aria-label={`تفاصيل ${printName(person)}`} onClick={() => onOpen(person.id)}>{printName(person)}</button>} <span className="hint">· {person.accountId ? 'له حساب' : 'بلا حساب'}</span> {person.outside && <small className="hint">{
              person.elsewhere ? (person.family ? `من عائلة ${person.family}` : 'من شجرة أخرى') : 'بلا عائلة'}</small>}</p>
            {person.elsewhere ? <p className="hint">{person.family ? `مرتبط بأحد أفراد العائلة، ويُدار من عائلة ${person.family}.` : 'مرتبط بأحد أفراد العائلة، ويُدار من شجرته.'}</p> : <div className="chips-row">
              <button type="button" className="btn quiet" disabled={busy} onClick={() => { setEditing(person); setConfirm(null); }}>عدّل البيانات</button>
              {person.accountId ? (
                <>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => choose(person, 'assign_moderator')}>أضفه مشرفًا</button>
                  <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose(person, 'reset_account')}>ألغِ حساب قُربى</button>
                </>
              ) : (
                <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose(person, 'remove')}>احذف من الشجرة</button>
              )}
            </div>}
          </div>
        ))}
        {confirm && (
          <form className="flow" onSubmit={apply}>
            <p className="note">{confirm.action === 'assign_moderator'
              ? `يُضاف ${printName(confirm.person)} إلى مشرفي العائلة، ويبقى المشرفون الحاليون.`
              : confirm.action === 'reset_account'
              ? `إلغاء حساب ${printName(confirm.person)} ينهي جلساته ووسائل دخوله الحالية. يبقى سجله في الشجرة ويمكنه التسجيل من جديد. تبقى منشوراته السابقة مرتبطة بالحساب القديم.`
              : `حذف ${printName(confirm.person)} يزيل الشخص وروابطه من الشجرة.`}</p>
            {confirm.action !== 'assign_moderator' && <label className="field"><span>السبب</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>}
            <div className="chips-row">
              <button type="submit" className={confirm.action === 'assign_moderator' ? 'btn primary' : 'btn quiet danger'}
                disabled={busy || (confirm.action !== 'assign_moderator' && reason.trim().length < 3)}>
                {confirm.action === 'assign_moderator' ? 'أكّد إضافة المشرف' : confirm.action === 'reset_account' ? 'أكّد إلغاء الحساب' : 'أكّد الحذف من الشجرة'}
              </button>
              <button type="button" className="btn quiet" disabled={busy} onClick={() => { setConfirm(null); setError(''); }}>تراجع</button>
            </div>
          </form>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
        {message && <p className="note" role="status">{message}</p>}
        {editing && <FactsSheet key={editing.id} node={{ ...editing, name: printName(editing) }} admin={facts} onClose={() => setEditing(null)} onSaved={() => setMatches(null)} />}
      </div>
    </details>
  );
}

const STATUS_TEXT: Record<AdminFamilyApp['status'], string> = { draft: 'مسودة لم تُنشر', published: 'منشور', suspended: 'موقوف', retired: 'متقاعد' };
const ENTITLEMENT_TEXT: Record<AdminFamilyApp['entitlement'], string> = { trial: 'تجربة', active: 'مفعّل', grace: 'مهلة', expired: 'منتهٍ' };

/**
 * D-310: the family app from the platform admin's side. Its content is managed in the family's own app console, which
 * the admin may open; here he only suspends or resumes it and sets its entitlement state, each with a reason.
 */
function FamilyAppAdmin({ family, onChange }: { family: AdminFamily; onChange: (message: string) => void }) {
  const [change, setChange] = useState<{ status?: AdminFamilyApp['status']; entitlementState?: AdminFamilyApp['entitlement'] } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!family.appsEnabled) return null;
  const app = family.app ?? null;
  const gid = encodeURIComponent(family.id);
  if (!app) return (
    <div className="flow">
      <p className="subtitle">تطبيق العائلة</p>
      <p className="hint">لم يُنشأ للعائلة تطبيق بعد.</p>
      <a className="btn quiet" href={`/family-app/wizard?groupId=${gid}`}>أنشئ تطبيق العائلة</a>
    </div>
  );
  const resumeTo: AdminFamilyApp['status'] = app.published ? 'published' : 'draft';
  async function apply(e: FormEvent) {
    e.preventDefault();
    if (!app || !change || busy) return;
    setBusy(true); setError('');
    try {
      await aSetAppEntitlement(app.id, { ...change, reason: reason.trim() });
      setChange(null); setReason('');
      onChange(change.status === 'suspended' ? 'أُوقف تطبيق العائلة.' : change.status ? 'أُعيد تشغيل تطبيق العائلة.' : 'تغيّرت حالة اشتراك التطبيق.');
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }
  return (
    <div className="flow">
      <p className="subtitle">تطبيق العائلة</p>
      <p className="hint">{[`العنوان ${app.address}`, STATUS_TEXT[app.status], `الاشتراك: ${ENTITLEMENT_TEXT[app.entitlement]}`,
        app.unpublishedChanges ? 'فيه تعديلات لم تُنشر' : '', app.installed ? 'ثبّته أحد الأعضاء' : ''].filter(Boolean).join(' · ')}</p>
      <div className="chips-row">
        <a className="btn quiet" href={`/family-app/console?groupId=${gid}`}>افتح لوحة التطبيق</a>
        {app.status === 'suspended'
          ? <button type="button" className="btn quiet" disabled={busy} onClick={() => { setChange({ status: resumeTo }); setReason(''); setError(''); }}>أعِد تشغيل التطبيق</button>
          : app.status !== 'retired' && <button type="button" className="btn quiet danger" disabled={busy} onClick={() => { setChange({ status: 'suspended' }); setReason(''); setError(''); }}>أوقف التطبيق</button>}
        <button type="button" className="btn quiet" disabled={busy} onClick={() => { setChange({ entitlementState: app.entitlement }); setReason(''); setError(''); }}>غيّر حالة الاشتراك</button>
      </div>
      {change && (
        <form className="flow" onSubmit={apply}>
          {change.entitlementState !== undefined ? (
            <label className="field"><span>حالة الاشتراك</span>
              <select className="select" value={change.entitlementState} disabled={busy} onChange={e => setChange({ entitlementState: e.target.value as AdminFamilyApp['entitlement'] })}>
                {(Object.keys(ENTITLEMENT_TEXT) as AdminFamilyApp['entitlement'][]).map(k => <option key={k} value={k}>{ENTITLEMENT_TEXT[k]}</option>)}
              </select>
            </label>
          ) : (
            <p className="note">{change.status === 'suspended'
              ? 'يتوقف التطبيق عن العمل لكل أفراد العائلة حتى تعيد تشغيله. لا يُحذف شيء من محتواه.'
              : resumeTo === 'published' ? 'يعود التطبيق إلى العمل بآخر نسخة منشورة.' : 'يعود التطبيق مسودة، لأنه لم يُنشر من قبل.'}</p>
          )}
          <label className="field"><span>السبب</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></label>
          <div className="chips-row">
            <button type="submit" className={change.status === 'suspended' ? 'btn quiet danger' : 'btn primary'}
              disabled={busy || reason.trim().length < 3 || (change.entitlementState !== undefined && change.entitlementState === app.entitlement)}>
              {change.status === 'suspended' ? 'أكّد إيقاف التطبيق' : change.status ? 'أكّد إعادة التشغيل' : 'احفظ حالة الاشتراك'}
            </button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => { setChange(null); setError(''); }}>تراجع</button>
          </div>
        </form>
      )}
      {error && <p className="alert" role="alert">{error}</p>}
    </div>
  );
}

const yearText = (d: { calendar: string; year: number }) => `${toArabicDigits(d.year)}${d.calendar === 'greg' ? 'م' : 'هـ'}`;
const lifeText = (p: AdminPersonDetails) => p.life === 'alive' ? 'على قيد الحياة' : p.life === 'deceased' ? (p.gender === 'f' ? 'متوفاة' : 'متوفى') : 'الحالة غير معروفة';
const ACCOUNT_TEXT: Record<NonNullable<AdminPersonDetails['account']>['status'], string> = { active: 'نشط', suspended: 'موقوف', deleted: 'ملغى' };
const lineageText = (p: AdminPersonDetails) => p.lineage.length < 2 ? p.lineage.join('')
  : `${p.lineage[0]} ${p.gender === 'f' ? 'بنت' : 'بن'} ${p.lineage.slice(1).join(' بن ')}`;
type DetailsAction = 'suspend' | 'restore' | 'assign_moderator' | 'end_moderator' | AdminPersonAction;

/**
 * D-310: one person as the platform admin sees him from the families page. It shows identity and account facts only,
 * never news, messages, privacy settings or money; the server audits each opening.
 */
function PersonDetailsPanel({ groupId, personId, onClose, onChange }: { groupId: string; personId: string; onClose: () => void; onChange: (message: string) => void }) {
  const [p, setP] = useState<AdminPersonDetails | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<DetailsAction | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const facts = useMemo(() => ({
    load: (id: string) => adminPersonFacts(groupId, id),
    save: (id: string, values: unknown) => editAdminPersonFacts(groupId, id, values),
    errorText: factsErrorText,
    relations: adminRelations(groupId),
  }), [groupId]);

  async function load() {
    setBusy(true); setError('');
    try { setP(await adminPersonDetails(groupId, personId)); }
    catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, [groupId, personId]);

  const needsReason = confirm === 'suspend' || confirm === 'reset_account' || confirm === 'remove';
  async function apply(e: FormEvent) {
    e.preventDefault();
    if (!p || !confirm || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      let done = '';
      if (confirm === 'suspend' || confirm === 'restore') {
        await aSuspend(p.id, confirm === 'suspend', reason.trim());
        done = confirm === 'suspend' ? 'أُوقف الحساب.' : 'أُعيد الحساب.';
      } else if (confirm === 'assign_moderator') {
        await aSetModerator(groupId, p.id); done = 'أُضيف إلى مشرفي العائلة.';
      } else if (confirm === 'end_moderator') {
        await aRemoveModerator(groupId, p.id); done = 'انتهى إشرافه على العائلة.';
      } else {
        const { state } = await manageAdminPerson(groupId, { id: p.id, accountId: p.account?.id ?? null }, confirm, reason);
        done = state === 'removed' ? 'أُزيل السجل من الشجرة.' : 'أُلغي الحساب وبقي الشخص في الشجرة.';
      }
      setConfirm(null); setReason(''); setMessage(done);
      onChange(done);
      if (confirm === 'remove') { onClose(); return; }
      setP(await adminPersonDetails(groupId, p.id));
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  const confirmText: Record<DetailsAction, string> = {
    suspend: 'يتوقف دخوله إلى قُربى حتى تعيد حسابه، ويبقى سجله في الشجرة.',
    restore: 'يعود حسابه إلى العمل.',
    assign_moderator: 'يُضاف إلى مشرفي العائلة، ويبقى المشرفون الحاليون.',
    end_moderator: 'ينتهي إشرافه على العائلة، ويُبلَّغ هو وبقية المشرفين.',
    reset_account: 'ينهي إلغاء الحساب جلساته ووسائل دخوله الحالية. يبقى سجله في الشجرة ويمكنه التسجيل من جديد.',
    remove: 'يزيل الحذف الشخص وروابطه من الشجرة.',
  };
  const confirmLabel: Record<DetailsAction, string> = {
    suspend: 'أكّد إيقاف الحساب', restore: 'أكّد إعادة الحساب', assign_moderator: 'أكّد إضافة المشرف',
    end_moderator: 'أكّد إنهاء الإشراف', reset_account: 'أكّد إلغاء الحساب', remove: 'أكّد الحذف من الشجرة',
  };
  const choose = (action: DetailsAction) => { setConfirm(action); setReason(''); setError(''); setMessage(''); };
  const account = p?.account ?? null;

  return (
    <section className="card flow" aria-label="تفاصيل الشخص">
      <div className="chips-row">
        <p className="subtitle">{p ? p.fullName : 'تفاصيل الشخص'}</p>
        <button type="button" className="btn quiet small" onClick={onClose}>أغلق التفاصيل</button>
      </div>
      {p && <>
        <dl className="readout">
          <div><dt className="hint">النسب</dt><dd>{lineageText(p)}{p.familyName ? ` · ${p.familyName}` : ''}</dd></div>
          <div><dt className="hint">الحالة</dt><dd>{[p.gender === 'f' ? 'أنثى' : 'ذكر', lifeText(p), p.birth && `مولد ${yearText(p.birth)}`, p.death && `وفاة ${yearText(p.death)}`].filter(Boolean).join(' · ')}</dd></div>
          {(p.kunya || p.nickname) && <div><dt className="hint">الكنية واللقب</dt><dd>{[p.kunya, p.nickname].filter(Boolean).join(' · ')}</dd></div>}
          {p.city && <div><dt className="hint">المدينة</dt><dd>{p.city}</dd></div>}
          {p.phone && <div><dt className="hint">الجوال</dt><dd dir="ltr">{p.phone}</dd></div>}
          <div><dt className="hint">الحساب</dt><dd>{account
            ? `${ACCOUNT_TEXT[account.status]} · منذ ${new Date(account.since).toLocaleDateString('ar-SA-u-ca-gregory-nu-arab', { year: 'numeric', month: 'long', day: 'numeric' })}`
            : 'بلا حساب'}</dd></div>
          <div><dt className="hint">الإشراف</dt><dd>{[p.moderator ? 'من مشرفي هذه العائلة' : 'ليس مشرفًا لهذه العائلة', p.platformAdmin ? 'مشرف المنصة' : ''].filter(Boolean).join(' · ')}</dd></div>
        </dl>
        <div className="chips-row">
          <button type="button" className="btn quiet" disabled={busy} onClick={() => { setEditing(true); setConfirm(null); }}>عدّل البيانات</button>
          {p.moderator
            ? <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose('end_moderator')}>أنهِ إشرافه</button>
            : account?.status === 'active' && <button type="button" className="btn quiet" disabled={busy} onClick={() => choose('assign_moderator')}>أضفه مشرفًا</button>}
          {account && !p.platformAdmin && account.status !== 'deleted' && (account.status === 'suspended'
            ? <button type="button" className="btn quiet" disabled={busy} onClick={() => choose('restore')}>أعِد الحساب</button>
            : <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose('suspend')}>أوقف الحساب</button>)}
          {account && !p.platformAdmin && <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose('reset_account')}>ألغِ حساب قُربى</button>}
          {!account && <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose('remove')}>احذف من الشجرة</button>}
        </div>
      </>}
      {p && confirm && (
        <form className="flow" onSubmit={apply}>
          <p className="note">{confirmText[confirm]}</p>
          {needsReason && <label className="field"><span>السبب</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></label>}
          <div className="chips-row">
            <button type="submit" className={confirm === 'restore' || confirm === 'assign_moderator' ? 'btn primary' : 'btn quiet danger'}
              disabled={busy || (needsReason && reason.trim().length < 3)}>{confirmLabel[confirm]}</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => { setConfirm(null); setError(''); }}>تراجع</button>
          </div>
        </form>
      )}
      {error && <p className="alert" role="alert">{error}</p>}
      {message && <p className="note" role="status">{message}</p>}
      {p && editing && <FactsSheet node={{ id: p.id, name: p.fullName, gender: p.gender }} admin={facts} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />}
    </section>
  );
}
