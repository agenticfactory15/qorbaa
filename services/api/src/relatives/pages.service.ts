import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AccessService, kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { isInScope } from '../access/scope-check';
import { GovernanceService } from '../governance/governance.service';
import { cityLabel } from '../locations/catalog';
import { hiddenFrom } from '../policy/presence';
import { familyInLaws } from './in-laws';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount, type Db } from '../persons/persons';
import { RolesService } from '../roles/roles.service';
import { requireAdminFamily } from '../persons/admin-scope';
import { normalizeName } from '@qurba/arabic';
import { randomBytes } from 'node:crypto';
import { PolicyService } from '../policy/policy.service';
import { open, seal } from './notes.crypto';
import { shareAudience, TimelineService } from '../timeline/timeline.service';

// Relationship memory (FR-040), the deceased person's page (FR-098), elders (FR-051), family pages (FR-020, FR-021) and the
// lineage card (FR-024, D-030, D-075). Every read checks that the viewer is a verified relative (same component).

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const hijriNow = () => Math.floor((new Date().getUTCFullYear() - 622) * 33 / 32) + 1;

@Injectable()
export class PagesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(TimelineService) private readonly timeline: TimelineService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(GovernanceService) private readonly gov: GovernanceService, @Inject(AccessService) private readonly access: AccessService) {
    // #152: content approved by the moderator runs again as its author.
    gov.register('pages.addMemory', (a, x) => this.addMemory(a, x[0] as string, x[1], x[2] ?? undefined));
    gov.register('pages.editBio', (a, x) => this.editBio(a, x[0] as string, x[1] as Record<string, unknown>));
    gov.register('pages.setChatLink', (a, x) => this.setChatLink(a, x[0] as string, x[1] as Record<string, unknown>));
    gov.register('pages.editAbout', (a, x) => this.editAbout(a, x[0] as string, x[1] as Record<string, unknown>));
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    return { ...p, kin: (await this.kinship.engineFor(p.personId))! };
  }
  private async relative(accountId: string, personId: unknown) {
    const me = await this.me(accountId);
    if (!isId(personId) || !me.kin.connected(me.personId, personId)) throw new NotFoundException({ error: 'not_found' });
    if (!(await isInScope(this.pool, me.kin, me.personId, personId, { allowUnattachedFamilyNodes: true }))) {
      throw new NotFoundException({ error: 'not_found' });
    }
    if ((await hiddenFrom(this.pool, me.kin, me.personId, [personId])).size) throw new NotFoundException({ error: 'not_found' }); // D-101
    return me;
  }
  private async names(ids: string[]): Promise<Map<string, string>> {
    const r = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [[...new Set(ids)]]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  // ---- Private notes (only the author, D-032) ----
  async notes(accountId: string, personId: string) {
    await this.relative(accountId, personId);
    const r = await this.pool.query<{ id: string; ciphertext: Buffer; iv: Buffer; tag: Buffer; sensitive: boolean; updated_at: Date }>(
      'select id, ciphertext, iv, tag, sensitive, updated_at from private_note where account_id = $1 and person_id = $2 order by updated_at desc', [accountId, personId]);
    return r.rows.map(n => ({ id: n.id, text: open(n), sensitive: n.sensitive, updatedAt: n.updated_at.toISOString() }));
  }
  async addNote(accountId: string, personId: string, text: unknown, sensitive: unknown) {
    await this.relative(accountId, personId);
    const t = typeof text === 'string' ? text.trim() : '';
    if (!t || t.length > 2000) throw bad('text_invalid');
    const s = seal(t);
    const r = await this.pool.query<{ id: string }>('insert into private_note (account_id, person_id, ciphertext, iv, tag, sensitive) values ($1, $2, $3, $4, $5, $6) returning id',
      [accountId, personId, s.ciphertext, s.iv, s.tag, sensitive === true]);
    return { id: r.rows[0]!.id };
  }
  async deleteNote(accountId: string, noteId: string) {
    if (!isId(noteId)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query('delete from private_note where id = $1 and account_id = $2', [noteId, accountId]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
  }

  // ---- The deceased person's page (وفاء) ----
  async wafa(accountId: string, personId: string) {
    const me = await this.relative(accountId, personId);
    const p = (await this.pool.query<{ given: string; life_status: string; death_calendar: string | null; death_year: number | null; birth_calendar: string | null; birth_year: number | null }>(
      'select pn.given, p.life_status, p.death_calendar, p.death_year, p.birth_calendar, p.birth_year from person p join person_name pn on pn.person_id = p.id where p.id = $1', [personId])).rows[0]!;
    if (p.life_status !== 'deceased') throw new ConflictException({ error: 'not_deceased' });
    const chain: string[] = [];
    for (let c: string | undefined = personId; c && chain.length < 6; c = me.kin.parents(c).find(x => me.kin.male(x))) chain.push(c);
    const nm = await this.names(chain);
    const blocked = await this.pool.query<{ other: string }>(`select case when blocker_account_id = $1 then blocked_account_id else blocker_account_id end as other from block where blocker_account_id = $1 or blocked_account_id = $1`, [accountId]);
    const hide = new Set(blocked.rows.map(x => x.other));
    const m = await this.pool.query<{ id: string; author_account_id: string; body: string; state: string; created_at: Date; author_person: string; author_name: string }>(
      `select e.id, e.author_account_id, e.body, e.state, e.created_at, ap.id as author_person, apn.given as author_name
         from memory_entry e join person ap on ap.account_id = e.author_account_id join person_name apn on apn.person_id = ap.id
        where e.person_id = $1 and (e.state = 'published' or (e.author_account_id = $2 and e.state in ('objected', 'hidden'))) order by e.created_at`, [personId, accountId]);
    return {
      personId, name: p.given,
      nasab: chain.map((c, i) => (i ? `${me.kin.male(chain[i - 1]!) ? 'بن' : 'بنت'} ` : '') + nm.get(c)).join(' '),
      title: me.kin.title(me.personId, personId),
      gender: me.kin.male(personId) ? 'm' : 'f',
      birth: p.birth_year ? { calendar: p.birth_calendar, year: p.birth_year } : null,
      death: p.death_year ? { calendar: p.death_calendar, year: p.death_year } : null,
      memories: await this.withShares(accountId, m.rows.filter(x => !hide.has(x.author_account_id)).map(x => ({
        id: x.id, body: x.body, state: x.state, author: x.author_name, authorTitle: x.author_person === me.personId ? 'أنت' : me.kin.title(me.personId, x.author_person),
        mine: x.author_account_id === accountId, createdAt: x.created_at.toISOString(),
      }))),
    };
  }
  /** #32: the author sees whether his own memory is shared in the timeline, and with whom. */
  private async withShares<T extends { id: string; mine: boolean }>(accountId: string, list: T[]): Promise<(T & { share: { id: string; audience: string } | null })[]> {
    const sh = await this.timeline.mine(accountId, 'memory', list.filter(x => x.mine).map(x => x.id));
    return list.map(x => ({ ...x, share: sh.get(x.id) ?? null }));
  }
  async addMemory(accountId: string, personId: string, body: unknown, share?: unknown) {
    await this.relative(accountId, personId);
    const t = typeof body === 'string' ? body.trim() : '';
    if (t.length < 2 || t.length > 2000) throw bad('body_invalid');
    const audience = shareAudience(share); // #32: kept on the page only, unless the author chose to share it
    const dead = (await this.pool.query<{ life_status: string }>('select life_status from person where id = $1', [personId])).rows[0]!;
    if (dead.life_status !== 'deceased') throw new ConflictException({ error: 'not_deceased' });
    // #152 D-219: a memory waits for the moderator in «متوازنة» and «محافظة»; the author may still withdraw his own.
    const gated = await this.gov.gateContent(accountId, 'pages.addMemory', [personId, body, share ?? null], { person: personId }, { action: 'memory', excerpt: t.slice(0, 120) });
    if (gated) return gated as never;
    return tx(this.pool, async c => {
      const r = await c.query<{ id: string }>('insert into memory_entry (person_id, author_account_id, body) values ($1, $2, $3) returning id', [personId, accountId, t]);
      if (audience) await this.timeline.share(c, 'memory', r.rows[0]!.id, accountId, audience);
      return { id: r.rows[0]!.id, shared: !!audience };
    });
  }
  /** An objection hides the entry until the moderator reviews it (FR-098). */
  async object(accountId: string, entryId: string, reason: unknown) {
    if (!isId(entryId)) throw new NotFoundException({ error: 'not_found' });
    const e = (await this.pool.query<{ person_id: string; author_account_id: string; state: string }>('select person_id, author_account_id, state from memory_entry where id = $1', [entryId])).rows[0];
    if (!e) throw new NotFoundException({ error: 'not_found' });
    await this.relative(accountId, e.person_id);
    if (e.author_account_id === accountId) throw new ForbiddenException({ error: 'own_entry' });
    const t = typeof reason === 'string' ? reason.trim() : '';
    if (t.length < 3 || t.length > 500) throw bad('reason_invalid');
    await tx(this.pool, async c => {
      await c.query('insert into memory_objection (entry_id, account_id, reason) values ($1, $2, $3) on conflict do nothing', [entryId, accountId, t]);
      if (e.state === 'published') await c.query(`update memory_entry set state = 'objected' where id = $1`, [entryId]);
    });
    return { state: 'objected' };
  }
  async removeMemory(accountId: string, entryId: string) {
    if (!isId(entryId)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(`update memory_entry set state = 'removed' where id = $1 and author_account_id = $2`, [entryId, accountId]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
  }

  // ---- Elders (FR-051): age only through the person's own profile audience ----
  async elders(accountId: string, minAge: unknown) {
    const me = await this.me(accountId);
    const min = minAge === '80' || minAge === 80 ? 80 : minAge === '90' || minAge === 90 ? 90 : 70;
    const closeIds = kinNodes(me.kin, me.personId).filter(id => me.kin.close(me.personId, id));
    const r = await this.pool.query<{ id: string; given: string; birth_calendar: string; birth_year: number; account_id: string | null }>(
      `select p.id, pn.given, p.birth_calendar, p.birth_year, p.account_id from person p join person_name pn on pn.person_id = p.id
        where p.removed_at is null and p.life_status = 'alive' and p.birth_year is not null and p.id <> $1
          and (${SAME_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')} or p.id = any($2::uuid[]))`, [me.personId, closeIds]);
    const year = new Date().getUTCFullYear(), hy = hijriNow();
    const out = [];
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, r.rows.map(x => x.id)); // D-101
    for (const x of r.rows) {
      if (hidden.has(x.id)) continue;
      const age = x.birth_calendar === 'greg' ? year - x.birth_year : Math.floor((hy - x.birth_year) * 32 / 33);
      if (age < min) continue;
      // A registered person's birth year (so his age) follows his profile audience; an unregistered person shows lineage only.
      const vis = x.account_id ? await this.policy.visible(me.personId, x.id, ['profile', 'city']) : new Set();
      if (!vis.has('profile')) continue;
      const residence = vis.has('city') ? (await this.pool.query<{ city: string | null; city_id: number | null }>('select city, city_id from person where id = $1', [x.id])).rows[0] : undefined;
      const city = residence ? cityLabel(residence.city, residence.city_id) : null;
      out.push({ personId: x.id, name: x.given, title: me.kin.title(me.personId, x.id), age, city, gender: me.kin.male(x.id) ? 'm' : 'f' });
    }
    return out.sort((a, b) => b.age - a.age);
  }

  /**
   * «صِل قريبًا» (owner's note 12, 2026-11-17): the nearest relatives to keep in touch with: parents, grandparents,
   * brothers and sisters, and the father's and mother's brothers and sisters (أعمام، عمات، أخوال، خالات). Living only;
   * women only where the viewer may see them (D-101). No contact is tracked.
   */
  async closeRelatives(accountId: string) {
    const me = await this.me(accountId);
    const k = me.kin, x = me.personId;
    const parents = k.parents(x), grand = parents.flatMap(p => k.parents(p));
    const sibs = [...new Set(parents.flatMap(p => k.children(p)))].filter(y => y !== x);
    const aunts = [...new Set(grand.flatMap(g => k.children(g)))].filter(y => !parents.includes(y));
    const groups: [string, string[]][] = [['parents', parents], ['grandparents', grand], ['siblings', sibs], ['uncles', aunts]];
    const ids = [...new Set(groups.flatMap(([, v]) => v))];
    if (!ids.length) return [];
    const alive = new Map((await this.pool.query<{ id: string; given: string; joined: boolean }>(
      `select p.id, pn.given, p.account_id is not null as joined from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[]) and p.life_status <> 'deceased'`, [ids])).rows.map(r => [r.id, r]));
    const hidden = await hiddenFrom(this.pool, k, x, ids);
    const seen = new Set<string>(); const out = [];
    for (const [group, list] of groups) for (const id of list) {
      const r = alive.get(id); if (!r || hidden.has(id) || seen.has(id)) continue; seen.add(id);
      // D-295 item 22: the gender words «ادعُه/ادعُها», «صفحته/صفحتها» (the tree already shows each relative's gender).
      out.push({ personId: id, name: r.given, title: k.title(x, id), group, joined: r.joined, gender: k.male(id) ? 'm' : 'f' });
    }
    return out;
  }

  // ---- Lineage card (FR-024, D-030, D-075) ----
  async lineageCard(accountId: string, personId: string) {
    const me = await this.relative(accountId, personId);
    return this.cardOf(me.kin, personId);
  }

  private async cardOf(kin: { parents(x: string): string[]; male(x: string): boolean }, personId: string, maskFirst = false) {
    const chain: string[] = [personId];
    let blocked: { at: string; reason: 'unconfirmed' | 'disputed' } | null = null;
    for (let c = personId; chain.length < 40;) {
      const f = kin.parents(c).find(x => kin.male(x));
      // Is there a pending or disputed father link here? Then the card stops and cannot be shared (no skipped generation).
      const other = await this.pool.query<{ status: 'unconfirmed' | 'disputed' }>(
        `select r.status from relation r join person_record cr on cr.id = r.to_record join person_record fr on fr.id = r.from_record join person f on f.id = fr.person_id and f.gender = 'm'
          where cr.person_id = $1 and r.type = 'PARENT_OF' and r.status <> 'confirmed' limit 1`, [c]);
      if (other.rows[0]) { blocked = { at: c, reason: other.rows[0].status }; break; }
      if (!f) break;
      chain.push(f); c = f;
    }
    const nm = await this.names(chain);
    // Public view: a woman's name stays with her audience (D-101, D-154); only she can share it herself.
    if (maskFirst && !kin.male(personId)) nm.set(personId, 'كريمة');
    const group = (await this.pool.query<{ family: string | null; parent: string | null; tribe: string | null }>(
      `select g.name as family, pg.kind as parent, pg.name as tribe from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
         left join kin_group pg on pg.id = g.parent_group_id where m.person_id = $1 and m.basis = 'lineage' limit 1`, [chain.at(-1)])).rows[0];
    const names = chain.map(c => nm.get(c)!);
    const text = names.map((n, i) => (i ? `${kin.male(chain[i - 1]!) ? 'بن' : 'بنت'} ` : '') + n).join(' ') + (group?.family ? ` آل ${group.family}` : '') + (group?.tribe ? `، من ${group.tribe}` : '');
    return {
      personId, gender: kin.male(personId) ? 'm' as const : 'f' as const, names, family: group?.family ?? null, tribe: group?.tribe ?? null, text,
      shareable: !blocked,
      blockedReason: blocked ? (blocked.reason === 'disputed' ? `في نسب ${nm.get(blocked.at)} رواية مختلَف فيها` : `في نسب ${nm.get(blocked.at)} رابط لم يُؤكَّد بعد`) : null,
    };
  }

  /**
   * The card's QR code and shared link open without sign-in (owner's note 2026-11-24). A verified relative who may see the
   * card gets one random token per person (the same one again on every visit). Refused while the card cannot be shared.
   */
  async shareCard(accountId: string, personId: string) {
    const card = await this.lineageCard(accountId, personId);
    if (!card.shareable) throw new ConflictException({ error: 'not_shareable' });
    const token = randomBytes(16).toString('base64url');
    const r = await this.pool.query<{ token: string }>(
      `with ins as (insert into lineage_card_link (token, person_id, created_by) values ($1, $2, $3) on conflict (person_id, created_by) do nothing returning token)
       select token from ins union all select token from lineage_card_link where person_id = $2 and created_by = $3 limit 1`, [token, personId, accountId]);
    return { token: r.rows[0]!.token };
  }

  /**
   * The public, read-only card: only what the card shows (the names of the father line, the family and the tribe). It is
   * recomputed on every read with the sharer's rights: a card that became unconfirmed or disputed, a relation that is no
   * longer verified, a block either way or a suspended sharer all close it. A woman's own name shows only when she shared it.
   */
  async publicCard(token: string) {
    const gone = () => new NotFoundException({ error: 'not_found' });
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(token)) throw gone();
    const link = (await this.pool.query<{ person_id: string; created_by: string; subject_account: string | null }>(
      `select l.person_id, l.created_by, p.account_id as subject_account from lineage_card_link l
         join person p on p.id = l.person_id and p.removed_at is null
         join account a on a.id = l.created_by and a.status = 'active'
        where l.token = $1`, [token])).rows[0];
    if (!link) throw gone();
    if (link.subject_account && link.subject_account !== link.created_by && (await this.pool.query(
      `select 1 from block where (blocker_account_id = $1 and blocked_account_id = $2) or (blocker_account_id = $2 and blocked_account_id = $1)`,
      [link.created_by, link.subject_account])).rowCount) throw gone();
    let me: Awaited<ReturnType<PagesService['relative']>>;
    try { me = await this.relative(link.created_by, link.person_id); } catch { throw gone(); }
    const card = await this.cardOf(me.kin, link.person_id, link.subject_account !== link.created_by);
    if (!card.shareable) throw new NotFoundException({ error: 'not_shareable' });
    return { personId: card.personId, gender: card.gender, names: card.names, family: card.family, tribe: card.tribe, text: card.text };
  }

  // ---- Family page (FR-020) and tribe page (FR-021) ----
  private async groupAccess(accountId: string, groupId: string) {
    const me = await this.me(accountId);
    if (!isId(groupId)) throw new NotFoundException({ error: 'not_found' });
    // Owner's note 21: a family merged into another (023) opens as the one it was merged into.
    const g = (await this.pool.query<{ id: string; kind: string; name: string; parent_group_id: string | null }>(
      'select k.id, k.kind, k.name, k.parent_group_id from kin_group g join kin_group k on k.id = coalesce(g.merged_into, g.id) where g.id = $1 and k.archived_at is null', [groupId])).rows[0];
    if (!g) throw new NotFoundException({ error: 'not_found' });
    groupId = g.id;
    if (!(await this.access.inLineageGroup(me.personId, groupId))) throw new NotFoundException({ error: 'not_found' });
    return { me, g };
  }

  private async moderates(accountId: string, groupId: string): Promise<boolean> {
    return !!(await this.pool.query(`select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and scope_id = $2 and ends is null`, [accountId, groupId])).rowCount;
  }

  /**
   * The family's tribe (owner's review: the tribe page could not be reached). Set once by the family's moderator; the
   * tribe group is shared by every family that names it (compared normalised), so the tribe page lists them all.
   */
  async setTribe(accountId: string, groupId: string, name: unknown) {
    const { g } = await this.groupAccess(accountId, groupId);
    groupId = g.id;
    const tribe = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (tribe.length < 2 || tribe.length > 40 || /[0-9٠-٩<>{}@#$%^*=+\\|/]/.test(tribe)) throw new BadRequestException({ error: 'name_invalid' });
    if (g.kind !== 'family') throw new BadRequestException({ error: 'not_family' });
    if (g.parent_group_id) throw new ConflictException({ error: 'tribe_set' });
    if (!(await this.moderates(accountId, groupId))) throw new ForbiddenException({ error: 'moderator_only' });
    return tx(this.pool, async c => {
      const all = (await c.query<{ id: string; name: string }>(`select id, name from kin_group where kind = 'tribe'`)).rows;
      const id = all.find(t => normalizeName(t.name) === normalizeName(tribe))?.id
        ?? (await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('tribe', $1) returning id`, [tribe])).rows[0]!.id;
      await c.query('update kin_group set parent_group_id = $2 where id = $1', [groupId, id]);
      await c.query('insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)', [accountId, 'family.set_tribe', `group:${groupId}`, JSON.stringify({ tribe: id })]);
      return { tribeId: id };
    });
  }

  /**
   * A tribe's page (owner's notes 17 and 18, 2026-11-17). A tribe has no members of its own, so its numbers are the sum
   * of its registered families (each person once), counts only; no cities or names cross from another tree. Families
   * are listed once per name however it is written («آل دخيل» = «الدخيل»): two groups of one name (in two trees, or a
   * duplicate left without members) show as one entry; only the reader's own family opens.
   */
  private async tribeExtras(groupId: string, personId: string) {
    const st = (await this.pool.query<{ total: number; alive: number; deceased: number; men: number; women: number; registered: number }>(
      `select count(*)::int as total, count(*) filter (where p.life_status = 'alive')::int as alive, count(*) filter (where p.life_status = 'deceased')::int as deceased,
              count(*) filter (where p.gender = 'm')::int as men, count(*) filter (where p.gender = 'f')::int as women, count(*) filter (where p.account_id is not null)::int as registered
         from person p where p.removed_at is null and p.id in (select m.person_id from membership m join kin_group f on f.id = m.group_id
                                        where m.basis = 'lineage' and m.status = 'active' and f.kind <> 'tribe' and coalesce((select c.parent_group_id from kin_group c where c.id = f.merged_into), f.parent_group_id) = $1)`, [groupId])).rows[0]!;
    const rows = (await this.pool.query<{ id: string; kind: string; name: string; key: string; members: number; mine: boolean }>(
      `select f.id, f.kind, f.name, family_key(f.name) as key,
              (select count(*)::int from membership m where m.group_id = f.id and m.basis = 'lineage' and m.status = 'active') as members,
              exists (select 1 from membership m join person p on p.id = m.person_id
                       where m.group_id = f.id and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null
                         and (p.id = $2 or ${SAME_LINEAGE_FAMILY_SQL('p.id', '$2::uuid')})) as mine
         from kin_group f where f.parent_group_id = $1 and f.merged_into is null and f.archived_at is null`, [groupId, personId])).rows;
    const byKey = new Map<string, typeof rows>();
    for (const r of rows) byKey.set(`${r.kind}:${r.key}`, [...(byKey.get(`${r.kind}:${r.key}`) ?? []), r]);
    const subgroups = [...byKey.values()].map(xs => {
      const pick = xs.find(x => x.mine) ?? [...xs].sort((a, b) => b.members - a.members)[0]!;
      return { id: pick.id, kind: pick.kind, name: pick.name, members: xs.reduce((n, x) => n + x.members, 0), open: xs.some(x => x.mine) };
    }).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return { stats: { ...st, cities: [] as { city: string; n: number }[] }, subgroups, families: subgroups.filter(x => x.kind === 'family').length };
  }

  async familyPage(accountId: string, groupId: string) {
    const { me, g } = await this.groupAccess(accountId, groupId);
    groupId = g.id;
    const tribe = g.kind === 'tribe' ? await this.tribeExtras(g.id, me.personId) : null;
    const st = (await this.pool.query<{ total: number; alive: number; deceased: number; men: number; women: number; registered: number }>(
      `select count(*)::int as total, count(*) filter (where p.life_status = 'alive')::int as alive, count(*) filter (where p.life_status = 'deceased')::int as deceased,
              count(*) filter (where p.gender = 'm')::int as men, count(*) filter (where p.gender = 'f')::int as women, count(*) filter (where p.account_id is not null)::int as registered
         from membership m join person p on p.id = m.person_id
        where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null`, [groupId])).rows[0]!;
    // Cities only from people who share their city with all verified relatives (D-059 default), counted, never listed by person.
    const cityRows = (await this.pool.query<{ city: string; city_id: number | null; n: number }>(
      `select p.city, p.city_id, count(*)::int as n from membership m join person p on p.id = m.person_id join effective_person_privacy s on s.person_id = p.id
        where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null
          and p.city is not null and p.account_id is not null and s.city_audience = 'verified'
        group by p.city, p.city_id`, [groupId])).rows;
    const byCity = new Map<string, number>();
    for (const r of cityRows) {
      const label = cityLabel(r.city, r.city_id);
      if (label) byCity.set(label, (byCity.get(label) ?? 0) + r.n);
    }
    const cities = [...byCity].map(([city, n]) => ({ city, n })).sort((a, b) => b.n - a.n || a.city.localeCompare(b.city, 'ar')).slice(0, 10);
    const members = (await this.pool.query<{ id: string }>(
      `select m.person_id as id from membership m join person p on p.id = m.person_id
        where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null`, [groupId])).rows.map(x => x.id);
    // The furthest known ancestor: up each man's paternal line in the tree, whether or not every father carries the
    // family's membership (owner's report: the line was cut at a linked person and a nearer grandfather was shown).
    let founder: string | null = null, gens = 0;
    const climb = (x: string): [string, number] => {
      let cur = x, d = 1; const seen = new Set([x]);
      for (;;) { const f = me.kin.parents(cur).find(p => me.kin.male(p)); if (!f || seen.has(f)) break; seen.add(f); cur = f; d++; }
      return [cur, d];
    };
    for (const m of members) if (me.kin.male(m)) { const [top, d] = climb(m); if (d > gens) { gens = d; founder = top; } }
    const page = (await this.pool.query<{ id: string; body: string; created_at: Date; author: string | null; refs: Ref[]; narrations: Narration[]; revisions: number }>(
      `select r.id, r.body, r.created_at, r.refs, r.narrations, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = r.author_account_id) as author,
              (select count(*)::int from revision x where x.page_id = k.id and x.hidden_by is null) as revisions
         from knowledge_page k join revision r on r.id = k.current_revision_id where k.group_id = $1`, [groupId])).rows[0];
    const subgroups = (await this.pool.query<{ id: string; kind: string; name: string }>('select id, kind, name from kin_group where parent_group_id = $1 and merged_into is null and archived_at is null order by name', [groupId])).rows;
    const parent = g.parent_group_id ? (await this.pool.query<{ id: string; kind: string; name: string }>('select id, kind, name from kin_group where id = $1 and archived_at is null', [g.parent_group_id])).rows[0] ?? null : null;
    return {
      id: g.id, kind: g.kind, name: g.name, stats: tribe ? tribe.stats : { ...st, cities }, generations: tribe ? 0 : gens, families: tribe?.families ?? null,
      founder: founder ? { personId: founder, name: (await this.names([founder])).get(founder) } : null,
      about: page ? { revisionId: page.id, body: page.body, refs: page.refs, narrations: page.narrations, revisions: page.revisions, updatedAt: page.created_at.toISOString(), author: page.author, share: (await this.timeline.mine(accountId, 'group_about', [g.id])).get(g.id) ?? null } : null,
      parent, subgroups: tribe ? tribe.subgroups : subgroups.map(x => ({ ...x, open: true })),
      // D-107: its entry in the tribe catalog (linked by a member; a tribe of the same name is offered until then).
      catalogId: (await this.pool.query<{ entity_id: string }>('select entity_id from lineage_catalog_link where group_id = $1 limit 1', [g.id])).rows[0]?.entity_id
        ?? (g.kind === 'tribe' ? (await this.pool.query<{ id: string; name_ar: string }>(`select id, name_ar from lineage_entity where kind = 'tribe' and verification_status <> 'rejected'`)).rows.find(t => normalizeName(t.name_ar) === normalizeName(g.name))?.id ?? null : null),
      canSetTribe: g.kind === 'family' && !parent && await this.moderates(accountId, g.id),
    };
  }

  /**
   * D-118 §7: what the family page did not have yet. Counted over the family's lineage members (the same set as the
   * totals above), each person once:
   * - by generation: generation 1 is the furthest known grandfather; a member whose fathers do not reach him is counted
   *   apart as «غير متصل بالجد», never guessed;
   * - by branch: the line of each of the grandfather's sons (daughters' children belong to their own fathers' families);
   *   listed by name, never ranked;
   * - quality: the member's link to his father and mother as confirmed, unconfirmed or disputed; members with no father
   *   recorded (the grandfather excepted); members whose life status or birth year is unknown.
   * Counts only, no names but the grandfather's sons (lineage, visible to every verified relative).
   */
  /**
   * #85: the most frequent first names among some people, spellings counted together (ة/ه, hamzas, shadda…), each name
   * shown in its most used spelling. A woman's name is listed only when at least three women carry it, a man's from
   * two: a list of names, never a way to point at one person (D-101).
   */
  private async firstNames(ids: string[]): Promise<{ men: { name: string; n: number }[]; women: { name: string; n: number }[]; counted: number }> {
    const r = await this.pool.query<{ given: string; gender: 'm' | 'f' }>(
      `select pn.given, p.gender from person_name pn join person p on p.id = pn.person_id where pn.person_id = any($1::uuid[]) and p.removed_at is null`, [ids]);
    const top = (g: 'm' | 'f', min: number) => {
      const by = new Map<string, Map<string, number>>();
      for (const x of r.rows) if (x.gender === g && x.given.trim()) { const k = normalizeName(x.given); const m = by.get(k) ?? new Map(); m.set(x.given.trim(), (m.get(x.given.trim()) ?? 0) + 1); by.set(k, m); }
      return [...by.values()].map(m => ({ name: [...m.entries()].sort((a, b) => b[1] - a[1])[0]![0], n: [...m.values()].reduce((a, b) => a + b, 0) }))
        .filter(x => x.n >= min).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ar')).slice(0, 10);
    };
    return { men: top('m', 2), women: top('f', 3), counted: r.rows.length };
  }

  /**
   * #85 (owner, 2026-11-18): a person's descendants through his sons AND his daughters, each person once however many
   * ways he descends; by generation below him, with the most frequent first names. Counts only (no names of people).
   * The family's own statistics (by the father line) are not changed by this.
   */
  async descendantStats(accountId: string, personId: string) {
    const me = await this.relative(accountId, personId);
    const kin = me.kin;
    const depth = new Map<string, number>();
    const q: string[] = [personId]; depth.set(personId, 0);
    while (q.length) { const x = q.shift()!; for (const c of kin.children(x)) if (!depth.has(c)) { depth.set(c, depth.get(x)! + 1); q.push(c); } }
    depth.delete(personId);
    const ids = [...depth.keys()];
    const rows = (await this.pool.query<{ id: string; gender: 'm' | 'f'; life_status: string; account_id: string | null }>(
      'select id, gender, life_status, account_id from person where id = any($1::uuid[]) and removed_at is null', [ids])).rows;
    type Cell = { total: number; alive: number; deceased: number; men: number; women: number; registered: number };
    const cell = (): Cell => ({ total: 0, alive: 0, deceased: 0, men: 0, women: 0, registered: 0 });
    const all = cell(), gens = new Map<number, Cell>();
    const add = (c: Cell, m: (typeof rows)[number]) => { c.total++; if (m.life_status === 'alive') c.alive++; if (m.life_status === 'deceased') c.deceased++; if (m.gender === 'm') c.men++; else c.women++; if (m.account_id) c.registered++; };
    for (const m of rows) { add(all, m); const d = depth.get(m.id)!; if (!gens.has(d)) gens.set(d, cell()); add(gens.get(d)!, m); }
    // How many come through a daughter somewhere (not in his own father line), for the note under the numbers.
    const line = new Set<string>(); const st = [personId];
    while (st.length) { const x = st.pop()!; if (!kin.male(x)) continue; for (const c of kin.children(x)) if (!line.has(c)) { line.add(c); st.push(c); } }
    const viaDaughters = ids.filter(x => !line.has(x)).length;
    return {
      person: { personId, name: (await this.names([personId])).get(personId) ?? '' },
      total: all, generations: [...gens.entries()].sort((a, b) => a[0] - b[0]).map(([generation, c]) => ({ generation, ...c })),
      viaDaughters, firstNames: await this.firstNames(ids),
      definition: 'الذرية هنا أبناؤه وبناته وأبناؤهم وبناتهم مهما نزلوا، ويُعدّ كل شخص مرة واحدة ولو اتصل به من أكثر من طريق. الأرقام مما سُجّل في الشجرة فقط، وقد تكون ناقصة.',
    };
  }

  /** D-298 «أصهار العائلة»: a member of the family by lineage only; the privacy rules are in in-laws.ts. */
  async inLaws(accountId: string, groupId: string) {
    const { me, g } = await this.groupAccess(accountId, groupId);
    if (g.kind !== 'family') throw new NotFoundException({ error: 'not_found' });
    return familyInLaws(this.pool, me.kin, me.personId, accountId, { id: g.id, name: g.name });
  }

  async familyStats(accountId: string, groupId: string) {
    const { me, g } = await this.groupAccess(accountId, groupId);
    const kin = me.kin;
    const members = (await this.pool.query<{ id: string; gender: 'm' | 'f'; life_status: string; birth_year: number | null; account_id: string | null }>(
      `select distinct p.id, p.gender, p.life_status, p.birth_year, p.account_id from membership m join person p on p.id = m.person_id
        where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null`, [g.id])).rows;
    const father = (x: string) => (kin.has(x) ? kin.parents(x).find(p => kin.male(p)) ?? null : null);
    const chainOf = (x: string) => { const out = [x]; const seen = new Set(out); for (let f = father(x); f && !seen.has(f); f = father(f)) { out.push(f); seen.add(f); } return out; };
    // The grandfather: the top of the longest paternal line among the members (as on the page).
    let founder: string | null = null, best = 0;
    for (const m of members) if (m.gender === 'm') { const c = chainOf(m.id); if (c.length > best) { best = c.length; founder = c.at(-1)!; } }
    type Cell = { total: number; alive: number; deceased: number; men: number; women: number; registered: number };
    const cell = (): Cell => ({ total: 0, alive: 0, deceased: 0, men: 0, women: 0, registered: 0 });
    const add = (c: Cell, m: (typeof members)[number]) => { c.total++; if (m.life_status === 'alive') c.alive++; if (m.life_status === 'deceased') c.deceased++; if (m.gender === 'm') c.men++; else c.women++; if (m.account_id) c.registered++; };
    const gens = new Map<number, Cell>(), branches = new Map<string, Cell>(); const apart = cell(); const founderCell = cell();
    for (const m of members) {
      const c = chainOf(m.id);
      const at = founder ? c.indexOf(founder) : -1;
      if (at < 0) { add(apart, m); continue; }
      const gen = at + 1; if (!gens.has(gen)) gens.set(gen, cell()); add(gens.get(gen)!, m);
      if (at === 0) { add(founderCell, m); continue; }
      const son = c[at - 1]!; if (!branches.has(son)) branches.set(son, cell()); add(branches.get(son)!, m);
    }
    const names = await this.names([...branches.keys()]);
    // Link quality: each member's own links to his father and mother.
    const links = (await this.pool.query<{ status: string; n: number }>(
      `select r.status, count(*)::int as n from relation r join person_record cr on cr.id = r.to_record
        where r.type = 'PARENT_OF' and cr.person_id = any($1::uuid[]) group by r.status`, [members.map(m => m.id)])).rows;
    const n = (st: string) => links.find(x => x.status === st)?.n ?? 0;
    return {
      definitions: {
        generations: 'الجيل الأول أبعد جدّ معروف في العائلة، ثم أبناؤه، وهكذا عبر الآباء. من لا يصل نسبه إلى الجد في الشجرة يُعدّ «غير متصل بالجد» ولا يُخمَّن جيله.',
        branches: 'الفرع هو ذرية أحد أبناء الجد عبر الآباء. يُعدّ كل شخص مرة واحدة. تُرتَّب الفروع بالاسم، لا بالعدد.',
        quality: 'الصلات: روابط أعضاء العائلة بآبائهم وأمهاتهم كما سُجّلت: مؤكدة، أو بانتظار التأكيد، أو مختلف فيها. السجلات الناقصة: من لم يُسجَّل له أب (غير الجد)، ومن لم تُعرف حاله (حي أو متوفى)، ومن لم تُعرف سنة ميلاده؛ وقد يُعدّ الشخص في أكثر من نقص.',
      },
      founder: founder ? { personId: founder, name: (await this.names([founder])).get(founder) ?? '' } : null,
      generations: [...gens.entries()].sort((a, b) => a[0] - b[0]).map(([gen, c]) => ({ generation: gen, ...c })),
      apart,
      branches: [...branches.entries()].map(([id, c]) => ({ personId: id, name: names.get(id) ?? '', ...c })).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
      // #85: the most frequent first names in the family (the incomplete tree says so on the page).
      firstNames: await this.firstNames(members.map(m => m.id)),
      quality: {
        members: members.length,
        links: { confirmed: n('confirmed'), unconfirmed: n('unconfirmed'), disputed: n('disputed') },
        noFather: members.filter(m => m.id !== founder && !father(m.id)).length,
        unknownStatus: members.filter(m => m.life_status === 'unknown').length,
        noBirthYear: members.filter(m => m.birth_year === null).length,
      },
    };
  }

  async adminAbout(groupId: string) {
    await requireAdminFamily(this.pool, groupId);
    const revision = await this.aboutRevision(this.pool, groupId);
    return { body: revision?.body ?? '', revisionId: revision?.id ?? null };
  }

  private async aboutRevision(c: Db, groupId: string) {
    return (await c.query<{ id: string; body: string; source: string | null; refs: Ref[]; narrations: Narration[] }>(
      `select r.id, r.body, r.source, r.refs, r.narrations
         from knowledge_page p join revision r on r.id = p.current_revision_id and r.hidden_by is null
        where p.group_id = $1`, [groupId])).rows[0];
  }

  async editAbout(accountId: string, groupId: string, b: { body?: unknown; reason?: unknown; source?: unknown; share?: unknown; refs?: unknown; narrations?: unknown; revisionId?: unknown }, asAdmin = false) {
    if (!asAdmin) groupId = (await this.groupAccess(accountId, groupId)).g.id;
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    const source = typeof b.source === 'string' && b.source.trim() ? b.source.trim().slice(0, 300) : null;
    if (body.length > 10000 || (asAdmin && typeof b.body !== 'string')) throw bad('body_invalid');
    if (reason.length < 3 || (asAdmin && reason.length > 300)) throw bad('reason_required');
    const audience = asAdmin ? null : shareAudience(b.share);
    const memberRefs = asAdmin ? null : await this.cleanRefs(b.refs);
    // #152 D-219: the family page's text; the published version stays while an edit waits for the moderator.
    if (!asAdmin) {
      const gated = await this.gov.gateContent(accountId, 'pages.editAbout', [groupId, b], { family: groupId }, { action: 'about', excerpt: body.slice(0, 120) });
      if (gated) return gated as never;
    }
    const result = await tx(this.pool, async c => {
      if (asAdmin) await requireAdminFamily(c, groupId, true);
      await c.query('insert into knowledge_page (group_id) values ($1) on conflict (group_id) do nothing', [groupId]);
      const page = (await c.query<{ id: string }>('select id from knowledge_page where group_id = $1 for update', [groupId])).rows[0]!;
      const current = asAdmin ? await this.aboutRevision(c, groupId) : null;
      if (asAdmin && b.revisionId !== (current?.id ?? null)) throw new ConflictException({ error: 'revision_changed' });
      // D-118: numbered references and differing narrations survive a text-only administrative edit.
      const refs = memberRefs ?? current?.refs ?? [];
      const narrations = asAdmin ? current?.narrations ?? [] : cleanNarrations(b.narrations, refs.length);
      for (const n of citedNumbers(body)) if (n < 1 || n > refs.length) throw bad('citation_invalid');
      const rev = await c.query<{ id: string }>('insert into revision (page_id, author_account_id, reason, source, body, refs, narrations) values ($1, $2, $3, $4, $5, $6, $7) returning id',
        [page.id, accountId, reason, asAdmin ? current?.source ?? null : source, body, JSON.stringify(refs), JSON.stringify(narrations)]);
      await c.query('update knowledge_page set current_revision_id = $2 where id = $1', [page.id, rev.rows[0]!.id]);
      if (audience && body) await this.timeline.share(c, 'group_about', groupId, accountId, audience);
      if (asAdmin) await this.roles.audit(c, accountId, 'admin.family_about', `family:${groupId}`, { revision: rev.rows[0]!.id, reason });
      return { body, revisionId: rev.rows[0]!.id };
    });
    return asAdmin ? result : this.familyPage(accountId, groupId);
  }

  // ---- #87: WhatsApp group links for the family and its branches; the family booklet's biographies ----
  private async isModerator(accountId: string, groupId: string): Promise<boolean> {
    return !!(await this.pool.query(`select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and ends is null and scope_id = $2`, [accountId, groupId])).rowCount;
  }
  /** The heads of the branches I am in: my fathers up the line (each heads the branch of his descendants). */
  private fathersOf(me: { personId: string; kin: { parents(x: string): string[]; male(x: string): boolean } }): string[] {
    const out = [me.personId];
    for (let f = me.kin.parents(me.personId).find(p => me.kin.male(p)); f && out.length < 40; f = me.kin.parents(f).find(p => me.kin.male(p))) out.push(f);
    return out;
  }
  /**
   * The family's link is seen by its verified members and set by its moderators. A branch's link is seen and set by
   * the branch's own people (its head and his descendants through the sons) and by the family's moderators. Nothing
   * else: no messages, no sending, no copies.
   */
  async chatLinks(accountId: string, groupId: string) {
    const { me, g } = await this.groupAccess(accountId, groupId);
    const mod = await this.isModerator(accountId, g.id);
    const mine = new Set(this.fathersOf(me));
    const r = await this.pool.query<{ head_person_id: string | null; url: string; updated_at: Date }>('select head_person_id, url, updated_at from chat_link where group_id = $1', [g.id]);
    const fam = r.rows.find(x => !x.head_person_id);
    const names = await this.names(r.rows.map(x => x.head_person_id).filter((x): x is string => !!x));
    return {
      family: { url: fam?.url ?? null, canEdit: mod },
      branches: r.rows.filter(x => x.head_person_id && (mod || mine.has(x.head_person_id))).map(x => ({ headPersonId: x.head_person_id!, name: names.get(x.head_person_id!) ?? '', url: x.url, canEdit: true })),
      // The branches he may give a link to: those headed by him (if a man) or his fathers up the line.
      canAddFor: await (async () => { const ids = [...mine].filter(x => x !== me.personId || me.kin.male(x)); const nm = await this.names(ids); return ids.map(x => ({ headPersonId: x, name: nm.get(x) ?? '' })); })(),
    };
  }
  async setChatLink(accountId: string, groupId: string, b: { head?: unknown; url?: unknown }) {
    const { me, g } = await this.groupAccess(accountId, groupId);
    const head = b.head === undefined || b.head === null || b.head === '' ? null : b.head;
    if (head !== null && !isId(head)) throw bad('head_invalid');
    const mod = await this.isModerator(accountId, g.id);
    if (head === null ? !mod : !(mod || this.fathersOf(me).includes(head as string))) throw new ForbiddenException({ error: 'not_allowed' });
    if (b.url === null || b.url === '') {
      await this.pool.query('delete from chat_link where group_id = $1 and head_person_id is not distinct from $2', [g.id, head]);
      return this.chatLinks(accountId, groupId);
    }
    const url = typeof b.url === 'string' ? b.url.trim() : '';
    if (!/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/.test(url)) throw bad('link_invalid');
    const gated = await this.gov.gateContent(accountId, 'pages.setChatLink', [groupId, b], { family: g.id }, { action: 'chat' }); // #152 D-219
    if (gated) return gated as never;
    await this.pool.query(`insert into chat_link (group_id, head_person_id, url, set_by) values ($1, $2, $3, $4)
      on conflict (group_id, coalesce(head_person_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set url = excluded.url, set_by = excluded.set_by, updated_at = now()`, [g.id, head, url, accountId]);
    return this.chatLinks(accountId, groupId);
  }

  /** #87: the biographies of the family's people that this member may read, for the family booklet (names and text). */
  async familyBios(accountId: string, groupId: string) {
    const { g } = await this.groupAccess(accountId, groupId);
    const ids = (await this.pool.query<{ person_id: string }>(
      `select k.person_id from knowledge_page k join revision r on r.id = k.current_revision_id
         join membership m on m.person_id = k.person_id and m.basis = 'lineage' and m.status = 'active'
         join person p on p.id = k.person_id
        where m.group_id = $1 and p.removed_at is null and length(r.body) > 0 limit 200`, [g.id])).rows.map(x => x.person_id);
    const out = [];
    for (const id of ids) {
      try { const b = await this.bio(accountId, id); if (b.bio?.body) out.push({ personId: id, name: (await this.names([id])).get(id) ?? '', body: b.bio.body, refs: b.bio.refs }); } catch { /* not his to read (D-046, D-101) */ }
    }
    return out;
  }

  // ---- #84: a person's biography (the family wiki, for one person) ----
  /**
   * Who may read and write it: a member's own biography is his to write, and his relatives read it by his profile's
   * audience (D-046). Someone who has not joined (an ancestor, most often) is written by any verified relative who
   * sees him, with a reason for every change and the full history, as on the family page. D-101 applies through
   * relative(). Links lead out only; nothing is uploaded or copied.
   */
  private async bioAccess(accountId: string, personId: string) {
    const me = await this.relative(accountId, personId);
    const p = (await this.pool.query<{ account_id: string | null; gender: string }>('select account_id, gender from person where id = $1', [personId])).rows[0]!;
    const own = p.account_id === accountId;
    if (p.account_id && !own && !(await this.policy.visible(me.personId, personId, ['profile'])).has('profile')) throw new NotFoundException({ error: 'not_found' });
    return { me, can: own || !p.account_id, own };
  }

  async bio(accountId: string, personId: string) {
    const { can, own } = await this.bioAccess(accountId, personId);
    const page = (await this.pool.query<{ body: string; refs: Ref[]; created_at: Date; author: string | null; revisions: number }>(
      `select r.body, r.refs, r.created_at, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = r.author_account_id) as author,
              (select count(*)::int from revision x where x.page_id = k.id and x.hidden_by is null) as revisions
         from knowledge_page k join revision r on r.id = k.current_revision_id where k.person_id = $1`, [personId])).rows[0];
    return { can, own, bio: page ? { body: page.body, refs: page.refs ?? [], author: page.author, updatedAt: page.created_at.toISOString(), revisions: page.revisions } : null };
  }

  async editBio(accountId: string, personId: string, b: { body?: unknown; reason?: unknown; source?: unknown; refs?: unknown }) {
    const { can, own } = await this.bioAccess(accountId, personId);
    if (!can) throw new ForbiddenException({ error: 'bio_his_own' });
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    const refs = await this.cleanRefs(b.refs);
    if (refs.some(r => !r.url)) throw bad('link_required'); // #84: links only
    for (const n of citedNumbers(body)) if (n < 1 || n > refs.length) throw bad('citation_invalid');
    const reason = typeof b.reason === 'string' ? b.reason.trim() : own ? 'تعديل سيرتي' : '';
    const source = typeof b.source === 'string' && b.source.trim() ? b.source.trim().slice(0, 300) : null;
    if (body.length > 10000) throw bad('body_invalid');
    if (reason.length < 3) throw bad('reason_required');
    // #152 D-220: an unregistered person's biography follows the family page's rule; a member's own biography is his.
    if (!own) {
      const gated = await this.gov.gateContent(accountId, 'pages.editBio', [personId, b], { person: personId }, { action: 'bio', excerpt: body.slice(0, 120) });
      if (gated) return gated as never;
    }
    await tx(this.pool, async c => {
      await c.query('insert into knowledge_page (person_id) values ($1) on conflict (person_id) do nothing', [personId]);
      const page = (await c.query<{ id: string }>('select id from knowledge_page where person_id = $1 for update', [personId])).rows[0]!;
      const rev = await c.query<{ id: string }>('insert into revision (page_id, author_account_id, reason, source, body, refs, narrations) values ($1, $2, $3, $4, $5, $6, $7) returning id',
        [page.id, accountId, reason, source, body, JSON.stringify(refs), '[]']);
      await c.query('update knowledge_page set current_revision_id = $2 where id = $1', [page.id, rev.rows[0]!.id]);
    });
    return this.bio(accountId, personId);
  }

  async bioHistory(accountId: string, personId: string) {
    await this.bioAccess(accountId, personId);
    const r = await this.pool.query<{ id: string; created_at: Date; reason: string; source: string | null; length: number; author: string | null; current: boolean }>(
      `select r.id, r.created_at, r.reason, r.source, length(r.body)::int as length, r.id = k.current_revision_id as current,
              (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = r.author_account_id) as author
         from knowledge_page k join revision r on r.page_id = k.id where k.person_id = $1 and r.hidden_by is null order by r.created_at desc, r.id desc limit 200`, [personId]);
    return r.rows.map(x => ({ id: x.id, at: x.created_at.toISOString(), reason: x.reason, source: x.source, length: x.length, author: x.author, current: x.current }));
  }

  /** References of the lineage catalog a member may cite (D-118 §4: reuse the research sources). */
  private async cleanRefs(v: unknown): Promise<Ref[]> {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > 50) throw bad('refs_invalid');
    const txt = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
    const out: Ref[] = [];
    for (const r of v as Record<string, unknown>[]) {
      const ref: Ref = { title: txt(r?.title, 200), author: txt(r?.author, 120) || null, page: txt(r?.page, 40) || null, url: txt(r?.url, 300) || null, sourceId: txt(r?.sourceId, 80) || null };
      // #84: what the link leads to and a few words about it (optional).
      const kind = txt(r?.kind, 12); if (kind) { if (!REF_KINDS.includes(kind as RefKind)) throw bad('refs_invalid'); ref.kind = kind as RefKind; }
      const note = txt(r?.note, 300); if (note) ref.note = note;
      if (ref.sourceId) {
        const src = (await this.pool.query<{ title_ar: string; author_ar: string; url: string }>(`select title_ar, author_ar, url from reference_source where source_id = $1 and rights <> 'denied'`, [ref.sourceId])).rows[0];
        if (!src) throw bad('refs_invalid');
        ref.title ||= src.title_ar; ref.author ||= src.author_ar;
      }
      if (ref.title.length < 2 || ref.title.length > 200 || (ref.author?.length ?? 0) > 120 || (ref.page?.length ?? 0) > 40) throw bad('refs_invalid');
      if (ref.url && (ref.url.length > 300 || !/^https?:\/\/[^\s]+$/.test(ref.url))) throw bad('refs_invalid');
      out.push(ref);
    }
    return out;
  }

  /** «سجل التعديلات» (D-118 §4): every revision with its author, time, reason and source, newest first. */
  async history(accountId: string, groupId: string) {
    groupId = (await this.groupAccess(accountId, groupId)).g.id;
    const r = await this.pool.query<{ id: string; created_at: Date; reason: string; source: string | null; length: number; reverts: string | null; author: string | null; current: boolean }>(
      `select r.id, r.created_at, r.reason, r.source, length(r.body)::int as length, r.reverts_revision_id as reverts, r.id = k.current_revision_id as current,
              (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = r.author_account_id) as author
         from knowledge_page k join revision r on r.page_id = k.id where k.group_id = $1 and r.hidden_by is null order by r.created_at desc, r.id desc limit 200`, [groupId]);
    return r.rows.map(x => ({ id: x.id, at: x.created_at.toISOString(), reason: x.reason, source: x.source, length: x.length, reverts: x.reverts, author: x.author, current: x.current }));
  }

  /** One revision with the one before it, for showing the differences. */
  async revision(accountId: string, groupId: string, revId: string) {
    groupId = (await this.groupAccess(accountId, groupId)).g.id;
    if (!/^[0-9a-f-]{36}$/.test(revId)) throw new NotFoundException({ error: 'not_found' });
    const rows = (await this.pool.query<{ id: string; body: string; refs: Ref[]; narrations: Narration[]; created_at: Date }>(
      `select r.id, r.body, r.refs, r.narrations, r.created_at from knowledge_page k join revision r on r.page_id = k.id
        where k.group_id = $1 and r.hidden_by is null order by r.created_at, r.id`, [groupId])).rows;
    const i = rows.findIndex(x => x.id === revId);
    if (i < 0) throw new NotFoundException({ error: 'not_found' });
    const cur = rows[i]!, prev = rows[i - 1];
    return { id: cur.id, body: cur.body, refs: cur.refs, narrations: cur.narrations, previous: prev ? { id: prev.id, body: prev.body, refs: prev.refs, narrations: prev.narrations } : null };
  }

  /** «استرجع هذه النسخة»: a new revision with that text and its references (history keeps everything), with a reason. */
  async revert(accountId: string, groupId: string, revId: unknown, reasonIn: unknown) {
    groupId = (await this.groupAccess(accountId, groupId)).g.id;
    const reason = typeof reasonIn === 'string' ? reasonIn.trim() : '';
    if (reason.length < 3) throw bad('reason_required');
    if (typeof revId !== 'string' || !/^[0-9a-f-]{36}$/.test(revId)) throw new NotFoundException({ error: 'not_found' });
    await tx(this.pool, async c => {
      const page = (await c.query<{ id: string; current_revision_id: string }>('select id, current_revision_id from knowledge_page where group_id = $1 for update', [groupId])).rows[0];
      const old = page && (await c.query<{ body: string; refs: Ref[]; narrations: Narration[]; source: string | null }>('select body, refs, narrations, source from revision where id = $1 and page_id = $2 and hidden_by is null', [revId, page.id])).rows[0];
      if (!page || !old) throw new NotFoundException({ error: 'not_found' });
      if (page.current_revision_id === revId) throw new ConflictException({ error: 'already_current' });
      const rev = await c.query<{ id: string }>(
        'insert into revision (page_id, author_account_id, reason, source, body, refs, narrations, reverts_revision_id) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id',
        [page.id, accountId, reason, old.source, old.body, JSON.stringify(old.refs), JSON.stringify(old.narrations), revId]);
      await c.query('update knowledge_page set current_revision_id = $2 where id = $1', [page.id, rev.rows[0]!.id]);
    });
    return this.familyPage(accountId, groupId);
  }

  /** The catalog's sources a member may cite (not those whose rights were denied). */
  async sources() {
    return (await this.pool.query<{ source_id: string; title_ar: string; author_ar: string }>(`select source_id, title_ar, author_ar from reference_source where rights <> 'denied' order by title_ar limit 300`)).rows
      .map(x => ({ id: x.source_id, title: x.title_ar, author: x.author_ar }));
  }

  async myGroups(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<{ id: string; kind: string; name: string }>(
      `select distinct g.id, g.kind, g.name from membership m join kin_group g on g.id = m.group_id where m.person_id = $1`, [me.personId]);
    return r.rows;
  }
}

export type RefKind = 'photo' | 'document' | 'video' | 'other';
export const REF_KINDS: RefKind[] = ['photo', 'document', 'video', 'other'];
export interface Ref { title: string; author: string | null; page: string | null; url: string | null; sourceId: string | null; kind?: RefKind; note?: string }
export interface Narration { text: string; refs: number[] }
/** Citation marks in the text: [1] or [١]. */
export function citedNumbers(body: string): number[] {
  return [...body.matchAll(/\[([0-9٠-٩]{1,2})\]/g)].map(m => Number(m[1]!.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))));
}
function cleanNarrations(v: unknown, refCount: number): Narration[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 10) throw bad('narrations_invalid');
  return (v as Record<string, unknown>[]).map(n => {
    const text = typeof n?.text === 'string' ? n.text.replace(/\s+/g, ' ').trim() : '';
    const refs = Array.isArray(n?.refs) ? [...new Set((n.refs as unknown[]).map(Number))] : [];
    if (text.length < 5 || text.length > 600 || refs.some(r => !Number.isInteger(r) || r < 1 || r > refCount)) throw bad('narrations_invalid');
    return { text, refs };
  });
}
