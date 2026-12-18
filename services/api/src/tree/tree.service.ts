import { canImport, editLevelOf, type EditLevel } from '../moderation/edit-restriction';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { hiddenFrom } from '../policy/presence';
import { PolicyService } from '../policy/policy.service';
import type { Kinship } from '@qurba/kinship';
import type { Pool } from 'pg';
import { lineageMatches, splitLineageName } from '@qurba/arabic';

import { PG } from '../db/db';
import { kinNodes } from '../access/access.service';
import { inScopeIds, isInScope } from '../access/scope-check';
import { KinshipService } from '../kinship/kinship.service';
import { limitedRelatives, type FamilyFocusContact } from '../persons/limited-relatives';
import { relativeCircle, relativeGroups, type CircleEntry, type RelativeGroup } from '../persons/relative-circle';
import { personOfAccount, signInSaved } from '../persons/persons';

// Tree focus view (FR-012, D-068): one person at a time — nasab line, grandfather, the father's generation, the person
// (relation, path, mother and spouse links, counts), brothers and sisters, children.
// Privacy (D-046, NFR-020): only the viewer's verified relatives (same component, confirmed edges) are returned, and only
// lineage data: name, gender, living or deceased, joined or not. No phone, city or other personal data here.

export interface TreeNode {
  id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; registered: boolean; saved: boolean; title: string | null; veiled?: boolean; restricted?: true; relationshipTitle?: string | null;
  /** A local record matched to a member in another family: that member's id (opened as a restricted card). */
  linked?: string;
}
export interface FocusView {
  me: string;
  /** Ticket #147: whether the viewer's own import page is offered (the server decides; no reason is ever given). */
  canImport?: boolean;
  /** Owner report 2026-12-13: whether the viewer may change this family's settings (its moderator or the super admin). */
  canEditFamilySettings?: boolean;
  restricted?: true;
  person: TreeNode & {
    family: string | null;
    familyId: string | null;
    tribe: { id: string; name: string } | null;
    alone: boolean;
    nasab: TreeNode[];
    commonAncestor: { gender: 'm' | 'f'; generations: number; person: { id: string; name: string } | null } | null;
    path: { id: string; name: string; title: string }[];
    /** «صلة القرابة»: the two blood lines from the shared ancestor down to the viewer and to this person (null when the path runs through a marriage). */
    meeting?: Meeting | null;
    counts: { sons: number; daughters: number; descendants: number };
    /** The server's answer: may the viewer write to this person (messaging audience, blocks, D-154)? Drives «راسله». */
    canMessage?: boolean;
    /** Ticket #147: what the viewer may do to this person: 'full' (edit, add, remove, merge, link), 'own' (own facts only) or 'none'. */
    edit?: EditLevel;
    mother: (TreeNode & { family: string | null }) | null;
    milkMothers: TreeNode[];
    spouses: (TreeNode & { family: string | null })[];
  };
  grandfather: TreeNode | null;
  fatherId: string | null;
  fatherGeneration: TreeNode[];
  siblings: TreeNode[];
  children: (TreeNode & { motherName: string | null; kids: number })[];
}
export interface MeetingStep { id: string; name: string; gender: 'm' | 'f'; title: string | null }
export interface Meeting { up: number; down: number; ancestor: MeetingStep; mine: MeetingStep[]; theirs: MeetingStep[] }
export interface SearchHit extends TreeNode { nasab: string; family: string | null; degree: number | null }

type LinkedScope = Awaited<ReturnType<typeof limitedRelatives>>;
type LinkedNode = CircleEntry & { node: TreeNode };

function restrictedNode({ id, name, gender, veiled, registered, saved, alive }: FamilyFocusContact, title: string | null, relationshipTitle?: string | null): TreeNode {
  return { id, name, gender, title, veiled, restricted: true, alive, registered, saved, ...(relationshipTitle === undefined ? {} : { relationshipTitle }) };
}

/** A local record matched to a member of another family shows that member's joined state (owner's report, 2026-11-24). */
function withLinked<T extends TreeNode>(node: T, linked: LinkedScope['linkedRecords']): T {
  const other = linked.get(node.id);
  if (!other || node.registered) return node;
  // One card per person: her own record decides whether her name is shown to this viewer (D-154), whichever family opens it.
  return { ...node, ...(other.veiled ? { name: 'كريمة', veiled: true } : {}), registered: other.registered, saved: other.saved, linked: other.id };
}

function placeLinked(view: FocusView, links: LinkedNode[], aliases: LinkedScope['visibleAliases'], own?: { family: string | null }): FocusView {
  const { person } = view;
  const pick = (...groups: RelativeGroup[]) => links.filter(link => groups.includes(link.group)).map(link => link.node);
  const merge = <T extends TreeNode>(existing: T[], added: T[]) => {
    const nodes = new Map(existing.map(node => [node.id, node]));
    const alreadyPlaced = new Set(existing.map(node => aliases.get(node.id)));
    for (const node of added) if (!nodes.has(node.id) && !alreadyPlaced.has(node.id)) nodes.set(node.id, node);
    return [...nodes.values()];
  };
  const parents = pick('parents');
  const father = parents.find(node => node.gender === 'm');
  const mother = parents.find(node => node.gender === 'f');
  const fatherId = view.fatherId ?? father?.id ?? null;
  const linkedGrandfather = links.find(link => link.paternalGrandfather)?.node;
  const grandfather = view.grandfather ?? linkedGrandfather ?? null;
  const children = merge(view.children, pick('sons', 'daughters').map(node => ({ ...node, motherName: null, kids: 0 })));
  const siblings = merge(view.siblings, pick('brothers', 'sisters'));
  const withFamily = (node: TreeNode) => ({ ...node, family: null });
  // One card per person: a woman recorded here and linked to her own record shows her own family and her father's line
  // from her family's records, as far as this viewer's relation to them lets him see (restricted contacts only).
  const ownLine = person.linked && !person.veiled && own;
  const nasab = ownLine && person.nasab.length <= 1 && father ? [person.nasab[0]!, father, ...(linkedGrandfather ? [linkedGrandfather] : [])] : person.nasab;
  return {
    ...view,
    grandfather, fatherId,
    // Owner's note 2026-11-24: maternal uncles and aunts are not placed in the one-person view; they stay in «أقاربه».
    fatherGeneration: merge(view.fatherGeneration, [
      ...(father && father.id === fatherId ? [father] : []), ...pick('paternalUncles', 'paternalAunts'),
    ]),
    siblings, children,
    person: {
      ...person,
      ...(ownLine ? { family: own.family ?? person.family, nasab } : {}),
      counts: {
        ...person.counts,
        sons: children.filter(node => node.gender === 'm').length,
        daughters: children.filter(node => node.gender === 'f').length,
      },
      mother: person.mother ?? (mother ? withFamily(mother) : null),
      spouses: merge(person.spouses, pick('spouses').map(withFamily)),
      milkMothers: merge(person.milkMothers, pick('milkRelatives')),
    },
  };
}

const NASAB_MAX = 30;
export const WINDOW_MAX = 600;
/** D-118 §3: at most this many people in one printed tree. */
export const PRINT_MAX = 3000;

@Injectable()
export class TreeService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(PolicyService) private readonly policy: PolicyService) {}

  private async viewer(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) throw new NotFoundException({ error: 'no_person' });
    return { me: me.personId, kin };
  }

  private async rows(ids: string[], masked = new Set<string>()) {
    const r = await this.pool.query<{ id: string; given: string; gender: 'm' | 'f'; life_status: string; registered: boolean; saved: boolean; family: string | null; birth_year: number | null; created_at: Date; veiled: boolean }>(
      `select p.id, case when p.id = any($2::uuid[]) then 'كريمة' else pn.given end as given,
              p.id = any($2::uuid[]) as veiled, p.gender, p.life_status, p.account_id is not null as registered,
              ${signInSaved('p.account_id')} as saved, p.birth_year, p.created_at,
              coalesce((select g.name from membership m join kin_group g on g.id = m.group_id
                         where m.person_id = p.id and m.basis = 'lineage' and g.kind = 'family' limit 1), pn.family) as family
         from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[])`,
      [[...new Set(ids)], [...masked]],
    );
    return new Map(r.rows.map(x => [x.id, x]));
  }

  private async withoutBlocked(accountId: string, ids: string[]) {
    if (!ids.length) return [];
    return (await this.pool.query<{ id: string }>(
      `select p.id from person p where p.id = any($1::uuid[]) and not exists (
         select from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)
           or (b.blocked_account_id = $2 and b.blocker_account_id = p.account_id))`, [ids, accountId],
    )).rows.map(row => row.id);
  }

  /** Owner's report: after importing his own file he was still «alone», since the import's people carry his account as creator. A person from an import is a relative like any other (a rolled-back import removes them again). */
  private async alone(accountId: string, me: string, kin: Kinship): Promise<boolean> {
    const scopedIds = [...(await inScopeIds(this.pool, kin, me, kinNodes(kin, me), { allowUnattachedFamilyNodes: true }))].filter(x => x !== me);
    if (!scopedIds.length) return true;
    const r = await this.pool.query<{ others: number }>(
      `select count(*)::int as others from person o where o.id = any($2::uuid[]) and o.removed_at is null
          and (o.account_id is not null
               or not exists (select 1 from person_record pr where pr.person_id = o.id and pr.created_by = $1)
               or exists (select 1 from person_record pr where pr.person_id = o.id and pr.import_batch_id is not null))`, [accountId, scopedIds]);
    return r.rows[0]!.others === 0;
  }

  async linkedFocus(accountId: string, id: string): Promise<FocusView> {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const { me, kin } = await this.viewer(accountId);
    const scope = await limitedRelatives(this.pool, me, accountId, { id, local: false });
    if (!scope.focusedPerson) throw new NotFoundException({ error: 'not_found' });
    const node = restrictedNode(scope.focusedPerson, scope.focusedPerson.relation);
    const localIds = scope.circleContacts.filter(contact => !contact.restricted).map(contact => contact.id);
    const reachable = new Set(kinNodes(kin, me));
    const allowed = localIds.filter(person => reachable.has(person) && !scope.visibleAliases.has(person));
    const rows = await this.rows(allowed, await hiddenFrom(this.pool, kin, me, allowed));
    const relatives = scope.circleContacts.flatMap(entry => {
      // Owner's note 2026-11-24: titles in the one-person view are the viewer's relation; the focused person's relation stays in relationshipTitle.
      if (entry.restricted) return [{ ...entry, node: restrictedNode(entry.restricted, entry.restricted.relation, entry.title) }];
      const row = rows.get(entry.id);
      return row ? [{ ...entry, node: withLinked({
        id: row.id, name: row.given, gender: row.gender, title: row.id === me ? 'أنت' : kin.title(me, row.id), relationshipTitle: entry.title, veiled: row.veiled,
        alive: row.life_status === 'alive' ? true : row.life_status === 'deceased' ? false : null,
        registered: row.registered, saved: row.saved,
      }, scope.linkedRecords) }] : [];
    });
    return placeLinked({
      me, restricted: true,
      person: {
        ...node, family: null, familyId: null, tribe: null, alone: false,
        nasab: [node], commonAncestor: null, path: [], counts: { sons: 0, daughters: 0, descendants: 0 },
        mother: null, milkMothers: [], spouses: [],
      },
      grandfather: null, fatherId: null, fatherGeneration: [], siblings: [node], children: [],
    }, relatives, scope.visibleAliases);
  }

  async focus(accountId: string, target: string): Promise<FocusView> {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(id) || !kin.has(id) || !kin.connected(me, id)) throw new NotFoundException({ error: 'not_found' }); // never reveal who exists elsewhere
    if (!(await isInScope(this.pool, kin, me, id, { allowUnattachedFamilyNodes: true }))) throw new NotFoundException({ error: 'not_found' });
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const mother = (x: string) => kin.parents(x).find(p => !kin.male(p)) ?? null;
    const nasabIds: string[] = [];
    for (let c: string | null = id; c && nasabIds.length < NASAB_MAX; c = father(c)) nasabIds.push(c);
    const f = father(id), gf = f ? father(f) : null, m = mother(id);
    const sons = (x: string) => kin.children(x).filter(c => (kin.male(x) ? father(c) === x : true));
    const fatherGeneration = gf ? sons(gf) : f ? [f] : [];
    const siblings = [...new Set([id, ...kin.parents(id).flatMap(parent => kin.children(parent))])];
    const children = sons(id);
    const spouses = kin.marriages(id).filter(s => !s.ended).map(s => s.spouse);
    const milkMothers = kin.milkMothers(id);
    let descendants = 0; const st = [...children];
    while (st.length) { const k = st.pop()!; descendants++; if (kin.male(k)) st.push(...sons(k)); }
    const path = kin.path(me, id);
    const scope = await limitedRelatives(this.pool, me, accountId, { id, local: true });
    const all = [me, ...nasabIds, ...fatherGeneration, ...siblings, ...children, ...spouses, ...milkMothers, ...path.map(s => s.id), ...(gf ? [gf] : []), ...(m ? [m] : []),
      ...children.map(c => mother(c)).filter((x): x is string => !!x)];
    const rows = await this.rows(all, await hiddenFrom(this.pool, kin, me, all));
    const common = kin.distantCommonAncestor(me, id);
    const ancestor = common ? rows.get(common.id) : undefined;
    const commonAncestor = common && ancestor ? {
      gender: ancestor.gender, generations: common.generations,
      person: ancestor.veiled ? null : { id: ancestor.id, name: ancestor.given },
    } : null;
    const order = (ids: string[]) => [...ids].sort((a, b) => {
      const x = rows.get(a)!, y = rows.get(b)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    });
    const node = (x: string): TreeNode => {
      const r = rows.get(x)!;
      return withLinked({ id: x, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, registered: r.registered, saved: r.saved, title: x === me ? 'أنت' : kin.title(me, x), ...(r.veiled ? { veiled: true } : {}) }, scope.linkedRecords);
    };
    const relativeNode = (x: string) => ({ ...node(x), relationshipTitle: kin.title(id, x) });
    const withFamily = (x: string) => ({ ...relativeNode(x), family: rows.get(x)!.family });
    // Owner's review: the family page and the tribe page reachable from the tree.
    const grp = (await this.pool.query<{ id: string; tribe_id: string | null; tribe: string | null }>(
      `select g.id, t.id as tribe_id, t.name as tribe from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
         left join kin_group t on t.id = g.parent_group_id and t.kind = 'tribe'
        where m.person_id = any($1::uuid[]) and m.basis = 'lineage'
        order by array_position($1::uuid[], m.person_id), (t.id is null), g.id limit 1`, [[id, ...nasabIds.filter(x => x !== id)]])).rows[0];
    // Owner's note 24: the whole father line is searched (closest first), so the tribe shows on every relative's page,
    // not only on the member's own.
    const multiMothers = new Set(children.map(c => mother(c))).size > 1;
    // Owner's note 2026-11-24 «صلة القرابة»: split the blood path where it turns from going up (fathers and mothers) to going down.
    const chain = [me, ...path.map(s => s.id)];
    let top = 0;
    while (top + 1 < chain.length && kin.parents(chain[top]!).includes(chain[top + 1]!)) top++;
    const blood = chain.length > 1 && chain.slice(top + 1).every((x, i) => kin.parents(x).includes(chain[top + i]!));
    const stepTitle = new Map(path.map(s => [s.id, s.title]));
    const step = (x: string): MeetingStep => ({ id: x, name: x === me ? 'أنت' : rows.get(x)!.given, gender: rows.get(x)!.gender, title: x === me ? 'أنت' : stepTitle.get(x) ?? kin.title(me, x) });
    const meeting: Meeting | null = blood ? {
      up: top, down: chain.length - 1 - top, ancestor: step(chain[top]!),
      mine: chain.slice(1, top).reverse().map(step), theirs: chain.slice(top + 1).map(step),
    } : null;
    const links = scope.circleContacts.flatMap(entry => entry.restricted
      ? [{ ...entry, node: restrictedNode(entry.restricted, entry.restricted.relation, entry.title) }] : []);
    return placeLinked({
      me,
      canImport: await canImport(this.pool, accountId),
      canEditFamilySettings: grp?.id ? !!(await this.pool.query(
        `select 1 from role_assignment where account_id = $1 and ends is null and starts <= now()
            and (role = 'super_admin' or (role = 'family_moderator' and scope_id = $2)) limit 1`, [accountId, grp.id])).rowCount : false,
      person: {
        ...node(id), family: rows.get(nasabIds.at(-1)!)?.family ?? rows.get(id)!.family,
        familyId: grp?.id ?? null, tribe: grp?.tribe_id ? { id: grp.tribe_id, name: grp.tribe! } : null,
        // Owner's report: alone in a small tree he started himself (nobody else joined it, every person added by him).
        alone: id === me ? await this.alone(accountId, me, kin) : false,
        canMessage: id !== me && (await this.policy.messageable(me, [id])).has(id),
        edit: await editLevelOf(this.pool, accountId, id),
        nasab: nasabIds.map(node),
        commonAncestor,
        path: path.map(s => ({ id: s.id, name: rows.get(s.id)!.given, title: s.title })),
        meeting,
        counts: { sons: children.filter(c => kin.male(c)).length, daughters: children.filter(c => !kin.male(c)).length, descendants },
        mother: m ? withFamily(m) : null,
        milkMothers: milkMothers.map(relativeNode),
        spouses: spouses.map(withFamily),
      },
      grandfather: gf ? relativeNode(gf) : null,
      fatherId: f,
      fatherGeneration: order(fatherGeneration).map(relativeNode),
      siblings: order(siblings).map(relativeNode),
      children: order(children).map(c => {
        const cm = mother(c);
        return { ...relativeNode(c), motherName: multiMothers && cm ? rows.get(cm)!.given : null, kids: kin.children(c).length };
      }),
    }, links, scope.visibleAliases, await this.ownFamily(scope.linkedRecords.get(id)?.id));
  }

  /** The family a linked record belongs to in its own tree (null when the record is not linked). */
  private async ownFamily(linkedId: string | undefined): Promise<{ family: string | null } | undefined> {
    if (!linkedId) return undefined;
    const r = await this.pool.query<{ family: string | null }>(
      `select coalesce((select g.name from membership m join kin_group g on g.id = m.group_id
                         where m.person_id = p.id and m.basis = 'lineage' and g.kind = 'family' limit 1), pn.family) as family
         from person p join person_name pn on pn.person_id = p.id where p.id = $1`, [linkedId]);
    return { family: r.rows[0]?.family ?? null };
  }

  /** «أقاربه» (D-173): group by the viewed person and authorize against the signed-in viewer. */
  async relativesOf(accountId: string, target: string) {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const local = kin.has(id) && kin.connected(me, id) && await isInScope(this.pool, kin, me, id, { allowUnattachedFamilyNodes: true });
    const { focusedPerson, circleContacts, visibleAliases, linkedRecords } = await limitedRelatives(this.pool, me, accountId, { id, local });
    if (!local && !focusedPerson) throw new NotFoundException({ error: 'not_found' });
    const entries = local ? relativeCircle(kin, id) : new Map<string, CircleEntry>();
    if (!local) {
      const reachable = new Set(kinNodes(kin, me));
      for (const contact of circleContacts) {
        if (!contact.restricted && reachable.has(contact.id)) entries.set(contact.id, contact);
      }
    }
    const ids = [...entries.keys()].filter(person => !visibleAliases.has(person));
    if (local) ids.push(id);
    const allowed = await this.withoutBlocked(accountId, ids);
    if (local && !allowed.includes(id)) throw new NotFoundException({ error: 'not_found' });
    const contacts = allowed.filter(person => person !== id);
    const rows = await this.rows(contacts, await hiddenFrom(this.pool, kin, me, contacts));
    const byGroup = new Map<RelativeGroup, (TreeNode & { half: CircleEntry['half']; restricted?: true })[]>(
      relativeGroups.map(group => [group, []]),
    );
    const ordered = [...rows.values()].sort((a, b) => (a.birth_year ?? 9999) - (b.birth_year ?? 9999) || a.created_at.getTime() - b.created_at.getTime());
    for (const row of ordered) {
      const { group, title, half } = entries.get(row.id)!;
      byGroup.get(group)!.push(withLinked({
        id: row.id, name: row.given, gender: row.gender, alive: row.life_status === 'alive' ? true : row.life_status === 'deceased' ? false : null,
        registered: row.registered, saved: row.saved, title, half, ...(row.veiled ? { veiled: true } : {}),
      }, linkedRecords));
    }
    for (const { group, title, half, restricted } of circleContacts) {
      if (!restricted) continue;
      byGroup.get(group)!.push({ ...restrictedNode(restricted, title), half });
    }
    return Object.fromEntries([...byGroup].map(([group, list]) => [group, { count: list.length, hidden: 0, list }]));
  }

  /** Search by name, or «فلان بن فلان» to narrow by the father; closest relatives first; only the viewer's verified relatives. */
  /**
   * D-126 «الجدد»: relatives who joined Qurba or were added to the tree in the last two weeks, newest first. Verified
   * relatives only, D-101 applied, lineage only (name, relation, nasab to the grandfather).
   */
  async recent(accountId: string): Promise<{ id: string; name: string; gender: 'm' | 'f'; title: string | null; nasab: string; joined: boolean; at: string }[]> {
    const { me, kin } = await this.viewer(accountId);
    const scopedIds = [...(await inScopeIds(this.pool, kin, me, kinNodes(kin, me), { allowUnattachedFamilyNodes: true }))].filter(x => x !== me);
    if (!scopedIds.length) return [];
    const r = await this.pool.query<{ id: string; at: Date; joined: boolean }>(
      `select p.id, greatest(p.created_at, coalesce(a.created_at, p.created_at)) as at,
              (a.created_at is not null and a.created_at > now() - interval '14 days') as joined
         from person p left join account a on a.id = p.account_id
        where p.id = any($1::uuid[])
          and (p.created_at > now() - interval '14 days' or a.created_at > now() - interval '14 days')
        order by at desc limit 200`, [scopedIds]);
    let ids = r.rows.map(x => x.id).filter(x => kin.has(x) && kin.connected(me, x));
    const hidden = await hiddenFrom(this.pool, kin, me, ids);
    ids = ids.filter(x => !hidden.has(x)).slice(0, 50);
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const chain = (x: string) => { const out = [x]; for (let c = father(x); c && out.length < 3; c = father(c)) out.push(c); return out; };
    const rows = await this.rows(ids.flatMap(chain));
    const meta = new Map(r.rows.map(x => [x.id, x]));
    return ids.map(x => {
      const r0 = rows.get(x)!, ch = chain(x);
      const nasab = ch.map((c, i) => (i ? `${rows.get(ch[i - 1]!)!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + rows.get(c)!.given).join(' ');
      return { id: x, name: r0.given, gender: r0.gender, title: kin.title(me, x), nasab, joined: meta.get(x)!.joined, at: meta.get(x)!.at.toISOString() };
    });
  }

  async search(accountId: string, qIn: unknown, gender?: string): Promise<SearchHit[]> {
    const { me, kin } = await this.viewer(accountId);
    const q = typeof qIn === 'string' ? qIn.slice(0, 80) : '';
    // Owner, 2026-12-17: «محمد عبدالله» finds «محمد بن عبدالله»; typing «بن» is optional (D-068 accepted only «فهد بن سعد»).
    const parts = splitLineageName(q);
    if (!parts.length) return [];
    const like = (s: string) => `${s.replace(/[\\%_]/g, c => `\\${c}`)}%`;
    const scopedIds = [...(await inScopeIds(this.pool, kin, me, kinNodes(kin, me), { allowUnattachedFamilyNodes: true }))];
    if (!scopedIds.length) return [];
    const r = await this.pool.query<{ id: string }>(
      `select p.id from person p join person_name pn on pn.person_id = p.id
        where p.id = any($1::uuid[]) and pn.search_key like $2
          and ($3::text is null or p.gender = $3) limit 500`,
      [scopedIds, like(parts[0]!), gender === 'f' ? gender : null],
    );
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    let ids = r.rows.map(x => x.id).filter(x => kin.has(x));
    const hidden = await hiddenFrom(this.pool, kin, me, ids);
    ids = ids.filter(x => !hidden.has(x)); // D-101
    if (parts.length > 1) {
      // The typed names are compared with the person and his fathers in order, then the family name (lineageMatches).
      const line = (x: string) => { const out = [x]; for (let c = father(x); c && out.length < Math.min(8, parts.length); c = father(c)) out.push(c); return out; };
      const fr = await this.rows(ids.flatMap(line));
      ids = ids.filter(x => { const ln = line(x); return lineageMatches(q, ln.map(c => fr.get(c)?.given ?? ''), fr.get(ln.at(-1)!)?.family ?? fr.get(x)?.family); });
    }
    const chain = (x: string) => { const out = [x]; for (let c = father(x); c && out.length < 4; c = father(c)) out.push(c); return out; };
    const rows = await this.rows(ids.flatMap(chain));
    const hits = ids.map(x => ({ x, d: kin.degree(me, x) }));
    hits.sort((a, b) => (a.d ?? 99) - (b.d ?? 99));
    return hits.slice(0, 60).map(({ x, d }) => {
      const r0 = rows.get(x)!, ch = chain(x);
      const nasab = ch.map((c, i) => (i ? `${rows.get(ch[i - 1]!)!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + rows.get(c)!.given).join(' ');
      return {
        id: x, name: r0.given, gender: r0.gender, alive: r0.life_status === 'alive' ? true : r0.life_status === 'deceased' ? false : null,
        registered: r0.registered, saved: r0.saved, title: x === me ? 'أنت' : kin.title(me, x), nasab, family: rows.get(ch.at(-1)!)!.family ?? r0.family, degree: d,
      };
    });
  }

  /**
   * The drawn tree and the list by generation for larger screens (FR-012, Spike B window): from the person's ancestor up to
   * four fathers above, his descendants through sons (daughters are shown, their children belong to their husbands'
   * branches), at most WINDOW_MAX nodes; deeper branches are cut and counted («+N»). Verified relatives only, lineage only.
   */
  async branch(accountId: string, target: string, upIn: unknown): Promise<{ focus: string; me: string; top: string; nodes: (TreeNode & { parent: string | null; depth: number })[]; collapsed: Record<string, number>; canUp: boolean }> {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(id) || !kin.has(id) || !kin.connected(me, id)) throw new NotFoundException({ error: 'not_found' });
    const up = Math.min(12, Math.max(0, upIn === undefined || upIn === null || upIn === '' ? 4 : Number(upIn) || 0)); // owner's note 6: climb further
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    let top = id;
    for (let i = 0; i < up; i++) { const f = father(top); if (!f) break; top = f; }
    const sons = (x: string) => (kin.male(x) ? kin.children(x).filter(c => father(c) === x) : []);
    const order: { id: string; parent: string | null; depth: number }[] = [];
    const collapsed: Record<string, number> = {};
    const queue: { id: string; parent: string | null; depth: number }[] = [{ id: top, parent: null, depth: 0 }];
    while (queue.length) {
      const n = queue.shift()!;
      order.push(n);
      const cs = sons(n.id);
      if (order.length + queue.length + cs.length > WINDOW_MAX) {
        if (cs.length) { let d = 0; const st = [...cs]; while (st.length) { const k = st.pop()!; d++; st.push(...sons(k)); } collapsed[n.id] = d; }
        continue;
      }
      for (const c of cs) queue.push({ id: c, parent: n.id, depth: n.depth + 1 });
    }
    const ids = order.map(o => o.id);
    const rows = await this.rows(ids, await hiddenFrom(this.pool, kin, me, ids));
    const node = (x: string): TreeNode => {
      const r = rows.get(x)!;
      return { id: x, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, registered: r.registered, saved: r.saved, title: x === me ? 'أنت' : kin.title(me, x), ...(r.veiled ? { veiled: true } : {}) };
    };
    const byBirth = (a: { id: string }, b: { id: string }) => {
      const x = rows.get(a.id)!, y = rows.get(b.id)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    };
    return { focus: id, me, top, nodes: [...order].sort((a, b) => a.depth - b.depth || byBirth(a, b)).map(o => ({ ...node(o.id), parent: o.parent, depth: o.depth })), collapsed, canUp: !!father(top) };
  }

  /**
   * D-118 §3: the data for printing a tree to PDF. The root and his descendants through the sons (a daughter is shown,
   * her children belong to their father's family), up to `gens` generations and PRINT_MAX people. Only the viewer's
   * verified relatives, with D-101 applied here on the server (never hidden by CSS), and names only: no phone, city,
   * photo or birth date leaves this function.
   */
  async printData(accountId: string, target: string, gensIn: unknown, womenIn: unknown) {
    const { me, kin } = await this.viewer(accountId);
    const root = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(root) || !kin.has(root) || !kin.connected(me, root)) throw new NotFoundException({ error: 'not_found' });
    const gens = Math.min(15, Math.max(1, Number(gensIn) || 6));
    const women = womenIn !== 'false' && womenIn !== false;
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const kidsOf = (x: string) => (kin.male(x) ? kin.children(x).filter(c => father(c) === x && (women || kin.male(c))) : []);
    const order: { id: string; parent: string | null; depth: number }[] = [];
    const queue = [{ id: root, parent: null as string | null, depth: 0 }];
    let cut = 0;
    while (queue.length) {
      const n = queue.shift()!;
      order.push(n);
      if (n.depth + 1 >= gens) { if (kidsOf(n.id).length) cut++; continue; }
      for (const c of kidsOf(n.id)) { if (order.length + queue.length >= PRINT_MAX) { cut++; break; } queue.push({ id: c, parent: n.id, depth: n.depth + 1 }); }
    }
    const ids = order.map(o => o.id);
    const rows = await this.rows(ids, await hiddenFrom(this.pool, kin, me, ids));
    const byBirth = (a: { id: string }, b: { id: string }) => {
      const x = rows.get(a.id)!, y = rows.get(b.id)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    };
    const nasab: string[] = []; for (let f = father(root), k = 0; f && k < 6; f = father(f), k++) nasab.push(rows.get(f)?.given ?? (await this.rows([f])).get(f)!.given);
    return {
      root, rootName: rows.get(root)!.given, nasab, family: rows.get(root)!.family,
      generations: Math.max(...order.map(o => o.depth)) + 1, cut, hiddenWomen: 0, max: PRINT_MAX,
      nodes: [...order].sort((a, b) => a.depth - b.depth || byBirth(a, b)).map(o => {
        const r = rows.get(o.id)!;
        return { id: o.id, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, parent: o.parent, depth: o.depth };
      }),
    };
  }
}
