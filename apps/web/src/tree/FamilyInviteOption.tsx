import { useEffect, useState } from 'react';
import { validFamilySlug } from '@qurba/arabic';
import { ApiError } from '../auth/api';
import { checkFamilyInvite, familyInvite, joinErrorText, revokeFamilyInvite, saveFamilyInvite, type FamilyInviteSettings } from '../join/api';
import { Icon } from '../frame/Icon';
import { waLink } from './api';
import { QrCode } from '../frame/QrCode';

const hostOf = (link: string) => { try { return new URL(link).host; } catch { return link; } };

/** `autoOpen`: show the link at once (after an import) instead of a button first. */
export function FamilyInviteOption({ groupId, autoOpen = false }: { groupId?: string; autoOpen?: boolean }) {
  const [settings, setSettings] = useState<FamilyInviteSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [slug, setSlug] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);
  const [aboutRevision, setAboutRevision] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // D-291: revoking asks first; afterwards the new link is shown with what changed.
  const [askRevoke, setAskRevoke] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const candidate = slug.trim();
  const invite = settings?.invite;

  function edit(current: FamilyInviteSettings) {
    const proposed = current.invite?.slug ?? current.suggestedSlug;
    setSlug(proposed);
    setAvailable(null);
    // #154 §4: the proposed name is checked at once, so creating the link is one tap (checked again on saving).
    if (!current.invite && validFamilySlug(proposed)) void checkFamilyInvite(proposed, groupId).then(r => setAvailable(r.available), () => undefined);
    setAboutRevision(undefined);
    setError(null);
    setEditing(true);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (e) { setError(joinErrorText(e instanceof ApiError ? e.code : 'unknown')); }
    finally { setBusy(false); }
  }

  async function open() {
    const current = await familyInvite(groupId);
    setSettings(current);
    if (!current.invite) edit(current);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoOpen) void run(open); }, [autoOpen]);


  async function save() {
    const saved = await saveFamilyInvite(candidate, aboutRevision, groupId);
    setSettings(current => current && ({
      ...current, invite: saved,
      publishedAbout: aboutRevision === undefined ? current.publishedAbout : aboutRevision !== null,
      aboutUpToDate: aboutRevision === undefined ? current.aboutUpToDate : aboutRevision !== null && aboutRevision === current.about?.id,
    }));
    setCopied(false);
    setEditing(false);
  }

  async function copy(link: string) {
    setError(null);
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { setError('تعذّر النسخ. يمكنك نسخ الرابط من نص دعوة العائلة.'); }
  }

  return <div className="card flow">
    {!groupId && <p className="hint">تستطيع أيضًا دعوة أفراد العائلة كلهم برابط واحد.</p>}
    {settings && editing ? <>
      <label className="field"><span>اسم رابط العائلة</span><input dir="ltr" value={slug} maxLength={32} autoComplete="off" spellCheck={false} onChange={e => { setSlug(e.target.value); setAvailable(null); setError(null); }} disabled={busy} /></label>
      <p className="hint">اختر ٣ إلى ٣٢ حرفًا إنجليزيًا أو رقمًا. يمكنك استخدام شرطة بين الكلمات.</p>
      {/* D-292 (owner, 2026-12-13): a family with a published app is invited by its app address; no /f/ shown. */}
      {!(invite?.link && !invite.link.includes('/f/')) && <p dir="ltr" className="hint">{window.location.host}/f/{candidate}</p>}
      <button type="button" className="btn quiet" disabled={busy || !validFamilySlug(candidate)} onClick={() => void run(async () => setAvailable((await checkFamilyInvite(candidate, groupId)).available))}>تحقق من توفر الاسم</button>
      {available !== null && <p className={available ? 'note' : 'alert'} role="status">{available ? 'اسم الرابط متاح.' : 'اسم الرابط مستخدم. اختر اسمًا آخر.'}</p>}
      {settings.about && <>
        <p className="post-body">{settings.about.body}</p>
        <label className="choice-item">
          <input type="checkbox" disabled={busy} checked={aboutRevision === undefined ? settings.aboutUpToDate : aboutRevision === settings.about.id}
            onChange={e => setAboutRevision(e.target.checked ? settings.about!.id : null)} />
          اعرض هذه النبذة في صفحة الدعوة العامة
        </label>
        <p className="hint">يمكن لأي شخص يفتح الرابط قراءة النص الذي تختار عرضه.</p>
      </>}
      {settings.publishedAbout && !settings.aboutUpToDate && aboutRevision === undefined && <>
        <p className="hint">تظهر للزوار النبذة التي اعتمدتها سابقًا.</p>
        <button type="button" className="btn quiet" disabled={busy} onClick={() => setAboutRevision(null)}>أخفِ النبذة المنشورة</button>
      </>}
      <button type="button" className="btn primary" disabled={busy || !validFamilySlug(candidate) || (candidate !== invite?.slug && available !== true)} onClick={() => void run(save)}>{invite ? 'احفظ رابط العائلة' : 'أنشئ رابط دعوة العائلة'}</button>
      <button type="button" className="btn quiet" disabled={busy} onClick={() => {
        if (!invite) setSettings(null);
        setEditing(false);
        setError(null);
      }}>إلغاء</button>
    </> : invite ? <>
      <p className="hint">ادعُ أفراد عائلتك برابط واحد ليجد كل شخص مكانه في الشجرة. الرابط دائم.</p>
      <label className="field"><span>نص دعوة العائلة</span><textarea className="textarea" value={invite.text} readOnly rows={4} /></label>
      {/* #260 REC-06 (prototype «invite-kit»): how the link appears in WhatsApp: the same preview the
          server gives link crawlers (D-290: the family's name or its app's), never a person's name or data. */}
      <h3 className="subtitle">كيف يظهر الرابط في واتساب</h3>
      <div className="fa-wa-card" aria-label="معاينة الرابط في واتساب">
        <img src={invite.preview?.image ?? "/icons/qurba-192.png"} alt="" width={48} height={48} />
        <div><b>{invite.preview?.title ?? 'قُربى: صِل رحمك'}</b><span>{invite.preview?.description ?? 'شجرة عائلتك وأخبار أقاربك في مكان واحد، بخصوصية تختارها أنت.'}</span><small dir="ltr">{hostOf(invite.link)}</small></div>
      </div>
      <p className="hint">معاينة الرابط لا تعرض أي اسم أو بيانات شخصية.</p>
      <a className="btn primary" href={waLink(invite.text)} target="_blank" rel="noopener">شارك دعوة العائلة عبر واتساب</a>
      <button type="button" className="btn quiet" onClick={() => void copy(invite.link)}>انسخ رابط دعوة العائلة</button>
      <QrCode value={invite.link} label="رمز يفتح رابط دعوة العائلة" />
      <p className="hint">اعرض الرمز في لقاء العائلة ليفتح كل قريب الرابط من جواله.</p>
      {settings?.canEdit && <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(async () => { const result = await familyInvite(groupId); setSettings(result); if (result.canEdit) edit(result); })}>عدّل رابط الدعوة والنبذة</button>}
      {copied && <p role="status">نُسخ رابط دعوة العائلة.</p>}
      {revoked && <p className="note" role="status">رابط جديد. لم يعد الرابط السابق صالحًا.</p>}
      {settings?.canRevoke && <>
        <p className="hint">إن انتشر الرابط خارج العائلة، أبطله وأنشئ غيره. من انضم من قبل لا يتأثر، والتحقق من كل منضم يبقى كما هو.</p>
        <button type="button" className="btn quiet small" disabled={busy} onClick={() => setAskRevoke(true)}>أبطل الرابط الحالي وأنشئ غيره</button>
      </>}
      {askRevoke && (
        <div className="card flow" role="alertdialog" aria-label="إبطال رابط دعوة العائلة؟">
          <p className="lead">إبطال رابط دعوة العائلة؟</p>
          <p className="hint">يتوقف الرابط الحالي وكل أسمائه السابقة فورًا، ولا يُستعمل اسمه لعائلة أخرى. من أرسلتَ لهم الرابط القديم يحتاجون الرابط الجديد. أفراد العائلة المنضمون لا يتأثرون.</p>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void run(async () => {
            const fresh = await revokeFamilyInvite(groupId);
            setSettings(current => current ? { ...current, invite: fresh } : current);
            setAskRevoke(false); setRevoked(true); setCopied(false);
          })}>أبطله وأنشئ رابطًا جديدًا</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={() => setAskRevoke(false)}>رجوع</button>
        </div>
      )}
    </> : <button type="button" className="btn quiet" disabled={busy} onClick={() => void run(open)}>{busy ? 'نجهّز الرابط…' : groupId ? 'رابط دعوة العائلة' : 'ادعُ العائلة برابط واحد'}</button>}
    {error && <p className="alert" role="alert">{error}</p>}
  </div>;
}

export function FamilyInviteSheet({ onClose }: { onClose: () => void }) {
  return <div className="sheet" role="dialog" aria-modal="true" aria-label="رابط دعوة العائلة" onKeyDown={e => e.key === 'Escape' && onClose()}>
    <div className="sheet-head"><h2 className="subtitle sheet-title">رابط دعوة العائلة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
    <div className="res"><FamilyInviteOption /></div>
  </div>;
}
