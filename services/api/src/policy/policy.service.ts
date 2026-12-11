import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { PG } from '../db/db';
import { inScopeIds, isInScope, kinNodes } from '../access/scope-check';
import { KinshipService } from '../kinship/kinship.service';
import { hiddenFrom } from './presence';

// Layer 4 of the kinship engine (D-045): may viewer V see field F of person O? Enforced on the server (NFR-020).
// - Lineage (name, father, position) is visible to every verified relative, at any depth, block or not (D-046).
// - Unregistered persons show lineage only (D-050).
// - Personal fields follow their owner's audience: verified (default) / close (D-047) / mahrams_women (women only,
//   D-060: other women of the family, or her mahrams by the approved table; "needs her confirmation" never grants) / self.
// - A block in either direction hides every personal field (FR-076). Kinship alone never grants anything else.

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export type Field = 'lineage' | 'profile' | 'media' | 'messaging' | 'phone' | 'city';
const COLUMN: Record<Exclude<Field, 'lineage'>, string> = { profile: 'profile_audience', media: 'media_audience', messaging: 'messaging_audience', phone: 'phone_audience', city: 'city_audience' };

export interface Subject { personId: string; accountId: string | null; gender: 'm' | 'f'; audiences: Record<Exclude<Field, 'lineage'>, Audience> }

/** The pure rule, with the kinship engine and the facts passed in. Unit-tested as the policy matrix. */
export function allowed(kin: Kinship, viewer: string, viewerGender: 'm' | 'f', owner: Subject, field: Field, blocked: boolean): boolean {
  if (viewer === owner.personId) return true;
  if (!kin.connected(viewer, owner.personId)) return false;
  if (field === 'lineage') return true;
  if (!owner.accountId) return false;
  if (blocked) return false;
  const a = owner.audiences[field];
  if (a === 'self') return false;
  if (a === 'verified') return true;
  if (a === 'close') return kin.close(owner.personId, viewer);
  // mahrams_women: offered to women only; a man's stored value would never be honoured as wider than "self".
  if (owner.gender !== 'f') return false;
  if (viewerGender === 'f') return true;
  const m = kin.mahram(owner.personId, viewer);
  return m === 'mahram' || m === 'spouse';
}

@Injectable()
export class PolicyService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  async subject(personId: string): Promise<Subject | null> {
    const r = await this.pool.query<{ account_id: string | null; gender: 'm' | 'f'; profile_audience: Audience; media_audience: Audience; messaging_audience: Audience; phone_audience: Audience; city_audience: Audience }>(
      `select p.account_id, p.gender, s.profile_audience, s.media_audience, s.messaging_audience, s.phone_audience, s.city_audience
         from person p join effective_person_privacy s on s.person_id = p.id where p.id = $1`, [personId]);
    const x = r.rows[0];
    if (!x) return null;
    return { personId, accountId: x.account_id, gender: x.gender, audiences: {
      profile: x.profile_audience, media: x.media_audience, messaging: x.messaging_audience, phone: x.phone_audience, city: x.city_audience,
    } };
  }

  async blockedEither(a: string | null, b: string | null): Promise<boolean> {
    if (!a || !b) return false;
    const r = await this.pool.query('select 1 from block where (blocker_account_id = $1 and blocked_account_id = $2) or (blocker_account_id = $2 and blocked_account_id = $1)', [a, b]);
    return !!r.rowCount;
  }

  /** Which of the fields the viewer may see about the owner. */
  async visible(viewerPersonId: string, ownerPersonId: string, fields: Field[]): Promise<Set<Field>> {
    const kin = await this.kinship.engineFor(viewerPersonId);
    const owner = await this.subject(ownerPersonId);
    const viewer = await this.subject(viewerPersonId);
    const out = new Set<Field>();
    if (!kin || !owner || !viewer) return out;
    if (!(await isInScope(this.pool, kin, viewerPersonId, ownerPersonId))) return out;
    const blocked = await this.blockedEither(viewer.accountId, owner.accountId);
    for (const f of fields) if (allowed(kin, viewerPersonId, viewer.gender, owner, f, blocked)) out.add(f);
    return out;
  }

  /**
   * Of these relatives, those the viewer may write to, with each one's account. One rule for «الرسائل» and for every
   * «راسله» button (owner, 2026-11-25): a registered, active relative in the viewer's family; a woman whose name the
   * viewer may not see (D-154) is never offered; her or his messaging audience decides (FR-077, D-147); a block either way
   * refuses, silently. Nothing is decided on the client.
   */
  async messageable(viewerPersonId: string, ids: Iterable<string>): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const kin = await this.kinship.engineFor(viewerPersonId);
    const viewer = await this.subject(viewerPersonId);
    if (!kin || !viewer) return out;
    const cand = [...new Set(ids)].filter(x => x !== viewerPersonId && kin.has(x));
    if (!cand.length) return out;
    const scoped = await inScopeIds(this.pool, kin, viewerPersonId, cand);
    const scopedCand = cand.filter(x => scoped.has(x));
    if (!scopedCand.length) return out;
    const rows = (await this.pool.query<{ id: string; account_id: string }>(
      `select p.id, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active' where p.id = any($1::uuid[]) and p.removed_at is null`, [scopedCand])).rows;
    const hidden = await hiddenFrom(this.pool, kin, viewerPersonId, rows.map(r => r.id));
    for (const r of rows) {
      if (hidden.has(r.id)) continue;
      const owner = await this.subject(r.id);
      if (!owner || !allowed(kin, viewerPersonId, viewer.gender, owner, 'messaging', await this.blockedEither(viewer.accountId, owner.accountId))) continue;
      out.set(r.id, r.account_id);
    }
    return out;
  }

  /** «يراه الآن ٢٣٤ قريبًا»: how many registered relatives each audience option reaches for this owner. */
  async reach(ownerPersonId: string): Promise<Record<Audience, number>> {
    const kin = await this.kinship.engineFor(ownerPersonId);
    const owner = await this.subject(ownerPersonId);
    const out: Record<Audience, number> = { verified: 0, close: 0, mahrams_women: 0, self: 0 };
    if (!kin || !owner) return out;
    const nodes = kinNodes(kin, ownerPersonId);
    if (!nodes.length) return out;
    const r = await this.pool.query<{ id: string; gender: 'm' | 'f'; account_id: string }>(
      `select p.id, p.gender, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.id = any($1::uuid[]) and p.id <> $2 and p.removed_at is null
          and not exists (select 1 from block b where (b.blocker_account_id = p.account_id and b.blocked_account_id = $3) or (b.blocked_account_id = p.account_id and b.blocker_account_id = $3))`,
      [nodes, ownerPersonId, owner.accountId]);
    const scopedReach = await inScopeIds(this.pool, kin, ownerPersonId, r.rows.map(x => x.id));
    for (const v of r.rows) {
      if (!scopedReach.has(v.id)) continue;
      for (const a of ['verified', 'close', 'mahrams_women'] as Audience[]) {
        const s: Subject = { ...owner, audiences: { ...owner.audiences, profile: a } };
        if (allowed(kin, v.id, v.gender, s, 'profile', false)) out[a]++;
      }
    }
    return out;
  }
}
