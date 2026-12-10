import { ForbiddenException } from '@nestjs/common';
import type { Kinship } from '@qurba/kinship';
import type { PoolClient } from 'pg';
import type { Mode, Rules } from '../governance/policy';
import type { KinshipService } from '../kinship/kinship.service';
import { hiddenFrom, PRESENCE_DEFAULT_WOMEN, type Presence } from '../policy/presence';
import type { Db } from '../persons/persons';

// WP3: the confirmation of a new lineage claim (#234 §3.2, GAP-R1/R2, D-272, D-277, D-278). The case, its asks and
// votes are the existing verification_case / verification_ask / verification_vote; this file holds the rules only.

export const PENDING_LABEL = 'علاقتك بالعائلة تحت التأكيد';
export const WAVE_DAYS = 7;
export const ASKS_PER_WAVE = 3;
/** States of a new lineage claim that is not confirmed: the claimant keeps his account and personal scope (D-272). */
export const UNCONFIRMED = ['pending_confirm', 'disputed', 'expired_unlinked'] as const;
/** While unconfirmed the claimant adds and invites only his own spouse and children (D-272, FB-AC08). */
export const PENDING_RELATIONS = ['husband', 'wife', 'son', 'daughter'] as const;

export interface ClaimPolicy { required: number; moderatorsOnly: boolean; mode: Mode }

/**
 * GAP-R1: how many «نعم» confirm a new lineage claim, from the family's policy when the case opens.
 * مرنة 1 of 3, متوازنة 2 of 3, محافظة the moderator's «نعم» (D-277), مخصصة the family's number
 * (rules.claim_lineage.required, 1..3); a custom policy without that number follows its own «إضافة نسب» rule.
 */
export function claimPolicy(p: { mode: Mode; rules: Rules & { claim_lineage?: { required?: unknown } } }): ClaimPolicy {
  if (p.mode === 'flexible') return { required: 1, moderatorsOnly: false, mode: p.mode };
  if (p.mode === 'balanced') return { required: 2, moderatorsOnly: false, mode: p.mode };
  if (p.mode === 'conservative') return { required: 1, moderatorsOnly: true, mode: p.mode };
  const n = p.rules.claim_lineage?.required;
  if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= ASKS_PER_WAVE) return { required: n, moderatorsOnly: false, mode: p.mode };
  const approval = p.rules.add_paternal?.approval;
  return approval === 'MODERATOR_APPROVAL' ? { required: 1, moderatorsOnly: true, mode: p.mode }
    : { required: approval === 'TWO_RELATIVES' ? 2 : 1, moderatorsOnly: false, mode: p.mode };
}

function ancestorsOf(kin: Kinship, x: string): Set<string> {
  const out = new Set<string>([x]);
  for (const q = [x]; q.length;) for (const p of kin.parents(q.pop()!)) if (!out.has(p)) { out.add(p); q.push(p); }
  return out;
}
function descendantsOf(kin: Kinship, x: string): Set<string> {
  const out = new Set<string>();
  for (const q = [x]; q.length;) for (const ch of kin.children(q.pop()!)) if (!out.has(ch)) { out.add(ch); q.push(ch); }
  return out;
}

/**
 * Would this man be a mahram (by blood, through the father) of a daughter of `father`? The approved table's N1–N5 from
 * her side: her father and his ascendants, her brothers and their descendants, and the brothers of every ascendant.
 * Her mother is not known yet, so nobody is counted through her: the answer can only be narrower, never wider.
 */
export function mahramOfDaughter(kin: Kinship, father: string, man: string): boolean {
  if (!kin.male(man)) return false;
  const anc = ancestorsOf(kin, father);
  if (anc.has(man) || descendantsOf(kin, father).has(man)) return true;
  for (const a of anc) if (a !== father && kin.children(a).includes(man)) return true;
  return false;
}

/** D-278: may this person see the name of a woman who says she is a daughter of `father`, under her name audience? */
export function seesClaimant(kin: Kinship, father: string, viewer: string, presence: Presence): boolean {
  if (presence === 'verified') return kin.connected(father, viewer);
  if (presence === 'close') { const d = kin.degree(father, viewer); return d !== null && d + 1 <= 4; }
  return !kin.male(viewer) || mahramOfDaughter(kin, father, viewer);
}

/** The inviter's relation to a claimant who is a child of `father`, in words, never a name (F4-05). */
export function relationToChildOf(kin: Kinship, father: string, x: string): string {
  if (x === father) return 'والدك';
  const male = kin.male(x);
  if (kin.children(father).includes(x)) return male ? 'أخوك' : 'أختك';
  if (kin.parents(father).includes(x)) return male ? 'جدك' : 'جدتك';
  if (kin.parents(father).some(p => kin.children(p).includes(x))) return male ? 'عمك' : 'عمتك';
  return 'من أقارب والدك';
}

export interface WavePlan {
  caseId: string;
  method: 'child_of' | 'invite_confirm';
  /** child_of: the claimed father. invite_confirm: the invited person. */
  target: string;
  subject: string;
  /** The claimant's gender and own person (if any), for D-278. */
  gender: 'm' | 'f';
  claimantPerson: string | null;
  family: string | null;
  moderatorsOnly: boolean;
  /** invite_confirm: the inviter is asked first. */
  inviter: string | null;
  wave: 1 | 2;
}

/**
 * Asks the next (at most three) eligible people of a case and returns how many were asked (GAP-R2). Eligible: an active
 * account of a living blood relative of the target, closest first (moderators only under «محافظة», D-277); never the
 * claimant, never anyone asked before for this case, never anyone with a block either way (FR-076), and for a woman,
 * only people allowed to see her name (D-101, D-278).
 */
export async function askWave(c: PoolClient, kinship: KinshipService, p: WavePlan): Promise<number> {
  const kin = await kinship.engineFor(p.target);
  const rank = (person: string | null): number => {
    if (!person || !kin || !kin.has(person)) return Number.MAX_SAFE_INTEGER;
    const d = person === p.target ? 0 : kin.degree(p.target, person);
    return d === null ? Number.MAX_SAFE_INTEGER - 1 : d;
  };
  type Cand = { account: string; person: string | null; rank: number; since?: Date | null };
  let cands: Cand[];
  if (p.moderatorsOnly) {
    if (!p.family) return 0;
    const { rows } = await c.query<{ account: string; person: string | null; since: Date | null }>(
      `select distinct ra.account_id as account, p.id as person, p.created_at as since from role_assignment ra
         join account a on a.id = ra.account_id and a.status = 'active'
         left join person p on p.account_id = ra.account_id and p.removed_at is null
        where ra.role = 'family_moderator' and ra.scope_id = $1 and ra.ends is null and ra.starts <= now()`, [p.family]);
    cands = rows.map(r => ({ ...r, rank: rank(r.person) }));
  } else {
    const { rows } = kin ? await c.query<{ account: string; person: string; since: Date }>(
      `select p.account_id as account, p.id as person, p.created_at as since from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.component_id = (select component_id from person where id = $1) and p.removed_at is null and p.life_status <> 'deceased'`,
      [p.target]) : { rows: [] };
    cands = rows.filter(r => p.method === 'child_of' || r.person !== p.target)
      .map(r => ({ ...r, rank: rank(r.person) })).filter(r => r.rank < Number.MAX_SAFE_INTEGER - 1);
    if (p.inviter) {
      const inv = (await c.query<{ person: string | null }>(
        `select p.id as person from account a left join person p on p.account_id = a.id and p.removed_at is null
          where a.id = $1 and a.status = 'active'`, [p.inviter])).rows[0];
      if (inv) cands = [{ account: p.inviter, person: inv.person, rank: -1 }, ...cands.filter(x => x.account !== p.inviter)];
    }
  }
  const asked = new Set((await c.query<{ account_id: string }>('select account_id from verification_ask where case_id = $1', [p.caseId])).rows.map(r => r.account_id));
  cands = cands.filter(x => x.account !== p.subject && !asked.has(x.account) && (!p.claimantPerson || x.person !== p.claimantPerson));
  if (!cands.length) return 0;
  const blocked = new Set((await c.query<{ other: string }>(
    `select case when blocker_account_id = $1 then blocked_account_id else blocker_account_id end as other from block
      where blocker_account_id = $1 or blocked_account_id = $1`, [p.subject])).rows.map(r => r.other));
  cands = cands.filter(x => !blocked.has(x.account));
  if (p.gender === 'f' && kin) {
    if (p.method === 'child_of') {
      const presence = p.claimantPerson ? (await c.query<{ a: Presence | null }>(
        'select presence_audience as a from effective_person_privacy where person_id = $1', [p.claimantPerson])).rows[0]?.a ?? PRESENCE_DEFAULT_WOMEN : PRESENCE_DEFAULT_WOMEN;
      cands = cands.filter(x => x.person && kin.has(x.person) && seesClaimant(kin, p.target, x.person, presence));
    } else {
      const ok: Cand[] = [];
      // The inviter typed her name himself when he invited her: asking him reveals nothing new (as D-120).
      for (const x of cands) if (x.account === p.inviter || (x.person && kin.has(x.person) && !(await hiddenFrom(c, kin, x.person, [p.target])).size)) ok.push(x);
      cands = ok;
    }
  }
  // Closest first; among equals, the one recorded first in the tree (the order the family entered them), then the account.
  const time = (x: Cand) => x.since?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const chosen = [...new Map(cands.sort((a, b) => a.rank - b.rank || time(a) - time(b) || (a.account < b.account ? -1 : 1)).map(x => [x.account, x])).values()].slice(0, ASKS_PER_WAVE);
  for (const x of chosen) {
    await c.query('insert into verification_ask (case_id, account_id, wave) values ($1, $2, $3) on conflict do nothing', [p.caseId, x.account, p.wave]);
    await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'verify_claim', $2, $3) on conflict do nothing`,
      [x.account, `case:${p.caseId}`, `ask:${p.caseId}`]);
  }
  return chosen.length;
}

/**
 * D-272: an account whose new lineage claim is not confirmed and who has no family by lineage yet (personal scope).
 * Returns its own person, or null when the scope does not apply.
 */
export async function pendingLineagePerson(db: Db, accountId: string): Promise<string | null> {
  const { rows } = await db.query<{ person: string }>(
    `select p.id as person from person p
      where p.account_id = $1 and p.removed_at is null
        and not exists (select from membership m join kin_group g on g.id = m.group_id
                         where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active' and g.kind = 'family')
        and (select c.state from verification_case c where c.subject_account_id = $1 and c.method = 'child_of'
              order by c.opened_at desc limit 1) = any($2::text[])`, [accountId, UNCONFIRMED]);
  return rows[0]?.person ?? null;
}

/** D-272 for adding a relative: only to oneself, and only a spouse or a child. */
export async function assertPendingAdd(db: Db, accountId: string, nodeId: string, kind: string): Promise<void> {
  const me = await pendingLineagePerson(db, accountId);
  if (me && (nodeId !== me || !(PENDING_RELATIONS as readonly string[]).includes(kind))) throw new ForbiddenException({ error: 'pending_scope' });
}

/** D-272 for inviting: only one's own spouse or child. */
export async function assertPendingInvite(db: Db, kinship: KinshipService, accountId: string, personId: string): Promise<void> {
  const me = await pendingLineagePerson(db, accountId);
  if (!me) return;
  const kin = await kinship.engineFor(me);
  const ok = !!kin && (kin.children(me).includes(personId) || kin.marriages(me).some(m => m.spouse === personId && !m.ended));
  if (!ok) throw new ForbiddenException({ error: 'pending_scope' });
}
