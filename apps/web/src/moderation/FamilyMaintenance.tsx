import { useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../auth/api';
import { FactsSheet } from '../tree/TreeActions';
import { relativesErrorText } from '../tree/api';
import {
  adminAbout, adminErrorText, adminFamilyPeople, adminPersonFacts, editAdminAbout,
  editAdminPersonFacts, manageAdminPerson, type AdminAbout, type AdminFamilyPerson, type AdminPersonAction,
} from './api';

const errorCode = (error: unknown) => error instanceof ApiError ? error.code : 'unknown';
const printName = (person: AdminFamilyPerson) => [person.name, person.father].filter(Boolean).join(' ');
const factsErrorText = (code: string) => ['not_found', 'not_admin', 'step_up_required', 'phone_invalid', 'reason_invalid'].includes(code)
  ? adminErrorText(code) : relativesErrorText(code);

export function FamilyMaintenance({ groupId }: { groupId: string }) {
  return (
    <>
      <FamilyAboutEditor groupId={groupId} />
      <FamilyPeopleEditor groupId={groupId} />
    </>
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

function FamilyPeopleEditor({ groupId }: { groupId: string }) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<AdminFamilyPerson[] | null>(null);
  const [editing, setEditing] = useState<AdminFamilyPerson | null>(null);
  const [confirm, setConfirm] = useState<{ person: AdminFamilyPerson; action: AdminPersonAction } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const facts = useMemo(() => ({
    load: (id: string) => adminPersonFacts(groupId, id),
    save: (id: string, values: unknown) => editAdminPersonFacts(groupId, id, values),
    errorText: factsErrorText,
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
      const { state } = await manageAdminPerson(groupId, confirm.person, confirm.action, reason);
      setMatches(rows => rows?.flatMap(p => p.id !== confirm.person.id ? [p] : state === 'removed' ? [] : [{ ...p, accountId: null }]) ?? null);
      setMessage(state === 'removed' ? 'أُزيل السجل من الشجرة.' : 'أُلغي الحساب وبقي الشخص في الشجرة. يمكنه التسجيل من جديد أو استخدام دعوة شخصية جديدة.');
      setConfirm(null);
    } catch (err) { setError(adminErrorText(errorCode(err))); }
    finally { setBusy(false); }
  }

  function choose(person: AdminFamilyPerson, action: AdminPersonAction) {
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
            <p>{printName(person)} <span className="hint">· {person.accountId ? 'له حساب' : 'بلا حساب'}</span></p>
            <div className="chips-row">
              <button type="button" className="btn quiet" disabled={busy} onClick={() => { setEditing(person); setConfirm(null); }}>عدّل البيانات</button>
              {person.accountId ? (
                <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose(person, 'reset_account')}>ألغِ حساب قُربى</button>
              ) : (
                <button type="button" className="btn quiet danger" disabled={busy} onClick={() => choose(person, 'remove')}>احذف من الشجرة</button>
              )}
            </div>
          </div>
        ))}
        {confirm && (
          <form className="flow" onSubmit={apply}>
            <p className="note">{confirm.action === 'reset_account'
              ? `إلغاء حساب ${printName(confirm.person)} ينهي جلساته ووسائل دخوله الحالية. يبقى سجله في الشجرة ويمكنه التسجيل من جديد. تبقى منشوراته السابقة مرتبطة بالحساب القديم.`
              : `حذف ${printName(confirm.person)} يزيل الشخص وروابطه من الشجرة.`}</p>
            <label className="field"><span>السبب</span><input required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <div className="chips-row">
              <button type="submit" className="btn quiet danger" disabled={busy || reason.trim().length < 3}>{confirm.action === 'reset_account' ? 'أكّد إلغاء الحساب' : 'أكّد الحذف من الشجرة'}</button>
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
