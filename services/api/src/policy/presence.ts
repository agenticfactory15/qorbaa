import type { Pool, PoolClient } from 'pg';
import type { Kinship } from '@qurba/kinship';
import type { Audience } from './policy.service';

// D-154: this audience controls a woman's name. The tree displays her record with a substitute
// label when the audience excludes the viewer. Name search and protected endpoints use the same rule.

export type Presence = Exclude<Audience, 'self'>;
export const PRESENCE_DEFAULT_WOMEN: Presence = 'mahrams_women';

/**
 * The pure rule (unit-tested): may this viewer see that woman's name?
 * Owner, 2026-11-25: once she has died her name is shown to every verified relative; her audience setting covers the living.
 */
export function seesWoman(kin: Kinship, viewer: string, woman: string, presence: Presence, deceased = false): boolean {
  if (viewer === woman) return true;
  if (deceased) return kin.connected(viewer, woman);
  if (presence === 'verified') return kin.connected(viewer, woman);
  if (presence === 'close') return kin.close(woman, viewer);
  if (!kin.male(viewer)) return true;
  const m = kin.mahram(woman, viewer);
  return m === 'mahram' || m === 'spouse';
}

/** Of these people, the women whose names this viewer may not see. */
export async function hiddenFrom(pool: Pool | PoolClient, kin: Kinship, viewer: string, ids: Iterable<string>): Promise<Set<string>> {
  const out = new Set<string>();
  const women = [...new Set(ids)].filter(x => x !== viewer && kin.has(x) && !kin.male(x));
  if (!women.length) return out;
  const r = await pool.query<{ id: string; a: Presence | null; deceased: boolean }>(
    `select s.person_id as id, s.presence_audience as a, p.life_status = 'deceased' as deceased
       from effective_person_privacy s join person p on p.id = s.person_id where s.person_id = any($1::uuid[])`, [women]);
  for (const w of r.rows) if (!seesWoman(kin, viewer, w.id, w.a ?? PRESENCE_DEFAULT_WOMEN, w.deceased)) out.add(w.id);
  return out;
}
