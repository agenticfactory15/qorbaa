import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { familyKey, normalizeName, suggestFamilySlug, validFamilySlug } from '@qurba/arabic';
import type { Pool, PoolClient } from 'pg';
import { appOrigin } from '../identity/mail';

export function familyInviteUrl(slug: string) {
  return `${appOrigin()}/f/${slug}`;
}

export function readFamilySlug(value: unknown): string {
  const slug = typeof value === 'string' ? value.trim() : '';
  if (!validFamilySlug(slug)) throw new BadRequestException({ error: 'family_slug_invalid' });
  return slug;
}

export async function familySlugAvailable(c: Pool | PoolClient, slug: string, group?: string): Promise<boolean> {
  const { rows } = await c.query<{ group_id: string; revoked_at: Date | null }>('select group_id, revoked_at from family_invite_name where slug = lower($1)', [slug]);
  // D-291: a revoked name stays reserved, for this family too.
  return !rows[0] || (rows[0].group_id === group && !rows[0].revoked_at);
}

/** Serializes edits per family. The registry reserves each public address across all families. */
export async function reserveFamilySlug(c: PoolClient, group: string, actor: string, slug: string, admin = false): Promise<string> {
  const { rows: [family] } = await c.query<{ invite_slug: string | null; invite_created_by: string | null }>(
    "select invite_slug, invite_created_by from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null for update", [group]);
  if (!family) throw new NotFoundException({ error: 'family_share_unavailable' });
  if (family.invite_slug === slug) return slug;
  if (family.invite_slug && family.invite_created_by !== actor && !admin) throw new ForbiddenException({ error: 'family_link_edit_forbidden' });
  await c.query('insert into family_invite_name(slug, group_id) values (lower($1), $2) on conflict (slug) do nothing', [slug, group]);
  if (!(await familySlugAvailable(c, slug, group))) throw new ConflictException({ error: 'family_slug_taken' });
  await c.query('update kin_group set invite_slug = $2, invite_created_by = coalesce(invite_created_by, $3) where id = $1', [group, slug, actor]);
  const action = family.invite_slug ? 'family.invite_slug_rename' : 'family.invite_slug_create';
  await c.query('insert into audit_log(actor_account_id, action, object_ref) values ($1, $2, $3)', [actor, action, `family:${group}`]);
  return slug;
}

export function defaultFamilySlug(name: string, group: string): string {
  return `${suggestFamilySlug(name).slice(0, 23).replace(/-+$/, '')}-${group.slice(0, 8)}`;
}

export async function findOrCreateTribe(c: PoolClient, name: string): Promise<string> {
  const key = normalizeName(name);
  await c.query("select pg_advisory_xact_lock(hashtextextended('tribe:' || $1, 0))", [key]);
  const tribes = (await c.query<{ id: string; name: string }>(
    "select id, name from kin_group where kind = 'tribe' and merged_into is null order by id",
  )).rows;
  return tribes.find(t => normalizeName(t.name) === key)?.id
    ?? (await c.query<{ id: string }>("insert into kin_group (kind, name) values ('tribe', $1) returning id", [name])).rows[0]!.id;
}

export async function lockFamilyIdentity(c: PoolClient, family: string, tribeId: string | null, requireNew: boolean, except: string | null = null) {
  await c.query("select pg_advisory_xact_lock(hashtextextended('family:' || $1, 0))", [JSON.stringify([familyKey(family), tribeId])]);
  if (requireNew && (await c.query(`
    select 1 from kin_group where kind = 'family' and merged_into is null and archived_at is null
      and family_key(name) = family_key($1) and parent_group_id is not distinct from $2::uuid
      and id is distinct from $3::uuid
  `, [family, tribeId, except])).rowCount) throw new ConflictException({ error: 'family_exists' });
}

export async function createFamilyGroup(c: PoolClient, family: string, tribe: string | null, requireNew: boolean): Promise<string> {
  const tribeId = tribe ? await findOrCreateTribe(c, tribe) : null;
  await lockFamilyIdentity(c, family, tribeId, requireNew);
  return (await c.query<{ id: string }>(
    "insert into kin_group (kind, name, parent_group_id) values ('family', $1, $2) returning id", [family, tribeId],
  )).rows[0]!.id;
}
