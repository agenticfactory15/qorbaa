// D-295 (1), UX batch 1: the family app is the next step of founding, whatever path the founder took. The intent is kept
// with the family on the server: a founder who came for the app gets an unpublished draft of it right after the family is
// created (a draft is never public: by-host, manifests and eligibility read published apps only). The import's last screen
// and the founder screens read it back, so the next step is the app even after a detour through the tree or the menu.
import { suggestFamilySlug } from '@qurba/arabic';
import { familyThemes } from '@qurba/tokens';
import { ApiError } from '../auth/api';
import { track } from '../frame/analytics';
import { getFamily } from '../pages/api';
import { getFocus } from '../tree/api';
import { getDraft, publishApp, saveDraft, type FamilyAppBranding, type FamilyAppDraft } from './api';
import { drawBrandIcons } from './branding';

export const SUBDOMAIN_RE = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;

/** The ready settings. The app's name is the family's name alone (owner's study, item 10: «تطبيق الوادي» was cut in the header). */
export function defaultBranding(familyName = 'العائلة'): FamilyAppBranding {
  const base = familyThemes[0]!;
  return {
    name: familyName,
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

/** The address suggested from the family's own name («الوادي» → «alwadi»), or «myfamily» when none can be made. */
export function suggestedSlug(familyName: string): string {
  const s = suggestFamilySlug(familyName.replace(/^(عائلة|آل)\s+/, '')).toLowerCase().slice(0, 30).replace(/-+$/, '');
  return SUBDOMAIN_RE.test(s) ? s : 'myfamily';
}

/** The first address, then the same with a short number when another family already holds it. */
function candidates(base: string): string[] {
  const stem = base.slice(0, 26);
  return [base, ...[0, 1, 2].map(() => `${stem}${10 + Math.floor(Math.random() * 990)}`)];
}

/** Creates the family's app draft with the ready settings (no-op when one exists). Returns the draft, or null. */
async function ensureDraft(groupId: string, familyName: string, withIcons: boolean): Promise<FamilyAppDraft | null> {
  const existing = await getDraft(groupId);
  if (existing) return existing;
  const branding = defaultBranding(familyName);
  const icons = withIcons ? await drawBrandIcons(branding) : {};
  for (const label of candidates(suggestedSlug(familyName))) {
    try {
      return await saveDraft(groupId, { subdomainLabel: label, coBranded: true, mandatoryPush: true, hiddenModules: [], branding: { ...branding, ...icons } });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'subdomain_taken')) throw e;
    }
  }
  return null;
}

// D-308: this device remembers that its member has a family app still to publish, so the home, account and profile pages
// can offer «أكمل نشر تطبيق عائلتكم» without asking the server on every page for everyone. The server is asked only when the
// mark is there, and it decides (pendingAppFamily). The mark holds a family id only, nothing personal.
const PENDING_KEY = 'qurba.appPending';
export function markAppPending(groupId: string): void {
  try { localStorage.setItem(PENDING_KEY, groupId); } catch { /* storage is optional */ }
}
export function clearAppPending(): void {
  try { localStorage.removeItem(PENDING_KEY); } catch { /* nothing to clear */ }
}
export function appPendingMark(): string | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(PENDING_KEY); } catch { return null; }
}

/** Keeps the founder's app intent with the family (best effort: a failure only loses the reminder). */
export async function keepAppIntent(groupId: string, familyName: string): Promise<void> {
  if (await ensureDraft(groupId, familyName, false).catch(() => null)) markAppPending(groupId);
}

/** The family whose app is still to be published by this member (its moderator), or null. Never throws. */
export async function pendingAppFamily(): Promise<{ groupId: string; draft: FamilyAppDraft | null } | null> {
  try {
    const focus = await getFocus('me');
    const groupId = focus.person.familyId;
    if (!groupId || !focus.canEditFamilySettings) return null;
    const draft = await getDraft(groupId);
    return draft?.status === 'published' || draft?.status === 'suspended' || draft?.status === 'retired' ? null : { groupId, draft };
  } catch {
    return null;
  }
}

/** Whether the founder kept the app intent: an unpublished draft of the family's app exists. */
export async function appIntentKept(): Promise<string | null> {
  const p = await pendingAppFamily();
  return p?.draft?.status === 'draft' ? p.groupId : null;
}

/**
 * «انشر تطبيق عائلتكم بالإعدادات الجاهزة»: the same save-then-publish as the wizard's «تأكيد النشر», with the ready settings
 * (or the draft as it stands). Returns the wizard address that opens on «مبروك».
 */
export async function publishReadyApp(groupId: string): Promise<string> {
  const fam = await getFamily(groupId).catch(() => null);
  const name = fam?.id === groupId && fam.name ? fam.name : 'العائلة';
  const before = await getDraft(groupId);
  if (before?.status === 'published') return wizardHref(groupId, true);
  const draft = before ?? await ensureDraft(groupId, name, true);
  if (!draft) throw new ApiError(409, 'subdomain_taken');
  if (before) {
    // A kept draft has no drawn icon yet; publishing it as it stands, with the icons drawn from its own branding.
    const branding = { ...defaultBranding(draft.branding.shortName || name), ...draft.branding };
    await saveDraft(groupId, { branding: { ...(branding.logoMode === 'upload' ? branding : { ...branding, logoDataUrl: null }), ...(await drawBrandIcons(branding)) } });
  }
  await publishApp(groupId);
  clearAppPending();
  clearWizardEdits(groupId);
  track('family_app_published', { first: true, via: 'ready' });
  return wizardHref(groupId, true);
}

export const wizardHref = (groupId: string, published = false) =>
  `/family-app/wizard?groupId=${encodeURIComponent(groupId)}${published ? '&published=1' : ''}`;

// D-308: the wizard's edits that are not published yet, kept on this device so leaving the page (preview, «لوحة التطبيق», a
// sign-in, a closed tab) loses nothing. Nothing is sent to the server before «انشر»; a week-old copy is dropped.
const EDITS_KEY = 'qurba.wizardEdits';
const EDITS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export interface WizardEdits {
  subdomainLabel: string;
  coBranded: boolean;
  mandatoryPush: boolean;
  hiddenModules: string[];
  branding: FamilyAppBranding;
}
export function saveWizardEdits(groupId: string, edits: WizardEdits): boolean {
  try { localStorage.setItem(EDITS_KEY, JSON.stringify({ groupId, at: Date.now(), edits })); return true; } catch { return false; }
}
export function wizardEdits(groupId: string): WizardEdits | null {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(EDITS_KEY);
    const r = v ? JSON.parse(v) as { groupId?: unknown; at?: unknown; edits?: WizardEdits } : null;
    if (!r || r.groupId !== groupId || typeof r.at !== 'number' || Date.now() - r.at > EDITS_TTL_MS || !r.edits?.branding) return null;
    return r.edits;
  } catch { return null; }
}
export function clearWizardEdits(groupId?: string): void {
  try {
    const v = localStorage.getItem(EDITS_KEY);
    const r = v ? JSON.parse(v) as { groupId?: unknown } : null;
    if (!groupId || !r || r.groupId === groupId) localStorage.removeItem(EDITS_KEY);
  } catch { /* nothing to clear */ }
}
