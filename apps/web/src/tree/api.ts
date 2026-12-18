// Client for the tree endpoints (services/api/src/tree, FR-012, D-068).
import { ApiError } from '../auth/api';
import type { CitySelection } from '../profile/api';

export interface TreeNode { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; registered: boolean; saved: boolean; title: string | null; /** D-154: name is masked in the tree. */ veiled?: boolean; restricted?: true; relationshipTitle?: string | null;
  /** A record here matched to a member who joined in another family: that member's id (owner's report, 2026-11-24). */
  linked?: string }
export interface FocusView {
  me: string;
  /** The server's answer: offer the import page? */
  canImport?: boolean;
  canEditFamilySettings?: boolean;
  restricted?: true;
  person: TreeNode & {
    /** The server's answer: may the viewer write to this person? Drives «راسله». */
    canMessage?: boolean;
    /** The server's answer: 'full' (edit, add, remove, merge, link), 'own' (own facts only) or 'none'. Absent = full. */
    edit?: 'full' | 'own' | 'none';
    family: string | null;
    familyId?: string | null;
    tribe?: { id: string; name: string } | null;
    alone?: boolean;
    nasab: TreeNode[];
    commonAncestor?: { gender: 'm' | 'f'; generations: number; person: { id: string; name: string } | null } | null;
    path: { id: string; name: string; title: string }[];
    /** «صلة القرابة»: the two blood lines below the shared ancestor; null when the way runs through a marriage. */
    meeting?: Meeting | null;
    counts: { sons: number; daughters: number; descendants: number };
    mother: (TreeNode & { family: string | null }) | null;
    milkMothers?: TreeNode[];
    spouses: (TreeNode & { family: string | null })[];
  };
  grandfather: TreeNode | null;
  fatherId: string | null;
  fatherGeneration: TreeNode[];
  siblings: TreeNode[];
  children: (TreeNode & { motherName: string | null; kids: number })[];
}
export interface MeetingStep { id: string; name: string; gender: 'm' | 'f'; title: string | null }
export interface Meeting { up: number; down: number; ancestor: MeetingStep; mine: MeetingStep[]; theirs: MeetingStep[] }
export interface SearchHit extends TreeNode { nasab: string; family: string | null; degree: number | null }

async function get<T>(path: string): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/tree/${path}`, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getFocus = (id: string) => get<FocusView>(`focus/${encodeURIComponent(id)}`);
export const getLinkedFocus = (id: string) => get<FocusView>(`family-focus/${encodeURIComponent(id)}`);
export interface KinGroup {
  count: number;
  hidden: number;
  list: (TreeNode & { half: 'لأب' | 'لأم' | null })[];
}
export type KinOf = Partial<Record<
  'parents' | 'spouses' | 'sons' | 'daughters' | 'brothers' | 'sisters' | 'grandparents' |
  'paternalUncles' | 'paternalAunts' | 'maternalUncles' | 'maternalAunts' |
  'grandchildren' | 'niecesNephews' | 'cousins' | 'inLaws' | 'milkRelatives', KinGroup>>;
export const getKin = (id: string) => get<KinOf>(`kin/${encodeURIComponent(id)}`);
export const searchTree = (q: string, gender?: 'f') => get<SearchHit[]>(`search?q=${encodeURIComponent(q)}${gender ? '&gender=f' : ''}`);

// Adding relatives (FR-013) and invitations (FR-094).
export type RelationKind = 'father' | 'mother' | 'brother' | 'sister' | 'son' | 'daughter' | 'husband' | 'wife' | 'milk_mother';
export interface PreparedInvite { personId: string; name: string; link: string; text: string }
export interface Invitable { personId: string; name: string; father: string | null; title: string | null; degree: number | null; invitedBefore: boolean }
/** #152: a tree change the family's rules send for approval. */
export interface GovPending { id: string; approval: 'TWO_RELATIVES' | 'MODERATOR_APPROVAL'; category: string }
export const GOV_PENDING_EVENT = 'qurba:gov-pending';
/**
 * A save that the family's rules sent for approval: the app shows «أُرسل للمراجعة» once (AppFrame), and a caller that
 * expected the saved data gets the code 'gov_pending' instead (answers that carry their own state keep it).
 */
export function governed<T>(json: unknown): T {
  const p = (json as { pending?: GovPending } | null)?.pending;
  if (p && typeof p.id === 'string') {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(GOV_PENDING_EVENT, { detail: p }));
    if (!('state' in (json as object))) throw new ApiError(202, 'gov_pending', p as unknown as Record<string, unknown>);
  }
  return json as T;
}
async function post<T>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`, (json ?? {}) as Record<string, unknown>);
  return governed<T>(json);
}
/** Owner's notes 14 and 23: optional details, and the links asked about while adding. */
export interface AddOptionsIn { sameNameOk?: boolean; spouseOfParent?: boolean; children?: string[]; siblingMother?: string; birth?: YearV | null; death?: YearV | null; kunya?: string; nickname?: string; match?: 'search' | 'link' | 'new'; familyId?: string; shareFather?: boolean; ancestors?: string[] }
type AddedRelative = { personId: string | null; name: string; alive: boolean | null; hiddenFromYou?: boolean; matched?: boolean; limited?: boolean; linkRequest?: boolean };
/** WP2 (contract C2): what an addition would do, without saving anything. */
export interface AddPreview { outcome: string; relationText: string; needsApproval: boolean; fingerprint?: string; personId?: string; ask?: number | null; reason?: unknown }
export const previewRelative = (nodeId: string, body: Record<string, unknown>) => post<AddPreview>(`persons/${nodeId}/relatives/preview`, body);
/**
 * WP2 (C2): preview an addition. A question at preview (same name, more names, already linked) keeps its existing
 * code. A match is shown in the review step (prototype, D-267), where the member links it or adds another person.
 */
export const prepareRelative = async (nodeId: string, relation: RelationKind, name: { given: string; family?: string; father?: string; grandfather?: string }, alive: boolean | null, otherParent: string | null = null, options: AddOptionsIn = {}) => {
  const body = { relation, name, alive, ...(otherParent ? { otherParent } : {}), options };
  const preview = await previewRelative(nodeId, body);
  if (!preview.fingerprint && preview.reason && typeof preview.reason === 'object') { const reason = preview.reason as Record<string, unknown>; throw new ApiError(409, String(reason.error), reason); }
  return { body, preview };
};
/** Save only after the member confirmed the preview: the server refuses a save without `confirm` and the fingerprint. */
export const saveRelative = (nodeId: string, body: Record<string, unknown>, fingerprint: string | undefined) =>
  post<AddedRelative>(`persons/${nodeId}/relatives`, { ...body, confirm: true, fingerprint });
export type BatchRowStatus = 'saved' | 'gov_request' | 'review' | 'held' | 'refused';
export interface BatchRowResult { row?: number; outcome?: string; relationText?: string; needsApproval?: boolean; fingerprint?: string; status?: BatchRowStatus; personId?: string | null; hiddenFromYou?: boolean; error?: string; govRequestId?: string }
export const batchRelatives = (nodeId: string, body: { rows: Record<string, unknown>[]; confirm?: true }) =>
  post<{ rows: BatchRowResult[] }>(`persons/${nodeId}/relatives/batch`, body);
export interface RelativeFamily { id: string; name: string; tribe: string | null; about: string | null; home: boolean }
export interface PendingRelative { id: string; node: string; name: string; family: string; ancestors: string[] }
export const relativeFamilies = (id: string, name: string) => post<RelativeFamily[]>(`persons/${id}/relative-families`, { name });
/** «هل هي …؟»: a relative recorded here may be the member who joined through another family. */
export interface LinkSuggestion { id: string; node: string; name: string; family: string; gender: 'm' | 'f'; title: string | null }
export const limitedRelatives = () => call<{ relatives: { id: string; name: string; relation: string; invitable: boolean }[]; changes: { id: string; relation: string; name?: string }[]; pending: PendingRelative[]; suggestions?: LinkSuggestion[] }>('persons/limited-relatives', 'GET');
export const answerLinkSuggestion = (id: string, answer: 'yes' | 'no') => post<{ linked: boolean; linkRequest?: boolean }>(`persons/link-suggestions/${id}`, { answer });
/** D-293: a link between two families waits for the other side. What I asked for, and what waits for me to verify. */
export interface MyLinkRequest { id: string; personId: string; relation: string; family: string; name: string; state: 'pending' | 'linked' | 'declined' | 'withdrawn'; at: string; decidedAt: string | null }
export interface LinkRequestToVerify { id: string; author: string; family: string; relation: string; typed: string; gender: 'm' | 'f'; self: boolean; matched: boolean; candidate: { id: string; label: string } | null; at: string }
export const myLinkRequests = () => call<MyLinkRequest[]>('persons/link-requests/mine', 'GET');
export const linkRequestsToVerify = () => call<LinkRequestToVerify[]>('persons/link-requests/to-verify', 'GET');
export const answerLinkRequest = (id: string, answer: 'yes' | 'no') => post<{ state: string }>(`persons/link-requests/${id}/answer`, { answer });
export const withdrawLinkRequest = (id: string) => post<{ state: string }>(`persons/link-requests/${id}/withdraw`);
export const undoLimitedLink = (id: string) => post<{ ok: true }>(`persons/limited-relatives/${id}/undo`);
export const resolveLimitedLink = (id: string, familyId: string, ancestors: string[], link: boolean, familyOnly?: boolean) =>
  post<{ matched: boolean; linkRequest?: boolean }>(`persons/limited-relatives/${id}/resolve`, { familyId, ancestors, link, ...(familyOnly ? { familyOnly } : {}) });
export const resolveEditedConnection = (id: string, familyName: string, familyId: string, ancestors: string[], link: boolean, familyOnly?: boolean) =>
  post<{ matched: boolean; linkRequest?: boolean }>(`persons/${id}/family-connection`, { familyName, familyId, ancestors, link, ...(familyOnly ? { familyOnly } : {}) });
export interface AddChoices {
  family?: string | null;
  spouseFamilyKnown?: Record<string, boolean>;
  allowedRelations?: RelationKind[];
  existingByCategory?: Partial<Record<RelationKind, { id?: string; personId?: string; name: string }[]>>;
  father: { personId: string; name: string | null } | null; mother: { personId: string; name: string | null } | null;
  motherlessChildren: { personId: string; name: string; gender: 'm' | 'f' }[]; otherWivesOfFather: { personId: string; name: string }[]; hidden: number;
  /** Owner, 2026-11-24: her children with no father recorded, asked about when a husband is added. */
  fatherlessChildren?: { personId: string; name: string; gender: 'm' | 'f' }[];
  childrenWithOtherParent?: number;
  spouses?: { personId: string; name: string }[];
}
// D-104: a relative's facts.
export interface YearV { calendar: 'hijri_umq' | 'greg'; year: number }
export interface Names { given: string; family: string | null; kunya: string | null; nickname: string | null }
export interface Facts { life: 'alive' | 'deceased' | 'unknown'; birth: YearV | null; death: YearV | null; names?: Names | null; city?: string | null; citySelection?: CitySelection | null; phone?: string | null; familyConnection?: { node: string; family: string | null; ancestors: string[]; linkedFamily?: string | null; matchedRecord?: boolean } | null; familyLeave?: string | null; familyFromFather?: boolean; can: 'all' | 'death' | 'own' | 'none' }
async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return governed<T>(json);
}
export const linkMilkMother = (id: string, personId: string) => call<{ state: 'confirmed' }>(`persons/${id}/milk-mother`, 'PUT', { personId });
/** Owner's note of 2026-11-24: saved in a family that is not his by lineage; then his own family is linked (D-171). */
export const leaveFamily = (id: string) => call<{ id: string; family: string }>(`persons/${id}/leave-family`, 'POST');
export type QualityCode = 'birth_future' | 'maybe_hijri' | 'too_old' | 'death_before_birth' | 'born_after_child' | 'parent_too_young' | 'born_after_father_death'
  | 'no_father' | 'spouse_in_family' | 'duplicate' | 'not_connected';
export interface QualityIssue { code: QualityCode; personId: string; name: string; nasab: string; detail: string | null; fix: 'facts' | 'father' | 'dup' | 'family' | 'import' | null; href: string | null; own: boolean; gender?: 'm' | 'f'; edit?: true }
export const getQuality = () => get<{ issues: QualityIssue[]; counts: Partial<Record<QualityCode, number>>; people: number }>('quality');
export const getFacts = (id: string) => call<Facts>(`persons/${id}/facts`, 'GET');
export const setFacts = (id: string, f: { life: Facts['life']; birth?: YearV | null; death?: YearV | null; names?: Partial<Names>; cityId?: number | null }) => call<Facts>(`persons/${id}/facts`, 'PUT', f);
export const prepareInvite = (personId: string) => post<PreparedInvite>(`persons/${personId}/invite`);
export const prepareInvites = (personIds: string[]) => post<PreparedInvite[]>('persons/invite', { personIds });
export async function getInvitable(): Promise<Invitable[]> {
  let r: Response;
  try { r = await fetch('/api/persons/invitable', { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline'); }
  if (!r.ok) throw new ApiError(r.status, `http_${r.status}`);
  return (await r.json()) as Invitable[];
}
/** «مراجعة حالة الأقارب»: relatives whose life status is unknown, that the member may see and edit. */
export interface LifeReviewPerson { personId: string; name: string; title: string | null }
export const getLifeReview = () => call<LifeReviewPerson[]>('persons/life-review', 'GET');
/** How many of the member's requests still wait for a decision (the count beside «عرض طلباتي»). */
export async function pendingRequestsCount(): Promise<number> {
  const list = await call<{ state?: string }[]>('governance/requests/mine', 'GET');
  return Array.isArray(list) ? list.filter(x => x?.state === 'pending').length : 0;
}
/** D-313: «علاقاته»: a person's links, each undone when wrong, and a marriage ended. */
export type LinkKind = 'father' | 'mother' | 'child' | 'spouse' | 'milk_mother' | 'milk_child';
export interface PersonRelation { id: string; kind: LinkKind; personId: string; name: string; ended: boolean; disputed: boolean; canFix: boolean }
export type EndReason = 'divorce' | 'khul' | 'death' | 'annulment' | 'unknown';
export interface RelationsApi {
  list: (personId: string) => Promise<PersonRelation[]>;
  remove: (personId: string, relationId: string, reason: string) => Promise<unknown>;
  end: (personId: string, relationId: string, reason: EndReason) => Promise<unknown>;
}
export const memberRelations: RelationsApi = {
  list: id => call<PersonRelation[]>(`persons/${id}/relations`, 'GET'),
  remove: (id, rel, reason) => call(`persons/${id}/relations/${rel}/remove`, 'POST', { reason }),
  end: (id, rel, reason) => call(`persons/${id}/relations/${rel}/end`, 'POST', { reason }),
};

export function relativesErrorText(code: string): string {
  switch (code) {
    case 'gov_pending': return 'أُرسل التعديل للمراجعة حسب إعدادات العائلة، ولن يظهر قبل اعتماده. تابعه في «طلباتي».';
    case 'pending_scope': return 'حتى يتأكد انتسابك تضيف زوجتك أو زوجك وأبناءك فقط.';
    case 'governance_scope': return 'إعدادات العائلة لا تتيح لك هذا التعديل لهذا الشخص. يستطيعه أحد أقاربه الأقرب أو مشرف العائلة.';
    case 'name_invalid': return 'اكتب الاسم بالحروف فقط.';
    case 'death_before_birth': return 'سنة الوفاة قبل سنة الميلاد. راجع السنتين.';
    case 'city_invalid': return 'اختر مدينة من القائمة.';
    case 'year_invalid': return 'السنة غير صحيحة. اكتبها بالأرقام، واختر هجري أو ميلادي.';
    case 'registered_member': return 'هذا القريب انضم إلى قُربى، فهو من يعدّل بياناته. ولقريبه المقرّب أن يسجّل وفاته فقط.';
    case 'edit_in_profile': return 'افتح «عدّل بياناتك» في ملفك أو من بطاقتك في الشجرة.';
    case 'milk_mother_unavailable': return 'تعذّر اختيار هذه المرأة. ابحث مجددًا واختر من الأسماء التي تظهر لك في الشجرة.';
    case 'milk_mother_disputed': return 'صلة الرضاع هذه محل خلاف في الشجرة. راجع مشرف العائلة.';
    case 'father_exists': return 'له أب في الشجرة. لتصحيح النسب اطلب تصحيحًا من المشرف.';
    case 'mother_exists': return 'الأم مسجّلة في الشجرة من قبل، وقد لا تظهر لك إن لم تكن من محارمك. لتصحيحها اطلب تصحيحًا من مشرف العائلة.';
    case 'child_invalid': return 'اختر من أبنائه الذين لم تُسجّل أمهم.';
    case 'mother_invalid': return 'اختر الأم من زوجات أبيه المسجّلات، أو «لا أعرف».';
    case 'parent_missing': return 'أضف أباه أولًا، ثم إخوته.';
    case 'other_parent_invalid': return 'اختر الأم أو الأب من الأزواج المسجّلين.';
    case 'not_fathers_wife': return 'اختر أمه من زوجات أبيه المسجّلات.';
    case 'gender_differs': return 'المكرر والشخص الحقيقي يختلفان ذكرًا وأنثى.';
    case 'registered': return 'هذا الشخص انضم إلى قُربى، فلا يُدمج في غيره.';
    case 'person_invalid': return 'اختر شخصًا آخر.';
    case 'deceased': return 'لا تُرسل دعوة لمن توفي رحمه الله.';
    case 'already_joined': return 'انضم إلى قُربى من قبل.';
    case 'daily_limit': return 'بلغت حد الدعوات اليوم (٥٠ دعوة). أكمل غدًا.';
    case 'too_many_selected': return 'اختر ٢٠ قريبًا على الأكثر في المرة الواحدة.';
    case 'offline': return 'تعذّر الاتصال. تحقق من اتصالك ثم أعد المحاولة.';
    case 'family_invalid': return 'ابحث عن العائلة واخترها مرة أخرى.';
    case 'relative_parent_exists': return 'له والد أو والدة مسجّلة في هذه الصلة. راجع السجل أولًا.';
    case 'relative_already_linked': return 'هذه الصلة مسجّلة من قبل.';
    case 'relative_family_unavailable': return 'هذا السجل مرتبط بعضوية عائلة أو بحساب في قربى.';
    case 'family_by_lineage': return 'أبوه مسجّل في هذه العائلة، فهي عائلته بالنسب.';
    case 'relative_relink_changed': return 'وجدنا سجلًا مطابقًا، لكن بعض العلاقات المسجّلة تحتاج إلى مراجعة قبل الربط.';
    case 'relative_relink_same_tree': return 'السجل المطابق متصل بهذه الشجرة بالفعل. يمكنك مراجعة السجلين من خيار «هذا الشخص مكرر».';
    default: return 'حدث خطأ. أعد المحاولة.';
  }
}
export const waLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// Owner's report: his mother among his father's wives, a duplicate merged, and her husband's children offered.
export const fatherCheck = (id: string) => call<{ father: { personId: string; nasab: string; isMe: boolean; wives: number; likelyMe: boolean } | null }>(`persons/${id}/father-check`, 'GET');
export const motherOptions = (id: string) => call<{ personId: string; name: string }[]>(`persons/${id}/mother-options`, 'GET');
export const addChoices = (id: string) => call<AddChoices>(`persons/${id}/add-options`, 'GET');
export const childOptions = (id: string) => call<{ personId: string; name: string; gender: 'm' | 'f' }[]>(`persons/${id}/child-options`, 'GET');
export const setMother = (id: string, personId: string) => call<{ ok: true }>(`persons/${id}/mother`, 'PUT', { personId });
export const removePerson = (id: string, reason: string) => call<{ state: 'applied' | 'pending' }>(`persons/${id}/remove`, 'POST', { reason });
/** Owner, 2026-11-24: how a removal goes for this member: at once (he added him, or he moderates the family) or after confirmations. */
export const removalMode = (id: string) => call<{ mode: 'direct' | 'moderator' | 'confirm'; blocked: 'registered' | 'has_children' | null }>(`persons/${id}/removal`, 'GET');
/** Owner, 2026-11-25: the family's moderator merges a duplicate at once; everyone else waits for confirmations. */
export const mergeMode = (id: string) => call<{ moderator: boolean }>(`persons/${id}/merge-mode`, 'GET');
export const sameAs = (id: string, personId: string) => call<{ state: string }>(`persons/${id}/same-as`, 'POST', { personId });
