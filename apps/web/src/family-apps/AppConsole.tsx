import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { Icon } from '../frame/Icon';
import {
  createAnnouncement,
  getAnnouncements,
  getAppAnalytics,
  getDraft,
  getRevisions,
  publishApp,
  rollbackRevision,
  saveDraft,
  type FamilyAnnouncementDto,
  type FamilyAppAnalyticsDto,
  type FamilyAppDraft,
  type FamilyAppRevision,
} from './api';
import { AppBrandIcon, CORE_MODULE_LABELS, OPTIONAL_MODULE_LIST } from './branding';

const CONSOLE_TABS = [
  { id: 'overview', label: 'نظرة عامة' },
  { id: 'announcements', label: 'الإعلانات' },
  { id: 'identity', label: 'الهوية' },
  { id: 'modules', label: 'الأقسام والإشعارات' },
  { id: 'settings', label: 'الإعدادات' },
] as const;

type ConsoleTabId = (typeof CONSOLE_TABS)[number]['id'];

const ENTITLEMENT_LABEL = {
  trial: 'فترة تجريبية مفعّلة',
  active: 'التطبيق مفعّل',
  grace: 'فترة سماح انتقالية',
  expired: 'انتهت الصلاحية — قُربى العام متاح للأعضاء',
  suspended: 'موقوف — قُربى العام متاح للأعضاء',
  retired: 'متوقف — قُربى العام متاح للأعضاء',
} as const;

function effectiveStatusLabel(draft: FamilyAppDraft): string {
  if (draft.status === 'suspended') return ENTITLEMENT_LABEL.suspended;
  if (draft.status === 'retired') return ENTITLEMENT_LABEL.retired;
  return (ENTITLEMENT_LABEL as Record<string, string>)[draft.entitlementState] ?? draft.entitlementState;
}

function formatMetricCell(metric?: { suppressed?: boolean; value?: number | null }): string {
  if (!metric || metric.suppressed || metric.value === null || metric.value === undefined || (metric.value >= 1 && metric.value < 5)) {
    return 'أقل من ٥';
  }
  return toArabicDigits(metric.value);
}

function resolveGroupId(groupId?: string, search = typeof location !== 'undefined' ? location.search : ''): string | null {
  return groupId ?? new URLSearchParams(search).get('groupId');
}

export function AppConsole({ groupId, search }: { groupId?: string; search?: string }) {
  const gid = resolveGroupId(groupId, search);
  const [tab, setTab] = useState<ConsoleTabId>('overview');
  const [draft, setDraft] = useState<FamilyAppDraft | null>(null);
  const [revisions, setRevisions] = useState<FamilyAppRevision[]>([]);
  const [announcements, setAnnouncements] = useState<FamilyAnnouncementDto[]>([]);
  const [analytics, setAnalytics] = useState<FamilyAppAnalyticsDto | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  const [annText, setAnnText] = useState('');
  const [annStep, setAnnStep] = useState<'write' | 'preview' | 'done'>('write');
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<FamilyAppRevision | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (!gid) return;
    const [d, revs, anns, stats] = await Promise.all([
      getDraft(gid),
      getRevisions(gid),
      getAnnouncements(gid).catch(() => []),
      getAppAnalytics(gid).then(s => { setAnalyticsError(false); return s; }).catch(() => { setAnalyticsError(true); return null; }),
    ]);
    setDraft(d);
    setRevisions(revs);
    setAnnouncements(anns);
    setAnalytics(stats);
  }

  useEffect(() => {
    if (!gid) {
      setLoading(false);
      setError('لم يُحدد معرّف العائلة.');
      return;
    }
    setLoading(true);
    refresh()
      .then(() => { setAuthRequired(false); setError(null); })
      .catch(e => {
        if (e instanceof ApiError && e.status === 401) {
          setAuthRequired(true);
          setError('سجّل الدخول أولًا للمتابعة.');
        } else {
          setError(e instanceof ApiError && e.status === 403 ? 'هذه اللوحة مخصصة لمشرف العائلة.' : 'تعذّر تحميل لوحة التطبيق.');
        }
      })
      .finally(() => setLoading(false));
  }, [gid]);

  if (!gid || loading) {
    return <section className="card flow"><p className="hint" aria-busy={loading}>{loading ? 'لحظة…' : error}</p></section>;
  }
  if (authRequired) {
    return (
      <section className="card flow">
        <p className="alert" role="alert">{error}</p>
        <a className="btn primary" href="/sign-in">تسجيل الدخول</a>
      </section>
    );
  }

  if (!draft && error) {
    return <section className="card flow"><p className="alert" role="alert">{error}</p></section>;
  }
  if (!draft) {
    return (
      <section className="card flow">
        <h1 className="title">تطبيق العائلة المستقل</h1>
        <p className="hint">لم يُنشأ تطبيق لعائلتكم بعد. ابدأ بمعاينة الإعدادات الافتراضية ونشرها.</p>
        <a className="btn primary" href={`/family-app/wizard?groupId=${encodeURIComponent(gid)}`}>أنشئ تطبيق العائلة</a>
      </section>
    );
  }

  async function updateSettings(patch: { hiddenModules?: string[]; mandatoryPush?: boolean }) {
    if (!gid || !draft) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (draft.status === 'published' && !draft.hasUnpublishedDraft) {
        await saveDraft(gid, patch);
        await publishApp(gid);
        await refresh();
        setNotice('حُفظ التعديل ونُشر بنجاح.');
      } else {
        await saveDraft(gid, patch);
        await refresh();
        setNotice(
          draft.hasUnpublishedDraft
            ? 'حُفظ التعديل في المسودة (توجد مسودة هوية لم تُنشر بعد — راجعها في معالج الهوية).'
            : 'حُفظ التعديل في المسودة.',
        );
      }
    } catch {
      await refresh().catch(() => undefined);
      setError('تعذّر حفظ التعديل.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmRollback() {
    if (!gid || !rollbackTarget) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await rollbackRevision(gid, rollbackTarget.version);
      await refresh();
      setRollbackTarget(null);
      setNotice(`تم الرجوع إلى النسخة ${toArabicDigits(rollbackTarget.version)} مع ثبات عنوان التطبيق.`);
    } catch {
      await refresh().catch(() => undefined);
      setError('تعذّر الرجوع إلى هذه النسخة.');
    } finally {
      setBusy(false);
    }
  }

  async function sendAnnouncement() {
    if (!gid || !annText.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const sent = await createAnnouncement(gid, annText.trim());
      setAnnouncements(prev => [sent, ...prev]);
      setAnnStep('done');
      setNotice('أُرسل الإعلان بنجاح.');
    } catch {
      setError('تعذّر إرسال الإعلان الآن.');
    } finally {
      setBusy(false);
    }
  }

  const head = draft.branding;
  const activeRevId = draft.publishedRevisionId;
  const locked = draft.status === 'suspended' || draft.status === 'retired' || draft.entitlementState === 'expired';
  const primaryStatusLabel = effectiveStatusLabel(draft);

  return (
    <section className="flow fa-console" aria-labelledby="fa-con-h">
      <div className="card flow">
        <div className="fa-logo-preview">
          <AppBrandIcon
            shortName={head.shortName}
            theme={head.theme}
            primary={head.themeColor}
            secondary={head.secondaryColor}
            logoMode={head.logoMode}
            symbol={head.symbol}
            logoDataUrl={head.logoDataUrl}
            size={48}
          />
          <div>
            <h1 className="title" id="fa-con-h">{head.name}</h1>
            <small className="hint" dir="ltr">{draft.subdomainLabel}.qorbaa.com</small>
          </div>
        </div>
        {notice && <p className="note" role="status">{notice}</p>}
        {error && <p className="alert" role="alert">{error}</p>}
      </div>

      <div className="tabs" role="tablist" aria-label="أقسام لوحة التطبيق">
        {CONSOLE_TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`fa-con-panel-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id={`fa-con-panel-${tab}`} role="tabpanel" className="flow">
        {tab === 'overview' && (
          <>
            <div className="card flow">
              <h2 className="subtitle">ملخص التطبيق</h2>
              <p className="note">{primaryStatusLabel}</p>
              <p className="hint">
                حالة النشر:{' '}
                {draft.status === 'published'
                  ? 'منشور'
                  : draft.status === 'suspended'
                    ? 'موقوف مؤقتًا'
                    : draft.status === 'retired'
                      ? 'متوقف'
                      : 'مسودة'}
              </p>
              {(locked || draft.entitlementState === 'grace') && (
                <p className="note" role="status">
                  يمكن لأفراد العائلة متابعة الوصول الكامل إلى بياناتهم وشجرتهم عبر قُربى العام دون انقطاع أو فقدان أي عضوية.
                </p>
              )}
              <div className="row-actions">
                <a className="btn primary" href={`/family-app/wizard?groupId=${encodeURIComponent(gid)}`}>تخصيص الهوية والمعاينة</a>
                <a className="btn quiet" href={`/family-settings?family=${encodeURIComponent(gid)}`}>إعدادات العائلة</a>
              </div>
            </div>
            {/* #260 REC-06 (prototype console overview): the next job after publishing is gathering the family. */}
            <div className="card flow">
              <h2 className="subtitle">ساهم في جمع المزيد من أفراد العائلة</h2>
              <a className="btn primary" href="/family-setup">ادعُ المزيد من الأقارب</a>
              <a className="btn quiet" href="/invite">دعوات شخصية لأقارب محددين</a>
            </div>
            {(analytics?.inviteOpens || analyticsError) && (
              <div className="card flow">
                <h2 className="subtitle">إحصاءات آخر ٣٠ يومًا</h2>
                {analyticsError || !analytics?.inviteOpens ? (
                  <p className="hint">تعذّر تحميل الإحصاءات حاليًا.</p>
                ) : (
                  <>
                    <p className="hint">أعداد إجمالية تحفظ الخصوصية؛ تُخفى الأرقام الفردية دون خمسة.</p>
                    {/* #260 REC-06 (prototype console overview): the same privacy-safe aggregates as tiles. */}
                    <div className="fa-tiles">
                      <div className="fa-tile"><b>{formatMetricCell(analytics.inviteOpens)}</b><span>فتح الدعوات</span></div>
                      <div className="fa-tile"><b>{formatMetricCell(analytics.installs)}</b><span>التثبيتات</span></div>
                      <div className="fa-tile"><b>{formatMetricCell(analytics.onboardingComplete)}</b><span>إكمال الانضمام</span></div>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}

        {tab === 'announcements' && (
          <div className="card flow">
            <h2 className="subtitle">إعلانات العائلة</h2>
            {draft.status !== 'published' || draft.entitlementState === 'expired' ? (
              <p className="hint">إرسال الإعلانات متاح بعد نشر التطبيق وفي حالة التفعيل.</p>
            ) : (
              <>
                {annStep === 'write' && (
                  <>
                    <label className="field">
                      <span>نص الإعلان</span>
                      <textarea
                        rows={3}
                        maxLength={280}
                        value={annText}
                        onChange={e => setAnnText(e.target.value)}
                        placeholder="مثال: لقاء العائلة يوم الجمعة بعد العصر"
                      />
                    </label>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!annText.trim() || busy}
                      onClick={() => setAnnStep('preview')}
                    >
                      عاين الإعلان
                    </button>
                  </>
                )}
                {annStep === 'preview' && (
                  <>
                    <div className="note flow">
                      <b>قُربى</b>
                      <span>لديك إشعار جديد</span>
                      <small className="hint">صادر عن {head.notifName || head.shortName}</small>
                    </div>
                    <div className="card flow">
                      <b>نص الإعلان داخل التطبيق</b>
                      <p>{annText}</p>
                    </div>
                    <p className="hint">
                      يُرسل الإشعار وفق سياسة التوقيت المركزية في قُربى، بنص عام على شاشة القفل دون أسماء أو تفاصيل.
                    </p>
                    <div className="row-actions">
                      <button type="button" className="btn primary" disabled={busy} onClick={() => void sendAnnouncement()}>
                        {busy ? 'جارٍ الإرسال…' : 'تأكيد الإرسال'}
                      </button>
                      <button type="button" className="btn quiet" disabled={busy} onClick={() => setAnnStep('write')}>
                        تعديل النص
                      </button>
                    </div>
                  </>
                )}
                {annStep === 'done' && (
                  <>
                    <p className="note" role="status">تم إرسال الإعلان إلى أفراد العائلة الموثقين.</p>
                    <button
                      type="button"
                      className="btn quiet"
                      onClick={() => { setAnnText(''); setAnnStep('write'); }}
                    >
                      إعلان جديد
                    </button>
                  </>
                )}
              </>
            )}
            {announcements.length > 0 && (
              <ul className="edits" aria-label="الإعلانات السابقة">
                {announcements.map(a => (
                  <li key={a.id} className="edit">
                    <p>{a.body}</p>
                    <small className="hint">وصل إلى {toArabicDigits(a.recipientCount)} عضو</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'identity' && (
          <div className="card flow">
            <h2 className="subtitle">هوية التطبيق</h2>
            <p className="hint">العنوان: <span dir="ltr">{draft.subdomainLabel}.qorbaa.com</span></p>
            <p className="hint">{draft.coBranded ? 'هوية مشتركة مع قُربى' : 'هوية العائلة المستقلة'}</p>
            <a className="btn primary" href={`/family-app/wizard?groupId=${encodeURIComponent(gid)}`}>عدّل الهوية</a>
          </div>
        )}

        {tab === 'modules' && (
          <div className="card flow">
            <h2 className="subtitle">الأقسام الاختيارية والإشعارات</h2>
            <fieldset className="choice" disabled={busy || locked}>
              <legend>الأقسام الظاهرة في قائمة التطبيق</legend>
              {OPTIONAL_MODULE_LIST.map(m => {
                const visible = !draft.hiddenModules.includes(m.key);
                return (
                  <label key={m.key} className="choice-item">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={e => {
                        const next = e.target.checked
                          ? draft.hiddenModules.filter(k => k !== m.key)
                          : [...draft.hiddenModules, m.key];
                        void updateSettings({ hiddenModules: next });
                      }}
                    />
                    <span>{m.label}</span>
                  </label>
                );
              })}
            </fieldset>
            <p className="hint">
              إخفاء القسم من القائمة فقط ولا يغيّر الصلاحيات ولا يحذف بيانات. وتبقى دائمًا: {CORE_MODULE_LABELS.join('، ')}.
            </p>

            <fieldset className="choice" disabled={busy || locked}>
              <legend>سياسة الإشعارات عند الانضمام</legend>
              <label className="choice-item">
                <input
                  type="radio"
                  name="fa-con-push-pol"
                  checked={draft.mandatoryPush}
                  onChange={() => void updateSettings({ mandatoryPush: true })}
                />
                <span>مطلوبة (الافتراضي)</span>
              </label>
              <label className="choice-item">
                <input
                  type="radio"
                  name="fa-con-push-pol"
                  checked={!draft.mandatoryPush}
                  onChange={() => void updateSettings({ mandatoryPush: false })}
                />
                <span>اختيارية</span>
              </label>
            </fieldset>
          </div>
        )}

        {tab === 'settings' && (
          <div className="flow">
            <div className="card flow">
              <h2 className="subtitle">عنوان التطبيق</h2>
              <p dir="ltr">{draft.subdomainLabel}.qorbaa.com</p>
              <p className="hint">
                {draft.addressLocked ? 'العنوان ثابت نهائيًا بعد التثبيت أو الظهور.' : 'يمكن تعديل العنوان من معالج الهوية قبل أول تثبيت.'}
              </p>
            </div>

            <div className="card flow">
              <h2 className="subtitle">النسخ والتراجع</h2>
              <p className="hint">كل نشر يحفظ نسخة مستقلة. التراجع يعيد الهوية مع بقاء عنوان التطبيق ثابتًا.</p>
              {revisions.length === 0 ? (
                <p className="hint">لا توجد نسخ منشورة بعد.</p>
              ) : (
                <ul className="edits">
                  {revisions.map((r, idx) => {
                    const isCurrent = activeRevId ? r.id === activeRevId : idx === 0;
                    return (
                      <li key={r.id} className="edit">
                        <div className="edit-head">
                          <b>النسخة {toArabicDigits(r.version)}{isCurrent ? ' · الحالية' : ''}</b>
                          <small className="hint">{r.snapshot.branding?.name ?? head.name}</small>
                        </div>
                        {!isCurrent && !locked && (
                          <button
                            type="button"
                            className="btn quiet small"
                            onClick={() => setRollbackTarget(r)}
                          >
                            ارجع إليها
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="card flow">
              <h2 className="subtitle">حالة التطبيق</h2>
              <p className="hint">{primaryStatusLabel}</p>
              <p className="hint">التفعيل الإداري والحوكمة اليدوية ضمن نطاق هذا الإصدار، مع استمرار وصول الأعضاء المصرح لهم في قُربى العام.</p>
            </div>
          </div>
        )}
      </div>

      {rollbackTarget && (
        <div className="app-layer">
          <div className="scrim" onClick={() => !busy && setRollbackTarget(null)} aria-hidden="true" />
          <div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fa-rb-dlg"
            onKeyDown={e => e.key === 'Escape' && !busy && setRollbackTarget(null)}
          >
            <div className="sheet-head">
              <h2 className="subtitle sheet-title" id="fa-rb-dlg">
                الرجوع إلى النسخة {toArabicDigits(rollbackTarget.version)}؟
              </h2>
              <button type="button" className="icon-btn sheet-close" aria-label="إغلاق" disabled={busy} onClick={() => setRollbackTarget(null)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="res flow">
              <p>سيُعاد تطبيق هوية هذه النسخة مع بقاء عنوان التطبيق «{draft.subdomainLabel}» ثابتًا.</p>
              {draft.hasUnpublishedDraft && (
                <p className="alert">تنبيه: توجد تعديلات مسودة غير منشورة سيتم استبدالها عند الرجوع إلى هذه النسخة.</p>
              )}
              <div className="row-actions">
                <button type="button" className="btn primary" disabled={busy} onClick={() => void confirmRollback()}>
                  {busy ? 'لحظة…' : 'تأكيد الرجوع'}
                </button>
                <button type="button" className="btn quiet" disabled={busy} onClick={() => setRollbackTarget(null)}>
                  رجوع
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
