import { Kinship, type Edge, type Gender } from '@qurba/kinship';
import { seesWoman } from '../policy/presence';
import type { Db } from './persons';
import { relativeCircle, relativeGroups, type CircleEntry } from './relative-circle';

interface LinkRow { a: string; b: string; type: string; status: Edge['status']; ended: boolean; milk: boolean }
interface Member {
  id: string; given: string; gender: Gender; component: string; presence: 'verified' | 'close' | 'mahrams_women'; blocked: boolean; invitable: boolean;
  registered: boolean; saved: boolean; alive: boolean | null;
  /** D-306: the viewer's own account created this record. */
  added: boolean;
}

const edge = (r: LinkRow): Edge => r.type === 'NURSED_BY'
  ? { kind: 'M', from: r.b, to: r.a, status: r.status === 'confirmed' && r.milk ? 'confirmed' : 'unconfirmed' }
  : { kind: r.type === 'PARENT_OF' ? 'P' : 'S', from: r.a, to: r.b, status: r.status, ended: r.ended };

/** A separate, live view for one family boundary. Ordinary graph, search and account APIs stay component-scoped. */
export interface FamilyFocusContact {
  id: string; name: string; gender: Gender; relation: string; veiled: boolean;
  /** Joined or not, and living or deceased: lineage data, as on any tree card. */
  registered: boolean; saved: boolean; alive: boolean | null;
}

export async function limitedRelatives(c: Db, viewer: string, account: string, focus?: { id: string; local: boolean }) {
  const links = (await c.query<LinkRow & { home: string; remote: string; changeId: string | null; createdBy: string | null; direct: boolean; source: string | null; matched: string | null }>(
    `with projected as (
         select case when r.from_record = source_record.id then target.id else neighbor.person_id end as a,
                case when r.to_record = source_record.id then target.id else neighbor.person_id end as b,
                r.type, r.id, l.change_set_id, r.created_at, source.id as source, target.id as matched
           from person_family_link l
           join person source on source.id = l.person_id and source.removed_at is null
           join person target on target.id = l.matched_person_id and target.removed_at is null
           join kin_group family on family.id = l.family_id and family.archived_at is null and family.merged_into is null
           join person viewer on viewer.id = $1 and viewer.removed_at is null
           join person_record source_record on source_record.person_id = source.id
           join relation r on r.from_record = source_record.id or r.to_record = source_record.id
           join person_record neighbor on neighbor.id = case when r.from_record = source_record.id then r.to_record else r.from_record end
          where source.component_id <> target.component_id
            and (source.component_id = viewer.component_id or target.component_id = viewer.component_id)
            and r.status = 'confirmed' and not r.limited_family_link
            and exists (
              select from membership m where m.person_id = target.id and m.group_id = family.id and m.status = 'active' and m.basis = 'lineage'
            )
            and not exists (
              select from relation disputed
                join person_record da on da.id = disputed.from_record join person_record db on db.id = disputed.to_record
               where disputed.type = r.type and disputed.status = 'disputed' and not disputed.limited_family_link
                 and ((da.person_id = source.id and db.person_id = neighbor.person_id)
                   or (db.person_id = source.id and da.person_id = neighbor.person_id))
            )
       )
       select * from (
       select a.id as a, b.id as b, r.type, r.status, false as ended,
            exists (select from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown') as milk,
            v.component_id as home, case when a.component_id = v.component_id then b.component_id else a.component_id end as remote,
            r.change_set_id as "changeId", r.created_by as "createdBy", (a.id = v.id or b.id = v.id) as direct, r.created_at, r.id, null::uuid as source, null::uuid as matched
       from relation r join person_record ar on ar.id = r.from_record join person_record br on br.id = r.to_record
       join person a on a.id = ar.person_id and a.removed_at is null
       join person b on b.id = br.person_id and b.removed_at is null join person v on v.id = $1 and v.removed_at is null
      where r.limited_family_link and r.status = 'confirmed' and a.component_id <> b.component_id
        and (a.component_id = v.component_id or b.component_id = v.component_id)
        and not exists (select from marriage_event m where m.relation_id = r.id and m.kind = 'end')
      union all
      select a.id, b.id, p.type, 'confirmed', false,
             exists (select from nursing n where n.relation_id = p.id and n.conditions_state <> 'unknown'),
             v.component_id, case when a.component_id = v.component_id then b.component_id else a.component_id end,
             p.change_set_id, cs.author_account_id, false, p.created_at, p.id, p.source, p.matched
        from projected p join change_set cs on cs.id = p.change_set_id and cs.state = 'applied'
        join person a on a.id = p.a and a.removed_at is null
        join person b on b.id = p.b and b.removed_at is null
        join person v on v.id = $1
       where a.component_id <> b.component_id and (a.component_id = v.component_id or b.component_id = v.component_id)
         and not exists (select from marriage_event m where m.relation_id = p.id and m.kind = 'end')
       ) bridges where ($2::uuid is null or remote = (select component_id from person where id = $2))
       order by created_at desc, id`, [viewer, focus && !focus.local ? focus.id : null])).rows;
  const circleContacts = new Map<string, CircleEntry & { id: string; restricted?: FamilyFocusContact }>();
  const visibleAliases = new Map<string, string>();
  let focusedPerson: FamilyFocusContact | null = null;

  const visibleNames = new Set<string>();
  const relatives = new Map<string, { id: string; name: string; relation: string; invitable: boolean }>();
  const changes = new Map<string, { id: string; relation: string; name?: string }>();
  // The engine that authorized each linked relative (feed audience checks) and, for a local record matched to a
  // member in another family, that member as the viewer may see him or her (joined state on the local card).
  const engines = new Map<string, Kinship>();
  const linkedRecords = new Map<string, FamilyFocusContact>();
  const scopes = new Set(links.map(link => link.remote));
  for (const scope of scopes) {
    const bridge = links.filter(link => link.remote === scope);
    const members = (await c.query<Member>(
       `select p.id, pn.given, p.gender, p.component_id as component, ep.presence_audience as presence,
              (p.life_status <> 'deceased' and not exists (select from credential cr where cr.account_id = p.account_id and cr.revoked_at is null)) as invitable,
              p.account_id is not null as registered,
              exists (select from credential cr where cr.account_id = p.account_id and cr.revoked_at is null) as saved,
              case p.life_status when 'alive' then true when 'deceased' then false end as alive,
              exists (select from person_record pr where pr.person_id = p.id and pr.created_by = $2) as added,
              exists (select from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)
                   or (b.blocked_account_id = $2 and b.blocker_account_id = p.account_id)) as blocked
        from person p join person_name pn on pn.person_id = p.id join effective_person_privacy ep on ep.person_id = p.id
       where p.component_id = any($1::uuid[]) and p.removed_at is null`, [[bridge[0]!.home, scope], account])).rows;
    const localEdges = (await c.query<LinkRow>(
      `select a.id as a, b.id as b, r.type, r.status,
              exists (select from marriage_event m where m.relation_id = r.id and m.kind = 'end') as ended,
              exists (select from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown') as milk
         from relation r join person_record ar on ar.id = r.from_record join person_record br on br.id = r.to_record
         join person a on a.id = ar.person_id and a.removed_at is null join person b on b.id = br.person_id and b.removed_at is null
        where not r.limited_family_link and r.status = 'confirmed'
          and a.component_id = b.component_id and a.component_id = any($1::uuid[])`, [[bridge[0]!.home, scope]])).rows;
    const kin = new Kinship(members.map(p => [p.id, p.gender]), [...localEdges, ...bridge].map(edge));
    const focusPeople = new Map<string, FamilyFocusContact>();
    for (const p of members) {
      // D-306 (owner, 2026-12-17: «ظاهر في كل الاحوال لاني انا من اضافه»): whoever added the record or the link that
      // joins it to his tree always sees that person, however far the kinship; a woman's name still follows D-101.
      const added = p.added || bridge.some(link => link.createdBy === account && (link.a === p.id || link.b === p.id));
      if (p.component !== scope || p.blocked || !(added || kin.close(viewer, p.id))) continue;
      const relation = kin.title(viewer, p.id) || (added ? (p.gender === 'f' ? 'قريبة أضفتها' : 'قريب أضفته') : null);
      if (!relation) continue;
      const show = p.gender === 'm' || seesWoman(kin, viewer, p.id, p.presence ?? 'mahrams_women', p.alive === false);
      const direct = bridge.some(r => r.direct && (r.a === p.id || r.b === p.id));
      if (show) visibleNames.add(p.id);
      const name = show ? p.given : 'كريمة';
      relatives.set(p.id, { id: p.id, name, relation, invitable: show && direct && p.invitable });
      engines.set(p.id, kin);
      const contact = { id: p.id, name, gender: p.gender, relation, veiled: !show, registered: p.registered, saved: p.saved, alive: p.alive };
      focusPeople.set(p.id, contact);
      for (const link of bridge) if (link.source && link.matched === p.id) linkedRecords.set(link.source, contact);
    }
    if (focus && (focus.local || focusPeople.has(focus.id))) {
      if (!focus.local) focusedPerson = focusPeople.get(focus.id)!;
      const subjects = [...new Set([focus.id, ...bridge.filter(link => link.source === focus.id && link.matched).map(link => link.matched!)])];
      const membersById = new Map(members.map(person => [person.id, person]));
      for (const subject of subjects) {
        for (const [id, entry] of relativeCircle(kin, subject)) {
          if (subjects.includes(id)) continue;
          const old = circleContacts.get(id);
          if (old && relativeGroups.indexOf(old.group) <= relativeGroups.indexOf(entry.group)) continue;
          const remote = focusPeople.get(id);
          if (remote) {
            circleContacts.set(id, { id, ...entry, restricted: remote });
            continue;
          }
          const local = membersById.get(id);
          if (focus.local || !local || local.component !== bridge[0]!.home || local.blocked) continue;
          circleContacts.set(id, { id, ...entry });
        }
      }
      for (const link of bridge) {
        if (link.source && link.matched && circleContacts.get(link.matched)?.restricted) visibleAliases.set(link.source, link.matched);
      }
    }
    for (const link of bridge) {
      if (!link.changeId || link.createdBy !== account) continue;
      const other = link.a === viewer ? link.b : link.a;
      changes.set(link.changeId, { id: link.changeId, relation: (link.direct && kin.title(viewer, other)) || 'صلة بين عائلتين', ...(link.direct && relatives.has(other) ? { name: relatives.get(other)!.name } : {}) });
    }
  }
  return {
    relatives: [...relatives.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    changes: [...changes.values()],
    focusedPerson,
    circleContacts: [...circleContacts.values()],
    visibleAliases,
    visibleNames,
    engines,
    linkedRecords,
  };
}
