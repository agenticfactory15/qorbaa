import type { Pool, PoolClient } from 'pg';
import type { ContributionEvidence } from './recognition';

/** Server-only evidence adapter. A caller must already have authorized the member and family. */
export async function recordedLocalChildAdditions(
  db: Pool | PoolClient, familyId: string, memberId: string,
): Promise<ContributionEvidence[]> {
  const { rows } = await db.query<{ id: string; executed_at: Date }>(
    `select p.id, min(s.executed_at) as executed_at
       from change_set s
       join person p on p.id::text = s.payload_json->>'added' and p.removed_at is null
      where s.family_id = $1 and s.author_account_id = $2
        and s.state = 'applied' and s.executed_at is not null
        and s.kind in ('relative.add_son', 'relative.add_daughter')
        and s.payload_json->>'matched' is null
        and exists (
          select 1 from membership m where m.person_id = p.id and m.group_id = s.family_id
            and m.status = 'active' and m.basis = 'lineage'
        )
        and exists (
          select 1 from person_record pr where pr.person_id = p.id and pr.created_by = s.author_account_id and pr.source = 'user'
        )
      group by p.id`, [familyId, memberId],
  );
  return rows.map(row => ({
    familyId, memberId, kind: 'relative_added', unitId: row.id, verifiedAt: row.executed_at.getTime(), status: 'verified',
  }));
}
