// Client for GEDCOM import (services/api/src/imports, FR-093) and pending confirmations (FR-026).
import { ApiError } from '../auth/api';

export interface Counts { individuals: number; families: number; men: number; women: number; unknownSex: number; alive: number; deceased: number; parentLinks: number; maternalLinks: number; spouseLinks: number; generations: number }
export interface Preview {
  id: string; state: 'preview' | 'committed' | 'rolled_back' | 'failed' | 'discarded' | 'expired';
  fileName: string | null; version: string | null; encoding: string; needsConfirmation: boolean; encodingConfirmed: boolean; sample: string[];
  counts: Counts; notImported: Record<string, number>;
  issues: { code: string; text: string; xref: string | null; detail?: string; name: string | null }[];
  blocking: boolean;
  inFileDuplicates: { a: { xref: string; name: string }; b: { xref: string; name: string } }[];
  candidates: Candidate[];
  people: { xref: string; name: string; family: string | null; father: string | null; sex: 'm' | 'f' | null; birthYear: number | null }[];
  anchorXref: string | null; anchorPersonId: string | null; staged?: boolean;
  result: { persons: number; relations: number; pendingLinks: number; skipped: number; matched?: number;
    /** WP1 (F1-08): what the commit did: persons created, records linked to someone already in the tree, rows deferred. */
    created?: number; linked?: number; deferred?: number } | null;
  /** WP1 (D07): the true sizes of `people` and `issues` (the lists above may be their first page). */
  totals?: { people: number; issues: number };
  /** WP1 (F1-01…F1-04): the active decisions of a draft, oldest first. */
  decisions?: Decision[];
  /** GAP-R6: when an open draft expires (14 days from its last activity). */
  draftExpiresAt?: string | null;
  /** Rows left for later («أجّل»), with the reason; after the commit, the import's items to complete. */
  deferred?: { xref: string; name: string; nasab?: string; reason: string; reasonCode?: string }[];
}
/** A «هو نفسه» side (D-097): the person in the file, or in the tree (null when the tree does not show him to this member). */
export interface Side { name: string; father: string | null; birthYear: number | null; deathYear: number | null }
export interface Candidate { xref: string; personId: string; name: string; nasab: string; fileNasab?: string; title: string | null; file?: Side; tree?: Side | null }
export type DecisionAction = 'add' | 'skip' | 'leave_out' | 'same' | 'defer';
export interface Decision { id: string; action: DecisionAction; count: number; xrefs?: string[]; reason?: string | null }
/** A row of a review list: told apart by names and years; the xref is never its label (F1-05). */
export interface ReviewRow { xref: string; nasab: string; name?: string; father?: string | null; grandfather?: string | null; birthYear?: number | null; deathYear?: number | null; family?: string | null; marriedIn?: boolean }
export interface Pending {
  id: string; kind: string; author: string | null; targetName: string; detail: string; yes: number; required: number; mine: 'yes' | 'no' | null; createdAt: string;
  authorNasab?: string | null; targetNasab?: string; source?: { file: string | null; at: string } | null; links?: { file: string; tree: string; reason: string | null }[];
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { credentials: 'same-origin', ...init }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as ({ error?: string; message?: string; count?: number } & T) | null;
  if (!r.ok) { const e = new ApiError(r.status, json?.error ?? `http_${r.status}`); Object.assign(e, { body: json }); throw e; }
  return json as T;
}
const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** #82: a row of the Excel table that stops the import, and why. */
export interface TableProblem { row: number; column: string | null; message: string }
export const uploadGedcom = (file: Blob, name: string) =>
  call<Preview>(`imports?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
export const getImport = (id: string) => call<Preview>(`imports/${id}`);
/** A person in the file with his lineage; sameName = others in the file with the same name, father and grandfather. */
export interface FilePerson {
  xref: string; nasab: string; sex: 'm' | 'f' | null; birthYear: number | null; deceased: boolean; sameName: number; line: string[]; mother: string | null;
  /** After the commit (D-106): where this person ended up. */
  status?: 'added' | 'linked' | 'pending' | 'apart' | 'skipped' | 'excluded';
}
/** D-106: what the import will do, before it is done. */
export interface Plan {
  matched: number;
  /** Owner's note of 2026-11-24: the family each new person joins (null: none for now) and whether he married in. */
  newPeople: ReviewRow[];
  unconnected: { xref: string; nasab: string }[];
  skipped: { xref: string; nasab: string }[];
  ask: Preview['candidates'];
  earlierPending: boolean;
  /** #154 §3: «هو نفسه» answers that wait for another member's own confirmation after the import. */
  awaiting?: number;
  /** Owner, 2026-11-17: linked without a question (four or more agreeing names). */
  auto?: number;
  left?: { xref: string; nasab: string }[];
  /** D-149: the file's root offered as the tree's root. */
  root?: { xref: string; fileNasab: string; personId: string | null; name: string | null; on: boolean; choices: { personId: string; name: string; agree: boolean }[] } | null;
  /** D-149: everyone found in the tree, with what the file would complete there. */
  matchedPeople?: { xref: string; nasab: string; personId: string; name: string; fills: string[] }[];
  /** His own family («من عائلتي»), and the pairs of the file he said are one person. */
  family?: string | null;
  sameInFile?: [string, string][];
  /** WP1 (D08): sent back with the commit; the server refuses it if the tree or the decisions changed since. */
  planHash?: string;
  /** WP1 (D07): the true size of each list, and whether the list here is only a page of it. */
  totals?: Record<string, number>;
  paged?: Record<string, boolean>;
}
/** D-149: the member's choices beyond who he is: the root, completing found people, and corrections to new people. */
export interface ImportExtras { rootPersonId?: string; fill?: 'all' | string[]; edits?: Record<string, { given?: string; surname?: string; birthYear?: number | null }>;
  /** Owner's note of 2026-11-24: per person «من العائلة» or not; spouses who married in keep their own family by default. */
  families?: Record<string, FamilyChoice>; spousesOwn?: boolean; sameInFile?: { a: string; b: string }[];
  /** D08: new people he chose not to add, sent with the plan (hashed with «لا تضفه»; the plan keeps listing them). */
  leaveNew?: string[] }
export type FamilyChoice = 'family' | 'none';
export const planImport = (id: string, anchorXref: string, anchorPersonId: string, same: { xref: string; personId: string }[], skip: string[] = [], extras: ImportExtras = {}) =>
  post<Plan>(`imports/${id}/plan`, { anchorXref, anchorPersonId, same, skip, ...extras });
export const searchFilePeople = (id: string, q: string) => call<FilePerson[]>(`imports/${id}/people?q=${encodeURIComponent(q)}`);
export const confirmEncoding = (id: string, ok: boolean) => post<Preview>(`imports/${id}/encoding`, { ok });
export const commitImport = (id: string, anchorXref: string, anchorPersonId: string, same: { xref: string; personId: string }[], skip: string[] = [], extras: ImportExtras = {}, planHash?: string) =>
  post<Preview>(`imports/${id}/commit`, { anchorXref, anchorPersonId, same, skip, ...extras, planHash });
export interface RollbackPreview {
  fingerprint: string;
  removed: number;
  kept: number;
  keptPeople: { personId: string; reason: 'member' | 'father_of_member' | 'money_help_record' | 'father_of_named' | 'later_relation' | 'later_contribution' }[];
  transfers: number;
  redundantRemoved: number;
  ambiguous: { xref: string | null }[];
  laterEdits: { links?: number; changes?: number; data?: number; count?: number; total?: number };
}
export async function rollbackPreview(id: string): Promise<RollbackPreview> {
  const preview = await post<RollbackPreview>(`imports/${id}/rollback/preview`, {});
  if (typeof preview.fingerprint !== 'string' || !preview.fingerprint || !Number.isInteger(preview.removed) || !Number.isInteger(preview.kept)) throw new ApiError(409, 'rollback_preview_required');
  return preview;
}
export const rollbackImport = (id: string, confirm: boolean, fingerprint: string) =>
  post<Preview>(`imports/${id}/rollback`, { confirm, fingerprint });
export const discardImport = (id: string) => call<{ state: string }>(`imports/${id}`, { method: 'DELETE' });
/** WP1: who a decision is about: rows he picked, or a whole list (when it is longer than what is shown). */
export type DecisionScope = { xrefs: string[] } | { category: string };
export interface DecisionBody { action: DecisionAction; anchorXref: string; anchorPersonId: string; reason?: string }
export interface BulkPreview { count: number; dependents: number; ambiguous: string[] }
/** F1-02: what a decision would do (count, dependents, ambiguous rows left untouched); nothing is stored. */
export const previewDecision = (id: string, body: DecisionBody & DecisionScope) => post<BulkPreview>(`imports/${id}/bulk-preview`, body);
export const decide = (id: string, body: DecisionBody & DecisionScope) => post<BulkPreview & { id: string }>(`imports/${id}/decisions`, body);
export const undoDecision = (id: string, decisionId: string) => post<{ id: string }>(`imports/${id}/decisions/${decisionId}/undo`, {});
/** D07: the next page of a list, by offset, with its true total. */
export const listRows = (id: string, list: string, offset: number, anchorXref: string, anchorPersonId: string, limit = 100) =>
  call<{ total: number; offset: number; limit: number; rows: ReviewRow[] }>(`imports/${id}/rows?list=${encodeURIComponent(list)}&offset=${offset}&limit=${limit}&anchorXref=${encodeURIComponent(anchorXref)}&anchorPersonId=${encodeURIComponent(anchorPersonId)}`);
export const listImports = () => call<{ id: string; state: string; fileName: string | null; individuals: number }[]>('imports');
export const getPending = () => call<Pending[]>('changes/pending');
export const answerPending = (id: string, answer: 'yes' | 'no') => post<{ state: string }>(`changes/${id}/answer`, { answer });

export function importErrorText(code: string, body?: { message?: string; count?: number }): string {
  if (body?.message) return body.message;
  switch (code) {
    case 'name_invalid': return 'أحد الأسماء التي عدّلتها فارغ أو فيه أرقام أو رموز. صحّحه ثم استورد.';
    case 'year_invalid': return 'إحدى سنوات الميلاد التي كتبتها غير صحيحة. اكتبها بأربعة أرقام.';
    case 'import_running': return 'لديك استيراد لم يكتمل. أكمله أو ألغه أولًا.';
    case 'too_many': return 'بلغت حد الاستيراد اليوم (عشر مرات). حاول غدًا.';
    case 'gedcom_too_large': return 'الملف أكبر من ٥٠ ميغابايت. قسّمه حسب الفروع.';
    case 'anchor_required': case 'anchor_invalid': return 'اختر من أنت في هذا الملف، ومن يقابله في شجرتنا.';
    case 'already_imported': return 'هذا الملف نفسه مستورد من قبل في شجرة عائلتك.';
    case 'import_moderator_only': return 'الاستيراد إلى شجرة العائلة لمشرفها. أرسل الملف إلى مشرف عائلتك ليستورده.';
    case 'blocking_issues': return 'في الملف حلقة في النسب تمنع الاستيراد. صحّحها في برنامج الشجرة ثم أعد الرفع.';
    case 'plan_changed': return 'تغيّرت الشجرة أو قراراتك بعد مراجعة الخطة. حدّثنا الخطة؛ راجعها ثم استورد.';
    case 'plan_hash_required': return 'راجع خطة الاستيراد أولًا ثم استورد.';
    case 'reason_too_long': return 'سبب التأجيل أطول من ٢٠٠ حرف. اختصره.';
    case 'no_rows': return 'لا يشمل هذا أحدًا: لكل من حدّدتهم أكثر من مرشح، أو لا ينطبق عليهم.';
    case 'bulk_merge_refused': return '«هو نفسه» لشخص واحد في كل مرة، لا لمجموعة.';
    case 'decision_not_active': return 'أُلغي هذا القرار من قبل.';
    case 'draft_expired': return 'انتهت مدة هذه المسودة (١٤ يومًا دون نشاط) وحُذف الملف. ارفعه من جديد.';
    case 'encoding_unconfirmed': return 'أكّد أولًا أن الأسماء تُقرأ صحيحة.';
    case 'family_archived': return 'حُذفت عائلة هذا الاستيراد من الشجرة وبقيت سجلاتها في الأرشيف.';
    case 'rollback_preview_required': return 'اعرض ملخص التراجع أولًا.';
    case 'stale_rollback_preview': return 'تغيّرت الشجرة بعد معاينة التراجع. راجع الملخص المحدّث ثم أكّد.';
    case 'confirm_needed': {
      // D-152: always possible; confirmed, the file's people go with what was done to them, members and their fathers stay.
      const d = (body as { detail?: { kept?: number } } | undefined)?.detail;
      const kept = d?.kept ?? 0, n = Number(body?.count ?? 0);
      return `التراجع سيحذف كل من أضافه هذا الملف${n ? `، ومعهم ${n} تعديلًا أُجري عليهم بعد الاستيراد` : ''}.${kept ? ` ويبقى ${kept} من المسجّلين في قُربى وآبائهم حتى الجذر.` : ''} لا يمكن الرجوع عن ذلك.`;
    }
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    default: return 'لم يُستورد شيء، والشجرة كما كانت. أعد المحاولة.';
  }
}
