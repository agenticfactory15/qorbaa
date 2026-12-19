import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { brandCssVars, checkPrimaryContrast, familyThemes, resolveFamilyTheme } from '@qurba/tokens';
import { ApiError } from '../auth/api';
import { Icon } from '../frame/Icon';
import { getAppFamily, getDraft, publishApp, saveDraft, type FamilyAppBranding, type FamilyAppDraft } from './api';
import { getFamily } from '../pages/api';
import { clearPreviewRestore, peekPreviewRestore, startAppPreview, drawBrandIcons } from './branding';
import { QrCode } from '../frame/QrCode';
import { track } from '../frame/analytics';
import { count, NOUNS } from '../ui/count';
import { clearAppPending, clearWizardEdits, defaultBranding, saveWizardEdits, SUBDOMAIN_RE, suggestedSlug, wizardEdits, type WizardEdits } from './founding';
import {
  AppBrandIcon,
  CORE_MODULE_LABELS,
  isSafeUploadedImageUrl,
  LOGO_SYMBOLS,
  OPTIONAL_MODULE_LIST,
} from './branding';


// Owner report 2026-12-14: a 512 KB limit was too small. Pictures up to 10 MB are taken and made smaller on the device to
// what the server keeps (700 000 characters, D-cap in family-apps.service).
const MAX_LOGO_INPUT_BYTES = 10 * 1024 * 1024;

const readDataUrl = (blob: Blob) => new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(typeof r.result === 'string' ? r.result : ''); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });

/** The logo as a data URL the server accepts: as is when small enough, otherwise redrawn at most 1024 px wide as WebP. */
async function fitLogo(file: File): Promise<string | null> {
  const raw = await readDataUrl(file).catch(() => '');
  if (isSafeUploadedImageUrl(raw)) return raw;
  try {
    const img = await createImageBitmap(file);
    for (const side of [1024, 768, 512]) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.9, 0.8, 0.7]) { const d = c.toDataURL('image/webp', q); if (isSafeUploadedImageUrl(d)) return d; }
    }
  } catch { /* no canvas here */ }
  return null;
}

function resolveGroupId(groupId?: string, search = typeof location !== 'undefined' ? location.search : ''): string | null {
  return groupId ?? new URLSearchParams(search).get('groupId');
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

// Production report 2026-12-12: each server refusal says what happened and what to do; an unknown one shows its code.
const REFUSALS: Record<string, string> = {
  signed_out: 'انتهت جلستك. سجّل الدخول ثم أعد المحاولة؛ لم يتغير شيء.',
  not_moderator: 'النشر متاح لمشرفي هذه العائلة فقط. اطلب من أحدهم أو من مشرف المنصة إضافتك مشرفًا؛ لم يتغير شيء.',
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
  // UX batch 1 (owner's study, item 9): how many people the family tree has, to choose the celebration's next step.
  const [people, setPeople] = useState(0);
  // D-312: which family this app belongs to, shown at the top so the admin sees the family he chose.
  const [familyName, setFamilyName] = useState('');
  const [coBranded, setCoBranded] = useState(true);
  const [mandatoryPush, setMandatoryPush] = useState(true);
  const [hiddenModules, setHiddenModules] = useState<string[]>([]);
  const [branding, setBranding] = useState<FamilyAppBranding>(() => defaultBranding());
  const [logoError, setLogoError] = useState<string | null>(null);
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
  // D-308: what the server holds, to tell whether there are edits to keep on this device (null until loaded).
  const baseline = useRef<string | null>(null);
  // D-308: edits kept on this device from an earlier visit, offered back (never applied without the founder's tap).
  const [kept, setKept] = useState<WizardEdits | null>(null);

  useEffect(() => {
    if (!gid) {
      setLoading(false);
      setError('لم يُحدد معرّف العائلة.');
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    baseline.current = null;
    setKept(null);
    // P2: the draft the founder was editing before «معاينة التطبيق» (nothing was saved), read once on return and then cleared.
    const restore = peekPreviewRestore(gid);
    // #260 REC-04: a first app starts from the target family's own name (the authorized family page), never a generic one.
    // D-312: the platform admin is not a member of the family he opens from «العائلات»; its name then comes from the app route.
    Promise.all([getDraft(gid), getFamily(gid).catch(() => null), getAppFamily(gid).catch(() => null)])
      .then(([d, fam, appFam]) => {
        const famName = (fam?.id === gid && fam.name) || (appFam?.id === gid && appFam.name) || '';
        setFamilyName(famName);
        if (d) {
          setStatus(d.status);
          setAddressLocked(d.addressLocked);
          setSlug(d.subdomainLabel);
          setCoBranded(d.coBranded);
          setMandatoryPush(d.mandatoryPush);
          setHiddenModules(d.hiddenModules ?? []);
          const themeInfo = resolveFamilyTheme(d.branding.theme, d.branding.themeColor, d.branding.secondaryColor);
          setBranding({
            ...defaultBranding(d.branding.shortName),
            ...d.branding,
            secondaryColor: d.branding.secondaryColor ?? themeInfo.secondary,
          });
        } else {
          // #260 REC-06 (prototype: «alwadi»): the address starts from the family's own name, not one shared default.
          setSlug(famName ? suggestedSlug(famName) : 'myfamily');
          if (famName) setBranding(defaultBranding(famName));
        }
        if (fam?.id === gid) setPeople(fam.stats?.total ?? 0);
        // D-308: the server's state is the baseline; edits kept on this device are offered back when no preview restore applies.
        const base: WizardEdits = d
          ? { subdomainLabel: d.subdomainLabel, coBranded: d.coBranded, mandatoryPush: d.mandatoryPush, hiddenModules: d.hiddenModules ?? [],
              branding: { ...defaultBranding(d.branding.shortName), ...d.branding, secondaryColor: d.branding.secondaryColor ?? resolveFamilyTheme(d.branding.theme, d.branding.themeColor, d.branding.secondaryColor).secondary } }
          : { subdomainLabel: famName ? suggestedSlug(famName) : 'myfamily', coBranded, mandatoryPush, hiddenModules,
              branding: famName ? defaultBranding(famName) : branding };
        baseline.current = JSON.stringify(base);
        const earlier = restore ? null : wizardEdits(gid);
        if (earlier && JSON.stringify(earlier) !== baseline.current) setKept(earlier);
        // UX batch 1 (D-295 (1)): «انشر تطبيق عائلتكم بالإعدادات الجاهزة» published from the founder screen lands here on «مبروك».
        if (d?.status === 'published' && new URLSearchParams(search ?? (typeof location !== 'undefined' ? location.search : '')).get('published') === '1') {
          setCelebrate(true);
          setNotice('نُشر التطبيق وحُفظت نسخته بنجاح.');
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
          setError(e instanceof ApiError && e.status === 403 ? 'هذه الصفحة مخصصة لمشرفي العائلة.' : 'تعذّر تحميل إعدادات التطبيق.');
          setLoadFailed(true);
        }
      })
      .finally(() => setLoading(false));
  }, [gid, attempt]);

  // D-308: the wizard keeps its edits on this device as they are made, so leaving the page loses nothing.
  useEffect(() => {
    if (!gid || loading || kept || baseline.current === null) return;
    const edits: WizardEdits = { subdomainLabel: slug, coBranded, mandatoryPush, hiddenModules, branding };
    const t = setTimeout(() => {
      if (JSON.stringify(edits) === baseline.current) clearWizardEdits(gid);
      else saveWizardEdits(gid, edits);
    }, 300);
    return () => clearTimeout(t);
  }, [gid, loading, kept, slug, coBranded, mandatoryPush, hiddenModules, branding]);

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
  // D-308: each blocker on a field shows at that field; the list by the publish button links to it.
  const fieldError = {
    name: !branding.name.trim() ? 'اكتب اسم التطبيق.' : null,
    short: !branding.shortName.trim() ? 'اكتب الاسم المختصر الذي يظهر تحت الأيقونة.' : null,
    slug: !SUBDOMAIN_RE.test(slug) ? 'العنوان من ٣ أحرف إنجليزية صغيرة أو أرقام على الأقل، يبدأ بحرف.' : null,
  };
  const blockers: string[] = [];
  const blockerField: Record<string, string> = {};
  for (const [k, v] of Object.entries(fieldError)) if (v) { blockers.push(v); blockerField[v] = `fa-${k}`; }
  if (!contrastCheck.ok) blockers.push('وضوح وتباين النص الأبيض على اللون الأساسي أقل من ٤٫٥:١ — اختر لونًا أغمق.');
  if (status === 'suspended' || status === 'retired') blockers.push('حالة التطبيق لا تسمح بالنشر حاليًا.');

  const firstPublish = status === 'draft';
  const promptText = buildLogoPrompt(
    branding.shortName || 'عائلتنا',
    branding.themeColor,
    branding.secondaryColor ?? familyThemes[0]!.secondary,
  );

  const upBrand = (part: Partial<FamilyAppBranding>) => setBranding(prev => ({ ...prev, ...part }));

  async function onLogoFile(file: File | undefined) {
    setLogoError(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setLogoError('اختر صورة بصيغة PNG أو JPEG أو WebP فقط.'); return; }
    if (file.size > MAX_LOGO_INPUT_BYTES) { setLogoError('الصورة كبيرة جدًا؛ اختر صورة أصغر من ١٠ ميجابايت.'); return; }
    const url = await fitLogo(file);
    if (url) upBrand({ logoMode: 'upload', logoDataUrl: url });
    else setLogoError('تعذّر استعمال هذه الصورة. جرّب صورة أخرى.');
  }

  function restoreKept() {
    if (!kept) return;
    if (!addressLocked && kept.subdomainLabel) setSlug(kept.subdomainLabel);
    setCoBranded(!!kept.coBranded);
    setMandatoryPush(!!kept.mandatoryPush);
    setHiddenModules(Array.isArray(kept.hiddenModules) ? kept.hiddenModules : []);
    setBranding(prev => ({ ...prev, ...kept.branding }));
    setKept(null);
    setNotice('أعدنا تعديلاتك. لم يُنشر شيء منها بعد.');
  }
  function dropKept() {
    clearWizardEdits(gid ?? undefined);
    setKept(null);
  }

  // D-308: once published, nothing is left to keep on this device and no reminder to publish.
  function published() {
    clearWizardEdits(gid ?? undefined);
    clearAppPending();
    setKept(null);
    baseline.current = JSON.stringify({ subdomainLabel: slug, coBranded, mandatoryPush, hiddenModules, branding } satisfies WizardEdits);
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
        branding: { ...(branding.logoMode === 'upload' ? branding : { ...branding, logoDataUrl: null }), ...(await drawBrandIcons(branding)) },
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
      published();
      if (wasFirst) { setCelebrate(true); track('family_app_published', { first: true }); }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'unknown';
      if (code === 'address_locked') setAddressLocked(true);
      const fresh = await getDraft(gid).catch(() => null);
      if (fresh) { setStatus(fresh.status); setAddressLocked(fresh.addressLocked); }
      if (fresh && fresh.status === 'published' && fresh.publishedRevisionId && fresh.publishedRevisionId !== before?.publishedRevisionId && !fresh.hasUnpublishedDraft) {
        setConfirmOpen(false);
        setNotice('نُشر التطبيق وحُفظت نسخته بنجاح.');
        published();
        if (wasFirst) { setCelebrate(true); track('family_app_published', { first: true }); }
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
    // Owner's study, item 9: a tree that already has people beyond the founder's own line (himself, his father and
    // grandfather) needs the invitation next, not «أضف شجرة العائلة».
    const hasPeople = people > 3;
    if (hasPeople) return (
      <section className="flow fa-celebrate" aria-labelledby="fa-done-h">
        <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
          logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={96} />
        <h1 className="title" id="fa-done-h">مبروك! أصبح لعائلتكم تطبيقها الخاص</h1>
        <p className="lead">في شجرة العائلة {count(people, NOUNS.person)}. ادعُ أفرادها ليجد كلٌّ مكانه فيها.</p>
        <small className="hint" dir="ltr">{slug}.qorbaa.com</small>
        {notice && <p className="note" role="status">{notice}</p>}
        <a className="btn primary" href="#invite-kit" onClick={e => { e.preventDefault(); setKit(true); }}>ادعُ أفراد العائلة</a>
        <a className="btn quiet" href={`https://${slug}.qorbaa.com/`}>ادخل إلى تطبيق عائلتكم</a>
        <a className="btn quiet" href="/import?intent=app">أضف إلى شجرة العائلة</a>
        <a className="btn quiet" href={`/family-app/console?groupId=${encodeURIComponent(gid)}`}>لوحة التطبيق</a>
        {/* D-308: completing the founder's own details comes after the app, and it is optional. */}
        <a className="link-btn" href="/profile/complete">أكمل بياناتك الشخصية (اختياري)</a>
      </section>
    );
    return (
      <section className="flow fa-celebrate" aria-labelledby="fa-done-h">
        <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
          logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={96} />
        <h1 className="title" id="fa-done-h">مبروك! أصبح لعائلتكم تطبيقها الخاص</h1>
        <p className="lead">أنت بدأت المبادرة. ابدأ بشجرة العائلة، ثم ادعُ أفرادها ليجد كلٌّ مكانه فيها.</p>
        <small className="hint" dir="ltr">{slug}.qorbaa.com</small>
        {notice && <p className="note" role="status">{notice}</p>}
        {/* Owner report 2026-12-14: the family tree comes first (a GEDCOM file or by hand), then the invitation. */}
        <a className="btn primary" href="/import?intent=app">التالي: أضف شجرة العائلة</a>
        <a className="btn quiet" href="#invite-kit" onClick={e => { e.preventDefault(); setKit(true); }}>ادعُ أفراد العائلة</a>
        <a className="btn quiet" href={`https://${slug}.qorbaa.com/`}>ادخل إلى تطبيق عائلتكم</a>
        <a className="btn quiet" href={`/family-app/console?groupId=${encodeURIComponent(gid)}`}>لوحة التطبيق</a>
        {/* D-308: completing the founder's own details comes after the app, and it is optional. */}
        <a className="link-btn" href="/profile/complete">أكمل بياناتك الشخصية (اختياري)</a>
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
        {familyName && <p className="hint" data-testid="fa-family">العائلة: <b>{familyName}</b></p>}
        <p className="hint">تبقى تعديلاتك محفوظة على هذا الجهاز حتى تنشرها، فلا تضيع إن خرجت من الصفحة.</p>
        {/* #260 REC-06 (prototype wizard summary): what will be published, at a glance. */}
        <div className="fa-summary">
          <AppBrandIcon shortName={branding.shortName} theme={branding.theme} primary={branding.themeColor} secondary={branding.secondaryColor}
            logoMode={branding.logoMode} symbol={branding.symbol} logoDataUrl={branding.logoDataUrl} size={64} />
          <div>
            <b>{branding.name}</b>
            <small dir="ltr">{slug || 'family'}.qorbaa.com</small>
            <small>السمة: {familyThemes.find(t => t.id === branding.theme)?.name ?? 'ألوان مخصصة'}</small>
          </div>
        </div>
        {notice && <p className="note" role="status">{notice}</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        {kept && (
          <div className="flow" role="group" aria-label="تعديلات لم تُنشر">
            <p className="note">عندك تعديلات على هذا الجهاز من زيارتك السابقة، لم تُنشر بعد.</p>
            <div className="row-actions">
              <button type="button" className="btn quiet small" onClick={restoreKept}>استرجع تعديلاتي</button>
              <button type="button" className="link-btn" onClick={dropKept}>تجاهلها</button>
            </div>
          </div>
        )}
      </div>


      {/* D-308: the name and the address come first; they are what the family sees and what cannot change later. */}
      <section className="card flow" aria-label="الاسم والعنوان">
        <label className="field">
          <span>اسم التطبيق</span>
          <input id="fa-name" value={branding.name} maxLength={30} aria-invalid={!!fieldError.name} aria-describedby={fieldError.name ? 'fa-name-err' : undefined} onChange={e => upBrand({ name: e.target.value })} />
        </label>
        {fieldError.name && <p className="alert" id="fa-name-err">{fieldError.name}</p>}
        <label className="field">
          <span>الاسم المختصر (تحت الأيقونة)</span>
          <input id="fa-short" value={branding.shortName} maxLength={12} aria-invalid={!!fieldError.short} aria-describedby={fieldError.short ? 'fa-short-err' : undefined} onChange={e => upBrand({ shortName: e.target.value })} />
        </label>
        {fieldError.short && <p className="alert" id="fa-short-err">{fieldError.short}</p>}
        <label className="field">
          <span>عنوان التطبيق</span>
          <div className="fa-slug" dir="ltr">
            <input
              id="fa-slug"
              value={slug}
              aria-invalid={!!fieldError.slug}
              aria-describedby={fieldError.slug ? 'fa-slug-err' : undefined}
              readOnly={addressLocked}
              aria-readonly={addressLocked ? 'true' : undefined}
              onChange={e => !addressLocked && setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
            />
            <span>.qorbaa.com</span>
          </div>
        </label>
        {fieldError.slug && <p className="alert" id="fa-slug-err">{fieldError.slug}</p>}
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

      <section className="card flow" aria-labelledby="fa-themes-h">
        <h2 className="subtitle" id="fa-themes-h">سمة التطبيق</h2>
        <p className="hint">تغيّر السمة المظهر كله: الخلفية والبطاقات والأزرار والنصوص والقائمة. اضغط «معاينة التطبيق» لترى التطبيق كاملًا.</p>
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
            <input type="file" accept="image/png,image/jpeg,image/webp" aria-invalid={!!logoError} aria-describedby={logoError ? 'fa-logo-err' : undefined} onChange={e => void onLogoFile(e.target.files?.[0])} />
          </label>
          {/* Owner report 2026-12-14: the error shows by the upload itself, not at the top of the page. */}
          {logoError && <p className="alert" role="alert" id="fa-logo-err">{logoError}</p>}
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
          {blockers.map(b => <li key={b} className="alert">{blockerField[b] ? <a href={`#${blockerField[b]}`}>{b}</a> : b}</li>)}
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
      {/* D-295 item 27: personal invitations are the second way, right under the family link. */}
      <a className="btn quiet" href="/invite">دعوات شخصية لأقارب محددين</a>
      {opened && <p className="hint" role="status">فُتحت المشاركة. لا نعرف إن أُرسلت؛ يظهر أثرها حين ينضم أقاربك.</p>}
      <button type="button" className="btn quiet small" onClick={() => {
        try { void navigator.clipboard?.writeText(message).catch(() => undefined); } catch { /* blocked */ }
        setCopied(true);
      }}>انسخ النص والرابط</button>
      {copied && <p className="hint" role="status">نُسخ نص الدعوة والرابط.</p>}
      <div ref={qrBox}><QrCode value={link} label="رمز QR لرابط تطبيق العائلة" /></div>
      <button type="button" className="btn quiet small" onClick={downloadQr}>نزّل رمز QR للطباعة</button>
      <div className="card flow">
        <b>جرّب ما يراه القريب</b>
        <p className="hint">افتح الرابط كما يفتحه أول قريب من واتساب حتى ينضم.</p>
        <a className="btn quiet small" href={link} target="_blank" rel="noopener noreferrer">افتح الرابط كما يراه القريب</a>
      </div>
      <a className="btn quiet" href={link}>ادخل إلى تطبيق عائلتكم</a>
    </section>
  );
}
