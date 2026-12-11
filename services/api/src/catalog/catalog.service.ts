import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { personOfAccount } from '../persons/persons';

// The tribe catalog in the app (D-107) over the research graph of migration 018 (ADR-0022, D-105). Members see only
// approved claims; until a reviewer role is chosen, any verified member may approve, dispute or reject a claim, and
// every decision is kept (lineage_review_event, by trigger). The app never settles a dispute: claims that differ are
// shown side by side. «في قُربى» says only whether a family is linked to a Qurba family, never counts or names.

const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const STRUCT = ['subgroup_of', 'family_branch_of'];
const KIND_ORDER = ['tribe', 'branch', 'fakhdh', 'family', 'alliance', 'nisba_label', 'unknown'];

export interface SourceRef { title: string; author: string; volume: string | null; page: string | null; heading: string }
export interface CatalogChild { id: string; name: string; kind: string; inQurba: boolean; groupId: string | null; otherParents: number; sources: number }
export interface Claim { id: string; text: string; status: string; source: SourceRef | null; excerpt: string | null; reviewer: string | null; reason: string | null }

@Injectable()
export class CatalogService {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** A verified member: the catalog is reference knowledge for every member, not tied to one family. */
  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    return p;
  }

  /** Qurba groups the viewer may open (viewer has active lineage membership in them or under them). */
  private async openable(personId: string, groupIds: string[]): Promise<Set<string>> {
    if (!groupIds.length) return new Set();
    const r = await this.pool.query<{ id: string }>(
      `select distinct g.id from kin_group g where g.id = any($1::uuid[]) and exists (
         select 1 from membership m join person p on p.id = m.person_id join kin_group mg on mg.id = m.group_id
          where (mg.id = g.id or mg.parent_group_id = g.id)
            and m.basis = 'lineage' and m.status = 'active' and mg.archived_at is null and mg.merged_into is null
            and (p.id = $2 or ${SAME_LINEAGE_FAMILY_SQL('p.id', '$2::uuid')}) and p.removed_at is null)`, [groupIds, personId]);
    return new Set(r.rows.map(x => x.id));
  }

  private async reviewerNames(reviewers: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(reviewers.filter((x): x is string => !!x && x.startsWith('account:')).map(x => x.slice(8)))].filter(isId);
    if (!ids.length) return new Map();
    const r = await this.pool.query<{ account_id: string; given: string }>(
      'select p.account_id, pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = any($1::uuid[])', [ids]);
    return new Map(r.rows.map(x => [`account:${x.account_id}`, x.given]));
  }

  /** «القبائل»: the tribes of the catalog, and the tribes named in Qurba that have no catalog entry yet. */
  async tribes(accountId: string) {
    const me = await this.me(accountId);
    const cat = (await this.pool.query<{ id: string; name: string; families: number; linked: number }>(
      `with recursive sub(root, id) as (
         select e.id, e.id from lineage_entity e where e.kind = 'tribe'
         union select s.root, a.subject_entity_id from sub s join lineage_assertion a on a.object_entity_id = s.id and a.status in ('approved','disputed') and a.predicate = any($1::text[]))
       select e.id, e.name_ar as name,
              (select count(distinct s.id) from sub s join lineage_entity f on f.id = s.id and f.kind = 'family' where s.root = e.id)::int as families,
              (select count(distinct s.id) from sub s join lineage_catalog_link l on l.entity_id = s.id where s.root = e.id and s.id <> e.id)::int as linked
         from lineage_entity e where e.kind = 'tribe' and e.scope_country <> 'other' and e.verification_status <> 'rejected'`, [[...STRUCT, 'historically_associated_with']])).rows;
    const links = (await this.pool.query<{ entity_id: string; group_id: string }>('select entity_id, group_id from lineage_catalog_link')).rows;
    const qurba = (await this.pool.query<{ id: string; name: string }>(`select id, name from kin_group where kind = 'tribe'`)).rows;
    const open = await this.openable(me.personId, qurba.map(q => q.id));
    const linkedGroups = new Set(links.map(l => l.group_id));
    const out = cat.map(t => {
      const g = links.find(l => l.entity_id === t.id)?.group_id ?? null;
      return { id: t.id, name: t.name, families: t.families, inQurba: t.linked, groupId: g && open.has(g) ? g : null, mine: !!g && open.has(g) };
    });
    for (const q of qurba) {
      if (linkedGroups.has(q.id) || cat.some(t => normalizeName(t.name) === normalizeName(q.name))) continue;
      out.push({ id: null as unknown as string, name: q.name, families: 0, inQurba: 0, groupId: open.has(q.id) ? q.id : null, mine: open.has(q.id) });
    }
    return out.sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name, 'ar'));
  }

  private async claims(where: string, args: unknown[]): Promise<Claim[]> {
    const r = await this.pool.query<{ id: string; summary_ar: string; status: string; reviewer: string | null; decision_reason: string | null; title_ar: string | null; author_ar: string | null; volume: string | null; printed_page: string | null; digital_page: string | null; entry_heading: string | null; short_excerpt: string | null }>(
      `select a.id, a.summary_ar, a.status, a.reviewer, a.decision_reason, s.title_ar, s.author_ar, u.volume, u.printed_page, u.digital_page, u.entry_heading, ev.short_excerpt
         from lineage_assertion a
         left join lateral (select e.* from lineage_evidence e where e.assertion_id = a.id and e.stance = 'supports' order by e.locator limit 1) ev on true
         left join reference_source_unit u on u.id = ev.source_unit_id
         left join reference_source s on s.source_id = u.source_id
        where ${where} order by a.summary_ar limit 200`, args);
    const names = await this.reviewerNames(r.rows.map(x => x.reviewer));
    return r.rows.map(x => ({
      id: x.id, text: x.summary_ar, status: x.status,
      source: x.title_ar ? { title: x.title_ar, author: x.author_ar ?? '', volume: x.volume && x.volume !== '-' ? x.volume : null, page: x.printed_page || x.digital_page || null, heading: x.entry_heading ?? '' } : null,
      excerpt: x.short_excerpt, reviewer: x.reviewer ? names.get(x.reviewer) ?? (x.reviewer === 'owner:D-111' ? 'المالك (قرار D-111)' : x.reviewer.startsWith('account:') ? 'عضو' : 'مراجع') : null, reason: x.decision_reason,
    }));
  }

  /** All descendant families, not just immediate children; historical associations remain labelled. */
  private async directory(id: string) {
    return (await this.pool.query<{id: string; name: string; qualifier: string; aliases: string[]; association: string; disputed: boolean; locality: string | null}>(`
      with recursive sub(id, association, disputed) as (
        select $1::uuid, 'lineage'::text, false union
        select a.subject_entity_id, case when a.predicate = 'historically_associated_with' then 'historical' else s.association end, s.disputed or a.status='disputed'
          from sub s join lineage_assertion a on a.object_entity_id = s.id
         where a.status in ('approved','disputed') and a.predicate = any($2::text[]))
      select e.id, e.name_ar as name, e.qualifier,
        coalesce((select array_agg(distinct al.name_ar order by al.name_ar) from lineage_name al where al.entity_id=e.id), '{}') as aliases,
        case when bool_or(s.association='lineage') then 'lineage' else 'historical' end as association, bool_or(s.disputed) as disputed,
        (select string_agg(distinct a.object_text, '، ') from lineage_assertion a where a.subject_entity_id=e.id and a.predicate='located_in' and a.status='approved') as locality
      from sub s join lineage_entity e on e.id=s.id where e.kind='family' and e.visibility<>'withdrawn' and e.verification_status<>'rejected'
      group by e.id order by e.name_ar, e.qualifier`, [id, [...STRUCT, 'historically_associated_with']])).rows;
  }

  /** Generated profiles remain revisable: a rejected/disputed citation immediately hides its paragraph. */
  private async profile(id: string) {
    const rows = (await this.pool.query<{body: string; title: string; author: string; volume: string | null; page: string | null; heading: string; ordinal: number}>(`
      with latest as (select id from lineage_profile_revision where entity_id=$1 order by version desc limit 1)
      select p.body_ar as body, p.ordinal, s.title_ar as title, s.author_ar as author, u.volume,
        coalesce(nullif(u.printed_page,''),u.digital_page) as page, u.entry_heading as heading
      from latest l join lineage_profile_paragraph p on p.revision_id=l.id
      join lineage_profile_citation c on c.revision_id=p.revision_id and c.ordinal=p.ordinal
      join lineage_evidence ev on ev.id=c.evidence_id join lineage_assertion a on a.id=ev.assertion_id
      join reference_source_unit u on u.id=ev.source_unit_id join reference_source s on s.source_id=u.source_id
      where a.status='approved' and ev.stance='supports' and u.state='processed'
        and not exists (select 1 from lineage_profile_citation c2 join lineage_evidence ev2 on ev2.id=c2.evidence_id
          join lineage_assertion a2 on a2.id=ev2.assertion_id where c2.revision_id=p.revision_id and c2.ordinal=p.ordinal
          and (a2.status<>'approved' or ev2.stance<>'supports'))
      order by p.ordinal, s.title_ar`, [id])).rows;
    return [...new Set(rows.map(r => r.ordinal))].map(ordinal => ({body: rows.find(r => r.ordinal===ordinal)!.body,
      sources: rows.filter(r => r.ordinal===ordinal).map(r => ({title:r.title, author:r.author, volume:r.volume, page:r.page, heading:r.heading}))}));
  }

  /** One tribe, branch, fakhdh or family of the catalog, with its approved place in the lineage and what waits for review. */
  async entity(accountId: string, id: string) {
    const me = await this.me(accountId);
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const e = (await this.pool.query<{ id: string; name_ar: string; kind: string; scope_country: string }>(
      `select id, name_ar, kind, scope_country from lineage_entity where id = $1 and verification_status <> 'rejected' and visibility <> 'withdrawn'`, [id])).rows[0];
    if (!e) throw new NotFoundException({ error: 'not_found' });
    // Its approved parents: more than one is shown as differing narrations, never settled.
    const parents = (await this.pool.query<{ assertion: string; id: string; name: string; kind: string }>(
      `select a.id as assertion, o.id, o.name_ar as name, o.kind from lineage_assertion a join lineage_entity o on o.id = a.object_entity_id
        where a.subject_entity_id = $1 and a.status = 'approved' and a.predicate = any($2::text[]) order by o.name_ar`, [id, STRUCT])).rows;
    const parentClaims = await this.claims(`a.id = any($1::uuid[])`, [parents.map(p => p.assertion)]);
    const kids = (await this.pool.query<{ id: string; name: string; kind: string; sources: number; other: number }>(
      `select c.id, c.name_ar as name, c.kind, count(distinct a.id)::int as sources,
              (select count(distinct a2.object_entity_id) from lineage_assertion a2 where a2.subject_entity_id = c.id and a2.status = 'approved'
                  and a2.predicate = any($2::text[]) and a2.object_entity_id <> $1)::int as other
         from lineage_assertion a join lineage_entity c on c.id = a.subject_entity_id
        where a.object_entity_id = $1 and a.status = 'approved' and a.predicate = any($2::text[]) and c.verification_status <> 'rejected'
        group by c.id, c.name_ar, c.kind`, [id, STRUCT])).rows;
    const links = (await this.pool.query<{ entity_id: string; group_id: string }>('select entity_id, group_id from lineage_catalog_link where entity_id = any($1::uuid[])', [[id, ...kids.map(k => k.id)]])).rows;
    const open = await this.openable(me.personId, links.map(l => l.group_id));
    const groupOf = (x: string) => links.find(l => l.entity_id === x)?.group_id ?? null;
    const children: CatalogChild[] = kids.map(k => ({ id: k.id, name: k.name, kind: k.kind, inQurba: !!groupOf(k.id), groupId: groupOf(k.id) && open.has(groupOf(k.id)!) ? groupOf(k.id) : null, otherParents: k.other, sources: k.sources }))
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || Number(b.inQurba) - Number(a.inQurba) || a.name.localeCompare(b.name, 'ar'));
    const approved = await this.claims(`a.subject_entity_id = $1 and a.status = 'approved' and not (a.predicate = any($2::text[]))`, [id, STRUCT]);
    const disputed = await this.claims(`(a.subject_entity_id = $1 or a.object_entity_id = $1) and a.status = 'disputed'`, [id]);
    const pending = await this.claims(`(a.subject_entity_id = $1 or a.object_entity_id = $1) and a.status in ('extracted', 'needs_review')`, [id]);
    // The Qurba family (or tribe) of the same kind this viewer belongs to, so he can link it (open like Wikipedia, D-107).
    const own = (await this.pool.query<{ id: string; name: string; kind: string }>(
      `select distinct g.id, g.name, g.kind from membership m join kin_group f on f.id = m.group_id and f.kind = 'family'
         join kin_group g on g.id = f.id or g.id = f.parent_group_id
        where m.person_id = $1 and m.basis = 'lineage'`, [me.personId])).rows;
    const linkable = own.filter(g => (e.kind === 'tribe' ? g.kind === 'tribe' : e.kind === 'family' && g.kind === 'family') && !links.some(l => l.group_id === g.id))
      .map(g => ({ id: g.id, name: g.name, suggested: normalizeName(g.name).includes(normalizeName(e.name_ar.replace(/^(آل|ال)\s+/, ''))) }));
    const g = groupOf(id);
    // #34: the tribe this entry belongs to (up the first approved parent of each level), for the friend's invitation.
    let tribe: string | null = e.kind === 'tribe' ? e.name_ar : null;
    for (let cur = id, n = 0; !tribe && n < 12; n++) {
      const up = (await this.pool.query<{ id: string; name_ar: string; kind: string }>(
        `select o.id, o.name_ar, o.kind from lineage_assertion a join lineage_entity o on o.id = a.object_entity_id
          where a.subject_entity_id = $1 and a.status = 'approved' and a.predicate = any($2::text[]) order by o.name_ar limit 1`, [cur, STRUCT])).rows[0];
      if (!up) break;
      if (up.kind === 'tribe') tribe = up.name_ar; else cur = up.id;
    }
    const profile = await this.profile(id);
    if (!profile.length && e.kind === 'tribe') {
      const mentioned = await this.claims(`a.object_entity_id=$1 and a.status='approved' and a.predicate=any($2::text[])`, [id, STRUCT]);
      const distinct = [...new Map(mentioned.map(c=>[c.text,c])).values()].slice(0,6);
      if (distinct.length) profile.push({body: `تذكر المراجع ضمن فروع ${e.name_ar}: ${distinct.map(c=>c.text).join('؛ ')}. وترد تفاصيل العوائل ومواطنها في الصفحات التالية.`, sources: distinct.flatMap(c=>c.source ? [c.source] : [])});
    }
    return {
      id: e.id, name: e.name_ar, kind: e.kind, tribe,
      qurba: g ? { groupId: open.has(g) ? g : null } : null,
      parents: parents.map(p => ({ id: p.id, name: p.name, kind: p.kind, claim: parentClaims.find(c => c.id === p.assertion) ?? null })),
      children, facts: approved, disputed, pending, linkable,
      profile, unsettledProfile: profile.length ? [] : await this.claims(`a.subject_entity_id=$1 and a.status='disputed'`, [id]), families: await this.directory(id),
    };
  }

  /** Open review (D-107): approve, dispute or reject one claim, with a reason; the trigger keeps who and what it replaced. */
  async review(accountId: string, assertionId: string, b: { decision?: unknown; reason?: unknown }) {
    await this.me(accountId);
    if (!isId(assertionId)) throw new NotFoundException({ error: 'not_found' });
    const decision = b.decision === 'approve' ? 'approved' : b.decision === 'dispute' ? 'disputed' : b.decision === 'reject' ? 'rejected' : null;
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 500) : '';
    if (!decision) throw new BadRequestException({ error: 'decision_invalid' });
    if (reason.length < 3) throw new BadRequestException({ error: 'reason_required' });
    try {
      return await tx(this.pool, async c => {
        const a = (await c.query<{ status: string }>('select status from lineage_assertion where id = $1 for update', [assertionId])).rows[0];
        if (!a || a.status === 'withdrawn') throw new NotFoundException({ error: 'not_found' });
        await c.query('update lineage_assertion set status = $2, reviewer = $3, decision_reason = $4, reviewed_at = now() where id = $1', [assertionId, decision, `account:${accountId}`, reason]);
        await c.query('set constraints all immediate'); // the graph rules (evidence, no cycle) are checked now, not at commit
        return { status: decision };
      });
    } catch (e) {
      const m = (e as Error).message ?? '';
      if (m.includes('approved assertion requires')) throw new ConflictException({ error: 'needs_evidence' });
      if (m.includes('cycle')) throw new ConflictException({ error: 'lineage_cycle' });
      throw e;
    }
  }

  /** Link a catalog family (or tribe) to the viewer's own Qurba family (or its tribe): «في قُربى». */
  async link(accountId: string, entityId: string, groupId: unknown) {
    const me = await this.me(accountId);
    if (!isId(entityId) || !isId(groupId)) throw new NotFoundException({ error: 'not_found' });
    const v = await this.entity(accountId, entityId);
    if (!v.linkable.some(g => g.id === groupId)) throw new ForbiddenException({ error: 'not_your_family' });
    await this.pool.query('insert into lineage_catalog_link (entity_id, group_id, reviewer, reason, approved_at) values ($1, $2, $3, $4, now()) on conflict do nothing',
      [entityId, groupId, `account:${accountId}`, 'ربطها عضو من العائلة']);
    await this.pool.query('insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)', [accountId, 'catalog.link', `group:${groupId}`, JSON.stringify({ entity: entityId, person: me.personId })]);
    return this.entity(accountId, entityId);
  }

  /** The catalog entry linked to a Qurba group, for the family and tribe pages. */
  async ofGroup(groupId: string): Promise<string | null> {
    return (await this.pool.query<{ entity_id: string }>('select entity_id from lineage_catalog_link where group_id = $1 limit 1', [groupId])).rows[0]?.entity_id ?? null;
  }
}
