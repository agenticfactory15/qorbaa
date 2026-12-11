import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { cityLabel } from '../locations/catalog';
import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { PG } from '../db/db';
import { kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { KinshipService } from '../kinship/kinship.service';
import { PolicyService } from '../policy/policy.service';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';

// «أقاربي في مدينة» (D-118 §6). Only a city the relative shares with this viewer counts, checked on the server by the
// same policy as his card (audience, D-101, blocks both ways). No live location, no distance, nothing about a hidden
// city can be inferred: a relative whose city is hidden is simply not in any list. Phone only as the policy allows.

export interface CityRelative { personId: string; name: string; nasab: string; title: string | null; phone: string | null; registered: boolean }

@Injectable()
export class CityService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(PolicyService) private readonly policy: PolicyService) {}

  /** Every relative whose city this viewer may see, with that city. */
  private async visibleCities(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) throw new NotFoundException({ error: 'no_person' });
    const closeIds = kinNodes(kin, me.personId).filter(id => kin.close(me.personId, id));
    const rows = (await this.pool.query<{ id: string; city: string; city_id: number | null; phone: string | null; account_id: string | null }>(
      `select p.id, p.city, p.city_id, p.phone_e164 as phone, p.account_id from person p
        where p.id <> $1 and p.removed_at is null and p.city is not null and p.life_status <> 'deceased'
          and (${SAME_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')} or p.id = any($2::uuid[]))`, [me.personId, closeIds])).rows
      .filter(r => kin.has(r.id) && kin.connected(me.personId, r.id));
    const hidden = await hiddenFrom(this.pool, kin, me.personId, rows.map(r => r.id));
    const out: { id: string; city: string; phone: string | null; registered: boolean }[] = [];
    for (const r of rows) {
      if (hidden.has(r.id)) continue;
      const v = await this.policy.visible(me.personId, r.id, ['city', 'phone']);
      const label = v.has('city') ? cityLabel(r.city, r.city_id) : null;
      if (label) out.push({ id: r.id, city: label, phone: v.has('phone') ? r.phone : null, registered: !!r.account_id });
    }
    return { me: me.personId, kin, list: out };
  }

  async cities(accountId: string) {
    const { list } = await this.visibleCities(accountId);
    const by = new Map<string, { name: string; n: number }>();
    for (const r of list) { const k = normalizeName(r.city); const c = by.get(k); if (c) c.n++; else by.set(k, { name: r.city, n: 1 }); }
    return [...by.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ar'));
  }

  async inCity(accountId: string, cityIn: unknown): Promise<CityRelative[]> {
    const city = typeof cityIn === 'string' ? normalizeName(cityLabel(cityIn.slice(0, 200)) ?? '') : '';
    if (!city) return [];
    const { me, kin, list } = await this.visibleCities(accountId);
    const hits = list.filter(r => normalizeName(r.city) === city);
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const ids = [...new Set(hits.flatMap(h => [h.id, father(h.id)].filter((x): x is string => !!x)))];
    const names = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [ids])).rows.map(x => [x.person_id, x.given]));
    return hits
      .map(h => ({ h, d: kin.degree(me, h.id) ?? 99 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 200)
      .map(({ h }) => {
        const f = father(h.id);
        return { personId: h.id, name: names.get(h.id) ?? '', nasab: f ? `${names.get(h.id)} ${kin.male(h.id) ? 'بن' : 'بنت'} ${names.get(f)}` : names.get(h.id) ?? '', title: kin.title(me, h.id), phone: h.phone, registered: h.registered };
      });
  }
}
