import { useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { TribePicker } from '../join/TribePicker';
import { importErrorText } from '../imports/api';
import { FamilyPrivacyFields, platformPrivacyDefaults } from './FamilyPrivacy';
import { uploadFounding, type FamilyPrivacyDefaults, type FoundingPreview } from './api';

export function FoundingImport({ onImported }: { onImported: () => void }) {
  const [family, setFamily] = useState('');
  const [tribe, setTribe] = useState('');
  const [noTribe, setNoTribe] = useState(false);
  const [privacy, setPrivacy] = useState<FamilyPrivacyDefaults>();
  const [file, setFile] = useState<File>();
  const [report, setReport] = useState<FoundingPreview>();
  const [encodingConfirmed, setEncodingConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const canCommit = report?.state === 'trial' && report.reconciliation?.ok === true;

  function resetReport() {
    setReport(undefined);
    setError('');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !file || !family.trim() || (!noTribe && !tribe.trim())) return;
    setBusy(true);
    setError('');
    try {
      const next = await uploadFounding(canCommit ? 'commit' : 'preview', file, {
        family, tribe: noTribe ? '' : tribe, noTribe, encodingConfirmed, privacy,
        ...(canCommit ? { sha256: report.file.sha256 } : {}),
      });
      setReport(next);
      if (next.state === 'committed') onImported();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      const messages: Record<string, string> = {
        family_exists: 'هذه العائلة موجودة بالاسم والقبيلة نفسيهما.',
        step_up_required: 'انتهت مدة تأكيد دخول المشرف. افتح لوحة المشرف مجددًا ثم أعد المحاولة.',
        too_many: 'بلغت حد محاولات الاستيراد لهذه الساعة. حاول لاحقًا.',
      };
      setError(messages[code] ?? importErrorText(code, e instanceof ApiError ? e.detail : undefined));
    } finally {
      setBusy(false);
    }
  }

  if (report?.invitation) {
    const { link, expiresInDays } = report.invitation;
    return <div className="card flow">
      <h2 className="subtitle">تم استيراد عائلة {family}</h2>
      <p className="hint">رابط دعوة العائلة صالح لمدة {toArabicDigits(expiresInDays)} يومًا.</p>
      <label className="field"><span>رابط دعوة العائلة</span><input dir="ltr" value={link} readOnly /></label>
      <button type="button" className="btn primary" onClick={() => void navigator.clipboard.writeText(link)
        .then(() => setCopied(true), () => setError('تعذّر النسخ. يمكنك تحديد الرابط ونسخه من الحقل.'))}>انسخ الرابط</button>
      {copied && <p role="status">نُسخ الرابط.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button type="button" className="btn quiet" onClick={() => {
        resetReport();
        setFamily(''); setTribe(''); setPrivacy(undefined); setNoTribe(false); setFile(undefined); setEncodingConfirmed(false); setCopied(false);
      }}>استورد عائلة أخرى</button>
    </div>;
  }

  return <form className="card flow" onSubmit={submit} aria-busy={busy}>
    <h2 className="subtitle">استورد عائلة جديدة</h2>
    <p className="hint">احصل على موافقة صاحب الشجرة خارج قُربى قبل رفع ملفه.</p>
    <label className="field"><span>اسم العائلة</span>
      <input required value={family} maxLength={40} disabled={busy} onChange={e => { setFamily(e.target.value); resetReport(); }} />
    </label>
    <label className="choice-item"><input type="checkbox" checked={noTribe} disabled={busy} onChange={e => {
      setNoTribe(e.target.checked); resetReport();
    }} />لم تُحدَّد قبيلة العائلة</label>
    {!noTribe && <TribePicker value={tribe} disabled={busy} onChange={name => { setTribe(name); resetReport(); }} />}
    <label className="choice-item"><input type="checkbox" disabled={busy} checked={!!privacy} onChange={e => {
      setPrivacy(e.target.checked ? platformPrivacyDefaults() : undefined); resetReport();
    }} />خصّص افتراضيات الخصوصية للعائلة</label>
    {privacy && <FamilyPrivacyFields value={privacy} disabled={busy} onChange={value => { setPrivacy(value); resetReport(); }} />}
    <label className="field"><span>ملف العائلة (Excel أو GEDCOM)</span>
      <input type="file" accept=".xlsx,.ged,.csv" disabled={busy} onChange={e => {
        setFile(e.target.files?.[0]); setEncodingConfirmed(false); resetReport();
      }} />
    </label>
    <a className="btn quiet small" href="/api/imports/template.xlsx" download>نزّل قالب Excel</a>
    {report && <>
      <p>الأفراد {toArabicDigits(report.counts.individuals)} · صلات الوالدين {toArabicDigits(report.counts.parentLinks)} · الزيجات {toArabicDigits(report.counts.spouseLinks)}</p>
      {report.reconciliation && <p>الأفراد القابلون للاستيراد {toArabicDigits(report.reconciliation.written.persons)} · الأشجار {toArabicDigits(report.reconciliation.trees)} · المتجاوزون {toArabicDigits(report.reconciliation.expected.skipped)}</p>}
      {report.issues.length > 0 && <ul>{report.issues.map(issue => <li key={issue.code}>{issue.text} ({toArabicDigits(issue.count)})</li>)}</ul>}
      {report.refused === 'encoding_unconfirmed' && <>
        <p>{report.file.sample.join(' · ')}</p>
        <label className="choice-item"><input type="checkbox" checked={encodingConfirmed} disabled={busy}
          onChange={e => setEncodingConfirmed(e.target.checked)} />العينة العربية مقروءة</label>
      </>}
      {report.refused && report.refused !== 'encoding_unconfirmed' && <p className="alert" role="alert">
        {report.refused === 'file_changed' ? 'تغيّر الملف منذ المعاينة. عاينه من جديد.'
          : report.refused === 'empty_import' ? 'لا يتضمن الملف أفرادًا قابلين للاستيراد.'
          : importErrorText(report.refused)}
      </p>}
    </>}
    {error && <p className="alert" role="alert">{error}</p>}
    <button type="submit" className="btn primary" disabled={busy || !file || !family.trim() || (!noTribe && !tribe.trim()) || (report?.refused === 'encoding_unconfirmed' && !encodingConfirmed)}>
      {busy ? 'جارٍ فحص الملف…' : canCommit ? 'اعتمد الاستيراد وأنشئ رابط الدعوة' : 'عاين الاستيراد'}
    </button>
  </form>;
}
