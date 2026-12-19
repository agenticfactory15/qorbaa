import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { CityPicker } from '../locations/CityPicker';
import type { CitySelection } from '../profile/api';
import { Icon } from '../frame/Icon';
import { ApiError } from '../auth/api';
import { RelationsFix } from './RelationsFix';
import { memberRelations, type RelationsApi, addChoices, batchRelatives, type BatchRowResult, prepareRelative, saveRelative, type AddPreview, getFacts, type AddChoices, type Names, prepareInvite, relativesErrorText, setFacts, waLink, type Facts, type PreparedInvite, type RelationKind, type YearV, childOptions, fatherCheck, motherOptions, sameAs, mergeMode, removePerson, removalMode, searchTree, setMother, type SearchHit, relativeFamilies, resolveEditedConnection, type RelativeFamily, leaveFamily } from './api';
import { getProfile } from '../profile/api';
import { askPush } from '../notifications/push';
import { MilkMotherChoice } from './MilkMotherChoice';
import { RelativeFamilyMatch } from './RelativeFamilyMatch';
import { FamilyInviteOption } from './FamilyInviteOption';
import { VEILED_WHY } from '../privacy/veiled';
import { track } from '../frame/analytics';

// «ادعُه» and «أضف قريبًا» from any person in the tree (FR-094, FR-013). WhatsApp is a wa.me link only; the shared text is
// exactly what the member sees and edits (UX-SPEC §4). The personal link must stay in the text.

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : 'unknown');

export function InviteSheet({ invite, onClose }: { invite: PreparedInvite; onClose: () => void }) {
  const [text, setText] = useState(invite.text);
  const [copied, setCopied] = useState<string | null>(null);
  const hasLink = text.includes(invite.link);
  const personal = !!invite.personId;
  const validity = personal ? 'الرابط خاص به، لمرة واحدة، صالح ١٤ يومًا.' : 'يمكن لأكثر من قريب استخدام رابط الشجرة.';
  async function copy() {
    try { await navigator.clipboard.writeText(invite.link); setCopied('✓ نُسخ الرابط'); } catch { setCopied('تعذّر النسخ. انسخ الرابط من النص.'); }
  }
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`رسالة إلى ${invite.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">رسالة إلى {invite.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        <label className="field"><span>نص الرسالة (يمكنك تعديله)</span><textarea className="textarea" value={text} onChange={e => setText(e.target.value)} rows={6} aria-invalid={!hasLink} aria-describedby="inv-hint" /></label>
        <p id="inv-hint" className={hasLink ? 'hint' : 'alert'} role={hasLink ? undefined : 'alert'}>{hasLink ? validity : 'أبقِ رابط الدعوة في النص.'}</p>
        {hasLink
          ? <a className="btn primary" href={waLink(text)} target="_blank" rel="noopener" onClick={() => askPush(`نُخبرك حين ينضم ${invite.name}`)}>أرسل عبر واتساب</a>
          : <button type="button" className="btn primary" aria-disabled="true" disabled>أعد الرابط إلى النص أولًا</button>}
        <button type="button" className="btn quiet" onClick={() => void copy()}>انسخ الرابط</button>
        {copied && <p className="note" role="status">{copied}</p>}
        {personal && <FamilyInviteOption />}
      </div>
    </div>
  );
}

export function InviteButton({ personId, label }: { personId: string; label: string }) {
  const [invite, setInvite] = useState<PreparedInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="btn quiet small" disabled={busy} onClick={async () => {
        setBusy(true); setError(null);
        try { setInvite(await prepareInvite(personId)); } catch (e) { setError(relativesErrorText(codeOf(e))); } finally { setBusy(false); }
      }}>{busy ? 'لحظة…' : label}</button>
      {error && <p className="alert" role="alert">{error}</p>}
      {invite && <InviteSheet invite={invite} onClose={() => setInvite(null)} />}
    </>
  );
}

/**
 * Prototype RelDone «والآن، ادعه لينضم»: the personal invitation is prepared as soon as the result shows (POST /persons/:id/invite);
 * the member edits the text and opens WhatsApp himself. Nothing is opened or sent by itself, and the link must stay in the text.
 */
function InviteCard({ personId, name, female }: { personId: string; name: string; female: boolean }) {
  const [invite, setInvite] = useState<PreparedInvite | null>(null);
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    prepareInvite(personId).then(v => { if (!live) return; if (typeof v?.text === 'string' && typeof v.link === 'string') { setInvite(v); setText(v.text); } else setFailed(true); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [personId, tries]);
  const hasLink = !!invite && text.includes(invite.link);
  return (
    <section className="card flow invite-card" aria-labelledby={`inv-card-${personId}`}>
      <b id={`inv-card-${personId}`}>{female ? 'والآن، ادعها لتنضم' : 'والآن، ادعه لينضم'}</b>
      <p className="hint">{female ? 'ليس لها حساب بعد.' : 'ليس له حساب بعد.'} عدّل النص كما تشاء، ثم شاركه من جوالك عبر واتساب.</p>
      {failed && <>
        <p className="alert" role="alert">تعذّر تجهيز الدعوة الآن.</p>
        <button type="button" className="btn quiet small" onClick={() => setTries(n => n + 1)}>أعد المحاولة</button>
      </>}
      {!invite && !failed && <p className="muted" aria-busy="true">لحظة…</p>}
      {invite && <>
        <label className="field"><span className="sr">نص الدعوة الشخصية</span>
          <textarea className="textarea" rows={4} value={text} onChange={e => setText(e.target.value)} aria-label="نص الدعوة الشخصية" aria-invalid={!hasLink} /></label>
        {!hasLink && <p className="alert" role="alert">أبقِ رابط الدعوة في النص.</p>}
        {hasLink
          ? <a className="btn primary" href={waLink(text)} target="_blank" rel="noopener" onClick={() => { setOpened(true); askPush(`نُخبرك حين ينضم ${name}`); }}>شارك الدعوة عبر واتساب</a>
          : <button type="button" className="btn primary" disabled>أعد الرابط إلى النص أولًا</button>}
        {opened && <p className="hint">فُتحت المشاركة. لا نعرف إن أُرسلت؛ يتغير وضعه حين ينضم.</p>}
      </>}
    </section>
  );
}

const FEMALE_RELATIONS: RelationKind[] = ['mother', 'sister', 'daughter', 'wife', 'milk_mother'];

/** Only what can be added: no second father or mother, and siblings only through a recorded parent. */
const OPTIONS = (gender: 'm' | 'f', has: { father: boolean; mother: boolean }): [RelationKind, string][] => [
  ...(has.father ? [] : [['father', 'أب']] as [RelationKind, string][]), ...(has.mother ? [] : [['mother', 'أم']] as [RelationKind, string][]),
  ...(has.father || has.mother ? [['brother', 'أخ'], ['sister', 'أخت']] as [RelationKind, string][] : []), ['son', 'ابن'], ['daughter', 'بنت'],
  gender === 'm' ? ['wife', 'زوجة'] : ['husband', 'زوج'], ['milk_mother', 'أم من الرضاع'],
];

const SIB_CHOICES: ['both' | 'father' | 'mother', string][] = [['both', 'من أبيه وأمه'], ['father', 'من أبيه فقط'], ['mother', 'من أمه فقط']];
type BatchRow = { relation: RelationKind | ''; given: string; alive: boolean | null | undefined; parent: string | null };
const emptyRow = (): BatchRow => ({ relation: '', given: '', alive: undefined, parent: null });
const BATCH_KINDS: RelationKind[] = ['son', 'daughter', 'brother', 'sister'];

export function AddRelativeSheet({ node, onClose, onAdded, onOpen, initial = null, bulk = false }: { node: { id: string; name: string; gender: 'm' | 'f'; hasFather?: boolean; hasMother?: boolean; spouses?: { id: string; name: string }[] }; onClose: () => void; onAdded: () => void; onOpen?: (id: string, restricted: boolean) => void; initial?: RelationKind | null; bulk?: boolean }) {
  // D-311: the add-relative funnel starts when the sheet opens; the server records each later step (flow_step).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { track('add_relative_step', { step: 'open', bulk }); }, []);
  const [relation, setRelation] = useState<RelationKind | null>(initial);
  const [milkLinked, setMilkLinked] = useState(false);
  const [given, setGiven] = useState('');
  const [family, setFamily] = useState('');
  // #260 F3-06/REC-10: life is never assumed; «لا أعرف» until the member says otherwise.
  const [alive, setAlive] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Awaited<ReturnType<typeof saveRelative>> | null>(null);
  // WP2 (C2): what the addition would do, shown for review; nothing is saved until the member confirms.
  const [review, setReview] = useState<{ body: Record<string, unknown>; preview: AddPreview; mode: 'search' | 'link' | 'new' } | null>(null);
  // Owner's note 23: what the sheet asks about (the father's wives, the husband's children, the parents' marriage).
  const [ch, setCh] = useState<AddChoices | null>(null);
  useEffect(() => { addChoices(node.id).then(setCh, () => setCh(null)); }, [node.id]);
  // Owner, 2026-11-24: «اذا اضفت أم يسألني عن الاب واذا اب يسألني عن الام». Asked each time, never assumed.
  const [pair, setPair] = useState<boolean | null>(null);
  const [motherPick, setMotherPick] = useState<string | null>(null);
  // #260 F3-07/REC-14: a brother or sister is «من أبيه وأمه», «من أبيه فقط» or «من أمه فقط», chosen every time, never assumed.
  const [sibParent, setSibParent] = useState<'both' | 'father' | 'mother' | null>(null);
  const shareFather = sibParent === 'both' || sibParent === 'father';
  const [kidsOf, setKidsOf] = useState<string[]>([]);
  const [sibMother, setSibMother] = useState<string>('unknown'); // with «من أبيه فقط»: another wife of the father, or unknown
  // Owner's note 14: optional details at once.
  const [more, setMore] = useState({ nickname: '', kunya: '', birth: '', bCal: 'hijri_umq' as YearV['calendar'], death: '', dCal: 'hijri_umq' as YearV['calendar'] });
  // Owner's report: before adding «a son» to a wife, offer her husband's children who have no mother recorded.
  const [existing, setExisting] = useState<{ personId: string; name: string; gender: 'm' | 'f' }[]>([]);
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => { if (node.gender === 'f') childOptions(node.id).then(v => setExisting(Array.isArray(v) ? v : []), () => setExisting([])); }, [node.id, node.gender]);
  const offer = relation === 'son' || relation === 'daughter' ? existing.filter(x => x.gender === (relation === 'son' ? 'm' : 'f')) : [];
  // Owner: a father may have two wives, so the child's mother is chosen, never assumed. A woman's only husband is offered first.
  const spouses = node.spouses ?? (Array.isArray(ch?.spouses) ? ch.spouses.map(x => ({ id: x.personId, name: x.name })) : []);
  const [other, setOther] = useState<string | null>(node.gender === 'f' && spouses.length === 1 ? spouses[0]!.id : null);
  // Opened without the tree's spouse list (the profile): her only husband is offered first once the options arrive.
  useEffect(() => {
    if (!node.spouses && node.gender === 'f' && ch?.spouses?.length === 1) setOther(current => current ?? ch.spouses![0]!.personId);
  }, [ch, node.spouses, node.gender]);
  const [familyResults, setFamilyResults] = useState<RelativeFamily[] | null>(null);
  const [selectedFamily, setSelectedFamily] = useState<string | null>(null);
  const [ancestors, setAncestors] = useState<string[]>(['']);
  const [matchPrompt, setMatchPrompt] = useState<'missing' | 'ambiguous' | null>(null);
  // #260 REC-15, owner 2026-12-12: after a refused link to another family's tree, the member may add the relative here
  // without the family name (a local record; a duplicate may result, and the refusal still reveals nothing).
  const [localOffer, setLocalOffer] = useState(false);
  // D-133: the same name is already where this person would go (my wife, my child…): ask before adding a copy.
  const [same, setSame] = useState<{ personId: string; mode: 'search' | 'new' } | null>(null);
  // D-306 (owner report 2026-12-17): «يقول انه موجود» with nothing to open. When the server names the person already
  // linked, he is shown with a way to his card instead of the bare «هذه الصلة مسجّلة من قبل».
  const [known, setKnown] = useState<{ personId: string; restricted: boolean } | null>(null);
  const [notAdded, setNotAdded] = useState(false);
  // Owner, 2026-11-25: when the father is already known (a son of a man; a child of a wife whose husband is chosen) he is shown, never asked.
  const [askFather, setAskFather] = useState(false);
  // Owner report 2026-12-14 (general): when the sheet stays on the same page to ask something more, it says what happened and
  // what to do, by the button, and the part that needs an answer is highlighted and brought into view.
  const [attention, setAttention] = useState<string | null>(null);
  const attentionRef = useRef<HTMLFieldSetElement>(null);
  // Batch add UI (WP2 C2): add several relatives in one preview -> confirm pass.
  const allowedOptions = OPTIONS(node.gender, { father: !!node.hasFather, mother: !!node.hasMother })
    .filter(([k]) => !ch?.allowedRelations || ch.allowedRelations.includes(k));
  const [batchMode, setBatchMode] = useState(bulk);
  const batchKinds = BATCH_KINDS.filter(k => allowedOptions.some(([a]) => a === k));
  const setRow = (idx: number, patch: Partial<BatchRow>) => setBatchRows(cur => cur.map((x, j) => j === idx ? { ...x, ...patch } : x));
  // #260 REC-02: children or siblings only; each row states its relation, parent and life explicitly (nothing preselected).
  const [batchRows, setBatchRows] = useState<BatchRow[]>([emptyRow()]);
  const [batchPreview, setBatchPreview] = useState<{ payload: Record<string, unknown>[]; rows: BatchRowResult[] } | null>(null);
  const [batchDone, setBatchDone] = useState<BatchRowResult[] | null>(null);
  // What was sent at the confirmation (with each row's fingerprint): the retry re-sends only rows that were held.
  const [batchSent, setBatchSent] = useState<Record<string, unknown>[]>([]);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  // Prototype RelDone / BulkDone: how much the save raised the member's own completion (the index before is read when the sheet opens).
  const [before, setBefore] = useState<number | null>(null);
  const [gain, setGain] = useState(0);
  useEffect(() => { getProfile().then(v => setBefore(typeof v?.completion?.percent === 'number' ? v.completion.percent : null), () => setBefore(null)); }, []);
  async function measureGain() {
    if (before === null) return;
    try { const v = await getProfile(); const now = v?.completion?.percent; if (typeof now === 'number') { setGain(Math.max(0, now - before)); setBefore(now); } else setGain(0); } catch { setGain(0); }
  }
  // Sent for approval (the family's rules): the sheet says so and points at «طلباتي» instead of closing silently.
  const [sentForReview, setSentForReview] = useState(false);
  const batchReady = batchRows.length > 0 && batchRows.every(r => r.relation && r.given.trim() && r.parent && r.alive !== undefined);
  const existingInCategory = relation ? ch?.existingByCategory?.[relation] ?? [] : [];
  const sibling = relation === 'brother' || relation === 'sister';
  const child = relation === 'son' || relation === 'daughter';
  const fatherWives = relation === 'mother' && ch?.father && Array.isArray(ch.otherWivesOfFather) ? ch.otherWivesOfFather : [];
  const pickedWife = fatherWives.find(w => w.personId === motherPick) ?? null;
  const pairAsked = !pickedWife && ((relation === 'mother' && !!ch?.father) || (relation === 'father' && !!ch?.mother));
  const ownKids = relation === 'wife' ? ch?.motherlessChildren ?? [] : relation === 'husband' ? ch?.fatherlessChildren ?? [] : [];
  const sibChoices = SIB_CHOICES.filter(([v]) => v === 'both' ? node.hasFather && node.hasMother : v === 'father' ? node.hasFather : node.hasMother);
  const unanswered = (fatherWives.length > 0 && motherPick === null) || (pairAsked && pair === null) || (sibling && sibParent === null);
  // Owner, 2026-12-01: a relative on the father's line (his father, his son or daughter, a brother or sister through the
  // father) belongs to the same family, so his family name is never asked; it is asked for a wife, a husband, a mother.
  const inherited = relation === 'father' || (sibling && !!node.hasFather && shareFather) || (child && node.gender === 'm')
    || (child && node.gender === 'f' && !!other && ch?.spouseFamilyKnown?.[other] !== false);
  // Owner report 2026-12-13: a brother or sister through the father has a known father too, so his name is not asked.
  const fatherName = relation === 'son' || relation === 'daughter' ? (node.gender === 'm' ? node.name : other ? spouses.find(sp => sp.id === other)?.name ?? null : null)
    : sibling && shareFather && node.hasFather ? ch?.father?.name ?? null : null;
  const fatherKnown = !!fatherName && !askFather;
  function clearMatch() { setMatchPrompt(null); setError(null); setSame(null); setKnown(null); setNotAdded(false); setLocalOffer(false); }
  async function submit(e: FormEvent | null, mode: 'search' | 'link' | 'new' = 'search', sameNameOk = false, local = false) {
    e?.preventDefault();
    if (!relation || !given.trim() || busy || unanswered) return;
    setBusy(true); clearMatch(); setAttention(null);
    if (local) { setFamily(''); setSelectedFamily(''); setFamilyResults(null); }
    const fam = local ? '' : family;
    const famId = local ? '' : selectedFamily;
    const yr = (y: string, c: YearV['calendar']): YearV | null => (y.trim() ? { calendar: c, year: Number(toLatin(y.trim())) } : null);
    const options = {
      match: mode, ...(sibling ? { shareFather } : {}), ancestors: ancestors.slice(2), ...(sameNameOk ? { sameNameOk: true } : {}),
      ...(famId && !inherited ? { familyId: famId } : {}),
      ...(pairAsked ? { spouseOfParent: pair === true } : {}),
      ...((relation === 'wife' || relation === 'husband') && kidsOf.length ? { children: kidsOf } : {}),
      ...(sibling ? { siblingMother: sibParent === 'father' ? sibMother : 'same' } : {}),
      ...(more.nickname.trim() ? { nickname: more.nickname.trim() } : {}), ...(more.kunya.trim() ? { kunya: more.kunya.trim() } : {}),
      ...(more.birth.trim() ? { birth: yr(more.birth, more.bCal) } : {}), ...(alive === false && more.death.trim() ? { death: yr(more.death, more.dCal) } : {}),
    };
    try {
      if (!inherited && fam.trim() && famId === null) {
        const choices = await relativeFamilies(node.id, fam);
        setFamilyResults(choices);
        if (choices.length) {
          setAttention(`وجدنا ${choices.length === 1 ? 'عائلة بهذا الاسم' : 'أكثر من عائلة بهذا الاسم'} في قُربى. اختر عائلته في الخانة المظلَّلة، ثم اضغط «أضف» مرة أخرى.`);
          requestAnimationFrame(() => { attentionRef.current?.scrollIntoView?.({ block: 'center' }); attentionRef.current?.querySelector('input')?.focus(); });
          return;
        }
        setSelectedFamily('');
        // With no directory family to select, keep the surname as local name metadata.
      }
      const prepared = await prepareRelative(node.id, relation, { given, family: inherited ? undefined : fam || undefined,
        father: fatherKnown && (ancestors.length > 1 || sibling) ? fatherName : ancestors[0], grandfather: ancestors[1] }, alive, child ? other : null, options);
      if (prepared.preview.outcome === 'ask_more_names') {
        const index = typeof prepared.preview.ask === 'number' ? prepared.preview.ask - 2 : Math.max(1, ancestors.length);
        if (index === 0) { setAskFather(true); setAttention('نحتاج اسم أبيه لنعرف من تقصد. اكتبه في خانة «اسم الأب»، ثم اضغط «أضف» مرة أخرى.'); }
        else {
          setAncestors(current => current.length > index ? current : [...current, ...Array<string>(index + 1 - current.length).fill('')]);
          setError('أكمل اسمًا آخر للتمييز بين السجلات.');
        }
        return;
      }
      setReview({ ...prepared, mode });
    } catch (err) { failed(err, mode); } finally { setBusy(false); }
  }
  async function confirmReview() {
    if (!review || busy) return;
    setBusy(true); setError(null);
    try { setAdded(await saveRelative(node.id, review.body, review.preview.fingerprint)); setReview(null); onAdded(); void measureGain(); }
    catch (err) {
      const mode = review.mode;
      setReview(null);
      if (codeOf(err) === 'gov_pending') setSentForReview(true);
      else if (codeOf(err) === 'stale_preview') setError('تغيّرت البيانات منذ المراجعة. راجع الإضافة من جديد.');
      else failed(err, mode);
    } finally { setBusy(false); }
  }
  const linkFamilyName = () => (familyResults?.find(x => x.id === selectedFamily)?.name ?? family.trim()).replace(/^عائلة\s+/, '');
  function failed(err: unknown, mode: 'search' | 'link' | 'new') {
    {
      if (err instanceof ApiError && err.code === 'same_name' && typeof err.detail.personId === 'string' && mode !== 'link') {
        setSame({ personId: err.detail.personId, mode });
      } else if (err instanceof ApiError && err.code === 'relative_already_linked' && typeof err.detail.personId === 'string') {
        setKnown({ personId: err.detail.personId, restricted: err.detail.restricted === true });
      } else if (err instanceof ApiError && err.code === 'relative_match_missing') {
        if (!inherited && (family.trim() || selectedFamily)) {
          setMatchPrompt(null);
          // #260 REC-15: the server answers the same for an absent or a protected record (never leaked). The block stops a
          // duplicate in another family's tree; the user is told what he can do, not left at a bare refusal.
          // Owner, 2026-12-13: say plainly that the family was found but not the person, so he is not linked to it.
          const famName = (familyResults?.find(x => x.id === selectedFamily)?.name ?? family.trim()).replace(/^عائلة\s+/, '');
          // Owner report 2026-12-13: «add the grandfather» comes with the field to add him, and a woman is spoken of as one.
          const she = !!relation && FEMALE_RELATIONS.includes(relation);
          const hasGrand = !!ancestors[1]?.trim();
          if (!hasGrand) setAncestors(current => current.length > 1 ? current : [...current, '']);
          setError(`وجدنا ${famName ? `عائلة ${famName}` : 'العائلة'} في قُربى، لكن لم نجد ${given.trim()} فيها، فلم ${she ? 'تُربط' : 'يُربط'} بشجرتها ولن ${she ? 'تُربط' : 'يُربط'} بها.${hasGrand ? '' : ` إن كنت تعرف اسم ${she ? 'جدها' : 'جده'} فأضفه في حقل «اسم الجد» وأعد المحاولة.`}`);
          setLocalOffer(true);
        } else setMatchPrompt('missing');
      }
      else if (err instanceof ApiError && err.code === 'relative_ask_name') {
        const index = typeof err.detail.ask === 'number' ? err.detail.ask - 2 : null;
        if (index === 0) { setAskFather(true); setAttention('نحتاج اسم أبيه لنعرف من تقصد. اكتبه في خانة «اسم الأب»، ثم اضغط «أضف» مرة أخرى.'); } // the server could not tell the line from what is known: only then ask
        if (index === null) setMatchPrompt('ambiguous');
        else {
          setAncestors(current => current.length > index ? current : [...current, ...Array<string>(index + 1 - current.length).fill('')]);
          setError('أكمل اسمًا آخر للتمييز بين السجلات.');
        }
      }
      else if (codeOf(err) === 'gov_pending') onClose(); // #152: sent for approval; the frame says so
      else setError(relativesErrorText(codeOf(err)));
    }
  }
  async function chooseFathersWife(w: { personId: string; name: string }) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await setMother(node.id, w.personId); setAdded({ personId: w.personId, name: w.name, alive: null, matched: true }); onAdded(); }
    catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  async function previewBatch(e: FormEvent) {
    e.preventDefault();
    if (busy || !batchReady) return;
    setBusy(true); setError(null); setBatchDone(null);
    // #260 REC-02/REC-14: each row carries exactly what was chosen: the other parent of a child only when named,
    // a sibling's shared parents only as stated, and life as true / false / null.
    const payload = batchRows.map(r => {
      const sib = r.relation === 'brother' || r.relation === 'sister';
      return {
        relation: r.relation, name: { given: r.given.trim() }, alive: r.alive ?? null,
        ...(!sib && r.parent && r.parent !== 'unknown' ? { otherParent: r.parent } : {}),
        options: { match: 'search', ...(sib ? { shareFather: r.parent === 'both' || r.parent === 'father', siblingMother: r.parent === 'father' ? 'unknown' : 'same' } : {}) },
      };
    });
    try {
      const res = await batchRelatives(node.id, { rows: payload });
      setBatchPreview({ payload, rows: res.rows });
    } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  async function confirmBatch() {
    if (!batchPreview || busy) return;
    setBusy(true); setError(null);
    const rows = batchPreview.payload.map((p, i) => {
      const fp = batchPreview.rows[i]?.fingerprint;
      return fp ? { ...p, fingerprint: fp } : p;
    });
    try {
      const res = await batchRelatives(node.id, { confirm: true, rows });
      setBatchDone(res.rows);
      setBatchSent(rows);
      setRetryNote(null);
      setBatchPreview(null);
      if (res.rows.some(r => r.status === 'saved')) { onAdded(); void measureGain(); }
    } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  // «أعد محاولة الصفوف غير المكتملة»: only the held rows go again; a saved row is never re-sent, so nothing repeats.
  async function retryHeld() {
    if (!batchDone || busy) return;
    const idx = batchDone.map((r, i) => (r.status === 'held' ? i : -1)).filter(i => i >= 0);
    if (!idx.length) return;
    setBusy(true); setError(null);
    try {
      const res = await batchRelatives(node.id, { confirm: true, rows: idx.map(i => batchSent[i]!) });
      const next = batchDone.map((r, i) => { const at = idx.indexOf(i); return at >= 0 && res.rows[at] ? res.rows[at]! : r; });
      const newly = idx.filter((i, at) => res.rows[at]?.status === 'saved').length;
      setBatchDone(next);
      setRetryNote(newly ? `حُفظ ${toArabicDigits(newly)} ${newly === 1 ? 'صف' : 'صفوف'}، ولم يتكرر أي صف محفوظ.` : 'لا جديد: الصف المعلّق ينتظر استكمال المطابقة. لم يتكرر أي صف محفوظ.');
      if (newly) { onAdded(); void measureGain(); }
    } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
  }
  const BATCH_STATUS_LABEL: Record<NonNullable<BatchRowResult['status']>, string> = {
    saved: 'تمت الإضافة',
    gov_request: 'أُرسلت للمراجعة',
    review: 'يحتاج استكمال المطابقة',
    held: 'معلّق: يعتمد على صف لم تكتمل مطابقته',
    refused: 'لم تُقبل الإضافة',
  };
  const OUTCOME_LABEL: Record<string, string> = {
    will_create: 'سيُضاف سجل جديد',
    will_link_existing: 'سيُربط بسجل موجود',
    will_link_other_family: 'سيُربط بعائلة أخرى',
    will_request_link: 'يُرسل طلب ربط للعائلة الأخرى',
    possible_family_not_person: 'عائلة محتملة فقط',
    needs_approval: 'يحتاج موافقة',
    not_allowed: 'غير مسموح',
    ask_more_names: 'يحتاج اسمًا إضافيًا',
    already_linked: 'مرتبط من قبل',
  };
  const SAME_WHERE: Partial<Record<RelationKind, string>> = { mother: 'زوجة لأبيه', wife: 'زوجة له', husband: 'زوج لها', son: 'ابن له', daughter: 'بنت له', brother: 'أخ له', sister: 'أخت له' };
  const of = node.gender === 'f' ? 'لـ' : 'لـ';
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`أضف قريبًا ${of}${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">أضف قريبًا {of}{node.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res">
        {milkLinked ? (
          <div className="flow">
            <p className="note" role="status">سُجّلت صلة الرضاع.</p>
            <button type="button" className="btn primary" onClick={onClose}>تم</button>
          </div>
        ) : batchMode ? (
          <div className="flow">
            <button type="button" className="btn quiet small" onClick={() => { setBatchMode(false); setBatchPreview(null); setBatchDone(null); setError(null); }}>رجوع للإضافة الفردية</button>
            {batchDone ? (
              <div className="flow">
                <h3 className="title">نتيجة كل صف</h3>
                <ul className="bulk-res">
                  {batchDone.map((r, i) => (
                    <li key={i} className={`card flow res-${r.status ?? 'unknown'}`}>
                      <p className="bulk-line"><b>{batchRows[i]?.given ?? `#${i + 1}`}</b><span>{r.status ? BATCH_STATUS_LABEL[r.status] : 'غير معروف'}</span></p>
                      {r.status === 'saved' && r.personId && !r.hiddenFromYou && batchRows[i]?.alive !== false && (
                        <InviteButton personId={r.personId} label={`ادعُ ${batchRows[i]!.given} الآن`} />
                      )}
                    </li>
                  ))}
                </ul>
                {gain > 0 && <p className="m-proof">{`+${toArabicDigits(gain)}٪ في اكتمال بياناتك`}</p>}
                {error && <p className="alert" role="alert">{error}</p>}
                {batchDone.some(r => r.status === 'held') && <button type="button" className="btn primary" disabled={busy} onClick={() => void retryHeld()}>{busy ? 'جارٍ المحاولة…' : 'أعد محاولة الصفوف غير المكتملة'}</button>}
                {retryNote && <p className="note" role="status">{retryNote}</p>}
                <button type="button" className="btn quiet" onClick={() => { setBatchDone(null); setBatchRows([emptyRow()]); setGain(0); setRetryNote(null); }}>إضافة دفعة جديدة</button>
                <a className="btn quiet small" href="/relatives">أقاربي</a>
              </div>
            ) : batchPreview ? (
              <div className="flow">
                <h3 className="title">راجع قبل الحفظ</h3>
                <ul className="flow">
                  {batchPreview.rows.map((r, i) => (
                    <li key={i} className="card flow">
                      <p className="note"><b>{batchRows[i]?.given ?? `#${i + 1}`}</b> · {r.relationText ?? ''} · {r.outcome ? (OUTCOME_LABEL[r.outcome] ?? 'للمراجعة') : ''}</p>
                    </li>
                  ))}
                </ul>
                <p className="hint">لم يُحفظ شيء بعد. الحفظ بعد التأكيد فقط.</p>
                {error && <p className="alert" role="alert">{error}</p>}
                <div className="row-btns">
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void confirmBatch()}>{busy ? 'جارٍ الحفظ…' : 'أكّد الدفعة'}</button>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => setBatchPreview(null)}>عدّل القائمة</button>
                </div>
              </div>
            ) : (
              <form className="flow" onSubmit={previewBatch} noValidate>
                <p className="hint">لكل صف صلته و{node.gender === 'm' ? 'أمه' : 'أبوه'} أو صلته بالوالدين وحالته، دون اختيار مسبق.</p>
                {batchRows.map((row, idx) => {
                  const sib = row.relation === 'brother' || row.relation === 'sister';
                  const parents: [string, string][] = !row.relation ? []
                    : sib ? SIB_CHOICES.filter(([v]) => v === 'both' ? node.hasFather && node.hasMother : v === 'father' ? node.hasFather : node.hasMother)
                    : [...spouses.map(sp => [sp.id, sp.name] as [string, string]), ['unknown', 'لا أعرف']];
                  return (
                    <div key={idx} className="card flow" data-testid="batch-row" role="group" aria-label={`الصف ${toArabicDigits(idx + 1)}`}>
                      <label className="field">
                        <span>الصلة</span>
                        <select value={row.relation} onChange={e => setRow(idx, { relation: e.target.value as RelationKind | '', parent: null })}>
                          <option value="">اختر</option>
                          {batchKinds.map(k => <option key={k} value={k}>{allowedOptions.find(([a]) => a === k)![1]}</option>)}
                        </select>
                      </label>
                      <label className="field">
                        <span>الاسم الأول</span>
                        <input value={row.given} onChange={e => setRow(idx, { given: e.target.value })} autoComplete="off" />
                      </label>
                      {row.relation && (
                        <fieldset className="choice">
                          <legend>{sib ? 'من؟' : node.gender === 'm' ? 'الأم' : 'الأب'}</legend>
                          {parents.map(([v, l]) => <label key={v} className="choice-item"><input type="radio" name={`bp-${idx}`} checked={row.parent === v} onChange={() => setRow(idx, { parent: v })} /><span>{l}</span></label>)}
                        </fieldset>
                      )}
                      <fieldset className="choice">
                        <legend>الحالة</legend>
                        {([[true, 'على قيد الحياة'], [false, 'متوفى، رحمه الله'], [null, 'غير محدد']] as const).map(([v, l]) => (
                          <label key={String(v)} className="choice-item"><input type="radio" name={`bl-${idx}`} checked={row.alive === v} onChange={() => setRow(idx, { alive: v })} /><span>{l}</span></label>
                        ))}
                      </fieldset>
                      {batchRows.length > 1 && <button type="button" className="btn quiet small" onClick={() => setBatchRows(cur => cur.filter((_, j) => j !== idx))}>احذف الصف</button>}
                    </div>
                  );
                })}
                <button type="button" className="btn quiet small" onClick={() => setBatchRows(cur => [...cur, emptyRow()])}>أضف صفًا</button>
                {error && <p className="alert" role="alert">{error}</p>}
                <button type="submit" className="btn primary" disabled={busy || !batchReady}>{busy ? 'جارٍ المعاينة…' : 'معاينة الدفعة'}</button>
              </form>
            )}
          </div>
        ) : sentForReview ? (
          <div className="flow">
            <h3 className="title">أُرسلت للمراجعة</h3>
            <p className="lead">{given.trim() ? `${given.trim()}: ` : ''}تحتاج هذه الإضافة موافقة وفق قواعد العائلة، ولن تظهر في الشجرة قبل اعتمادها.</p>
            <p className="hint">يراجعها مشرفو العائلة، وتجدها في طلباتك حتى يُبتّ فيها.</p>
            <a className="btn primary" href="/requests">عرض طلباتي</a>
            <button type="button" className="btn quiet" onClick={onClose}>تم</button>
          </div>
        ) : added ? (
          <div className="flow">
            <h3 className="title">{relation === 'milk_mother' ? 'سُجّلت صلة الرضاع' : added.linkRequest ? 'أُرسل طلب الربط' : added.matched ? 'رُبطت الصلة بالسجل الموجود' : 'تمت الإضافة'}</h3>
            <p className="note" role="status">{relation === 'milk_mother' ? 'سُجّلت صلة الرضاع.' : added.linkRequest
              ? `أُضيف ${added.name} إلى شجرتك، وأُرسل طلب الربط إلى عائلة ${linkFamilyName()} لتتحقق منه. يصلك إشعار حين تُجيب.`
              : added.matched ? 'رُبطت الصلة بالسجل الموجود.' : `أُضيف ${added.name} إلى الشجرة.`}</p>
            {gain > 0 && <p className="m-proof">{`+${toArabicDigits(gain)}٪ في اكتمال بياناتك`}</p>}
            {added.hiddenFromYou && <p className="hint">تظهر لك في الشجرة باسم «كريمة». {VEILED_WHY}</p>}
            {added.limited && <a className="btn quiet" href="/tree/family-connections">عرض الأقارب المقرّبين عبر العائلات</a>}
            {added.personId && !added.hiddenFromYou && added.alive !== false && relation !== 'milk_mother'
              && <InviteCard personId={added.personId} name={added.name} female={!!relation && FEMALE_RELATIONS.includes(relation)} />}
            {added.alive === false && <p className="hint">رحمه الله. لا تُرسل دعوة لمن توفي.</p>}
            <button type="button" className="btn quiet" onClick={() => { setAdded(null); setGiven(''); setFamily(''); setFamilyResults(null); setSelectedFamily(null); setAncestors(['']); setAskFather(false); setRelation(null); setPair(null); setMotherPick(null); setKidsOf([]); setSibParent(null); setAlive(null); setGain(0); }}>أضف قريبًا آخر</button>
            <a className="btn quiet small" href="/relatives">أقاربي</a>
          </div>
        ) : review ? (
          <div className="flow">
            <h3 className="subtitle">راجع الصلة قبل الحفظ</h3>
            <p className="note"><b>{given}</b> · {review.preview.relationText}{alive === false ? ' · متوفى رحمه الله' : ''}</p>
            {review.preview.outcome === 'will_link_existing' && <p className="note">وجدنا سجلًا مطابقًا. تُربط الصلة به، ولا يُنشأ سجل مكرر.</p>}
            {review.preview.outcome === 'will_link_other_family' && <p className="note">وجدنا سجله في شجرة عائلته الأصلية. تُربط الصلة بسجله بدل إنشاء سجل جديد، ويبقى في شجرة عائلته.</p>}
            {/* D-293: a link between two families needs acceptance from both sides. */}
            {review.preview.outcome === 'will_request_link' && <p className="note">{`يُضاف ${given.trim()} في شجرتك، ويُرسل طلب ربط إلى عائلة ${linkFamilyName()} لتتحقق منه. يتم الربط بشجرتها بعد قبولها.`}</p>}
            {review.preview.outcome === 'possible_family_not_person' && <p className="note">طُوبقت العائلة المحتملة فقط ولم يُعثر على سجل مؤكد للشخص بعد؛ عند التأكيد يُحفظ سجل محلي ويمكن ربطه لاحقًا.</p>}
            {review.preview.needsApproval && <p className="note">تحتاج هذه الإضافة موافقة وفق قواعد العائلة، فتُرسل للمراجعة بعد التأكيد.</p>}
            <div className="row-btns">
              <button type="button" className="btn primary" disabled={busy} onClick={confirmReview}>
                {review.preview.outcome === 'will_link_existing' || review.preview.outcome === 'will_link_other_family' ? 'أكّد الربط'
                  : review.preview.outcome === 'will_request_link' ? 'أضف وأرسل طلب الربط' : 'أكّد الإضافة'}</button>
              {review.preview.outcome === 'will_link_existing' && review.mode === 'search' && (
                <button type="button" className="btn quiet" disabled={busy} onClick={() => { setReview(null); void submit(null, 'new'); }}>أضف شخصًا آخر بهذا الاسم</button>)}
              <button type="button" className="btn quiet" disabled={busy} onClick={() => setReview(null)}>عدّل البيانات</button>
            </div>
            <p className="hint">لم يُحفظ شيء بعد. الحفظ بعد التأكيد فقط.</p>
          </div>
        ) : (
          <form className="flow" onSubmit={submit} noValidate>
            <button type="button" className="btn quiet small" onClick={() => { setBatchMode(true); setError(null); }}>إضافة عدة أقارب دفعة واحدة</button>
            <fieldset className="choice chips">
              <legend>صلته بـ{node.name}</legend>
              {allowedOptions.map(([k, l]) => (
                <label key={k} className="chip-item"><input type="radio" name="rel" checked={relation === k} onChange={() => { setRelation(k); setPair(null); setMotherPick(null); setKidsOf([]); clearMatch(); }} /><span>{l}</span></label>
              ))}
            </fieldset>
            {existingInCategory.length > 0 && (
              <div className="added-in-category" role="region" aria-label="المضافون">
                <span className="added-label">المضافون</span>
                <ul>{existingInCategory.map(x => <li key={x.personId ?? x.name}>{x.name}</li>)}</ul>
              </div>
            )}
            {!node.hasFather && !node.hasMother && <p className="hint">لإضافة إخوة {node.name} أضف أباه أو أمه أولًا.</p>}
            {relation && ['mother', 'sister', 'daughter', 'wife', 'milk_mother'].includes(relation) && (
              <p className="note">يظهر اسمها في الشجرة لمن تسمح لهم إعدادات خصوصيتها. ويظهر سجلها باسم «كريمة» لبقية أقاربها الموثّقين ما دامت حية، وبعد وفاتها يظهر اسمها لهم جميعًا.</p>
            )}
            {offer.length > 0 && (
              <div className="card flow" role="region" aria-label="من أبناء زوجها">
                <p className="lead">هل {relation === 'son' ? 'هو' : 'هي'} من {relation === 'son' ? 'أبناء' : 'بنات'} زوجها المسجّلين في الشجرة؟</p>
                {offer.map(x => (
                  <button key={x.personId} type="button" className="btn quiet" disabled={busy} onClick={async () => {
                    setBusy(true); setError(null);
                    try { await setMother(x.personId, node.id); setLinked(x.name); onAdded(); } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
                  }}>نعم، {relation === 'son' ? 'هو' : 'هي'} {x.name}</button>
                ))}
                <p className="hint">وإلا فاكتب الاسم أدناه لإضافة {relation === 'son' ? 'ابن' : 'بنت'} {`جديد${relation === 'son' ? '' : 'ة'}.`}</p>
              </div>
            )}
            {matchPrompt && (
              <div className="card flow" role="status">
                <p>{matchPrompt === 'ambiguous' ? 'الأسماء المتاحة لا تكفي لاختيار سجل واحد.'
                  : !inherited && (family.trim() || selectedFamily) ? 'تعذّر الربط بالبيانات المدخلة. راجع اسم العائلة والأسماء التي تعرفها.'
                  : 'لم نجد سجلًا مطابقًا. يمكنك إضافة القريب هنا.'}</p>
                {(inherited || (!family.trim() && !selectedFamily)) &&
                  <button type="button" className="btn primary" disabled={busy} onClick={() => void submit(null, 'new')}>أضف القريب الآن</button>}
              </div>
            )}
            {localOffer && (
              <div className="card flow" role="status">
                {(() => { const f = !!relation && ['mother', 'wife', 'daughter', 'sister'].includes(relation); return <>
                  <p className="hint">{f ? 'أو أضفها في شجرتك دون اسم العائلة. قد يصبح لها سجلان مكرران إن كانت مسجّلة في شجرة عائلتها، ويمكن دمجهما لاحقًا.'
                    : 'أو أضفه في شجرتك دون اسم العائلة. قد يصبح له سجلان مكرران إن كان مسجّلًا في شجرة عائلته، ويمكن دمجهما لاحقًا.'}</p>
                  <button type="button" className="btn quiet" disabled={busy} onClick={() => void submit(null, 'new', false, true)}>{f ? 'أضفها دون اسم العائلة' : 'أضفه دون اسم العائلة'}</button>
                </>; })()}
              </div>
            )}
            {same && relation && (() => {
              const f = ['mother', 'wife', 'daughter', 'sister'].includes(relation);
              return <div className="card flow" role="alertdialog" aria-label="الاسم موجود">
                <p className="lead">{`في الشجرة ${SAME_WHERE[relation] ?? ''} ${f ? 'اسمها' : 'اسمه'} «${given.trim()}». ${relation === 'mother' ? 'هل هي أمه؟' : f ? 'هل هي الشخص نفسه؟' : 'هل هو الشخص نفسه؟'}`}</p>
                {relation === 'mother'
                  ? <button type="button" className="btn primary" disabled={busy} onClick={async () => {
                      setBusy(true); setError(null);
                      try { await setMother(node.id, same.personId); setSame(null); setLinked(node.name); onAdded(); } catch (err) { setError(relativesErrorText(codeOf(err))); } finally { setBusy(false); }
                    }}>نعم، هي أمه</button>
                  : <button type="button" className="btn primary" onClick={() => { setSame(null); setNotAdded(true); }}>{f ? 'نعم، هي نفسها، لا تضفها' : 'نعم، هو نفسه، لا تضفه'}</button>}
                <button type="button" className="btn quiet" disabled={busy} onClick={() => void submit(null, same.mode, true)}>{relation === 'mother' ? 'لا، أمه امرأة أخرى بالاسم نفسه' : 'لا، شخص آخر بالاسم نفسه، أضفه'}</button>
              </div>;
            })()}
            {known && (
              <div className="card flow" role="status">
                <p className="lead">{`${given.trim() || 'هذا الشخص'} مسجّل في الشجرة من قبل بهذه الصلة، فلم نُضفه مرة أخرى.`}</p>
                {onOpen && <button type="button" className="btn primary" onClick={() => { const k = known; setKnown(null); onClose(); onOpen(k.personId, k.restricted); }}>افتح بطاقته</button>}
              </div>
            )}
            {notAdded && <p className="note" role="status">لم نُضف أحدًا، فهو مسجّل في الشجرة من قبل.</p>}
            {linked && <p className="note" role="status">{linked === node.name ? `سُجّلت أمًّا لـ${node.name}.` : `سُجّلت ${node.name} أمًّا لـ${linked}.`}</p>}
            {relation === 'milk_mother' && <MilkMotherChoice childId={node.id} addingNew={false}
              onLinked={() => { setMilkLinked(true); onAdded(); }} />}
            {(relation === 'son' || relation === 'daughter') && spouses.length > 0 && (
              <fieldset className="choice">
                <legend>{node.gender === 'm' ? `من أمه؟` : 'من أبوه؟'}</legend>
                {spouses.map(sp => <label key={sp.id} className="choice-item"><input type="radio" name="other" checked={other === sp.id} onChange={() => { setOther(sp.id); clearMatch(); }} /><span>{sp.name}</span></label>)}
                <label className="choice-item"><input type="radio" name="other" checked={other === null} onChange={() => { setOther(null); clearMatch(); }} /><span>{node.gender === 'm' ? 'زوجة أخرى غير مسجّلة، أو لا أعرف' : 'لا أعرف'}</span></label>
              </fieldset>
            )}
            {fatherWives.length > 0 && (
              <fieldset className="choice">
                <legend>هل أمه إحدى زوجات أبيه المسجّلات؟</legend>
                {fatherWives.map(w => <label key={w.personId} className="choice-item"><input type="radio" name="mother-pick" checked={motherPick === w.personId}
                  onChange={() => { setMotherPick(w.personId); clearMatch(); }} /><span>نعم، {w.name}</span></label>)}
                <label className="choice-item"><input type="radio" name="mother-pick" checked={motherPick === ''} onChange={() => { setMotherPick(''); clearMatch(); }} /><span>لا، امرأة أخرى</span></label>
              </fieldset>
            )}
            {pickedWife && (
              <div className="flow">
                <p className="hint">تُسجَّل {pickedWife.name} أمًّا لـ{node.name} دون إضافة سجل جديد.</p>
                {error && <p className="alert" role="alert">{error}</p>}
                <button type="button" className="btn primary" disabled={busy} onClick={() => void chooseFathersWife(pickedWife)}>{busy ? 'لحظة…' : `سجّل ${pickedWife.name} أمًّا لـ${node.name}`}</button>
              </div>
            )}
            {pairAsked && (
              <fieldset className="choice">
                <legend>{relation === 'mother' ? `هل هي زوجة أبيه${ch?.father?.name ? ` ${ch.father.name}` : ''}؟` : `هل هو زوج أمه${ch?.mother?.name ? ` ${ch.mother.name}` : ''}؟`}</legend>
                <label className="choice-item"><input type="radio" name="pair" checked={pair === true} onChange={() => { setPair(true); clearMatch(); }} /><span>{relation === 'mother' ? 'نعم، زوجته' : 'نعم، زوجها'}</span></label>
                <label className="choice-item"><input type="radio" name="pair" checked={pair === false} onChange={() => { setPair(false); clearMatch(); }} /><span>لا، أو لا أعرف</span></label>
              </fieldset>
            )}
            {(relation === 'wife' || relation === 'husband') && ownKids.length > 0 && (
              <fieldset className="choice">
                <legend>{relation === 'wife' ? `أبناء ${node.name} منها` : `أبناء ${node.name} منه`}</legend>
                <p className="hint">اختر من تعرف، أو اتركها كلها فارغة.</p>
                {ownKids.map(k => (
                  <label key={k.personId} className="choice-item"><input type="checkbox" checked={kidsOf.includes(k.personId)} onChange={e => setKidsOf(e.target.checked ? [...kidsOf, k.personId] : kidsOf.filter(x => x !== k.personId))} /><span>{k.name}</span></label>
                ))}
              </fieldset>
            )}
            {(relation === 'wife' || relation === 'husband') && (ch?.childrenWithOtherParent ?? 0) > 0 && (
              <p className="hint">{relation === 'wife' ? 'الأبناء الذين سُجّلت أمهاتهم لا يظهرون هنا.' : 'الأبناء الذين سُجّل آباؤهم لا يظهرون هنا.'}</p>
            )}
            {sibling && (
              <fieldset className="choice">
                <legend>{relation === 'brother' ? 'أخوه من؟' : 'أخته من؟'}</legend>
                {sibChoices.map(([v, l]) => <label key={v} className="choice-item"><input type="radio" name="sibp" checked={sibParent === v}
                  onChange={() => { setSibParent(v); setSibMother('unknown'); clearMatch(); }} /><span>{l}</span></label>)}
              </fieldset>
            )}
            {sibling && sibParent === 'father' && ch?.father && ch.otherWivesOfFather.length > 0 && (
              <fieldset className="choice">
                <legend>{relation === 'brother' ? 'أمه' : 'أمها'}</legend>
                {ch.otherWivesOfFather.map(w => <label key={w.personId} className="choice-item"><input type="radio" name="sibm" checked={sibMother === w.personId} onChange={() => setSibMother(w.personId)} /><span>{w.name}، زوجة أبيه الأخرى</span></label>)}
                <label className="choice-item"><input type="radio" name="sibm" checked={sibMother === 'unknown'} onChange={() => setSibMother('unknown')} /><span>أم أخرى، أو لا أعرف</span></label>
              </fieldset>
            )}
            {!pickedWife && <>
              <label className="field"><span>الاسم الأول</span><input value={given} onChange={e => { setGiven(e.target.value); clearMatch(); }} autoComplete="off" /></label>
              {/* Owner report 2026-12-13: first name, then father, then family, then further names. */}
              {ancestors.map((value, index) => (index !== 0 || fatherKnown ? null : (
                <label key={index} className="field">
                  <span>{index === 0 ? 'اسم الأب' : index === 1 ? 'اسم الجد' : `الاسم ${toArabicDigits(index + 2)} من النسب`}</span>
                  <input value={value} maxLength={40} onChange={e => {
                    setAncestors(current => current.map((old, i) => i === index ? e.target.value : old)); clearMatch();
                  }} autoComplete="off" />
                </label>
              )))}
              {inherited ? null : (
                <>
                  <label className="field"><span>اسم العائلة</span>
                    <input value={family} maxLength={40} onChange={e => {
                      setFamily(e.target.value); setFamilyResults(null); setSelectedFamily(null); clearMatch();
                    }} autoComplete="off" /></label>
                  {familyResults && familyResults.length > 0 && (
                    <fieldset className={`choice${attention ? ' attention' : ''}`} ref={attentionRef}>
                      <legend>أي عائلة تقصد؟</legend>
                      {familyResults.map(f => <div key={f.id} className="flow">
                        <label className="choice-item"><input type="radio" name="relative-family" checked={selectedFamily === f.id}
                          onChange={() => { setSelectedFamily(f.id); clearMatch(); setAttention(null); }} />
                          <span>{f.home ? 'نعم، أقصد عائلتي' : f.name}{f.tribe ? ` من قبيلة ${f.tribe}` : ''}</span></label>
                        {f.about && <details><summary>نبذة عن العائلة</summary><p>{f.about}</p></details>}
                      </div>)}
                      <label className="choice-item"><input type="radio" name="relative-family" checked={selectedFamily === ''}
                        onChange={() => { setSelectedFamily(''); clearMatch(); setAttention(null); }} /><span>أقصد عائلة أخرى</span></label>
                    </fieldset>
                  )}
                </>
              )}
              {ancestors.map((value, index) => (index === 0 ? null : (
                <label key={index} className="field">
                  <span>{index === 0 ? 'اسم الأب' : index === 1 ? 'اسم الجد' : `الاسم ${toArabicDigits(index + 2)} من النسب`}</span>
                  <input value={value} maxLength={40} onChange={e => {
                    setAncestors(current => current.map((old, i) => i === index ? e.target.value : old)); clearMatch();
                  }} autoComplete="off" />
                </label>
              )))}
              <fieldset className="choice">
                <legend>الحالة</legend>
                {([[true, 'على قيد الحياة'], [false, 'متوفى، رحمه الله'], [null, 'غير محدد']] as const).map(([v, l]) => (
                  <label key={String(v)} className="choice-item"><input type="radio" name="alive" checked={alive === v} onChange={() => setAlive(v)} /><span>{l}</span></label>
                ))}
              </fieldset>
              <details className="more-fields">
                <summary>تفاصيل اختيارية (الكنية، سنة الميلاد)</summary>
                <div className="flow">
                  <label className="field"><span>اللقب أو الشهرة</span><input value={more.nickname} onChange={e => setMore({ ...more, nickname: e.target.value })} autoComplete="off" /></label>
                  <label className="field"><span>الكنية (مثل أبو محمد)</span><input value={more.kunya} onChange={e => setMore({ ...more, kunya: e.target.value })} autoComplete="off" /></label>
                  <label className="field"><span>سنة الميلاد</span><input inputMode="numeric" value={more.birth} onChange={e => setMore({ ...more, birth: e.target.value })} /></label>
                  <CalPick v={more.bCal} set={c => setMore({ ...more, bCal: c })} name="add-bcal" />
                  {alive === false && <><label className="field"><span>سنة الوفاة</span><input inputMode="numeric" value={more.death} onChange={e => setMore({ ...more, death: e.target.value })} /></label>
                    <CalPick v={more.dCal} set={c => setMore({ ...more, dCal: c })} name="add-dcal" /></>}
                </div>
              </details>
              {attention && <p className="note attention-note" role="status">{attention}</p>}
              {error && <p className="alert" role="alert">{error}</p>}
              <button type="submit" className="btn primary" disabled={busy || !relation || !given.trim() || unanswered || !!matchPrompt || (!!familyResults?.length && !inherited && selectedFamily === null)}>
                {busy ? 'جارٍ الإضافة…' : !relation ? 'اختر صلته أولًا' : unanswered ? 'أجب عن السؤال أعلاه أولًا' : !given.trim() ? 'اكتب الاسم أولًا' : 'أضف'}
              </button>
            </>}
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * D-104: «عدّل البيانات»: alive or deceased, birth and death years; only what this viewer may change.
 * Owner, 2026-11-24 («راجع وطور صفحة تعديل البيانات فقد اصبحت صعبة الاستخدام»): one screen in clear sections (name, life
 * and years, residence, relations), each year beside its calendar, errors shown under the field they concern, and the
 * save button always visible at the bottom; it says when nothing has changed yet.
 */
type FactsField = 'given' | 'birth' | 'death' | 'city' | 'phone' | 'reason';
const FIELD_OF: Record<string, FactsField> = { name_invalid: 'given', year_invalid: 'birth', death_before_birth: 'death', city_invalid: 'city', phone_invalid: 'phone' };
export function FactsSheet({ node, onClose, onSaved, onChanged, onLinked, onAddRelative, onChooseMother, admin }: { node: { id: string; name: string; gender: 'm' | 'f' }; onClose: () => void; onSaved: () => void; onChanged?: () => void; onLinked?: (matched: boolean) => void; onAddRelative?: () => void; onChooseMother?: () => void; admin?: { load: (id: string) => Promise<Facts>; save: (id: string, values: Record<string, unknown>) => Promise<unknown>; errorText: (code: string) => string; relations?: RelationsApi } }) {
  const [linking, setLinking] = useState(false);
  const [f, setF] = useState<Facts | null>(null);
  const [life, setLife] = useState<Facts['life']>('unknown');
  const [bCal, setBCal] = useState<YearV['calendar']>('hijri_umq');
  const [bYear, setBYear] = useState('');
  const [dCal, setDCal] = useState<YearV['calendar']>('hijri_umq');
  const [dYear, setDYear] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FactsField, string>>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [phone, setPhone] = useState('');
  const [names, setNames] = useState<Names | null>(null);
  const [city, setCity] = useState<CitySelection | null | undefined>(undefined);
  const [initial, setInitial] = useState('');
  // Owner's note of 2026-11-24: saved in a family that is not his; asked once before it is changed.
  const [leaving, setLeaving] = useState<'ask' | 'busy' | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    (admin?.load ?? getFacts)(node.id).then(v => {
      if (!active) return;
      setPhone(v.phone ?? '');
      setF(v); setLife(v.life); setNames(v.names ?? null); setCity(undefined);
      if (v.birth) { setBCal(v.birth.calendar); setBYear(String(v.birth.year)); }
      if (v.death) { setDCal(v.death.calendar); setDYear(String(v.death.year)); }
      setInitial(JSON.stringify([v.life, v.birth ? String(v.birth.year) : '', v.birth?.calendar ?? 'hijri_umq', v.death ? String(v.death.year) : '', v.death?.calendar ?? 'hijri_umq', v.names ?? null, v.phone ?? '']));
    }, e => { if (active) setError((admin?.errorText ?? relativesErrorText)(codeOf(e))); });
    return () => { active = false; };
  }, [node.id, admin, reload]);
  async function leave() {
    setLeaving('busy'); setError(null);
    // Owner report 2026-12-17: leaving the family is saved at once, so the tree behind the sheet shows it at once too.
    try { await leaveFamily(node.id); setLeaving(null); setLinking(true); setReload(n => n + 1); onChanged?.(); }
    catch (e) { setLeaving(null); setError(relativesErrorText(codeOf(e))); }
  }
  const year = (cal: YearV['calendar'], y: string): YearV | null => (y.trim() ? { calendar: cal, year: Number(toLatin(y.trim())) } : null);
  const she = node.gender === 'f';
  const changed = city !== undefined || JSON.stringify([life, bYear.trim(), bCal, dYear.trim(), dCal, names, phone.trim()]) !== initial;
  const errText = admin?.errorText ?? relativesErrorText;
  const clearField = (k: FactsField) => { setError(null); setFieldErrors(cur => { const next = { ...cur }; delete next[k]; return next; }); };
  function focusField(k: FactsField) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(`facts-${k}`);
    el?.focus?.();
    el?.scrollIntoView?.({ block: 'center' });
  }
  function check(): Partial<Record<FactsField, string>> {
    const out: Partial<Record<FactsField, string>> = {};
    const digits = /^[0-9٠-٩]{1,4}$/;
    if (f?.can === 'all' && names && !names.given.trim()) out.given = 'اكتب الاسم الأول.';
    if (f?.can === 'all' && bYear.trim() && !digits.test(bYear.trim())) out.birth = 'اكتب سنة الميلاد بالأرقام فقط.';
    if (life === 'deceased' && dYear.trim() && !digits.test(dYear.trim())) out.death = 'اكتب سنة الوفاة بالأرقام فقط.';
    if (admin && reason.trim().length < 3) out.reason = 'اكتب سبب التعديل (٣ أحرف على الأقل).';
    return out;
  }
  // Owner report 2026-12-17: a family that is not in Qorbaa yet is kept as the name of the family, from the family search.
  async function submit(e: FormEvent | null, family?: string) {
    e?.preventDefault(); setError(null);
    const local = check();
    setFieldErrors(local);
    const first = (Object.keys(local) as FactsField[])[0];
    if (first) { focusField(first); return; }
    const birth = year(bCal, bYear);
    const death = life === 'deceased' ? year(dCal, dYear) : null;
    const sameYear = (a: YearV | null | undefined, b: YearV | null) => a?.year === b?.year && a?.calendar === b?.calendar;
    const payload = {
      life,
      ...(f?.can === 'all' && (!admin || !sameYear(f.birth, birth)) ? { birth } : {}),
      ...(f?.can === 'all' && city !== undefined ? { cityId: city?.id ?? null } : {}),
      ...(!admin || !sameYear(f?.death, death) ? { death } : {}),
      ...(f?.can === 'all' && names ? { names: { given: names.given, family: family ?? names.family ?? '', kunya: names.kunya ?? '', nickname: names.nickname ?? '' } } : {}),
      ...(admin ? { reason, ...(phone.trim() !== (f?.phone ?? '') ? { phone: phone.trim() } : {}) } : {}),
    };
    setBusy(true);
    try {
      if (admin) await admin.save(node.id, payload);
      else await setFacts(node.id, payload);
      if (family !== undefined) setNames(cur => cur && { ...cur, family });
      setSaved(true); onSaved();
    } catch (err) {
      const code = codeOf(err);
      if (code === 'gov_pending') { onClose(); return; } // #152: sent for approval; the frame says so
      const field = FIELD_OF[code] === 'birth' && life === 'deceased' && dYear.trim() && !bYear.trim() ? 'death' : FIELD_OF[code];
      if (field) { setFieldErrors({ [field]: errText(code) }); focusField(field); } else setError(errText(code));
    } finally { setBusy(false); }
  }
  const fieldError = (k: FactsField) => fieldErrors[k] ? <p id={`facts-${k}-error`} className="alert" role="alert">{fieldErrors[k]}</p> : null;
  const invalid = (k: FactsField) => ({ id: `facts-${k}`, 'aria-invalid': fieldErrors[k] ? true : undefined, 'aria-describedby': fieldErrors[k] ? `facts-${k}-error` : undefined });
  const yearField = (k: 'birth' | 'death', label: string, value: string, set: (v: string) => void, cal: YearV['calendar'], setCal: (c: YearV['calendar']) => void) => (
    <div className="flow year-field">
      <label className="field"><span>{label} <small className="muted">(اختياري)</small></span>
        <input {...invalid(k)} inputMode="numeric" placeholder={cal === 'greg' ? 'مثل ١٩٨٥' : 'مثل ١٤٠٥'} value={value} maxLength={4}
          onChange={e => { set(e.target.value); clearField(k); }} /></label>
      <fieldset className="choice chips cal-pick"><legend className="sr">تقويم {label}</legend>
        {(['hijri_umq', 'greg'] as const).map(c => <label key={c} className="chip-item"><input type="radio" name={`${k}-cal`} checked={cal === c} onChange={() => { setCal(c); clearField(k); }} /><span>{c === 'greg' ? 'ميلادي' : 'هجري'}</span></label>)}
      </fieldset>
      {fieldError(k)}
    </div>
  );
  const editable = !saved && f && (f.can === 'all' || f.can === 'death');
  return (
    <div className="sheet edit-sheet" role="dialog" aria-modal="true" aria-label={`بيانات ${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">بيانات {node.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res">
        {!f && !error && <p className="muted" role="status">لحظة…</p>}
        {f?.can === 'own' && <p className="lead">بياناتك تعدّلها من <a href="/profile/complete?summary=1">«عدّل بياناتك»</a>.</p>}
        {f?.can === 'none' && <p className="lead">{she ? 'انضمت' : 'انضم'} {node.name} إلى قُربى، {she ? 'فهي' : 'فهو'} من {she ? 'تعدّل بياناتها' : 'يعدّل بياناته'}.</p>}
        {saved ? (
          <div className="flow"><p className="note" role="status">حُفظت بيانات {node.name}. شكرًا لك.</p><button type="button" className="btn primary" onClick={onClose}>تم</button></div>
        ) : editable && (
          <form id="facts-form" className="flow edit-form" onSubmit={submit} noValidate>
            {f.can === 'death' && <p className="hint">{she ? 'انضمت' : 'انضم'} {node.name} إلى قُربى، فلك أن تسجّل {she ? 'وفاتها' : 'وفاته'} فقط، بصفتك من أقاربه المقرّبين.</p>}
            {f.can === 'all' && names && (
              <section className="edit-section flow" aria-labelledby="facts-h-name">
                <h3 id="facts-h-name" className="edit-section-title">الاسم</h3>
                <label className="field"><span>الاسم الأول</span><input {...invalid('given')} value={names.given} maxLength={40} autoComplete="off"
                  onChange={e => { setNames({ ...names, given: e.target.value }); clearField('given'); }} /></label>
                {fieldError('given')}
                {/* Owner note 2026-12-16: the family comes from the father when he is in the tree, so it is not asked again. */}
                {!f.familyFromFather && <label className="field"><span>العائلة <small className="muted">(اختياري)</small></span><input value={names.family ?? ''} maxLength={40} autoComplete="off"
                  onChange={e => { setNames({ ...names, family: e.target.value }); clearField('given'); }} /></label>}
                <details className="more-fields" open={!!(names.nickname || names.kunya)}>
                  <summary>اللقب والكنية</summary>
                  <div className="flow">
                    <label className="field"><span>اللقب أو الشهرة</span><input value={names.nickname ?? ''} maxLength={40} autoComplete="off" onChange={e => { setNames({ ...names, nickname: e.target.value }); clearField('given'); }} /></label>
                    <label className="field"><span>الكنية (مثل أبو محمد)</span><input value={names.kunya ?? ''} maxLength={40} autoComplete="off" onChange={e => { setNames({ ...names, kunya: e.target.value }); clearField('given'); }} /></label>
                  </div>
                </details>
              </section>
            )}
            <section className="edit-section flow" aria-labelledby="facts-h-life">
              <h3 id="facts-h-life" className="edit-section-title">{f.can === 'all' ? 'الحالة والتواريخ' : 'تسجيل الوفاة'}</h3>
              <fieldset className="choice">
                <legend>الحالة</legend>
                {(f.can === 'all' ? [['alive', 'على قيد الحياة'], ['deceased', she ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله'], ['unknown', 'غير محدد']] as const : [['deceased', she ? 'متوفاة، رحمها الله' : 'متوفى، رحمه الله']] as const).map(([k, l]) => (
                  <label key={k} className="choice-item"><input type="radio" name="life" checked={life === k} onChange={() => { setLife(k); clearField('death'); }} /><span>{l}</span></label>
                ))}
              </fieldset>
              {f.can === 'all' && yearField('birth', 'سنة الميلاد', bYear, setBYear, bCal, setBCal)}
              {life === 'deceased' && yearField('death', 'سنة الوفاة', dYear, setDYear, dCal, setDCal)}
            </section>
            {f.can === 'all' && names && (
              <section className="edit-section flow" aria-labelledby="facts-h-city">
                <h3 id="facts-h-city" className="edit-section-title">مكان السكن</h3>
                <div id="facts-city" tabIndex={-1}>
                  <CityPicker value={city === undefined ? f.citySelection ?? null : city} legacyCity={city === undefined ? f.city : null}
                    onSelect={v => { setCity(v); clearField('city'); }} onClear={() => { setCity(null); clearField('city'); }} />
                </div>
                {fieldError('city')}
              </section>
            )}
            {admin && (
              <section className="edit-section flow" aria-labelledby="facts-h-admin">
                <h3 id="facts-h-admin" className="edit-section-title">للمشرف العام</h3>
                <label className="field"><span>رقم الجوال</span><input {...invalid('phone')} type="tel" dir="ltr" value={phone} onChange={e => { setPhone(e.target.value); clearField('phone'); }} /></label>
                {fieldError('phone')}
                <label className="field"><span>سبب التعديل</span><input {...invalid('reason')} required maxLength={300} value={reason} onChange={e => { setReason(e.target.value); clearField('reason'); }} /></label>
                {fieldError('reason')}
              </section>
            )}
          </form>
        )}
        {!admin && !saved && f && (onAddRelative || onChooseMother || (onLinked && (f.familyConnection || f.familyLeave))) && (
          <section className="edit-section flow" aria-labelledby="facts-h-rel">
            <h3 id="facts-h-rel" className="edit-section-title">العلاقات العائلية</h3>
            {onAddRelative && <button type="button" className="btn quiet" onClick={onAddRelative}>أضف صلة قرابة</button>}
            {onChooseMother && <button type="button" className="btn quiet" onClick={onChooseMother}>حدّد الأم من زوجات الأب</button>}
            {f.familyConnection?.linkedFamily && <>
              <p className="hint">العائلة المرتبطة · {f.familyConnection.linkedFamily}</p>
              {f.familyConnection.matchedRecord
                ? <a className="btn quiet small" href="/tree/family-connections">أقاربي عبر العائلات</a>
                : <p className="hint">حُفظت العائلة. يمكنك مطابقة السجل لعرض الأقارب المقرّبين.</p>}
            </>}
            {onLinked && f.familyLeave && (leaving ? <div className="card flow">
                <p>{she ? 'ستخرج' : 'سيخرج'} من عائلة {f.familyLeave} في الشجرة، {she ? 'وتبقى صلاتها كما هي، ثم تختار عائلتها.' : 'وتبقى صلاته كما هي، ثم تختار عائلته.'} يمكنك التراجع من «أقاربي عبر العائلات».</p>
                <button type="button" className="btn primary" disabled={leaving === 'busy'} onClick={() => void leave()}>نعم، {she ? 'ليست' : 'ليس'} من عائلة {f.familyLeave}</button>
                <button type="button" className="btn quiet" disabled={leaving === 'busy'} onClick={() => setLeaving(null)}>رجوع</button>
              </div> : <>
                <p className="hint">{she ? 'محفوظة' : 'محفوظ'} في عائلة {f.familyLeave}.</p>
                <button type="button" className="btn quiet" onClick={() => setLeaving('ask')}>{she ? 'ليست' : 'ليس'} من هذه العائلة؟ غيّر العائلة</button>
              </>)}
            {onLinked && f.familyConnection && (linking
              ? <RelativeFamilyMatch nodeId={f.familyConnection.node} family={f.familyConnection.linkedFamily ?? names?.family ?? f.familyConnection.family}
                  initialAncestors={f.familyConnection.ancestors} edit matchDisabled={names?.given !== f.names?.given} onLinked={onLinked}
                  onSaveFamilyName={f.can === 'all' && names ? name => submit(null, name) : undefined}
                  resolve={(familyName, familyId, ancestors, link, familyOnly) => resolveEditedConnection(node.id, familyName, familyId, ancestors, link, familyOnly)} />
              : <button type="button" className="btn quiet" onClick={() => setLinking(true)}>{f.familyConnection.linkedFamily ? 'غيّر العائلة المرتبطة' : 'اربط بشجرة العائلة'}</button>)}
          </section>
        )}
        {/* D-313: «علاقاته»: undo a wrong link, end a marriage. */}
        {!saved && f && (admin ? admin.relations : memberRelations) && <RelationsFix personId={node.id} gender={node.gender} api={(admin ? admin.relations : memberRelations)!} onChanged={onChanged ?? onSaved} />}
        {error && !f && <p className="alert" role="alert">{error}</p>}
      </div>
      {editable && (
        <div className="sheet-actions">
          {error && <p className="alert" role="alert">{error}</p>}
          <p className="hint">{admin ? 'يُسجَّل هذا التعديل في سجل المشرف العام.' : 'يُحفظ كل تعديل باسمك مع ما كان قبله، ويمكن مراجعته.'}</p>
          <button type="submit" form="facts-form" className="btn primary" disabled={busy || !changed}>{busy ? 'جارٍ الحفظ…' : changed ? 'احفظ' : 'لا تغييرات للحفظ'}</button>
        </div>
      )}
    </div>
  );
}

function CalPick({ v, set, name }: { v: YearV['calendar']; set: (c: YearV['calendar']) => void; name: string }) {
  return <span className="chips-row">{(['hijri_umq', 'greg'] as const).map(c => <label key={c} className="chip-item"><input type="radio" name={name} checked={v === c} onChange={() => set(c)} />{c === 'greg' ? 'ميلادي' : 'هجري'}</label>)}</span>;
}

/** «١٤٤٠» → «1440». */
const toLatin = (s: string) => s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** Owner's report: his mother among his father's wives (a man may have several, so it is never assumed). */
export function MotherSheet({ node, onClose, onSaved }: { node: { id: string; name: string }; onClose: () => void; onSaved: () => void }) {
  const [list, setList] = useState<{ personId: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { motherOptions(node.id).then(setList, () => setList([])); }, [node.id]);
  const [father, setFather] = useState<Awaited<ReturnType<typeof fatherCheck>>['father']>(null);
  useEffect(() => { fatherCheck(node.id).then(r => setFather(r.father), () => setFather(null)); }, [node.id]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`أم ${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">أم {node.name}</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        {list === null && <p className="muted" role="status">لحظة…</p>}
        {/* Owner, 2026-11-17: say which father is recorded, and when he looks like a copy of the member himself. */}
        {father && !father.isMe && <p className="hint">أبوه المسجّل في الشجرة: <b>{father.nasab}</b>{father.wives ? '' : '، وليس له زوجات مسجّلات'}.</p>}
        {father?.likelyMe && <div className="note flow">
          <p>يبدو أن أباه المسجّل نسخة مكررة منك، لا حسابك نفسه؛ لذلك لا تظهر زوجاتك هنا.</p>
          <p className="hint">افتح هذه النسخة واختر «هذا الشخص مكرر» ثم اختر نفسك، فينتقل أبناؤها إليك وتظهر زوجاتك.</p>
          <a className="btn quiet small" href={`/tree/${father.personId}`}>افتح النسخة المكررة</a>
        </div>}
        {list?.length === 0 && !father?.likelyMe && <p className="hint">لا زوجات مسجّلات لأبيه. أضفها زوجةً لأبيه أولًا، ثم اخترها هنا.</p>}
        {list && list.length > 0 && <p className="lead">أيّ زوجات أبيه هي أمه؟</p>}
        {list?.map(w => (
          <button key={w.personId} type="button" className="btn quiet" onClick={async () => { setError(null); try { await setMother(node.id, w.personId); onSaved(); onClose(); } catch (err) { setError(relativesErrorText(codeOf(err))); } }}>{w.name}</button>
        ))}
        {error && <p className="alert" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** «هذا الشخص مكرر»: the copy is merged into the real person, with its links. */
export function DuplicateSheet({ node, onClose, onDone }: { node: { id: string; name: string }; onClose: () => void; onDone: (state: string) => void }) {
  const [q, setQ] = useState(node.name);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Owner, 2026-11-25: the family moderator's merge completes at once, so he confirms it here instead of waiting for relatives.
  const [moderator, setModerator] = useState(false);
  const [target, setTarget] = useState<SearchHit | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { mergeMode(node.id).then(r => setModerator(r?.moderator === true), () => setModerator(false)); }, [node.id]);
  useEffect(() => { if (!q.trim()) { setHits([]); return; } const t = setTimeout(() => { searchTree(q).then(h => setHits(h.filter(x => x.id !== node.id)), () => setHits([])); }, 200); return () => clearTimeout(t); }, [q, node.id]);
  async function merge(h: SearchHit) {
    if (busy) return;
    setError(null); setBusy(true);
    try { onDone((await sameAs(node.id, h.id)).state); } catch (err) { setError(relativesErrorText(codeOf(err))); setTarget(null); } finally { setBusy(false); }
  }
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="هذا الشخص مكرر" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">{node.name} مكرر؟</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        <p className="lead">اختر الشخص الحقيقي الموجود في الشجرة. يُدمج فيه المكرر مع روابطه، فلا يتكرر.</p>
        <label className="field"><span>ابحث عنه</span><input value={q} onChange={e => setQ(e.target.value)} /></label>
        <ul className="kids">{hits.slice(0, 6).map(h => (
          <li key={h.id}><button type="button" onClick={() => { if (moderator) { setError(null); setTarget(h); } else void merge(h); }}><span className="nm">{h.nasab}<small>{`${h.title} · ${moderator ? 'دمج' : 'هو نفسه'}`}</small></span></button></li>
        ))}</ul>
        {target && (
          <div className="card flow" role="alertdialog" aria-label="تأكيد الدمج">
            <p className="lead">{`سيُدمج السجلان الآن: ${node.name} في ${target.nasab}.`}</p>
            <p className="hint">يُسجَّل الدمج في سجل الإشراف، ولا يُطلب تأكيد من الأقارب.</p>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void merge(target)}>{busy ? 'لحظة…' : 'دمج'}</button>
            <button type="button" className="btn quiet" disabled={busy} onClick={() => setTarget(null)}>رجوع</button>
          </div>
        )}
        <p className="hint">{moderator ? 'بصفتك مشرف العائلة يُدمج الآن دون انتظار تأكيد.' : 'إن كنت أنت الشخص الحقيقي يُدمج فورًا، وإلا يؤكده صاحب الشأن أو قريبان منه.'}</p>
        {error && <p className="alert" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/** Owner, 2026-11-17: remove an unregistered person added by mistake. Applied at once if this member added him. */
export function RemoveSheet({ node, onClose, onDone }: { node: { id: string; name: string; kids: number }; onClose: () => void; onDone: (state: string) => void }) {
  const [reason, setReason] = useState('أُضيف بالخطأ');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Owner, 2026-11-24: the family moderator removes at once, without waiting for confirmations.
  const [mode, setMode] = useState<Awaited<ReturnType<typeof removalMode>>['mode'] | null>(null);
  useEffect(() => { removalMode(node.id).then(r => setMode(r.mode), () => setMode(null)); }, [node.id]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={`حذف ${node.name}`} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="sheet-head"><h2 className="subtitle sheet-title">حذف {node.name} من الشجرة</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
      <div className="res flow">
        {node.kids > 0 ? <p className="alert" role="alert">له أبناء في الشجرة، فلا يُحذف حتى لا ينقطع نسبهم. إن كان مكررًا فاستخدم «هذا الشخص مكرر».</p> : <>
          <p className="hint">{mode === 'moderator'
            ? 'يُحذف هو وصلاته (أبوه وأمه وزوجه) الآن، بصفتك مشرف العائلة، دون انتظار تأكيد. ويُسجَّل الحذف في سجل الإشراف.'
            : mode === 'direct' ? 'يُحذف هو وصلاته (أبوه وأمه وزوجه) الآن، لأنك من أضافه.'
            : 'يُحذف هو وصلاته (أبوه وأمه وزوجه). إن كنت أنت من أضافه يُحذف الآن، وإلا يُحذف بعد تأكيد قريبين منه.'}</p>
          <fieldset className="choice"><legend>السبب</legend>
            {['أُضيف بالخطأ', 'ليس من العائلة', 'مكرر بلا أبناء'].map(r => <label key={r} className="choice-item"><input type="radio" name="rm" checked={reason === r} onChange={() => setReason(r)} /><span>{r}</span></label>)}
          </fieldset>
          <button type="button" className="btn danger" disabled={busy} onClick={async () => {
            setBusy(true); setError(null);
            try { onDone((await removePerson(node.id, reason)).state); }
            catch (e) { setError(e instanceof ApiError && e.code === 'has_children' ? 'له أبناء في الشجرة، فلا يُحذف.' : e instanceof ApiError && e.code === 'registered' ? 'انضم إلى قُربى، فلا يُحذف.' : 'تعذّر الحذف. أعد المحاولة.'); }
            finally { setBusy(false); }
          }}>احذف {node.name}</button>
        </>}
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="button" className="btn quiet" onClick={onClose}>تراجع</button>
      </div>
    </div>
  );
}

