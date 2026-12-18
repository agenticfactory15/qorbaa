// Client for reports, moderation, feedback and the admin console (services/api/src/moderation, src/ihsan admin routes).
import type { Audience, SettingField } from '../privacy/api';
import type { Facts } from '../tree/api';
import { ApiError } from '../auth/api';
import type { FilePerson } from '../imports/api';

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export type ObjectType = 'post' | 'comment' | 'memory' | 'about' | 'account' | 'message' | 'change';
/** `change` and `reportKind` only for a report on an edit (ticket #147): the event as this moderator may read it. */
export interface ReportRow { id: string; objectType: ObjectType; objectId: string; reason: string; state: string; excerpt: string; objectState: string; createdAt: string; reportKind?: 'correction' | 'abuse' | null;
  change?: { label: string; person: { personId: string | null; name: string } | null; actor: { personId: string | null; name: string } | null; details: { diff: { field: string; before: string; after: string }[] } } | null }
export const report = (objectType: ObjectType, objectId: string, reason: string, kind?: 'correction' | 'abuse') => call<{ ok: true }>('reports', 'POST', { objectType, objectId, reason, ...(kind ? { kind } : {}) });
export interface EditRestriction { id: string; familyId: string; level: 'family' | 'self'; reason: string; at: string; person: { personId: string | null; name: string } }
export const getRestrictions = () => call<{ restrictions: EditRestriction[] }>('moderation/restrictions');
export const imposeRestriction = (accountPersonId: string, level: 'family' | 'self', reason: string) => call<{ id: string }>('moderation/restrictions', 'POST', { accountPersonId, level, reason });
export const liftRestriction = (id: string) => call<{ ok: true }>(`moderation/restrictions/${id}/lift`, 'POST', {});
export const myRoles = () => call<{ moderator: boolean; superAdmin: boolean }>('me/roles');
export interface ModCounts { open: number; objections: number; handled: number; escalated: number }
export type ModView = 'open' | 'handled' | 'escalated';
export const modQueue = (view: ModView = 'open') => call<{ view?: ModView; counts?: ModCounts; reports: ReportRow[]; objections: { id: string; excerpt: string; reasons: string[] }[] }>(view === 'open' ? 'moderation' : `moderation?view=${view}`);
export const modAct = (id: string, action: 'hide' | 'dismiss' | 'escalate') => call<{ state: string }>(`moderation/reports/${id}`, 'POST', { action });
export const modMemory = (id: string, decision: 'restore' | 'hide') => call<{ state: string }>(`moderation/memories/${id}`, 'POST', { decision });
export const sendFeedback = (kind: 'problem' | 'idea' | 'data_request', text: string) => call<{ id: string }>('feedback', 'POST', { kind, text });
export const myFeedback = () => call<{ id: string; kind: string; text: string; state: string; answer: string | null; createdAt: string }[]>('feedback/mine');
// admin
export const stepUp = (password: string) => call<{ ok: true }>('admin/step-up', 'POST', { password });
export const aReports = () => call<ReportRow[]>('admin/reports');
export const aAct = (id: string, action: 'hide' | 'dismiss' | 'restore' | 'detach') => call<{ state: string }>(`admin/reports/${id}`, 'POST', { action });
export interface AdminFamily { id: string; name: string; parentId: string | null; tribe: string | null; members: number; moderator: string | null;
  /** D-310: `fullName` is the four-part name (name, father, grandfather, family) the platform admin sees. */
  moderators?: { personId: string; name: string; fullName?: string }[];
  /** D-310: the family's app as the platform admin manages it; null when none was made. `appsEnabled` mirrors the server flag. */
  app?: AdminFamilyApp | null; appsEnabled?: boolean }
export interface AdminFamilyApp {
  id: string; address: string; status: 'draft' | 'published' | 'suspended' | 'retired';
  entitlement: 'trial' | 'active' | 'grace' | 'expired'; published: boolean; unpublishedChanges: boolean; installed: boolean;
}
export const aFamilies = () => call<AdminFamily[]>('admin/families');
export interface AdminAbout { body: string; revisionId: string | null }
/**
 * `outside` is true for a person attached to the family who belongs to no family (absent for members). `elsewhere` marks
 * one joined to a member but kept in another family or tree (D-306), with that family's name when he has one: found
 * here, managed from his own family.
 */
export interface AdminFamilyPerson { id: string; name: string; gender: 'm' | 'f'; father: string | null; accountId: string | null; outside?: true; elsewhere?: true; family?: string; fullName?: string }
export type AdminPersonAction = 'reset_account' | 'remove';
const adminFamily = (family: string) => `admin/families/${family}`;
export const editAdminFamily = (family: AdminFamily, values: { name: string; tribe?: string | null; reason: string }) =>
  call<{ ok: true }>(adminFamily(family.id), 'PUT', { ...values, expectedName: family.name, expectedParentId: family.parentId });
export const deleteAdminFamily = (family: AdminFamily, confirmName: string, reason: string) =>
  call<{ ok: true; removedPeople: number }>(`${adminFamily(family.id)}/delete`, 'POST',
    { confirmName, reason, expectedName: family.name, expectedParentId: family.parentId });
export const adminAbout = (family: string) => call<AdminAbout>(`${adminFamily(family)}/about`);
export const editAdminAbout = (family: string, about: AdminAbout, reason: string) =>
  call<AdminAbout>(`${adminFamily(family)}/about`, 'PUT', { ...about, reason });
export const adminFamilyPeople = (family: string, q: string) =>
  call<AdminFamilyPerson[]>(`${adminFamily(family)}/people?q=${encodeURIComponent(q)}`);
export const adminPersonFacts = (family: string, id: string) => call<Facts>(`${adminFamily(family)}/people/${id}`);
export const editAdminPersonFacts = (family: string, id: string, values: unknown) =>
  call<Facts>(`${adminFamily(family)}/people/${id}`, 'PUT', values);
/** D-310: what the platform admin sees when he opens a person from the families page; each opening is audited. */
export interface AdminPersonDetails {
  id: string; fullName: string; lineage: string[]; familyName: string | null; gender: 'm' | 'f';
  life: 'alive' | 'deceased' | 'unknown'; birth: { calendar: string; year: number } | null; death: { calendar: string; year: number } | null;
  kunya: string | null; nickname: string | null; city: string | null; phone: string | null;
  account: { id: string; status: 'active' | 'suspended' | 'deleted'; since: string } | null;
  moderator: boolean; platformAdmin: boolean;
}
export const adminPersonDetails = (family: string, id: string) => call<AdminPersonDetails>(`${adminFamily(family)}/people/${id}/details`);
export const manageAdminPerson = (family: string, person: Pick<AdminFamilyPerson, 'id' | 'accountId'>, action: AdminPersonAction, reason: string) =>
  call<{ state: 'removed' | 'account_reset' }>(`${adminFamily(family)}/people/${person.id}`, 'POST', { action, reason, accountId: person.accountId });
/** D-299: adds a moderator (a family may have several); removing one is its own call. */
export const aSetModerator = (groupId: string, personId: string) => call<{ ok: true }>('admin/moderators', 'POST', { groupId, personId });
export const aRemoveModerator = (groupId: string, personId: string) => call<{ ok: true }>('admin/moderators/remove', 'POST', { groupId, personId });
export const aSuspend = (personId: string, suspend: boolean, reason: string) => call<{ status: string }>('admin/suspend', 'POST', { personId, suspend, reason });
/** D-310: the platform admin's controls on a family app (suspend or resume, entitlement state), with a reason; audited. */
export const aSetAppEntitlement = (appId: string, patch: { status?: AdminFamilyApp['status']; entitlementState?: AdminFamilyApp['entitlement']; reason: string }) =>
  call<{ id: string; status: AdminFamilyApp['status']; entitlementState: AdminFamilyApp['entitlement'] }>(`admin/family-apps/${appId}/entitlement`, 'PUT', patch);
export const aClaims = () => call<{ id: string; claimed: string; target: string; reason: string | null; openedAt: string }[]>('admin/claims');
export const aDecideClaim = (id: string, decision: 'verify' | 'reject') => call<{ state: string }>(`admin/claims/${id}`, 'POST', { decision });
/** D-131: how many members push can reach, in counts only. */
export const aPush = () => call<{ members: number; withPush: number; installed: number; sent7: number; noDevice7: number }>('admin/push');
/** D-311: every push of the last seven days by outcome and reason, the queue and the worker. */
export interface PushOutcome { state: string; reason: string; n: number }
export interface PushHealthData { outcomes7: PushOutcome[]; messages7: PushOutcome[]; queued: number; oldestQueuedS: number; worker: { on: boolean; lastRun: string | null; provider: boolean } }
export const aPushHealth = () => call<PushHealthData>('admin/push/health');
/** D-311: a test push to the admin himself through the outbox and the worker, like a message. */
export const aPushTestPath = () => call<{ id: string }>('admin/push/test-path', 'POST', {});
export const aPushTestPathResult = (id: string) => call<{ state: string; reason: string | null; waitedS: number; messagesOn: boolean }>(`admin/push/test-path/${id}`);
/** #81: backups and restore tests as the server's jobs recorded them. */
export interface CheckState { lastOk: string | null; lastFail: string | null; bytes: number | null; tables: number | null; state: 'ok' | 'late' | 'failing' | 'never' }
export const aBackups = () => call<{ backup: CheckState; offsite: CheckState; restore_test: CheckState; warning: boolean }>('admin/backups');
export const aFeedback = () => call<{ id: string; kind: string; text: string; state: string; answer: string | null; from: string | null; createdAt: string }[]>('admin/feedback');
export const aAnswer = (id: string, answer: string) => call<{ state: string }>(`admin/feedback/${id}`, 'POST', { answer });
export const aFunds = () => call<{ id: string; legalName: string; status: string; family: string }[]>('admin/funds');
export const aCreateFund = (b: unknown) => call<{ id: string; status: string }>('admin/funds', 'POST', b);
export const aEnableFund = (id: string) => call<{ status: string }>(`admin/funds/${id}/enable`, 'POST', {});
export const aSuspendFund = (id: string) => call<{ status: string }>(`admin/funds/${id}/suspend`, 'POST', {});
export const aDisclose = (code: string, reason: string) => call<{ id: string; state: string }>('admin/disclosures', 'POST', { code, reason });
export const aApproveDisclosure = (id: string) => call<{ donor: string | null }>(`admin/disclosures/${id}/approve`, 'POST', {});
export const aAudit = () => call<{ id: string; action: string; object: string | null; at: string; by: string | null }[]>('admin/audit');

export function adminErrorText(code: string): string {
  switch (code) {
    case 'not_admin': return 'هذه اللوحة لمشرف المنصة فقط.';
    case 'step_up_required': return 'أكّد كلمة مرورك للمتابعة.';
    case 'step_up_failed': return 'كلمة المرور غير صحيحة.';
    case 'legal_name_invalid': return 'اكتب الاسم النظامي الفعلي للصندوق (حرفان إلى ١٢٠ حرفًا، دون رموز).';
    case 'zakat_needs_own_account': return 'الزكاة تحتاج حسابًا مستقلًا.';
    case 'account_invalid': return 'اكتب اسم البنك والآيبان السعودي (SA و٢٢ رقمًا).';
    case 'sadaqa_account_required': return 'حساب الصدقات مطلوب.';
    case 'treasurer_invalid': return 'أمين الصندوق يجب أن يكون عضوًا مسجّلًا.';
    case 'second_person_required': return 'يفتح الطلبَ مشرفٌ ثانٍ غير من طلبه.';
    case 'revision_changed': return 'تغيّرت النبذة أثناء التعديل. انسخ نصك ثم افتح أحدث نسخة.';
    case 'reason_required': return 'اكتب سبب التعديل.';
    case 'body_invalid': return 'الحد الأقصى للنبذة عشرة آلاف حرف.';
    case 'citation_invalid': return 'تأكّد أن أرقام المراجع المذكورة في النص موجودة في النبذة.';
    case 'search_invalid': return 'اكتب حرفين على الأقل من اسم الشخص.';
    case 'name_invalid': return 'اكتب اسمًا صحيحًا من حرفين إلى ٤٠ حرفًا.';
    case 'family_exists': return 'توجد عائلة بهذا الاسم ضمن القبيلة المحددة.';
    case 'family_changed': return 'تغيّرت بيانات العائلة. حدّث القائمة وافتح العائلة مرة أخرى.';
    case 'family_confirmation': return 'اكتب اسم العائلة كما يظهر لتأكيد الحذف.';
    case 'person_invalid': return 'اختر شخصًا له حساب في هذه العائلة.';
    case 'not_found': return 'السجل غير موجود في هذه العائلة.';
    case 'registered': return 'ألغِ الحساب أولًا إذا أردت حذف السجل من الشجرة.';
    case 'has_children': return 'يتعذّر حذف السجل لأن له أبناء مرتبطين به في الشجرة.';
    case 'account_changed': return 'تغيّر الحساب المرتبط بهذا السجل. ابحث عن الشخص مرة أخرى.';
    case 'protected_account': return 'حسابات مشرفي المنصة محمية.';
    case 'phone_invalid': return 'اكتب رقم جوال صحيحًا مع رمز الدولة.';
    case 'reason_invalid': return 'اكتب السبب.';
    case 'already_handled': return 'عالج مشرف آخر هذا البلاغ قبلك، فلم يتغيّر شيء.';
    case 'already_moderator': return 'هو من مشرفي العائلة أصلًا.';
    case 'co_moderator': return 'لا يقيّد مشرفٌ مشرفًا آخر في العائلة نفسها. يُرفع الخلاف إلى مشرف المنصة.';
    case 'not_published_yet': return 'لم يُنشر التطبيق بعد، فيعود إلى المسودة بدل النشر.';
    case 'entitlement_patch_invalid': return 'اختر حالة صحيحة للتطبيق أو الاشتراك.';
    case 'app_not_found': case 'app_unavailable': return 'لم يُعثر على تطبيق هذه العائلة. حدّث القائمة.';
    case 'feature_disabled': return 'تطبيقات العائلات غير مفعّلة على الخادم.';
    default: return 'حدث خطأ.';
  }
}

export interface FoundingPreview {
  file: { sha256: string; sample: string[] };
  counts: { individuals: number; parentLinks: number; spouseLinks: number };
  issues: { code: string; text: string; count: number }[];
  reconciliation: { ok: boolean; trees: number; written: { persons: number }; expected: { skipped: number } } | null;
  state: 'trial' | 'refused' | 'committed';
  refused: string | null;
  invitation?: { link: string; slug: string; expiresInDays?: number };
}

export async function uploadFounding(operation: 'preview' | 'commit', file: File, details: {
  family: string; tribe: string; noTribe: boolean; encodingConfirmed: boolean; sha256?: string; privacy?: FamilyPrivacyDefaults; inviteSlug?: string;
}): Promise<FoundingPreview> {
  let response: Response;
  try {
    response = await fetch(`/api/imports/founding/family/${operation}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream', 'x-qorbaa-import': encodeURIComponent(JSON.stringify({ ...details, fileName: file.name })) },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'offline');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.error ?? `http_${response.status}`, body ?? {});
  return body as FoundingPreview;
}

/** Owner's note of 2026-11-24: the admin's import keeps the file while he decides, like a member's import. */
export interface FoundingStage {
  id: string; fileName: string | null; sha256: string; needsConfirmation: boolean; sample: string[]; blocking: boolean;
  counts: { individuals: number; parentLinks: number; spouseLinks: number };
  issues: { code: string; text: string; count: number }[];
  inFileDuplicates: { a: { xref: string; name: string }; b: { xref: string; name: string } }[];
}
type PlanRow = { xref: string; nasab: string; family: string | null; marriedIn: boolean };
export interface FoundingPlan {
  newPeople: PlanRow[]; unconnected: PlanRow[]; skipped: { xref: string; nasab: string }[]; left: { xref: string; nasab: string }[];
  sameInFile: [string, string][]; ask: FoundingStage['inFileDuplicates']; family: string;
}
export interface FoundingChoices { skip: string[]; sameInFile: { a: string; b: string }[]; families: Record<string, 'family' | 'none'>; spousesOwn: boolean }
async function stageCall<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(`/api/imports/founding/stage${path}`, { credentials: 'same-origin', ...init }); } catch { throw new ApiError(0, 'offline'); }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.error ?? `http_${response.status}`, body ?? {});
  return body as T;
}
const stageJson = <T,>(path: string, body: unknown) => stageCall<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
export const stageFounding = (file: File) => stageCall<FoundingStage>(`?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
export const planFounding = (id: string, body: FoundingChoices & { family: string }) => stageJson<FoundingPlan>(`/${id}/plan`, body);
export const searchFoundingPeople = (id: string, q: string) => stageCall<FilePerson[]>(`/${id}/people?q=${encodeURIComponent(q)}`, {});
export const runFounding = (id: string, operation: 'trial' | 'commit', body: FoundingChoices & { family: string; tribe: string; noTribe: boolean; encodingConfirmed: boolean; privacy?: FamilyPrivacyDefaults; inviteSlug?: string }) =>
  stageJson<FoundingPreview>(`/${id}/${operation}`, body);
export const discardFounding = (id: string) => stageCall<{ state: string }>(`/${id}`, { method: 'DELETE' });

export type FamilyPrivacyDefaults = {
  men: Record<SettingField, Audience>;
  women: Record<SettingField, Audience> & { presence: Exclude<Audience, 'self'> };
};
export const getFamilyPrivacyDefaults = (groupId: string) => call<FamilyPrivacyDefaults>(`admin/families/${groupId}/privacy-defaults`);
export const saveFamilyPrivacyDefaults = (groupId: string, defaults: FamilyPrivacyDefaults) =>
  call<FamilyPrivacyDefaults>(`admin/families/${groupId}/privacy-defaults`, 'PUT', defaults);

/** D-313: the console's «علاقاته» for one person of the family (after step-up). */
export const adminRelations = (groupId: string) => ({
  list: (id: string) => call<import('../tree/api').PersonRelation[]>(`admin/families/${groupId}/people/${id}/relations`),
  remove: (id: string, rel: string, reason: string) => call(`admin/families/${groupId}/people/${id}/relations/${rel}/remove`, 'POST', { reason }),
  end: (id: string, rel: string, reason: import('../tree/api').EndReason) => call(`admin/families/${groupId}/people/${id}/relations/${rel}/end`, 'POST', { reason }),
});
