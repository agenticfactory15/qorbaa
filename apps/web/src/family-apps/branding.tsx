import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { brandCssVars, familyThemes, logoForeground, resolveFamilyTheme } from '@qurba/tokens';
import { getTheme } from '../frame/theme';
import { getHostApp, type FamilyAppBranding } from './api';

export interface HostBrandingInput {
  centralOrigin?: string;
  id?: string;
  subdomainLabel?: string;
  coBranded?: boolean;
  mandatoryPush?: boolean;
  branding?: Partial<FamilyAppBranding>;
  hiddenModules?: string[];
  /** Owner report 2026-12-16: changes with the stored icon, so the page's icon address changes with the logo. */
  iconVersion?: string;
  /** #265 P1 (R5): the family's public invite slug (already public through /f/<slug>); may differ from the address. */
  inviteSlug?: string | null;
}

interface HostBrandingState {
  app: HostBrandingInput | null;
  hiddenModules: string[];
}

let state: HostBrandingState = { app: null, hiddenModules: [] };
let appliedKeys: string[] = [];
let savedThemeColor: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

/** The colours public/launch.js painted from this device's cache before the bundle loaded: replaced by the live ones. */
function clearPrePaintBrand() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const pre = root.dataset.brandPre;
  if (pre === undefined) return;
  for (const k of pre.split(' ')) if (k.startsWith('--')) root.style.removeProperty(k);
  delete root.dataset.brandPre;
}

export function applyHostBranding(input: HostBrandingInput | null): void {
  if (typeof document !== 'undefined') {
    for (const k of appliedKeys) document.documentElement.style.removeProperty(k);
    clearPrePaintBrand();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!input && meta && savedThemeColor !== null) {
      meta.setAttribute('content', savedThemeColor);
      savedThemeColor = null;
    }
  }
  appliedKeys = [];

  if (!input) {
    state = { app: null, hiddenModules: [] };
    emit();
    return;
  }

  const b = input.branding ?? {};
  const vars = brandCssVars(
    {
      theme: b.theme,
      primary: b.themeColor,
      secondary: b.secondaryColor,
    },
    getTheme(),
  );
  if (typeof document !== 'undefined') {
    for (const [k, v] of Object.entries(vars)) {
      document.documentElement.style.setProperty(k, v);
      appliedKeys.push(k);
    }
    // D-295 (8): the status bar takes the top bar's colour (--surface), as in the general app (frame/theme.ts).
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && vars['--surface']) {
      if (savedThemeColor === null) savedThemeColor = meta.getAttribute('content') ?? '';
      meta.setAttribute('content', vars['--surface']);
    }
  }

  state = {
    app: input,
    hiddenModules: Array.isArray(input.hiddenModules) ? [...input.hiddenModules] : [],
  };
  emit();
}

export function reapplyHostBranding(): boolean {
  if (!state.app) return false;
  applyHostBranding(state.app);
  return true;
}

export function resetHostBranding(): void {
  loadPromise = null;
  applyHostBranding(null);
}

export function getHostBranding(): HostBrandingInput | null {
  return state.app;
}

export function useHostBranding(): HostBrandingState {
  return useSyncExternalStore(
    cb => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    () => state,
  );
}

let loadPromise: Promise<HostBrandingInput | null> | null = null;

// #260 REC-09 / F2-01: «معاينة التطبيق» shows the real app screens with the unpublished draft's identity. The draft is
// kept only in this tab's session storage (never sent, never saved, no app id so nothing binds to it) until the preview ends.
const PREVIEW_KEY = 'qurba-app-preview';
export interface AppPreview { input: HostBrandingInput; returnTo: string }
export function startAppPreview(input: HostBrandingInput, returnTo: string): void {
  try { sessionStorage.setItem(PREVIEW_KEY, JSON.stringify({ input: { ...input, id: undefined }, returnTo })); } catch { /* private mode: no preview */ }
}
export function appPreview(): AppPreview | null {
  try {
    const v = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(PREVIEW_KEY);
    const p = v ? JSON.parse(v) as AppPreview : null;
    return p && typeof p.returnTo === 'string' && p.returnTo.startsWith('/family-app/') ? p : null;
  } catch { return null; }
}
/** Ending the preview moves the draft into a separate restore slot: the wizard reads it once when the founder returns. */
const RESTORE_KEY = 'qurba-app-preview-restore';
export interface PreviewRestore { groupId: string; input: HostBrandingInput }
export function endAppPreview(): void {
  try {
    const v = sessionStorage.getItem(PREVIEW_KEY);
    const p = v ? JSON.parse(v) as AppPreview : null;
    const groupId = p ? new URLSearchParams(p.returnTo.split('?')[1] ?? '').get('groupId') : null;
    if (p && groupId) sessionStorage.setItem(RESTORE_KEY, JSON.stringify({ groupId, input: p.input }));
    sessionStorage.removeItem(PREVIEW_KEY);
  } catch { /* nothing to end */ }
}
export function peekPreviewRestore(groupId: string): HostBrandingInput | null {
  try {
    const v = sessionStorage.getItem(RESTORE_KEY);
    const r = v ? JSON.parse(v) as PreviewRestore : null;
    return r && r.groupId === groupId && r.input ? r.input : null;
  } catch { return null; }
}
export function clearPreviewRestore(): void {
  try { sessionStorage.removeItem(RESTORE_KEY); } catch { /* nothing to clear */ }
}

// #265 P1 (R1): the last family identity this host showed on this device (its public name only, nothing personal), so a
// suspended app can still say whose app it is: GET /api/family-apps/by-host answers the same 404 for unknown and suspended.
const IDENTITY_KEY = 'qurba.app.identity';
export interface CachedHostIdentity { name?: string; shortName?: string }
function cacheHostIdentity(app: HostBrandingInput) {
  try {
    if (app.id) localStorage.setItem(IDENTITY_KEY, JSON.stringify({ name: app.branding?.name, shortName: app.branding?.shortName }));
  } catch { /* storage is optional */ }
}
export function cachedHostIdentity(): CachedHostIdentity | null {
  try {
    const v = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? 'null') as CachedHostIdentity | null;
    if (!v || typeof v !== 'object') return null;
    return { name: typeof v.name === 'string' ? v.name.slice(0, 80) : undefined, shortName: typeof v.shortName === 'string' ? v.shortName.slice(0, 40) : undefined };
  } catch { return null; }
}

// D-295 (8): the family's colours for light and dark, kept on this device so public/launch.js paints the first frame in
// them (no Qurba-teal flash while the bundle and the host lookup load). Colours only, nothing personal.
export const BRAND_VARS_KEY = 'qurba.brand.vars';
function cacheBrandVars(app: HostBrandingInput | null) {
  try {
    if (!app?.id) { clearPrePaintBrand(); localStorage.removeItem(BRAND_VARS_KEY); return; }
    const b = app.branding ?? {};
    const cfg = { theme: b.theme, primary: b.themeColor, secondary: b.secondaryColor };
    localStorage.setItem(BRAND_VARS_KEY, JSON.stringify({ light: brandCssVars(cfg, 'light'), dark: brandCssVars(cfg, 'dark') }));
  } catch { /* storage is optional */ }
}

export function loadHostBranding(): Promise<HostBrandingInput | null> {
  if (state.app) return Promise.resolve(state.app);
  const preview = appPreview();
  if (preview) { applyHostBranding(preview.input); return Promise.resolve(preview.input); }
  if (typeof fetch !== 'function') return Promise.resolve(null);
  return (loadPromise ??= getHostApp()
    .then(app => {
      if (app) { applyHostBranding(app); cacheHostIdentity(app); }
      cacheBrandVars(app);
      return app;
    })
    .catch(error => {
      loadPromise = null;
      throw error;
    }));
}

export const LOGO_SYMBOLS = ['دوائر', 'نخلة', 'نجمة', 'بيت', 'هلال', 'الحرف الأول'] as const;

export const OPTIONAL_MODULE_LIST = [
  { key: 'feed', label: 'أخبار العائلة (الأخبار)', href: '/feed' },
  { key: 'gatherings', label: 'اللقاءات والمناسبات', href: '/gatherings' },
  { key: 'games', label: 'الألعاب والتحديات', href: '/games' },
  { key: 'ihsan', label: 'الإحسان والصندوق', href: '/ihsan' },
  { key: 'family_history', label: 'تاريخ العائلة والكتيّب', href: '/history' },
] as const;

export const CORE_MODULE_LABELS = [
  'الشجرة والأنساب',
  'الدعوات',
  'الملف الشخصي والحساب',
  'التنبيهات والرسائل',
  'الخصوصية والحوكمة',
] as const;

function SymbolPath({ index, color }: { index: number; color: string }) {
  const s = { fill: 'none', stroke: color, strokeWidth: 5, strokeLinecap: 'round' as const };
  switch (index) {
    case 1:
      return <g {...s}><path d="M50 82 V44" /><path d="M50 44 C38 30 24 32 18 40 M50 44 C62 30 76 32 82 40 M50 44 C44 28 36 20 26 22 M50 44 C56 28 64 20 74 22" /></g>;
    case 2:
      return <path {...s} d="M50 18 L58 40 L82 40 L62 54 L70 78 L50 63 L30 78 L38 54 L18 40 L42 40 Z" />;
    case 3:
      return <g {...s}><path d="M20 50 L50 24 L80 50" /><path d="M28 46 V80 H72 V46" /><path d="M44 80 V62 H56 V80" /></g>;
    case 4:
      return <path {...s} d="M62 20 A32 32 0 1 0 62 80 A25 25 0 1 1 62 20 Z" />;
    default:
      return <g {...s}><circle cx="50" cy="50" r="32" /><circle cx="50" cy="50" r="20" /><circle cx="50" cy="50" r="7" fill={color} /></g>;
  }
}

export function isSafeUploadedImageUrl(url: string | null | undefined): boolean {
  if (!url || url.length > 700_000) return false;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url);
}

export function AppBrandIcon({
  shortName,
  theme,
  primary,
  secondary,
  logoMode = 'name',
  symbol = 0,
  logoDataUrl,
  size = 56,
}: {
  shortName: string;
  theme?: number | string;
  primary?: string;
  secondary?: string;
  logoMode?: 'name' | 'symbol' | 'upload';
  symbol?: number;
  logoDataUrl?: string | null;
  size?: number;
}) {
  const resolved = resolveFamilyTheme(theme, primary, secondary ?? familyThemes[0]!.secondary);
  const fg = logoForeground(resolved.primary, resolved.secondary);
  if (logoMode === 'upload' && isSafeUploadedImageUrl(logoDataUrl)) {
    return <img src={logoDataUrl!} alt={`أيقونة ${shortName}`} width={size} height={size} className="fa-icon-img" />;
  }
  const clean = shortName.replace(/^(عائلة)\s*/, '').trim() || 'ق';
  const letter = [...clean.replace(/^(آل|ال)\s*/, '')][0] ?? 'ق';
  const fs = clean.length <= 3 ? 42 : clean.length <= 5 ? 32 : clean.length <= 7 ? 24 : 18;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`أيقونة ${shortName}`} className="fa-icon-svg">
      <rect width="100" height="100" rx="22" fill={resolved.primary} />
      {logoMode !== 'symbol' ? (
        <text x="50" y={50 + fs * 0.36} textAnchor="middle" fontSize={fs} fill={fg} fontWeight="700">{clean}</text>
      ) : symbol === 5 ? (
        <text x="50" y="66" textAnchor="middle" fontSize="48" fill={fg} fontWeight="700">{letter}</text>
      ) : (
        <SymbolPath index={symbol} color={fg} />
      )}
    </svg>
  );
}

export function BrandHeader() {
  const { app } = useHostBranding();
  if (!app) return null;
  const label = app.branding?.name ?? app.branding?.shortName ?? 'قُربى';
  return (
    <header className="brand brand-sm">
      <AppBrandIcon
        shortName={app.branding?.shortName ?? label}
        theme={app.branding?.theme}
        primary={app.branding?.themeColor}
        secondary={app.branding?.secondaryColor}
        logoMode={app.branding?.logoMode}
        symbol={app.branding?.symbol}
        logoDataUrl={app.branding?.logoDataUrl}
        size={40}
      />
      <div className="flow">
        <span className="wordmark-sm">{label}</span>
        {app.coBranded && <small className="hint">بدعم قُربى</small>}
      </div>
    </header>
  );
}

/**
 * Owner report 2026-12-14: the app chose a palm, but WhatsApp showed circles, because the server drew only a generic icon.
 * The wizard now draws the chosen logo (name, symbol or upload) as square PNGs, which the server serves as the app icon and
 * the link preview. Returns nulls where this browser cannot draw (the server then keeps its generic icon).
 */
export async function drawBrandIcons(b: FamilyAppBranding): Promise<{ iconPng: string | null; iconPng192: string | null; surfaceColor: string | null }> {
  // Owner note 2026-12-16: the installed app's bar colour (the manifest's theme colour) is this app's light top bar.
  const surface = brandCssVars({ theme: b.theme, primary: b.themeColor, secondary: b.secondaryColor }, 'light')['--surface'];
  const surfaceColor = surface && /^#[0-9a-f]{6}$/i.test(surface) ? surface : null;
  const none = { iconPng: null, iconPng192: null, surfaceColor };
  try {
    // Browsers without a 2D canvas (and test runners) keep the server's generic icon; nothing waits on an image forever.
    let probe: CanvasRenderingContext2D | null = null;
    try { probe = document.createElement('canvas').getContext('2d'); } catch { probe = null; }
    if (!probe || typeof Image === 'undefined') return none;
    let src: string;
    if (b.logoMode === 'upload' && b.logoDataUrl) src = b.logoDataUrl;
    else {
      const host = document.createElement('div');
      const root = createRoot(host);
      flushSync(() => root.render(<AppBrandIcon shortName={b.shortName} theme={b.theme} primary={b.themeColor} secondary={b.secondaryColor}
        logoMode={b.logoMode} symbol={b.symbol} size={512} />));
      const svg = host.querySelector('svg');
      root.unmount();
      if (!svg) return none;
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.outerHTML)}`;
    }
    const img = new Image();
    await new Promise<void>((ok, fail) => { const t = setTimeout(() => fail(new Error('timeout')), 4000); img.onload = () => { clearTimeout(t); ok(); }; img.onerror = () => { clearTimeout(t); fail(new Error('image')); }; img.src = src; });
    // Owner report 2026-12-16: an uploaded photo drawn as PNG went over the size limit and was silently dropped, so the
    // app kept the generic icon. A picture too large as PNG is sent as JPEG on the app background, at falling quality.
    const draw = (size: number, max: number) => {
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      // Cover: an uploaded picture fills the square, centred.
      const k = Math.max(size / (img.naturalWidth || size), size / (img.naturalHeight || size));
      const w = (img.naturalWidth || size) * k, h = (img.naturalHeight || size) * k;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      const png = c.toDataURL('image/png');
      if (/^data:image\/png;base64,/.test(png) && png.length <= max) return png;
      const flat = document.createElement('canvas');
      flat.width = size; flat.height = size;
      const fctx = flat.getContext('2d');
      if (!fctx) return null;
      // JPEG has no transparency: the app's own background colour shows where the picture is transparent.
      fctx.fillStyle = b.backgroundColor || 'white';
      fctx.fillRect(0, 0, size, size);
      fctx.drawImage(c, 0, 0);
      for (const q of [0.9, 0.8, 0.7, 0.55]) {
        const jpg = flat.toDataURL('image/jpeg', q);
        if (/^data:image\/jpeg;base64,/.test(jpg) && jpg.length <= max) return jpg;
      }
      return null;
    };
    return { iconPng: draw(512, 500_000), iconPng192: draw(192, 200_000), surfaceColor };
  } catch { return none; }
}
