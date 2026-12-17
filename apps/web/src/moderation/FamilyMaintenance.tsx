import { useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../auth/api';
import { FactsSheet } from '../tree/TreeActions';
import { relativesErrorText } from '../tree/api';
import {
  adminAbout, adminErrorText, adminFamilyPeople, adminPersonFacts, editAdminAbout,
  aRemoveModerator, aSetModerator, deleteAdminFamily, editAdminFamily, editAdminPersonFacts, manageAdminPerson,
  type AdminAbout, type AdminFamily, type AdminFamilyPerson, type AdminPersonAction,
} from './api';
import { toArabicDigits } from '@qurba/calendar';

const errorCode = (error: unknown) => error instanceof ApiError ? error.code : 'unknown';
const printName = (person: AdminFamilyPerson) => [person.name, person.father].filter(Boolean).join(' ');
const factsErrorText = (code: string) => ['not_found', 'not_admin', 'step_up_required', 'phone_invalid', 'reason_invalid'].includes(code)
  ? adminErrorText(code) : relativesErrorText(code);

export function FamilyMaintenance({ family, onChange }: { family: AdminFamily; onChange: (message: string) => void }) {
  return (
    <>
      <FamilyIdentityEditor family={family} onChange={onChange} />
      <FamilyAboutEditor groupId={family.id} />
      <FamilyModeratorsAdmin family={family} onChange={onChange} />
      <FamilyPeopleEditor groupId={family.id} onChange={onChange} />
    </>
  );
}

/** D-299, D-304: the family's moderators (no maximum); the platform admin may end any of them, the last one included. */
function FamilyModeratorsAdmin({ family, onChange }: { family: AdminFamily; onChange: (message: string) => void }) {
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
          <span>{m.name}</span>
          <button type="button" className="btn quiet small danger" disabled={busy} onClick={() => { setConfirm(m); setError(''); }}>أنهِ إشرافه</button>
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

function FamilyPeopleEditor({ groupId, onChange }: { groupId: string; onChange: (message: string) => void }) {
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
            <p>{printName(person)} <span className="hint">· {person.accountId ? 'له حساب' : 'بلا حساب'}</span> {person.outside && <small className="hint">{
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
