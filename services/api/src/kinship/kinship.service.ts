import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { Kinship, type Edge, type Gender } from '@qurba/kinship';
import { PG } from '../db/db';

// Loads one family component into the kinship engine, cached by (component, graph version) so an edge change
// invalidates it at once (D-045, DATA-MODEL §3.5). Layers 1–3 only: privacy decisions use these answers but
// kinship never grants access by itself (layer 4 is the policy module).

const MAX_CACHED = 20;

@Injectable()
export class KinshipService {
  private readonly cache = new Map<string, { version: string; kin: Kinship }>();

  constructor(@Inject(PG) private readonly pool: Pool) {}

  async componentOf(personId: string): Promise<{ component: string | null; version: string | null }> {
    const r = await this.pool.query<{ component_id: string | null; version: string | null }>(
      'select p.component_id, g.version from person p left join kin_graph g on g.component_id = p.component_id where p.id = $1', [personId],
    );
    return { component: r.rows[0]?.component_id ?? null, version: r.rows[0]?.version ?? null };
  }

  /** Verified relatives: same component (connected by confirmed edges at any depth, D-046). */
  async connected(a: string, b: string): Promise<boolean> {
    if (a === b) return true;
    const r = await this.pool.query<{ ok: boolean }>(
      'select pa.component_id is not null and pa.component_id = pb.component_id as ok from person pa, person pb where pa.id = $1 and pb.id = $2', [a, b],
    );
    return !!r.rows[0]?.ok;
  }

  /** The engine for the family that contains this person. */
  async engineFor(personId: string): Promise<Kinship | null> {
    const { component, version } = await this.componentOf(personId);
    if (!component || !version) return null;
    const hit = this.cache.get(component);
    if (hit && hit.version === version) return hit.kin;
    const persons = await this.pool.query<{ id: string; gender: Gender }>('select id, gender from person where component_id = $1', [component]);
    // Edges touching the component, including unconfirmed milk (needed for "needs her confirmation") and their far ends.
    const edges = await this.pool.query<{ type: string; a: string; b: string; status: Edge['status']; ended: boolean; milk_ok: boolean; ga: Gender; gb: Gender }>(
      `select r.type, fp.person_id as a, tp.person_id as b, r.status,
              exists (select 1 from marriage_event e where e.relation_id = r.id and e.kind = 'end') as ended,
              exists (select 1 from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown') as milk_ok,
              pa.gender as ga, pb.gender as gb
         from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
         join person pa on pa.id = fp.person_id join person pb on pb.id = tp.person_id
        where (pa.component_id = $1 or pb.component_id = $1) and pa.removed_at is null and pb.removed_at is null
          and not r.limited_family_link`,
      [component],
    );
    const genders = new Map<string, Gender>(persons.rows.map(p => [p.id, p.gender]));
    const list: Edge[] = [];
    for (const e of edges.rows) {
      genders.set(e.a, e.ga); genders.set(e.b, e.gb);
      if (e.type === 'PARENT_OF') list.push({ kind: 'P', from: e.a, to: e.b, status: e.status });
      else if (e.type === 'SPOUSE_OF') list.push({ kind: 'S', from: e.a, to: e.b, status: e.status, ended: e.ended });
      // NURSED_BY is stored child → nursing mother; the engine's milk edge is mother → child, active once the nursing record is recorded or attested (D-158).
      else if (e.type === 'NURSED_BY') list.push({ kind: 'M', from: e.b, to: e.a, status: e.status === 'confirmed' && e.milk_ok ? 'confirmed' : e.status === 'disputed' ? 'disputed' : 'unconfirmed' });
    }
    // The same parent (or milk) link can exist twice between the same two persons after an identity link moves a record
    // onto a person who already had it (an import's father matched to the tree's father). Count it once: a dispute on
    // either copy wins (D-045: disputed never grants), otherwise one confirmed copy is enough. Marriages are kept as
    // they are when one has ended and the other has not: a divorce and a remarriage are two real marriages.
    const rank = { disputed: 2, confirmed: 1, unconfirmed: 0 } as const;
    const once = new Map<string, Edge>();
    const deduped: Edge[] = [];
    for (const e of list) {
      // The same marriage recorded twice (both ongoing or both ended) counts once; a divorce and a remarriage stay two.
      const k = e.kind === 'S' ? `S|${[e.from, e.to].sort().join('|')}|${e.ended ? 'end' : 'on'}` : `${e.kind}|${e.from}|${e.to}`;
      const prev = once.get(k);
      if (!prev) { once.set(k, e); deduped.push(e); continue; }
      if (rank[e.status] > rank[prev.status]) prev.status = e.status;
    }
    const kin = new Kinship(genders, deduped);
    if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(component, { version, kin });
    return kin;
  }

  /** Living relatives within a blood degree (e.g. 1–3 for the completion indicator), with whether they joined. */
  async relativesWithin(personId: string, maxDegree: number): Promise<{ id: string; degree: number; joined: boolean; alive: boolean }[]> {
    const kin = await this.engineFor(personId);
    if (!kin) return [];
    const r = await this.pool.query<{ id: string; joined: boolean; alive: boolean }>(
      `select p.id, p.account_id is not null as joined, p.life_status <> 'deceased' as alive from person p
        where p.component_id = (select component_id from person where id = $1) and p.id <> $1`, [personId],
    );
    const out: { id: string; degree: number; joined: boolean; alive: boolean }[] = [];
    for (const p of r.rows) { const d = kin.degree(personId, p.id); if (d !== null && d <= maxDegree) out.push({ ...p, degree: d }); }
    return out;
  }
}
