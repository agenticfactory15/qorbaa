import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { cityLabel, requireCity, storedCity, type CitySelection } from '../locations/catalog';
import type { Pool } from 'pg';
import { toE164 } from '@qurba/arabic';
import { PG, readOnlyTx, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { hiddenFrom } from '../policy/presence';
import { GovernanceService, type Pending } from '../governance/governance.service';
import { assertNotPending } from '../join/claims';
import { addNursingRelation, addRelation, changeSet, cleanName, createPerson, optionalNamePart, personOfAccount, type Gender } from '../persons/persons';
import { AddRelativesFlow } from '../persons/add-flow.service';
import { RelativesService } from '../persons/relatives.service';

// Profile completion after verification (FR-007, UX-SPEC §8.1 step 4–5, D-064). Every question is optional.
// Audiences follow D-046 and D-059 (default: all verified relatives) and D-060 (mahrams_women for women only).

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export const AUDIENCES: Audience[] = ['verified', 'close', 'mahrams_women', 'self'];
export type BirthCalendar = 'hijri_umq' | 'greg';

export interface Kin { given: string; alive: boolean | null; confirmed: boolean }
export interface ProfileView {
  gender: Gender;
  givenName: string;
  /** His own father and grandfather as recorded (owner report 2026-12-13: the import finds him in the file by them). */
  ancestorNames: string[];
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

/** D-119 / D-273(6): thirteen equal items (done = 1, partial = 0.5, missing/unknown = 0; none/closed excluded). */
export type ItemState = 'done' | 'partial' | 'missing' | 'none' | 'unknown';
export interface CompletionItem { key: string; group: 'self' | 'family'; state: ItemState; weight: number; count?: number; declarable: boolean; closed?: boolean }
export interface Completion {
  percent: number; allDone: boolean; items: CompletionItem[]; next: string | null;
  self: { done: number; total: number }; family: { done: number; total: number };
  /** Separate encouragement, never part of the percentage: close living relatives who joined. */
  invites: { joined: number; total: number };
  // Kept for older clients.
  done: string[]; missing: string[]; relatives: { joined: number; total: number };
}
export const DECLARABLE = [
  'brothers', 'sisters', 'spouse', 'children',
  'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts',
] as const;
export type Declarable = (typeof DECLARABLE)[number];
const UNCLES_AUNTS = new Set<string>(['paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts']);
const MULTI_DECLARABLE = new Set<Declarable>([
  'brothers', 'sisters', 'children', 'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts',
]);
const ALL_COMPLETION_KEYS = [
  'birth', 'city', 'phone', 'father', 'mother',
  'spouse', 'brothers', 'sisters', 'children',
  'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts',
] as const;
const REMINDER_KEYS = new Set<string>(['invite', 'life', 'personal', ...ALL_COMPLETION_KEYS]);
export interface ReminderEntry { key: string; kind: 'general' | 'completion'; title: string; detail?: string; href: string }
export interface RemindersView { active: ReminderEntry[]; closed: ReminderEntry[]; hasActive: boolean }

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
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(GovernanceService) private readonly gov: GovernanceService,
    @Inject(AddRelativesFlow) private readonly flow: AddRelativesFlow,
    @Inject(RelativesService) private readonly relatives: RelativesService,
  ) {
    gov.register('profile.addKin', (a, x) => this.addKin(a, x[0], x[1], x[2], x[3]));
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    return p;
  }

  async view(accountId: string): Promise<ProfileView> {
    const p = await this.me(accountId);
    const r = await this.pool.query<{ given: string; ancestor_names: string[] | null; nickname: string | null; kunya: string | null; birth_calendar: BirthCalendar | null; birth_year: number | null; city: string | null; city_id: number | null; phone_e164: string | null; phone_audience: Audience; city_audience: Audience }>(
      `select pn.given, pn.ancestor_names, pn.nickname, pn.kunya, p.birth_calendar, p.birth_year, p.city, p.city_id, p.phone_e164, ps.phone_audience, ps.city_audience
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
    const completion = await this.completion(p.personId, { birth: !!birth, city: !!row.city, phone: !!row.phone_e164 }, accountId);
    return {
      personId: p.personId,
      gender: p.gender,
      givenName: row.given,
      ancestorNames: (row.ancestor_names ?? []).slice(0, 2),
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
   * D-119 / D-273(6) «اكتمال ملفك وعائلتك»: 13 equal items (3 own details + 10 close/extended family categories).
   * Single items score 1 when recorded; multi-relative categories score 0.5 until confirmed 'complete' (1).
   * Categories declared «ليس لدي» ('none') or closed as reminders leave the denominator. Join ratio stays independent.
   */
  private async completion(personId: string, own: { birth: boolean; city: boolean; phone: boolean }, accountIdIn?: string): Promise<Completion> {
    const kin = (await this.kinship.engineFor(personId))!;
    const parents = kin.parents(personId);
    const father = parents.find(x => kin.male(x)), mother = parents.find(x => !kin.male(x));
    const sibs = [...new Set(parents.flatMap(x => kin.children(x)))].filter(x => x !== personId);
    const fatherSibs = father ? [...new Set(kin.parents(father).flatMap(gp => kin.children(gp)))].filter(x => x !== father) : [];
    const motherSibs = mother ? [...new Set(kin.parents(mother).flatMap(gp => kin.children(gp)))].filter(x => x !== mother) : [];
    const counts: Record<Declarable, number> = {
      spouse: new Set(kin.marriages(personId).map(m => m.spouse)).size,
      brothers: sibs.filter(x => kin.male(x)).length,
      sisters: sibs.filter(x => !kin.male(x)).length,
      children: kin.children(personId).length,
      paternal_uncles: fatherSibs.filter(x => kin.male(x)).length,
      paternal_aunts: fatherSibs.filter(x => !kin.male(x)).length,
      maternal_uncles: motherSibs.filter(x => kin.male(x)).length,
      maternal_aunts: motherSibs.filter(x => !kin.male(x)).length,
    };
    const accountId = accountIdIn ?? (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [personId])).rows[0]?.account_id ?? null;
    const decl = new Map((await this.pool.query<{ category: Declarable; state: 'none' | 'unknown' | 'complete' }>(
      'select category, state from relative_declaration where person_id = $1', [personId],
    )).rows.map(r => [r.category, r.state]));
    const closedSet = accountId
      ? new Set((await this.pool.query<{ reminder_key: string }>(
          "select reminder_key from account_reminder_state where account_id = $1 and state = 'closed'", [accountId],
        )).rows.map(r => r.reminder_key))
      : new Set<string>();

    const rawItems: CompletionItem[] = [
      { key: 'birth', group: 'self', state: own.birth ? 'done' : 'missing', weight: own.birth ? 1 : 0, declarable: false },
      { key: 'city', group: 'self', state: own.city ? 'done' : 'missing', weight: own.city ? 1 : 0, declarable: false },
      { key: 'phone', group: 'self', state: own.phone ? 'done' : 'missing', weight: own.phone ? 1 : 0, declarable: false },
      { key: 'father', group: 'family', state: father ? 'done' : 'missing', weight: father ? 1 : 0, declarable: false },
      { key: 'mother', group: 'family', state: mother ? 'done' : 'missing', weight: mother ? 1 : 0, declarable: false },
      // Owner report 2026-12-13: the completion page no longer counts or asks for uncles and aunts (the tree still shows them).
      ...DECLARABLE.filter(k => !UNCLES_AUNTS.has(k)).map((k): CompletionItem => {
        const c = counts[k];
        const d = decl.get(k);
        if (c > 0) {
          const isDone = !MULTI_DECLARABLE.has(k) || d === 'complete';
          return { key: k, group: 'family', count: c, declarable: true, state: isDone ? 'done' : 'partial', weight: isDone ? 1 : 0.5 };
        }
        const st: ItemState = d === 'none' ? 'none' : d === 'unknown' ? 'unknown' : 'missing';
        return { key: k, group: 'family', count: 0, declarable: true, state: st, weight: 0 };
      }),
    ];
    const items = rawItems.map(i => ({ ...i, closed: i.state !== 'done' && i.state !== 'none' && closedSet.has(i.key) }));
    // Dismissing a reminder hides the reminder card only and must never inflate completion or mark data complete.
    const applies = items.filter(i => i.state !== 'none');
    const done = applies.filter(i => i.state === 'done');
    const totalWeight = applies.reduce((sum, i) => sum + i.weight, 0);
    const part = (g: 'self' | 'family') => ({ done: done.filter(i => i.group === g).length, total: applies.filter(i => i.group === g).length });
    const rawNear = (await this.kinship.relativesWithin(personId, 3)).filter(x => x.alive);
    let near = rawNear;
    if (accountId && rawNear.length) {
      const vis = await this.pool.query<{ id: string }>(
        `select p.id from person p where p.id = any($1::uuid[])
            and (p.account_id is null or not exists (
              select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)
                                       or (b.blocker_account_id = p.account_id and b.blocked_account_id = $2)
            ))`,
        [rawNear.map(x => x.id), accountId],
      );
      const okIds = new Set(vis.rows.map(r => r.id));
      near = rawNear.filter(x => okIds.has(x.id));
    }
    const joined = near.filter(x => x.joined).length;
    return {
      percent: applies.length ? Math.round((100 * totalWeight) / applies.length) : 100,
      allDone: applies.every(i => i.state === 'done'),
      items, next: applies.find(i => i.state !== 'done')?.key ?? null,
      self: part('self'), family: part('family'), invites: { joined, total: near.length },
      done: done.map(i => i.key), missing: applies.filter(i => i.state !== 'done').map(i => i.key), relatives: { joined, total: near.length },
    };
  }

  /** «ليس لدي إخوة» / «لا أعرف» / «نعم، جميعهم مسجلون» ('complete') / withdrawn (null). */
  async declare(accountId: string, categoryIn: unknown, stateIn: unknown): Promise<ProfileView> {
    const p = await this.me(accountId);
    if (!DECLARABLE.includes(categoryIn as Declarable)) throw bad('category_invalid');
    const category = categoryIn as Declarable;
    if (stateIn !== 'none' && stateIn !== 'unknown' && stateIn !== 'complete' && stateIn !== null) throw bad('state_invalid');
    const c0 = await this.completion(p.personId, { birth: true, city: true, phone: true }, accountId);
    const count = c0.items.find(i => i.key === category)?.count ?? 0;
    if (stateIn === 'none' && count > 0) throw new ConflictException({ error: 'relatives_exist' });
    if (stateIn === 'complete' && count === 0) throw new ConflictException({ error: 'no_relatives_recorded' });
    await tx(this.pool, async c => {
      const before = (await c.query('select state from relative_declaration where person_id = $1 and category = $2', [p.personId, category])).rows[0]?.state ?? null;
      if (stateIn === null) await c.query('delete from relative_declaration where person_id = $1 and category = $2', [p.personId, category]);
      else await c.query(`insert into relative_declaration (person_id, category, state, account_id) values ($1, $2, $3, $4)
                           on conflict (person_id, category) do update set state = excluded.state, account_id = excluded.account_id, updated_at = now()`, [p.personId, category, stateIn, accountId]);
      await changeSet(c, accountId, 'profile.declaration', { person: p.personId, category, before, after: stateIn });
    });
    return this.view(accountId);
  }

  private async unknownLifeCount(accountId: string, personId: string): Promise<number> {
    const kin = await this.kinship.engineFor(personId);
    if (!kin) return 0;
    const near = await this.kinship.relativesWithin(personId, 2);
    const ids = near.filter(x => kin.close(personId, x.id) || x.degree <= 2).map(x => x.id);
    if (!ids.length) return 0;
    const hidden = await hiddenFrom(this.pool, kin, personId, ids);
    const visibleIds = ids.filter(id => !hidden.has(id));
    if (!visibleIds.length) return 0;
    const r = await this.pool.query<{ count: number }>(
      `select count(*)::int as count from person p
        where p.id = any($1::uuid[]) and p.life_status = 'unknown' and p.removed_at is null
          and (p.account_id is null or not exists (
            select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)
                                     or (b.blocker_account_id = p.account_id and b.blocked_account_id = $2)
          ))`,
      [visibleIds, accountId],
    );
    return r.rows[0]?.count ?? 0;
  }

  /**
   * «مراجعة حالة الأقارب» (prototype P4): relatives with an unknown life status whom the viewer may see (same scope and
   * visibility as the reminder count: D-046, D-101) and may edit (not joined, so the facts `can` is 'all'). Hidden persons never appear.
   */
  async lifeReview(accountId: string): Promise<{ personId: string; name: string; title: string | null }[]> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return [];
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) return [];
    const near = await this.kinship.relativesWithin(me.personId, 2);
    const ids = near.filter(x => kin.close(me.personId, x.id) || x.degree <= 2).map(x => x.id);
    if (!ids.length) return [];
    const hidden = await hiddenFrom(this.pool, kin, me.personId, ids);
    const visibleIds = ids.filter(id => !hidden.has(id) && id !== me.personId);
    if (!visibleIds.length) return [];
    const r = await this.pool.query<{ id: string; given: string; gender: string }>(
      `select p.id, n.given, p.gender from person p join person_name n on n.person_id = p.id
        where p.id = any($1::uuid[]) and p.life_status = 'unknown' and p.removed_at is null and p.account_id is null
          and not exists (select 1 from block b where b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)`,
      [visibleIds, accountId],
    );
    const fatherOf = new Map(r.rows.map(x => [x.id, kin.parents(x.id).find(f => kin.male(f)) ?? null]));
    const fatherIds = [...new Set([...fatherOf.values()].filter((f): f is string => !!f))];
    const fatherNames = fatherIds.length
      ? new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [fatherIds])).rows.map(x => [x.person_id, x.given]))
      : new Map<string, string>();
    return r.rows
      .map(x => {
        const f = fatherOf.get(x.id);
        const fatherName = f ? fatherNames.get(f) : null;
        return { personId: x.id, name: fatherName ? `${x.given} ${x.gender === 'f' ? 'بنت' : 'بن'} ${fatherName}` : x.given, title: kin.title(me.personId, x.id) ?? null, degree: kin.degree(me.personId, x.id) ?? 50 };
      })
      .sort((a, b) => a.degree - b.degree)
      .slice(0, 50)
      .map(x => ({ personId: x.personId, name: x.name, title: x.title }));
  }

  /** C6 reminders: derived unmet goals split by open vs closed state; met goals auto-hide from both lists. */
  async reminders(accountId: string): Promise<RemindersView> {
    const v = await this.view(accountId);
    const c = v.completion;
    const closedSet = new Set((await this.pool.query<{ reminder_key: string }>(
      "select reminder_key from account_reminder_state where account_id = $1 and state = 'closed'", [accountId],
    )).rows.map(r => r.reminder_key));
    const candidates: ReminderEntry[] = [];
    if (c.invites.total > 0 && c.invites.joined < c.invites.total) {
      candidates.push({
        key: 'invite', kind: 'general', title: 'ادعُ أقاربك غير المنضمين',
        detail: `${c.invites.total - c.invites.joined} من أقاربك لم ينضموا بعد`, href: '/invite',
      });
    }
    const lifeUnknown = await this.unknownLifeCount(accountId, v.personId);
    if (lifeUnknown > 0) {
      candidates.push({
        key: 'life', kind: 'general', title: 'حدّث حالة الحياة لكبار السن',
        detail: `${lifeUnknown} من أقاربك حالتهم غير مسجلة`, href: '/relatives/life-review',
      });
    }
    if (!v.birth || !v.city || !v.phone) {
      candidates.push({
        key: 'personal', kind: 'general', title: 'حدّث بياناتك الشخصية',
        detail: 'المدينة والجوال وسنة الميلاد، ومن يراها', href: '/profile/complete',
      });
    }
    const labels: Record<string, string> = {
      birth: 'سنة ميلادك', city: 'مدينتك', phone: 'رقم جوالك', father: 'الأب', mother: 'الأم',
      spouse: v.gender === 'm' ? 'الزوجة' : 'الزوج', brothers: 'الإخوة', sisters: 'الأخوات', children: 'الأبناء والبنات',
      paternal_uncles: 'الأعمام', paternal_aunts: 'العمات', maternal_uncles: 'الأخوال', maternal_aunts: 'الخالات',
    };
    for (const item of c.items) {
      if (item.state === 'done' || item.state === 'none') continue;
      candidates.push({
        key: item.key, kind: 'completion', title: labels[item.key] ?? item.key,
        href: item.group === 'self' ? '/profile/complete' : '/relatives',
      });
    }
    const active = candidates.filter(x => !closedSet.has(x.key));
    const closed = candidates.filter(x => closedSet.has(x.key));
    return { active, closed, hasActive: active.length > 0 };
  }

  async setReminderState(accountId: string, key: unknown, state: unknown): Promise<RemindersView> {
    await this.me(accountId);
    if (typeof key !== 'string' || !REMINDER_KEYS.has(key)) throw bad('reminder_invalid');
    if (state !== 'closed' && state !== 'open') throw bad('state_invalid');
    await this.pool.query(
      `insert into account_reminder_state (account_id, reminder_key, state) values ($1, $2, $3)
       on conflict (account_id, reminder_key) do update set state = excluded.state, updated_at = now()`,
      [accountId, key, state],
    );
    return this.reminders(accountId);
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

  private kinFlowInput(gender: Gender, kind: 'mother' | 'spouse' | 'milk_mother', nameIn: unknown, aliveIn: unknown, match: 'search' | 'link' = 'search') {
    const relation = kind === 'spouse' ? (gender === 'm' ? 'wife' : 'husband') : kind;
    return {
      relation,
      name: nameIn,
      alive: aliveIn ?? null,
      options: { match, ...(kind === 'mother' ? { spouseOfParent: false } : {}) },
    };
  }

  private async previewMaternalUncle(accountId: string, personId: string, nameIn: unknown, aliveIn: unknown) {
    const input = (nameIn ?? {}) as Record<string, unknown>;
    const name = cleanName(input);
    if (!name) throw bad('name_invalid');
    return readOnlyTx(this.pool, async c => {
      const m = await c.query<{ record_id: string; person_id: string; family: string | null; father_name: string | null }>(
        `select mr.id as record_id, m.id as person_id, mpn.family, mpn.ancestor_names[1] as father_name
           from person_record mine join relation r on r.to_record = mine.id and r.type = 'PARENT_OF' and r.status = 'confirmed'
           join person_record mr on mr.id = r.from_record join person m on m.id = mr.person_id and m.gender = 'f'
           join person_name mpn on mpn.person_id = m.id
          where mine.person_id = $1 limit 1`,
        [personId],
      );
      const mother = m.rows[0];
      if (!mother) throw new ConflictException({ error: 'mother_missing' });
      const gf = await c.query<{ record_id: string }>(
        `select fr.id as record_id from relation r join person_record fr on fr.id = r.from_record join person f on f.id = fr.person_id and f.gender = 'm'
           join person_record mr on mr.id = r.to_record
          where mr.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed' limit 1`,
        [mother.person_id],
      );
      const gfRecord = gf.rows[0]?.record_id ?? null;
      if (!gfRecord) {
        const gfName = cleanName({ given: name.father || mother.father_name || '', family: name.family || mother.family || '' });
        if (!gfName) throw bad('grandfather_name_missing');
      }
      const needsApproval = await this.gov.wouldGate(accountId, [{ category: 'add_paternal', target: mother.person_id }], c);
      const fingerprint = this.flow.signData([
        accountId, personId, 'maternal_uncle', this.flow.stableValue(nameIn), aliveIn ?? null,
        mother.person_id, mother.family ?? null, mother.father_name ?? null, gfRecord, needsApproval,
      ]);
      return {
        outcome: needsApproval ? 'needs_approval' : 'will_create',
        relationText: `خال ${name.given}`,
        needsApproval,
        fingerprint,
      };
    });
  }

  /** F3-01/F3-03: preview profile kin additions without writing; reuses AddRelativesFlow for mother/spouse/milk_mother. */
  async previewKin(accountId: string, kind: unknown, nameIn: unknown, aliveIn: unknown) {
    if (kind !== 'mother' && kind !== 'spouse' && kind !== 'milk_mother' && kind !== 'maternal_uncle') throw bad('kind_invalid');
    if (kind !== 'spouse') await assertNotPending(this.pool, accountId); // D-272: only spouse/children while pending
    const name = cleanName(nameIn as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    const p = await this.me(accountId);
    if (kind === 'maternal_uncle') return this.previewMaternalUncle(accountId, p.personId, nameIn, aliveIn);
    return this.flow.preview(accountId, p.personId, this.kinFlowInput(p.gender, kind, nameIn, aliveIn));
  }

  /** Requires confirm:true and a valid preview fingerprint before committing profile kin changes (C2). */
  async saveKin(accountId: string, body: Record<string, unknown>) {
    const kind = body.kind;
    if (kind !== 'mother' && kind !== 'spouse' && kind !== 'milk_mother' && kind !== 'maternal_uncle') throw bad('kind_invalid');
    const name = cleanName(body.name as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    if (body.confirm !== true) throw bad('confirm_required');
    if (typeof body.fingerprint !== 'string' || !body.fingerprint) throw bad('fingerprint_required');
    const p = await this.me(accountId);
    const wrapPending = (res: unknown) => {
      const pending = (res as { pending?: { id: string } } | null)?.pending;
      if (pending && typeof pending.id === 'string') return { pending, status: 'pending', govRequestId: pending.id };
      return null;
    };
    if (kind === 'maternal_uncle') {
      const expected = await this.previewMaternalUncle(accountId, p.personId, body.name, body.alive);
      if (body.fingerprint !== expected.fingerprint) throw new ConflictException({ error: 'stale_preview', outcome: 'stale_preview' });
      const res = await this.addMaternalUncle(accountId, body.name, body.alive);
      return wrapPending(res) ?? res;
    }
    const res = await this.flow.save(
      accountId,
      p.personId,
      { ...this.kinFlowInput(p.gender, kind, body.name, body.alive), confirm: body.confirm, fingerprint: body.fingerprint },
      { changeKind: `profile.add_${kind}`, govOp: 'profile.addKin', govArgs: [kind, body.name, body.alive], targetMeta: { person: p.personId } },
    );
    return wrapPending(res) ?? this.view(accountId);
  }

  /**
   * «لتزداد صلتك بأخوالك وأنسابك» (D-064): called on governance execution replay for `profile.addKin`.
   */
  async addKin(accountId: string, kind: unknown, nameIn: unknown, aliveIn: unknown, matchIn?: unknown): Promise<ProfileView | Pending> {
    if (kind === 'maternal_uncle') return this.addMaternalUncle(accountId, nameIn, aliveIn);
    if (kind !== 'mother' && kind !== 'spouse' && kind !== 'milk_mother') throw bad('kind_invalid');
    if (kind !== 'spouse') await assertNotPending(this.pool, accountId); // D-272: only a spouse or children while pending
    const name = cleanName(nameIn as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    const p = await this.me(accountId);
    const input = this.kinFlowInput(p.gender, kind, nameIn, aliveIn, matchIn === 'link' ? 'link' : 'search');
    const res = await this.relatives.add(accountId, p.personId, input.relation, input.name, input.alive, null, input.options, {
      skipLimit: true,
      changeKind: `profile.add_${kind}`,
      govOp: 'profile.addKin',
      govArgs: [kind, nameIn, aliveIn],
      targetMeta: { person: p.personId },
    });
    if (res && typeof res === 'object' && 'pending' in res) return res as Pending;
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
