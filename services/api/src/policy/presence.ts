import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import type { Audience } from './policy.service';

// D-101 (owner): who sees a woman's name and place in the tree. By default only her mahrams and the women of the
// family; she may widen it to all verified relatives or her close relatives after she joins. Men are seen by every
// verified relative, as before. The viewer always sees himself, and a woman sees every woman.

export type Presence = Exclude<Audience, 'self'>;
export const PRESENCE_DEFAULT_WOMEN: Presence = 'mahrams_women';

/** The pure rule (unit-tested): may this viewer see that woman's name and place? */
export function seesWoman(kin: Kinship, viewer: string, woman: string, presence: Presence): boolean {
  if (viewer === woman) return true;
  if (!kin.male(viewer)) return true;
  if (presence === 'verified') return kin.connected(viewer, woman);
  if (presence === 'close') return kin.close(woman, viewer);
  const m = kin.mahram(woman, viewer);
  return m === 'mahram' || m === 'spouse';
}

/** Of these people, the women this viewer may not see (their names and places are left out). */
export async function hiddenFrom(pool: Pool, kin: Kinship, viewer: string, ids: Iterable<string>): Promise<Set<string>> {
  const out = new Set<string>();
  if (!kin.male(viewer)) return out; // a woman sees every woman of the family
  const women = [...new Set(ids)].filter(x => x !== viewer && kin.has(x) && !kin.male(x));
  if (!women.length) return out;
  const r = await pool.query<{ id: string; a: Presence | null }>(
    'select p.id, s.presence_audience as a from person p left join privacy_setting s on s.person_id = p.id where p.id = any($1::uuid[])', [women]);
  for (const w of r.rows) if (!seesWoman(kin, viewer, w.id, w.a ?? PRESENCE_DEFAULT_WOMEN)) out.add(w.id);
  return out;
}
