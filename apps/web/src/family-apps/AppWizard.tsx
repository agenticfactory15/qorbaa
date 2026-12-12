import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { suggestFamilySlug } from '@qurba/arabic';
import { brandCssVars, checkPrimaryContrast, familyThemes, resolveFamilyTheme } from '@qurba/tokens';
import { ApiError } from '../auth/api';
import { Icon } from '../frame/Icon';
import { getDraft, publishApp, saveDraft, type FamilyAppBranding, type FamilyAppDraft } from './api';
import { getFamily } from '../pages/api';
import { clearPreviewRestore, peekPreviewRestore, startAppPreview } from './branding';
import { QrCode } from '../frame/QrCode';
import {
  AppBrandIcon,
  CORE_MODULE_LABELS,
  isSafeUploadedImageUrl,
  LOGO_SYMBOLS,
  OPTIONAL_MODULE_LIST,
} from './branding';

const PREVIEW_TABS = [
  { id: 'home', label: 'على شاشة الجوال' },
  { id: 'splash', label: 'عند فتحه' },
  { id: 'signin', label: 'شاشة الدخول' },
  { id: 'app', label: 'داخل التطبيق' },
  { id: 'whatsapp', label: 'رابط واتساب' },
  { id: 'notif', label: 'الإشعار' },
] as const;

type PreviewTabId = (typeof PREVIEW_TABS)[number]['id'];

const SUBDOMAIN_RE = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;
const MAX_LOGO_BYTES = 512 * 1024;

function resolveGroupId(groupId?: string, search = typeof location !== 'undefined' ? location.search : ''): string | null {
  return groupId ?? new URLSearchParams(search).get('groupId');
}

function defaultBranding(familyName = 'العائلة', slug = 'family'): FamilyAppBranding {
  const base = familyThemes[0]!;
  return {
    name: `تطبيق ${familyName}`,
    shortName: familyName,
    description: `مجتمع ${familyName} الخاص على قُربى`,
    themeColor: base.primary,
    backgroundColor: base.paper,
    secondaryColor: base.secondary,
    theme: base.id,
    logoMode: 'name',
    symbol: 0,
    logoDataUrl: null,
    welcome: `حيّاك الله في ${familyName}`,
    inviteText: 'مجتمع عائلتنا في جوالاتنا — انضم إلى عائلتنا',
    inviteMessage: `السلام عليكم ورحمة الله وبركاته، أصبح لعائلتنا تطبيق خاص باسم ${familyName} على قُربى.`,
    notifName: familyName,
    cover: 0,
  };
}

// Prototype wizard.tsx logoPrompt: a ready description to paste into any image tool; nothing is sent from here.
function buildLogoPrompt(shortName: string, primary: string, secondary: string): string {
  return [
    `صمّم شعارًا لتطبيق عائلة سعودية اسمه «${shortName}».`,
    `- مربع بمقاس 1024×1024 بكسل، بخلفية بلون ${primary} وعناصر بلون ${secondary}.`,
    `- اكتب اسم العائلة «${shortName}» بخط عربي واضح، يبقى مقروءًا حين تصغر الأيقونة على شاشة الجوال (48 بكسل).`,
    '- اترك مساحة آمنة فارغة حول العناصر لا تقل عن ١٠٪ من كل جهة، لأن الجوال قد يقص الحواف أو يدوّرها.',
    '- بسيط ومحترم، دون صور أشخاص أو وجوه، ودون نصوص أخرى.',
  ].join('\n');
}

// Prototype founder.tsx PUBLIC_INVITE: the default invite text of the app invite kit (editable before sharing).
const APP_INVITE_TEXT = 'السلام عليكم ورحمة الله وبركاته 🌹 أبشركم، أصبح لعائلتنا تطبيق خاص باسمها، يجمع شجرة العائلة وأخبارنا ومناسباتنا ولقاءاتنا. لكل واحد منكم حسابه الخاص، يشارك من خلاله أخباره، ويتواصل مع أقاربه ويساهم في استكمال شجرة العائلة. حياكم الله جميعًا.';

function PreviewPhone({
  branding,
  slug,
  coBranded,
  hiddenModules,
  tab,
  onTab,
}: {
  branding: FamilyAppBranding;
  slug: string;
  coBranded: boolean;
  hiddenModules: string[];
  tab: PreviewTabId;
  onTab: (id: PreviewTabId) => void;
}) {
  const vars = brandCssVars(
    { theme: branding.theme, primary: branding.themeColor, secondary: branding.secondaryColor },
    'light',
  ) as CSSProperties;
  const visibleOptional = OPTIONAL_MODULE_LIST.filter(m => !hiddenModules.includes(m.key));

  return (
    <div className="card flow fa-preview">
      <h2 className="subtitle">شاهد كيف سيظهر تطبيق عائلتكم</h2>
      <div className="tabs" role="tablist" aria-label="أماكن ظهور التطبيق">
        {PREVIEW_TABS.map(p => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={tab === p.id}
            aria-controls={`fa-pv-${p.id}`}
            onClick={() => onTab(p.id)}
          >
            <span aria-hidden="true">👁 </span>{p.label}
          </button>
        ))}
      </div>

      <div id={`fa-pv-${tab}`} role="tabpanel" className="fa-pv-phone" style={vars} aria-label={`معاينة: ${tab}`}>
        {tab === 'home' && (
          <div className="fa-pv-stage">
            <AppBrandIcon
              shortName={branding.shortName}
              theme={branding.theme}
              primary={branding.themeColor}
              secondary={branding.secondaryColor}
              logoMode={branding.logoMode}
              symbol={branding.symbol}
              logoDataUrl={branding.logoDataUrl}
              size={56}
            />
            <b>{branding.shortName}</b>
            <small className="hint">أيقونة الشاشة الرئيسية</small>
          </div>
        )}
        {tab === 'splash' && (
          <div className="fa-pv-stage fa-pv-splash">
            <AppBrandIcon
              shortName={branding.shortName}
              theme={branding.theme}
              primary={branding.themeColor}
              secondary={branding.secondaryColor}
              logoMode={branding.logoMode}
              symbol={branding.symbol}
              logoDataUrl={branding.logoDataUrl}
              size={72}
            />
            <b>{branding.name}</b>
            {coBranded && <small>بدعم قُربى</small>}
          </div>
        )}
        {tab === 'signin' && (
          <div className="fa-pv-stage">
            <AppBrandIcon
              shortName={branding.shortName}
              theme={branding.theme}
              primary={branding.themeColor}
              secondary={branding.secondaryColor}
              logoMode={branding.logoMode}
              symbol={branding.symbol}
              logoDataUrl={branding.logoDataUrl}
              size={52}
            />
            <b>{branding.name}</b>
            <p className="hint">{branding.welcome || `حيّاك الله في ${branding.shortName}`}</p>
            <span className="note">{coBranded ? 'شاشة الدخول · بدعم قُربى' : 'شاشة الدخول المستقلة'}</span>
          </div>
        )}
        {tab === 'app' && (
          <div className="fa-pv-stage">
            <b>{branding.shortName}</b>
            <p className="hint">الشجرة والأنساب · {visibleOptional.map(m => m.label).join(' · ')}</p>
          </div>
        )}
        {tab === 'whatsapp' && (
          <div className="fa-pv-stage fa-pv-wa">
            <b>{branding.name}</b>
            <span>{branding.inviteText || branding.description}</span>
            <small dir="ltr">https://{slug || 'family'}.qorbaa.com</small>
          </div>
        )}
        {tab === 'notif' && (
          <div className="fa-pv-stage">
            <b>{branding.notifName || branding.shortName}</b>
            <span>لديك إشعار جديد</span>
            <small className="hint">نص الإشعار عام دائمًا ولا يكشف أسماءً على شاشة القفل.</small>
          </div>
        )}
      </div>
      <p className="hint">معاينة فقط: لا تثبّت شيئًا ولا تنشر. يمكنك تعديل الاسم والسمة والشعار والرسائل الظاهرة فيها من الأسفل.</p>
      <p className="hint">قد تتأخر أيقونة التطبيق واسمه على الجوالات المثبَّت عليها حتى يحدّثها النظام.</p>
    </div>
  );
}

// Production report 2026-12-12: each server refusal says what happened and what to do; an unknown one shows its code.
const REFUSALS: Record<string, string> = {
  signed_out: 'انتهت جلستك. سجّل الدخول ثم أعد المحاولة؛ لم يتغير شيء.',
  not_moderator: 'النشر متاح لمشرف هذه العائلة فقط. اطلب من المشرف العام تعيينك مشرفًا لها؛ لم يتغير شيء.',
  app_unavailable: 'تطبيق العائلة موقوف أو انتهت فترته، فلا يمكن تعديله الآن. تواصل مع إدارة قُربى؛ لم يتغير شيء.',
  group_not_found: 'لم نعد نجد هذه العائلة، فقد تكون دُمجت في عائلة أخرى. افتح لوحة العائلة من جديد؛ لم يتغير شيء.',
  not_family_group: 'لم نعد نجد هذه العائلة، فقد تكون دُمجت في عائلة أخرى. افتح لوحة العائلة من جديد؛ لم يتغير شيء.',
  feature_disabled: 'تطبيقات العائلات غير متاحة حاليًا؛ لم يتغير شيء.',
  subdomain_required: 'اكتب عنوان التطبيق أولًا؛ لم يتغير شيء.',
};

export function AppWizard({ groupId, search }: { groupId?: string; search?: string }) {
  const gid = resolveGroupId(groupId, search);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<FamilyAppDraft['status']>('draft');
  const [addressLocked, setAddressLocked] = useState(false);
  const [slug, setSlug] = useState('');
  // #260 REC-06 (prototype «published»): after the first publication, a celebration with the next step, not the edit form.
  const [celebrate, setCelebrate] = useState(false);
  // P2: the app invite kit (prototype InviteKit, published app) opens in place from the celebration.
  const [kit, setKit] = useState(false);
  const [coBranded, setCoBranded] = useState(true);
  const [mandatoryPush, setMandatoryPush] = useState(true);
  const [hiddenModules, setHiddenModules] = useState<string[]>([]);
  const [branding, setBranding] = useState<FamilyAppBranding>(() => defaultBranding());
  const [pvTab, setPvTab] = useState<PreviewTabId>('home');
  const [showAi, setShowAi] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // #260 REC-17: a synchronous guard; 'busy' takes effect only after a render, so two clicks in one tick both passed.
  const publishing = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  // #260 REC-17: a failed load is not an empty draft; nothing can be published until it loads.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!gid) {
      setLoading(false);
      setError('لم يُحدد معرّف العائلة.');
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    // P2: the draft the founder was editing before «معاينة التطبيق» (nothing was saved), read once on return and then cleared.
    const restore = peekPreviewRestore(gid);
    // #260 REC-04: a first app starts from the target family's own name (the authorized family page), never a generic one.
    Promise.all([getDraft(gid), getFamily(gid).catch(() => null)])
      .then(([d, fam]) => {
        if (d) {
          setStatus(d.status);
          setAddressLocked(d.addressLocked);
          setSlug(d.subdomainLabel);
          setCoBranded(d.coBranded);
          setMandatoryPush(d.mandatoryPush);
          setHiddenModules(d.hiddenModules ?? []);
          const themeInfo = resolveFamilyTheme(d.branding.theme, d.branding.themeColor, d.branding.secondaryColor);
          setBranding({
            ...defaultBranding(d.branding.shortName, d.subdomainLabel),
            ...d.branding,
            secondaryColor: d.branding.secondaryColor ?? themeInfo.secondary,
          });
        } else {
          // #260 REC-06 (prototype: «alwadi»): the address starts from the family's own name, not one shared default.
          const suggested = fam?.id === gid && fam.name ? suggestFamilySlug(fam.name.replace(/^(عائلة|آل)\s+/, '')).toLowerCase().slice(0, 30).replace(/-+$/, '') : '';
          setSlug(SUBDOMAIN_RE.test(suggested) ? suggested : 'myfamily');
          if (fam?.id === gid && fam.name) setBranding(defaultBranding(fam.name));
        }
        if (restore) {
          if (restore.subdomainLabel && !(d?.addressLocked)) setSlug(restore.subdomainLabel);
          if (typeof restore.coBranded === 'boolean') setCoBranded(restore.coBranded);
          if (typeof restore.mandatoryPush === 'boolean') setMandatoryPush(restore.mandatoryPush);
          if (Array.isArray(restore.hiddenModules)) setHiddenModules(restore.hiddenModules);
          if (restore.branding) setBranding(prev => ({ ...prev, ...restore.branding } as FamilyAppBranding));
          clearPreviewRestore();
        }
        setAuthRequired(false);
        setError(null);
      })
      .catch(e => {
        if (e instanceof ApiError && e.status === 401) {
          setAuthRequired(true);
          setError('سجّل الدخول أولًا للمتابعة.');
        } else {
          setError(e instanceof ApiError && e.status === 403 ? 'هذه الصفحة مخصصة لمشرف العائلة.' : 'تعذّر تحميل إعدادات التطبيق.');
          setLoadFailed(true);
        }
      })
      .finally(() => setLoading(false));
  }, [gid, attempt]);

  if (!gid || loading) {
    return <section className="card flow"><p className="hint" aria-busy={loading}>{loading ? 'لحظة…' : error}</p></section>;
  }
  if (loadFailed) {
    return (
      <section className="card flow">
        <p className="alert" role="alert">{error}</p>
        <button type="button" className="btn primary" onClick={() => setAttempt(n => n + 1)}>إعادة المحاولة</button>
      </section>
    );
  }
  if (authRequired) {
    return (
      <section className="card flow">
        <p className="alert" role="alert">{error}</p>
        <a className="btn primary" href="/sign-in">تسجيل الدخول</a>
      </section>
    );
  }

  const contrastCheck = checkPrimaryContrast(branding.themeColor);
  const blockers: string[] = [];
  if (!branding.name.trim()) blockers.push('اكتب اسم التطبيق.');
  if (!branding.shortName.trim()) blockers.push('اكتب الاسم المختصر الذي يظهر تحت الأيقونة.');
  if (!SUBDOMAIN_RE.test(slug)) blockers.push('العنوان من ٣ أحرف إنجليزية صغيرة أو أرقام على الأقل، يبدأ بحرف.');
  if (!contrastCheck.ok) blockers.push('وضوح وتباين النص الأبيض على اللون الأساسي أقل من ٤٫٥:١ — اختر لونًا أغمق.');
  if (status === 'suspended' || status === 'retired') blockers.push('حالة التطبيق لا تسمح بالنشر حاليًا.');

  const firstPublish = status === 'draft';
  const promptText = buildLogoPrompt(
    branding.shortName || 'عائلتنا',
    branding.themeColor,
    branding.secondaryColor ?? familyThemes[0]!.secondary,
  );

  const upBrand = (part: Partial<FamilyAppBranding>) => setBranding(prev => ({ ...prev, ...part }));

  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('اختر صورة بصيغة PNG أو JPEG أو WebP فقط.');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError('حجم الشعار كبير؛ اختر صورة أصغر من ٥١٢ كيلوبايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (isSafeUploadedImageUrl(result)) {
        upBrand({ logoMode: 'upload', logoDataUrl: result });
        setError(null);
      } else {
        setError('تعذّر قراءة ملف الصورة أو حجمه يتجاوز الحد المسموح.');
      }
    };
    reader.readAsDataURL(file);
  }

  async function onConfirmPublish() {
    if (!gid || blockers.length > 0 || publishing.current) return;
    const wasFirst = firstPublish;
    publishing.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    let saved = false;
    // #260 REC-17: the published revision before this attempt, to tell after an ambiguous failure (a timeout after the
    // server applied the write) whether the publication actually happened. The server stays authoritative.
    const before = await getDraft(gid).catch(() => null);
    try {
      await saveDraft(gid, {
        ...(addressLocked ? {} : { subdomainLabel: slug }),
        coBranded,
        mandatoryPush,
        hiddenModules,
        // An uploaded image is sent only while the logo is the upload; otherwise it would ride along unseen (production 2026-12-12).
        branding: branding.logoMode === 'upload' ? branding : { ...branding, logoDataUrl: null },
      });
      saved = true;
      await publishApp(gid);
      const fresh = await getDraft(gid).catch(() => null);
      if (fresh) {
        setStatus(fresh.status);
        setAddressLocked(fresh.addressLocked);
      } else {
        setStatus('published');
      }
      setConfirmOpen(false);
      setNotice('نُشر التطبيق وحُفظت نسخته بنجاح.');
      if (wasFirst) setCelebrate(true);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'unknown';
      if (code === 'address_locked') setAddressLocked(true);
      const fresh = await getDraft(gid).catch(() => null);
      if (fresh) { setStatus(fresh.status); setAddressLocked(fresh.addressLocked); }
      if (fresh && fresh.status === 'published' && fresh.publishedRevisionId && fresh.publishedRevisionId !== before?.publishedRevisionId && !fresh.hasUnpublishedDraft) {
        setConfirmOpen(false);
        setNotice('نُشر التطبيق وحُفظت نسخته بنجاح.');
        if (wasFirst) setCelebrate(true);
        return;
      }
      const known = ['subdomain_taken', 'subdomain_invalid', 'contrast_too_low', 'address_locked'].includes(code);
      setError(
        code === 'subdomain_taken'
          ? 'هذا العنوان محجوز لعائلة أخرى، اختر عنوانًا غيره.'
          : code === 'subdomain_invalid'
            ? 'صيغة العنوان غير صالحة (أحرف إنجليزية صغيرة وأرقام وشرطة بالوسط فقط).'
            : code === 'contrast_too_low'
              ? 'وضوح وتباين اللون الأساسي غير كافٍ — اختر لونًا أغمق.'
              : code === 'address_locked'
                ? 'العنوان ثابت ولا يمكن تغييره بعد تثبيته.'
                : saved
                  ? 'حُفظت المسودة لكن تعذّر النشر الآن؛ حاول مجددًا.'
                  : !known && !(e instanceof ApiError && e.status >= 400 && e.status < 500)
                    ? 'لم نتأكد من حفظ التغييرات بسبب الاتصال. راجع المسودة ثم أعد المحاولة.'
                    : REFUSALS[code] ?? `تعذّر النشر الآن، لم يتغير شيء. (رمز للدعم: ${code})`,
      );
      setConfirmOpen(false);
    } finally {
      publishing.current = false;
      setBusy(false);
    }
  }

  if (celebrate && kit) {
    return <AppInviteKit slug={slug} branding={branding} />;
  }
  if (celebrate) {
    return (
      <section className="flow fa-celebrate" aria-labelledby="fa-done-h">
        <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
          logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={96} />
        <h1 className="title" id="fa-done-h">مبروك! أصبح لعائلتكم تطبيقها الخاص</h1>
        <p className="lead">أنت بدأت المبادرة، والآن حان وقت جمع أفراد عائلتكم.</p>
        <small className="hint" dir="ltr">{slug}.qorbaa.com</small>
        {notice && <p className="note" role="status">{notice}</p>}
        <a className="btn primary" href="#invite-kit" onClick={e => { e.preventDefault(); setKit(true); }}>التالي: ادعُ أفراد العائلة</a>
        <a className="btn quiet" href={`https://${slug}.qorbaa.com/`}>ادخل إلى تطبيق عائلتكم</a>
        <a className="btn quiet" href={`/family-app/console?groupId=${encodeURIComponent(gid)}`}>لوحة التطبيق</a>
      </section>
    );
  }

  return (
    <section className="flow fa-wizard" aria-labelledby="fa-wiz-h">
      <div className="card flow">
        <h1 className="title" id="fa-wiz-h">
          {firstPublish ? 'تطبيق عائلتكم أصبح جاهزًا للمعاينة!' : 'تعديل هوية التطبيق'}
        </h1>
        <p className="hint">
          {firstPublish
            ? 'جهّزناه بإعدادات افتراضية مناسبة. يمكنك اعتماده كما هو أو تخصيصه قبل النشر.'
            : 'تُحفظ التعديلات كمسودة حتى تؤكد نشرها في نسخة جديدة.'}
        </p>
        {/* #260 REC-06 (prototype wizard summary): what will be published, at a glance. */}
        <div className="fa-summary">
          <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
            logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={64} />
          <div>
            <b>{branding.name}</b>
            <small dir="ltr">{slug || 'family'}.qorbaa.com</small>
            <small>السمة: {familyThemes.find(t => t.id === branding.theme)?.name ?? 'ألوان مخصصة'} · {coBranded ? 'هوية مشتركة مع قُربى' : 'هوية العائلة المستقلة'}</small>
          </div>
        </div>
        {notice && <p className="note" role="status">{notice}</p>}
        {error && <p className="alert" role="alert">{error}</p>}
      </div>

      <PreviewPhone
        branding={branding}
        slug={slug}
        coBranded={coBranded}
        hiddenModules={hiddenModules}
        tab={pvTab}
        onTab={setPvTab}
      />

      <section className="card flow" aria-labelledby="fa-themes-h">
        <h2 className="subtitle" id="fa-themes-h">سمة التطبيق</h2>
        <p className="hint">تغيّر السمة المظهر كله: الخلفية والبطاقات والأزرار والنصوص والقائمة. تتغير المعاينة أعلاه مباشرة.</p>
        <div className="fa-themes" role="radiogroup" aria-label="السمات الجاهزة">
          {familyThemes.map(t => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={branding.theme === t.id}
              className="fa-theme"
              onClick={() =>
                upBrand({
                  theme: t.id,
                  themeColor: t.primary,
                  backgroundColor: t.paper,
                  secondaryColor: t.secondary,
                })
              }
            >
              {/* A miniature of the theme drawn from its own data: bar, card with accent, navigation. */}
              <span className="fa-th-mini" aria-hidden="true" style={{ background: t.paper, borderColor: t.line }}>
                <i style={{ background: t.primary }} />
                <em style={{ background: t.surface, borderColor: t.line }}><u style={{ background: t.secondary }} /></em>
                <i className="fa-th-nav" style={{ background: t.surface, borderColor: t.line }} />
              </span>
              <small>{t.name}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="card flow" aria-labelledby="fa-logo-h">
        <h2 className="subtitle" id="fa-logo-h">الشعار</h2>
        {/* Prototype logo-row: the icon at 72px beside a mini home screen showing it with the short name under it. */}
        <div className="fa-logo-preview">
          <AppBrandIcon
            shortName={branding.shortName}
            theme={branding.theme}
            primary={branding.themeColor}
            secondary={branding.secondaryColor}
            logoMode={branding.logoMode}
            symbol={branding.symbol}
            logoDataUrl={branding.logoDataUrl}
            size={72}
          />
          <div className="fa-home-mini">
            <span className="fa-home-app">
              <span className="fa-home-icon"><AppBrandIcon
                shortName={branding.shortName}
                theme={branding.theme}
                primary={branding.themeColor}
                secondary={branding.secondaryColor}
                logoMode={branding.logoMode}
                symbol={branding.symbol}
                logoDataUrl={branding.logoDataUrl}
                size={44}
              /></span>
              <small>{branding.shortName}</small>
            </span>
          </div>
        </div>
        <div className="fa-seg" role="radiogroup" aria-label="نوع الشعار">
          {([
            ['name', 'اسم العائلة فقط'],
            ['symbol', 'الاسم مع رمز'],
            ['upload', 'شعار العائلة الخاص'],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={branding.logoMode === mode}
              onClick={() => upBrand({ logoMode: mode })}
            >
              {label}
            </button>
          ))}
        </div>
        {branding.logoMode === 'name' && <p className="hint">لا يلزم رمز: يُكتب اسم العائلة بألوان السمة، ويبقى مقروءًا على شاشة الجوال.</p>}
        {branding.logoMode === 'symbol' && (
          <div className="chips-row" role="group" aria-label="اختيار رمز الأيقونة">
            {LOGO_SYMBOLS.map((sym, idx) => (
              <button
                key={sym}
                type="button"
                className={`btn quiet small${branding.symbol === idx ? ' fa-selected' : ''}`}
                aria-pressed={branding.symbol === idx}
                onClick={() => upBrand({ symbol: idx })}
              >
                {sym}
              </button>
            ))}
          </div>
        )}
        {branding.logoMode === 'upload' && (
          <>
          <p className="hint">يُفضّل مربعًا بمقاس ١٠٢٤×١٠٢٤ بخلفية غير شفافة.</p>
          <label className="field">
            <span>رفع شعار العائلة (PNG أو JPEG أو WebP)</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => onLogoFile(e.target.files?.[0])} />
          </label>
          </>
        )}
        <button
          type="button"
          className="btn quiet small"
          aria-expanded={showAi}
          onClick={() => setShowAi(v => !v)}
        >
          ساعدني في تصميم شعار
        </button>
        {showAi && (
          <div className="card flow">
            <p className="hint">انسخ هذا الوصف والصقه في أي أداة ذكاء اصطناعي لتوليد الصور، ثم ارفع الشعار هنا. لا نرسل شيئًا إلى أي أداة.</p>
            <pre className="fa-ai-prompt" dir="rtl">{promptText}</pre>
            <button
              type="button"
              className="btn quiet small"
              onClick={() => {
                try { void navigator.clipboard?.writeText(promptText).catch(() => undefined); } catch { /* ignore */ }
                setCopiedPrompt(true);
              }}
            >
              {copiedPrompt ? 'نُسخ الوصف' : 'انسخ الوصف'}
            </button>
          </div>
        )}
      </section>

      <section className="card flow" aria-label="الاسم والعنوان">
        <label className="field">
          <span>اسم التطبيق</span>
          <input value={branding.name} maxLength={30} onChange={e => upBrand({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>الاسم المختصر (تحت الأيقونة)</span>
          <input value={branding.shortName} maxLength={12} onChange={e => upBrand({ shortName: e.target.value })} />
        </label>
        <label className="field">
          <span>عنوان التطبيق</span>
          <div className="fa-slug" dir="ltr">
            <input
              value={slug}
              readOnly={addressLocked}
              aria-readonly={addressLocked ? 'true' : undefined}
              onChange={e => !addressLocked && setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
            />
            <span>.qorbaa.com</span>
          </div>
        </label>
        <ol className="fa-lock-path" aria-label="متى يُقفل العنوان">
          <li className={addressLocked ? '' : 'on'}><span aria-hidden="true">🔓</span> قبل أول تثبيت: يمكن تغييره</li>
          <li className={addressLocked ? 'on' : ''}><span aria-hidden="true">🔒</span> بعد أول تثبيت: ثابت نهائيًا</li>
        </ol>
        {addressLocked ? (
          <p className="note">العنوان ثابت: ثبّت أفراد من العائلة التطبيق على جوالاتهم، فلا يمكن تغيير العنوان بعد ذلك.</p>
        ) : (
          <p className="fa-warn">اختر عنوان تطبيق عائلتكم بعناية. لا يمكن تغييره بعد أن يثبّت أحد أفراد العائلة التطبيق، لأن العنوان مرتبط بتطبيقات أفراد العائلة على جوالاتهم.</p>
        )}
      </section>

      <details className="card flow">
        <summary>تخصيص متقدم: ألوان مخصصة والرسائل والأقسام</summary>
        <div className="flow">
          <div className="row-actions">
            <label className="field">
              <span>اللون الأساسي</span>
              <input
                type="color"
                value={branding.themeColor}
                onChange={e => upBrand({ theme: -1, themeColor: e.target.value })}
              />
            </label>
            <label className="field">
              <span>اللون الثانوي</span>
              <input
                type="color"
                value={branding.secondaryColor ?? familyThemes[0]!.secondary}
                onChange={e => upBrand({ theme: -1, secondaryColor: e.target.value })}
              />
            </label>
          </div>
          {!contrastCheck.ok && (
            <p className="alert" role="alert">
              وضوح وتباين النص الأبيض على اللون الأساسي أقل من ٤٫٥:١ — اختر لونًا أغمق.
            </p>
          )}

          <label className="field">
            <span>رسالة الترحيب</span>
            <input value={branding.welcome ?? ''} maxLength={90} onChange={e => upBrand({ welcome: e.target.value })} />
          </label>
          <label className="field">
            <span>نص معاينة الرابط</span>
            <input value={branding.inviteText ?? ''} maxLength={120} onChange={e => upBrand({ inviteText: e.target.value })} />
          </label>
          <label className="field">
            <span>اسم المرسل في الإشعارات</span>
            <input value={branding.notifName ?? ''} maxLength={24} onChange={e => upBrand({ notifName: e.target.value })} />
          </label>

          <fieldset className="choice">
            <legend>أقسام التطبيق</legend>
            {OPTIONAL_MODULE_LIST.map(m => (
              <label key={m.key} className="choice-item">
                <input
                  type="checkbox"
                  checked={!hiddenModules.includes(m.key)}
                  onChange={e =>
                    setHiddenModules(prev =>
                      e.target.checked ? prev.filter(x => x !== m.key) : [...prev, m.key],
                    )
                  }
                />
                <span>{m.label}</span>
              </label>
            ))}
            <p className="hint">تبقى دائمًا: {CORE_MODULE_LABELS.join('، ')}.</p>
          </fieldset>

          <fieldset className="choice">
            <legend>الهوية</legend>
            <label className="choice-item">
              <input type="radio" name="fa-cobrand" checked={coBranded} onChange={() => setCoBranded(true)} />
              <span>مشتركة مع قُربى (الافتراضي)</span>
            </label>
            <label className="choice-item">
              <input type="radio" name="fa-cobrand" checked={!coBranded} onChange={() => setCoBranded(false)} />
              <span>هوية العائلة المستقلة (تبقى صفحات الخصوصية ومشغّل الخدمة)</span>
            </label>
          </fieldset>

          <fieldset className="choice">
            <legend>سياسة الإشعارات عند الانضمام</legend>
            <label className="choice-item">
              <input type="radio" name="fa-push-pol" checked={mandatoryPush} onChange={() => setMandatoryPush(true)} />
              <span>إلزامية عند الانضمام (الافتراضي)</span>
            </label>
            <label className="choice-item">
              <input type="radio" name="fa-push-pol" checked={!mandatoryPush} onChange={() => setMandatoryPush(false)} />
              <span>اختيارية</span>
            </label>
          </fieldset>
        </div>
      </details>

      {blockers.length > 0 && (
        <ul className="card flow" aria-label="متطلبات قبل النشر">
          {blockers.map(b => <li key={b} className="alert">{b}</li>)}
        </ul>
      )}

      <div className="row-actions wizard-dock">
        <button
          type="button"
          className="btn primary"
          disabled={blockers.length > 0 || busy}
          onClick={() => setConfirmOpen(true)}
        >
          {firstPublish ? 'انشر التطبيق' : 'انشر التعديلات'}
        </button>
        {/* F2-01: the full preview beside publish; it opens the real screens with this draft and publishes nothing. */}
        <a className="btn quiet" href="/feed"
          onClick={() => startAppPreview({ subdomainLabel: slug, coBranded, mandatoryPush, hiddenModules, branding }, `/family-app/wizard?groupId=${encodeURIComponent(gid)}`)}>
          معاينة التطبيق
        </a>
        <a className="btn quiet" href={`/family-app/console?groupId=${encodeURIComponent(gid)}`}>
          لوحة التطبيق
        </a>
      </div>

      {confirmOpen && (
        <div className="app-layer">
          <div className="scrim" onClick={() => !busy && setConfirmOpen(false)} aria-hidden="true" />
          <div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fa-pub-dlg"
            onKeyDown={e => e.key === 'Escape' && !busy && setConfirmOpen(false)}
          >
            <div className="sheet-head">
              <h2 className="subtitle sheet-title" id="fa-pub-dlg">
                {firstPublish ? 'تأكيد نشر التطبيق' : 'تأكيد نشر التعديلات'}
              </h2>
              <button type="button" className="icon-btn sheet-close" aria-label="إغلاق" disabled={busy} onClick={() => setConfirmOpen(false)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="res flow">
              <p>
                سيُنشر «{branding.name}» على{' '}
                <b dir="ltr">{slug}.qorbaa.com</b> مع حفظ الشجرة والأعضاء وبيانات العائلة كما هي.
              </p>
              <div className="row-actions">
                <button type="button" className="btn primary" disabled={busy} onClick={() => void onConfirmPublish()}>
                  {busy ? 'لحظة…' : 'تأكيد النشر'}
                </button>
                <button type="button" className="btn quiet" onClick={() => setConfirmOpen(false)}>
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

/** Prototype founder.tsx InviteKit (published app): one link for the family; sharing opens WhatsApp, it never sends by itself. */
function AppInviteKit({ slug, branding }: { slug: string; branding: FamilyAppBranding }) {
  const link = `https://${slug}.qorbaa.com/`;
  const [text, setText] = useState(APP_INVITE_TEXT);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const qrBox = useRef<HTMLDivElement>(null);
  const vars = brandCssVars({ theme: branding.theme, primary: branding.themeColor, secondary: branding.secondaryColor }, 'light') as CSSProperties;
  const message = `${text.trim()}\n${link}`;
  const icon = (size: number) => (
    <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
      logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={size} />
  );

  function downloadQr() {
    const svg = qrBox.current?.querySelector('svg');
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const save = (href: string, ext: string) => {
      const a = document.createElement('a');
      a.href = href; a.download = `qorbaa-${slug}-qr.${ext}`;
      document.body.appendChild(a); a.click(); a.remove();
    };
    const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 1024;
      const ctx = c.getContext('2d');
      if (!ctx) { save(svgUrl, 'svg'); return; }
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 1024, 1024); ctx.drawImage(img, 0, 0, 1024, 1024);
      save(c.toDataURL('image/png'), 'png');
    };
    img.onerror = () => save(svgUrl, 'svg');
    img.src = svgUrl;
  }

  return (
    <section className="flow fa-kit" style={vars} aria-labelledby="fa-kit-h">
      <h1 className="title" id="fa-kit-h">ادعُ أفراد العائلة</h1>
      <p className="hint">رابط واحد للعائلة: يفتحه القريب، فيثبّت التطبيق ويجد مكانه في الشجرة بعد التحقق.</p>
      <label className="field">
        <span>نص الدعوة <small className="hint">(عدّله كما تشاء)</small></span>
        <textarea className="textarea" rows={5} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <p className="hint" dir="ltr">{link}</p>
      <p className="subtitle">كيف يظهر الرابط في واتساب</p>
      <div className="fa-wa-card">
        {icon(56)}
        <div>
          <b>{branding.name}</b>
          <span>{branding.inviteText || branding.description}</span>
          <small dir="ltr">{slug}.qorbaa.com</small>
        </div>
      </div>
      <p className="hint">معاينة الرابط: اسم التطبيق وشعاره فقط، دون أي اسم أو بيانات شخصية.</p>
      <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>
        شارك عبر واتساب
      </a>
      {opened && <p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت؛ يظهر أثرها حين ينضم أقاربك.</p>}
      <button type="button" className="btn quiet" onClick={() => {
        try { void navigator.clipboard?.writeText(message).catch(() => undefined); } catch { /* blocked */ }
        setCopied(true);
      }}>انسخ النص والرابط</button>
      {copied && <p className="hint" role="status">نُسخ نص الدعوة والرابط.</p>}
      <div ref={qrBox}><QrCode value={link} label="رمز QR لرابط تطبيق العائلة" /></div>
      <button type="button" className="btn quiet" onClick={downloadQr}>نزّل رمز QR للطباعة</button>
      <a className="btn quiet" href="/invite">دعوات شخصية لأقارب محددين</a>
      <div className="card flow">
        <b>جرّب ما يراه القريب</b>
        <p className="hint">افتح الرابط كما يفتحه أول قريب من واتساب حتى ينضم.</p>
        <a className="btn quiet small" href={link} target="_blank" rel="noopener noreferrer">افتح الرابط كما يراه القريب</a>
      </div>
      <a className="btn quiet" href={link}>ادخل إلى تطبيق عائلتكم</a>
    </section>
  );
}
