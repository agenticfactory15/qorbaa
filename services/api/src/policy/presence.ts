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
  if (!kin.has(viewer) || !kin.has(woman) || !kin.connected(viewer, woman)) return false;
  if (deceased) return true;
  if (presence === 'verified') return true;
  if (presence === 'close') return kin.close(woman, viewer);
  if (!kin.male(viewer)) return true;
  const m = kin.mahram(woman, viewer);
  return m === 'mahram' || m === 'spouse';
}

/** Of these people, the women whose names this viewer may not see. */
export async function hiddenFrom(pool: Pool | PoolClient, kin: Kinship, viewer: string, ids: Iterable<string>): Promise<Set<string>> {
  const out = new Set<string>();
  const uniq = [...new Set(ids)].filter(x => x !== viewer);
  if (!uniq.length) return out;
  const r = await pool.query<{ id: string; gender: 'm' | 'f'; a: Presence | null; deceased: boolean }>(
    `select p.id, p.gender, s.presence_audience as a, p.life_status = 'deceased' as deceased
       from person p left join effective_person_privacy s on s.person_id = p.id where p.id = any($1::uuid[])`, [uniq]);
  for (const w of r.rows) {
    if (w.gender !== 'f') continue;
    if (!kin.has(w.id) || !seesWoman(kin, viewer, w.id, w.a ?? PRESENCE_DEFAULT_WOMEN, w.deceased)) out.add(w.id);
  }
  return out;
}
