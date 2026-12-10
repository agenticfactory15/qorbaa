import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { cityLabel, requireCity, storedCity, type CitySelection } from '../locations/catalog';
import type { Pool } from 'pg';
import { toE164 } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { hiddenFrom } from '../policy/presence';
import { GovernanceService, type Pending } from '../governance/governance.service';
import { assertNotPending } from '../join/claims';
import { addNursingRelation, addRelation, changeSet, cleanName, createPerson, optionalNamePart, personOfAccount, type Gender } from '../persons/persons';

// Profile completion after verification (FR-007, UX-SPEC §8.1 step 4–5, D-064). Every question is optional.
// Audiences follow D-046 and D-059 (default: all verified relatives) and D-060 (mahrams_women for women only).

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export const AUDIENCES: Audience[] = ['verified', 'close', 'mahrams_women', 'self'];
export type BirthCalendar = 'hijri_umq' | 'greg';

export interface Kin { given: string; alive: boolean | null; confirmed: boolean }
export interface ProfileView {
  gender: Gender;
  givenName: string;
  nickname: string | null;
  kunya: string | null;
  birth: { calendar: BirthCalendar; year: number } | null;
  city: string | null;
  citySelection: CitySelection | null;
  phone: string | null;
  audiences: { phone: Audience; city: Audience };
  audienceOptions: Audience[];
  mother: Kin | null;
  spouses: Kin[];
  milkMothers: Kin[];
  maternalUncles: Kin[];
  personId: string;
  completion: Completion;
}

/** D-119: one explainable score over the member's own details and his close relatives' links. */
export type ItemState = 'done' | 'missing' | 'none' | 'unknown';
export interface CompletionItem { key: string; group: 'self' | 'family'; state: ItemState; count?: number; declarable: boolean }
export interface Completion {
  percent: number; items: CompletionItem[]; next: string | null;
  self: { done: number; total: number }; family: { done: number; total: number };
  /** Separate encouragement, never part of the percentage: close living relatives who joined. */
  invites: { joined: number; total: number };
  // Kept for older clients.
  done: string[]; missing: string[]; relatives: { joined: number; total: number };
}
export const DECLARABLE = ['brothers', 'sisters', 'spouse', 'children'] as const;
export type Declarable = (typeof DECLARABLE)[number];

const bad = (error: string) => new BadRequestException({ error });

/** Years accepted for a living member: Hijri 1300–1450, Gregorian 1880–this year. Never a future year. */
export function checkBirthYear(calendar: unknown, year: unknown, now = new Date()): { calendar: BirthCalendar; year: number } {
  if (calendar !== 'hijri_umq' && calendar !== 'greg') throw bad('calendar_invalid');
  const y = typeof year === 'number' ? year : Number(year);
  const max = calendar === 'greg' ? now.getUTCFullYear() : Math.floor((now.getUTCFullYear() - 622) * 33 / 32) + 1;
  const min = calendar === 'greg' ? 1880 : 1300;
  if (!Number.isInteger(y) || y < min || y > max) throw bad('year_invalid');
  return { calendar, year: y };
}

export function checkAudience(a: unknown, gender: Gender): Audience {
  if (!AUDIENCES.includes(a as Audience)) throw bad('audience_invalid');
  if (a === 'mahrams_women' && gender !== 'f') throw bad('audience_invalid'); // offered to women only, never shown to men (D-060)
  return a as Audience;
}

@Injectable()
export class ProfileService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(GovernanceService) private readonly gov: GovernanceService) {
    gov.register('profile.addKin', (a, x) => this.addKin(a, x[0], x[1], x[2]));
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    return p;
  }

  async view(accountId: string): Promise<ProfileView> {
    const p = await this.me(accountId);
    const r = await this.pool.query<{ given: string; nickname: string | null; kunya: string | null; birth_calendar: BirthCalendar | null; birth_year: number | null; city: string | null; city_id: number | null; phone_e164: string | null; phone_audience: Audience; city_audience: Audience }>(
      `select pn.given, pn.nickname, pn.kunya, p.birth_calendar, p.birth_year, p.city, p.city_id, p.phone_e164, ps.phone_audience, ps.city_audience
         from person p join person_name pn on pn.person_id = p.id join effective_person_privacy ps on ps.person_id = p.id where p.id = $1`,
      [p.personId],
    );
    const row = r.rows[0]!;
    const kin = await this.pool.query<{ type: string; person_id: string; gender: Gender; given: string; life_status: string; status: string; dir: 'in' | 'out'; reused: boolean | null; created_by: string | null; milk_confirmed: boolean | null }>(
      `select r.type, o.id as person_id, o.gender, opn.given, o.life_status, r.status, r.created_by, cs.kind = 'relative.link_milk_mother' as reused,
              n.conditions_state <> 'unknown' as milk_confirmed, case when r.to_record = mine.id then 'in' else 'out' end as dir
         from person_record mine
         join relation r on (r.to_record = mine.id or r.from_record = mine.id) and r.status <> 'disputed'
         join person_record orec on orec.id = case when r.to_record = mine.id then r.from_record else r.to_record end
         join person o on o.id = orec.person_id join person_name opn on opn.person_id = o.id
         left join change_set cs on cs.id = r.change_set_id left join nursing n on n.relation_id = r.id
        where mine.person_id = $1`,
      [p.personId],
    );
    const k = (x: (typeof kin.rows)[number]): Kin => ({ given: x.given, alive: x.life_status === 'alive' ? true : x.life_status === 'deceased' ? false : null, confirmed: x.status === 'confirmed' });
    const mother = kin.rows.find(x => x.type === 'PARENT_OF' && x.dir === 'in' && x.gender === 'f');
    const spouses = kin.rows.filter(x => x.type === 'SPOUSE_OF').map(k);
    const milk = kin.rows.filter(x => x.type === 'NURSED_BY' && x.dir === 'out');
    const engine = milk.length ? await this.kinship.engineFor(p.personId) : null;
    const hidden = engine ? await hiddenFrom(this.pool, engine, p.personId, milk.map(x => x.person_id)) : new Set<string>();
    const milkMothers = milk.map(x => {
      const connected = engine?.connected(p.personId, x.person_id);
      // Before a new record connects to the tree, the member may still see the name he entered.
      const showName = connected ? !hidden.has(x.person_id) : !x.reused && x.created_by === accountId;
      const entry = k(x);
      return { given: showName ? entry.given : 'كريمة', alive: connected || showName ? entry.alive : null,
        confirmed: entry.confirmed && x.milk_confirmed === true };
    });
    const uncles = await this.pool.query<{ given: string; life_status: string }>(
      `select upn.given, u.life_status
         from person_record mine
         join relation rm on rm.to_record = mine.id and rm.type = 'PARENT_OF' and rm.status = 'confirmed'
         join person_record mr on mr.id = rm.from_record join person m on m.id = mr.person_id and m.gender = 'f'
         join person_record mr2 on mr2.person_id = m.id
         join relation rg on rg.to_record = mr2.id and rg.type = 'PARENT_OF' and rg.status = 'confirmed'
         join relation rs on rs.from_record = rg.from_record and rs.type = 'PARENT_OF' and rs.status = 'confirmed' and rs.to_record <> mr2.id
         join person_record ur on ur.id = rs.to_record join person u on u.id = ur.person_id and u.gender = 'm'
         join person_name upn on upn.person_id = u.id
        where mine.person_id = $1`,
      [p.personId],
    );
    const birth = row.birth_calendar && row.birth_year ? { calendar: row.birth_calendar, year: row.birth_year } : null;
    const completion = await this.completion(p.personId, { birth: !!birth, city: !!row.city, phone: !!row.phone_e164 });
    return {
      personId: p.personId,
      gender: p.gender,
      givenName: row.given,
      nickname: row.nickname,
      kunya: row.kunya,
      birth,
      city: cityLabel(row.city, row.city_id),
      citySelection: storedCity(row.city, row.city_id),
      phone: row.phone_e164,
      audiences: { phone: row.phone_audience, city: row.city_audience },
      audienceOptions: AUDIENCES.filter(a => a !== 'mahrams_women' || p.gender === 'f'),
      mother: mother ? k(mother) : null,
      spouses,
      milkMothers,
      maternalUncles: uncles.rows.map(u => ({ given: u.given, alive: u.life_status === 'alive' ? true : u.life_status === 'deceased' ? false : null, confirmed: true })),
      completion,
    };
  }

  /**
   * D-119 «اكتمال ملفك وعائلتك»: his own details (birth year, city, phone) and his close relatives' links (father,
   * mother, brothers, sisters, spouse, children). A category he declared «لا يوجد» leaves the denominator; «لا أعرف» and
   * an empty category stay missing. A recorded relative always wins over a declaration. Relatives who have not joined
   * count as recorded; joining is a separate encouragement (invites), never part of the percentage.
   */
  async completion(personId: string, own: { birth: boolean; city: boolean; phone: boolean }): Promise<Completion> {
    const kin = (await this.kinship.engineFor(personId))!;
    const parents = kin.parents(personId);
    const father = parents.find(x => kin.male(x)), mother = parents.find(x => !kin.male(x));
    const sibs = [...new Set(parents.flatMap(x => kin.children(x)))].filter(x => x !== personId);
    const counts: Record<Declarable, number> = {
      brothers: sibs.filter(x => kin.male(x)).length, sisters: sibs.filter(x => !kin.male(x)).length,
      spouse: new Set(kin.marriages(personId).map(m => m.spouse)).size, children: kin.children(personId).length,
    };
    const decl = new Map((await this.pool.query<{ category: Declarable; state: 'none' | 'unknown' }>('select category, state from relative_declaration where person_id = $1', [personId])).rows.map(r => [r.category, r.state]));
    const items: CompletionItem[] = [
      { key: 'birth', group: 'self', state: own.birth ? 'done' : 'missing', declarable: false },
      { key: 'city', group: 'self', state: own.city ? 'done' : 'missing', declarable: false },
      { key: 'phone', group: 'self', state: own.phone ? 'done' : 'missing', declarable: false },
      { key: 'father', group: 'family', state: father ? 'done' : 'missing', declarable: false },
      { key: 'mother', group: 'family', state: mother ? 'done' : 'missing', declarable: false },
      ...DECLARABLE.map((k): CompletionItem => ({ key: k, group: 'family', count: counts[k], declarable: true,
        state: counts[k] > 0 ? 'done' : decl.get(k) ?? 'missing' })),
    ];
    const applies = items.filter(i => i.state !== 'none');
    const done = applies.filter(i => i.state === 'done');
    const part = (g: 'self' | 'family') => ({ done: done.filter(i => i.group === g).length, total: applies.filter(i => i.group === g).length });
    const near = (await this.kinship.relativesWithin(personId, 3)).filter(x => x.alive);
    const joined = near.filter(x => x.joined).length;
    return {
      percent: applies.length ? Math.round((100 * done.length) / applies.length) : 100,
      items, next: applies.find(i => i.state !== 'done')?.key ?? null,
      self: part('self'), family: part('family'), invites: { joined, total: near.length },
      done: done.map(i => i.key), missing: applies.filter(i => i.state !== 'done').map(i => i.key), relatives: { joined, total: near.length },
    };
  }

  /** «ليس لدي إخوة» / «لا أعرف» / withdrawn (state null). Refused while such a relative is recorded (it would hide him). */
  async declare(accountId: string, categoryIn: unknown, stateIn: unknown): Promise<ProfileView> {
    const p = await this.me(accountId);
    if (!DECLARABLE.includes(categoryIn as Declarable)) throw bad('category_invalid');
    const category = categoryIn as Declarable;
    if (stateIn !== 'none' && stateIn !== 'unknown' && stateIn !== null) throw bad('state_invalid');
    const c0 = await this.completion(p.personId, { birth: true, city: true, phone: true });
    if (stateIn === 'none' && (c0.items.find(i => i.key === category)?.count ?? 0) > 0) throw new ConflictException({ error: 'relatives_exist' });
    await tx(this.pool, async c => {
      const before = (await c.query('select state from relative_declaration where person_id = $1 and category = $2', [p.personId, category])).rows[0]?.state ?? null;
      if (stateIn === null) await c.query('delete from relative_declaration where person_id = $1 and category = $2', [p.personId, category]);
      else await c.query(`insert into relative_declaration (person_id, category, state, account_id) values ($1, $2, $3, $4)
                           on conflict (person_id, category) do update set state = excluded.state, account_id = excluded.account_id, updated_at = now()`, [p.personId, category, stateIn, accountId]);
      await changeSet(c, accountId, 'profile.declaration', { person: p.personId, category, before, after: stateIn });
    });
    return this.view(accountId);
  }

  async setNameDetails(accountId: string, nicknameIn: unknown, kunyaIn: unknown): Promise<ProfileView> {
    const p = await this.me(accountId);
    const nickname = optionalNamePart(nicknameIn);
    const kunya = optionalNamePart(kunyaIn);
    if (nickname === undefined || kunya === undefined) throw bad('name_invalid');
    await tx(this.pool, async c => {
      const before = (await c.query('select nickname, kunya from person_name where person_id = $1 for update', [p.personId])).rows[0];
      await c.query('update person_name set nickname = $2, kunya = $3 where person_id = $1', [p.personId, nickname, kunya]);
      await changeSet(c, accountId, 'profile.name_details', { person: p.personId, before, after: { nickname, kunya } });
    });
    return this.view(accountId);
  }

  async setBirth(accountId: string, calendar: unknown, year: unknown): Promise<ProfileView> {
    const p = await this.me(accountId);
    const b = checkBirthYear(calendar, year);
    await tx(this.pool, async c => {
      await c.query(`update person set birth_calendar = $2, birth_year = $3, birth_precision = 'year' where id = $1`, [p.personId, b.calendar, b.year]);
      await changeSet(c, accountId, 'profile.birth', { person: p.personId, ...b });
    });
    return this.view(accountId);
  }

  private async setWithAudience(accountId: string, field: 'city' | 'phone', value: string, audienceIn: unknown, cityId?: number): Promise<ProfileView> {
    const p = await this.me(accountId);
    const audience = audienceIn === undefined ? undefined : checkAudience(audienceIn, p.gender);
    await tx(this.pool, async c => {
      if (field === 'city') await c.query('update person set city = $2, city_id = $3 where id = $1', [p.personId, value, cityId]);
      else await c.query('update person set phone_e164 = $2 where id = $1', [p.personId, value]);
      await c.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [p.personId]);
      if (audience) await c.query(`update privacy_setting set ${field}_audience = $2, updated_at = now() where person_id = $1`, [p.personId, audience]);
      await changeSet(c, accountId, `profile.${field}`, { person: p.personId, audience: audience ?? null }); // the value itself stays out of the log
    });
    return this.view(accountId);
  }

  async setCity(accountId: string, cityId: unknown, legacy: unknown, audience: unknown): Promise<ProfileView> {
    const city = requireCity(cityId, legacy);
    return this.setWithAudience(accountId, 'city', city.label, audience, city.id);
  }

  async setPhone(accountId: string, phone: unknown, audience: unknown): Promise<ProfileView> {
    const v = typeof phone === 'string' ? toE164(phone) : null;
    if (!v) throw bad('phone_invalid');
    return this.setWithAudience(accountId, 'phone', v, audience);
  }

  async setAudience(accountId: string, field: unknown, audience: unknown): Promise<ProfileView> {
    if (field !== 'city' && field !== 'phone') throw bad('field_invalid');
    const p = await this.me(accountId);
    const a = checkAudience(audience, p.gender);
    await tx(this.pool, async c => {
      await c.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [p.personId]);
      await c.query(`update privacy_setting set ${field}_audience = $2, updated_at = now() where person_id = $1`, [p.personId, a]);
      await changeSet(c, accountId, `privacy.${field}`, { person: p.personId, audience: a });
    });
    return this.view(accountId);
  }

  /**
   * «لتزداد صلتك بأخوالك وأنسابك» (D-064): his mother, his spouse, or his milk mother, each a NEW person attached only to him.
   * Mother, spouse and milk-mother links are recorded on addition. Existing milk mothers are linked separately
   * through the tree service (D-158).
   */
  async addKin(accountId: string, kind: unknown, nameIn: unknown, aliveIn: unknown): Promise<ProfileView | Pending> {
    if (kind === 'maternal_uncle') return this.addMaternalUncle(accountId, nameIn, aliveIn);
    if (kind !== 'mother' && kind !== 'spouse' && kind !== 'milk_mother') throw bad('kind_invalid');
    if (kind !== 'spouse') await assertNotPending(this.pool, accountId); // D-272: only a spouse or children while pending
    const name = cleanName(nameIn as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    const life = aliveIn === true ? 'alive' : aliveIn === false ? 'deceased' : 'unknown';
    const p = await this.me(accountId);
    const gated = await tx(this.pool, async c => {
      // #152: his own mother, spouse or milk mother is a completion addition (D-217).
      const g = await this.gov.gate(accountId, 'profile.addKin', [kind, nameIn, aliveIn], [{ category: 'add_completion', target: p.personId }],
        { action: 'add', relation: kind, name: name.given }, c);
      if (g) return g;
      if (kind === 'mother') {
        const has = await c.query(
          `select 1 from relation r join person_record pr on pr.id = r.from_record join person m on m.id = pr.person_id
            join person_record mine on mine.id = r.to_record
            where mine.person_id = $1 and r.type = 'PARENT_OF' and m.gender = 'f' and r.status <> 'disputed'`,
          [p.personId],
        );
        if (has.rowCount) throw new ConflictException({ error: 'mother_exists' });
      }
      const gender: Gender = kind === 'spouse' ? (p.gender === 'm' ? 'f' : 'm') : 'f';
      const cs = await changeSet(c, accountId, `profile.add_${kind}`, { person: p.personId });
      const other = await createPerson(c, { name, gender, life, createdBy: accountId });
      await c.query("update change_set set payload_json = payload_json || jsonb_build_object('added', $2::text) where id = $1", [cs, other.personId]);
      if (kind === 'mother') await addRelation(c, 'PARENT_OF', other.recordId, p.recordId, 'confirmed', accountId, cs);
      if (kind === 'spouse') {
        const [h, w] = p.gender === 'm' ? [p.recordId, other.recordId] : [other.recordId, p.recordId];
        await addRelation(c, 'SPOUSE_OF', h, w, 'confirmed', accountId, cs);
      }
      if (kind === 'milk_mother') await addNursingRelation(c, p.recordId, other.recordId, accountId, cs);
      return null;
    });
    if (gated) return gated;
    return this.view(accountId);
  }

  /**
   * D-064: «أضف أحد أخوالك أو ابدأ شجرة أخوالك». Needs his mother in the tree. The uncle is her brother: a son of her father.
   * If her father is not a person yet, he is created from the name entered for him (or the father name stored with her).
   */
  private async addMaternalUncle(accountId: string, nameIn: unknown, aliveIn: unknown): Promise<ProfileView | Pending> {
    const input = (nameIn ?? {}) as Record<string, unknown>;
    const name = cleanName(input);
    if (!name) throw bad('name_invalid');
    await assertNotPending(this.pool, accountId); // D-272: a maternal uncle is outside the pending scope
    const p = await this.me(accountId);
    const gated = await tx(this.pool, async c => {
      const m = await c.query<{ record_id: string; person_id: string; family: string | null; father_name: string | null }>(
        `select mr.id as record_id, m.id as person_id, mpn.family, mpn.ancestor_names[1] as father_name
           from person_record mine join relation r on r.to_record = mine.id and r.type = 'PARENT_OF' and r.status = 'confirmed'
           join person_record mr on mr.id = r.from_record join person m on m.id = mr.person_id and m.gender = 'f'
           join person_name mpn on mpn.person_id = m.id
          where mine.person_id = $1 limit 1`,
        [p.personId],
      );
      const mother = m.rows[0];
      if (!mother) throw new ConflictException({ error: 'mother_missing' });
      // #152: an uncle is a lineage addition in his mother's family (D-217); refused here when it would need approval.
      const g = await this.gov.gate(accountId, 'profile.addKin', ['maternal_uncle', nameIn, aliveIn], [{ category: 'add_paternal', target: mother.person_id }],
        { action: 'add', relation: 'maternal_uncle', name: name.given }, c);
      if (g) return g;
      const cs = await changeSet(c, accountId, 'profile.add_maternal_uncle', { person: p.personId });
      const gf = await c.query<{ record_id: string }>(
        `select fr.id as record_id from relation r join person_record fr on fr.id = r.from_record join person f on f.id = fr.person_id and f.gender = 'm'
           join person_record mr on mr.id = r.to_record
          where mr.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed' limit 1`,
        [mother.person_id],
      );
      let gfRecord = gf.rows[0]?.record_id;
      if (!gfRecord) {
        const gfName = cleanName({ given: name.father || mother.father_name || '', family: name.family || mother.family || '' });
        if (!gfName) throw bad('grandfather_name_missing');
        gfRecord = (await createPerson(c, { name: gfName, gender: 'm', life: 'unknown', createdBy: accountId })).recordId;
        await addRelation(c, 'PARENT_OF', gfRecord, mother.record_id, 'confirmed', accountId, cs);
      }
      const uncle = await createPerson(c, {
        name: { given: name.given, family: name.family || mother.family || '' },
        gender: 'm', life: aliveIn === true ? 'alive' : aliveIn === false ? 'deceased' : 'unknown', createdBy: accountId,
      });
      await addRelation(c, 'PARENT_OF', gfRecord, uncle.recordId, 'confirmed', accountId, cs);
      return null;
    });
    if (gated) return gated;
    return this.view(accountId);
  }
}
