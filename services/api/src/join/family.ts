import { ConflictException } from '@nestjs/common';
import { familyKey, normalizeName } from '@qurba/arabic';
import type { Pool, PoolClient } from 'pg';
import { appOrigin } from '../identity/mail';
import { hashToken, newToken } from '../invites/tokens';

export const PUBLIC_LINK_DAYS = 30;

export async function findOrCreateTribe(c: PoolClient, name: string): Promise<string> {
  const key = normalizeName(name);
  await c.query("select pg_advisory_xact_lock(hashtextextended('tribe:' || $1, 0))", [key]);
  const tribes = (await c.query<{ id: string; name: string }>(
    "select id, name from kin_group where kind = 'tribe' and merged_into is null order by id",
  )).rows;
  return tribes.find(t => normalizeName(t.name) === key)?.id
    ?? (await c.query<{ id: string }>("insert into kin_group (kind, name) values ('tribe', $1) returning id", [name])).rows[0]!.id;
}

export async function createFamilyGroup(c: PoolClient, family: string, tribe: string | null, requireNew: boolean): Promise<string> {
  const tribeId = tribe ? await findOrCreateTribe(c, tribe) : null;
  await c.query("select pg_advisory_xact_lock(hashtextextended('family:' || $1, 0))", [JSON.stringify([familyKey(family), tribeId])]);
  if (requireNew && (await c.query(`
    select 1 from kin_group where kind = 'family' and merged_into is null
      and family_key(name) = family_key($1) and parent_group_id is not distinct from $2::uuid
  `, [family, tribeId])).rowCount) throw new ConflictException({ error: 'family_exists' });
  return (await c.query<{ id: string }>(
    "insert into kin_group (kind, name, parent_group_id) values ('family', $1, $2) returning id", [family, tribeId],
  )).rows[0]!.id;
}

export async function createPublicFamilyInvite(c: Pool | PoolClient, actor: string, group: string | null, component: string | null) {
  const token = newToken();
  await c.query(`insert into invite (kind, inviter_account_id, invitee_display_name, token_hash, expires_at, group_id, component_id)
    values ('public', $1, '', $2, now() + make_interval(days => $3), $4, $5)`,
    [actor, hashToken(token), PUBLIC_LINK_DAYS, group, component]);
  return { link: `${appOrigin()}/join/${token}`, expiresInDays: PUBLIC_LINK_DAYS };
}
