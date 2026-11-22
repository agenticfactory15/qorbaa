import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { Audience } from './policy.service';
import type { Presence } from './presence';

export const PRIVACY_FIELDS = ['profile', 'media', 'messaging', 'phone', 'city'] as const;
export const PRIVACY_AUDIENCES: Audience[] = ['verified', 'close', 'mahrams_women', 'self'];

export type PrivacyField = (typeof PRIVACY_FIELDS)[number];
type FieldDefaults = Record<PrivacyField, Audience>;
export type FamilyPrivacy = { men: FieldDefaults; women: FieldDefaults & { presence: Presence } };

const defaultsFor = (audience: Audience): FieldDefaults => Object.fromEntries(
  PRIVACY_FIELDS.map(field => [field, audience]),
) as FieldDefaults;
const fallback = (): FamilyPrivacy => ({
  men: defaultsFor('verified'),
  women: { ...defaultsFor('mahrams_women'), presence: 'mahrams_women' as const },
});

export function readFamilyPrivacy(body: unknown): FamilyPrivacy {
  const data = body as { men?: Record<string, unknown>; women?: Record<string, unknown> } | null;
  if (!data?.men || !data.women) throw new BadRequestException({ error: 'family_privacy_invalid' });
  function fields(input: Record<string, unknown>, women: boolean): FieldDefaults {
    return Object.fromEntries(PRIVACY_FIELDS.map(field => {
      const value = input[field] as Audience;
      if (!PRIVACY_AUDIENCES.includes(value) || (!women && value === 'mahrams_women')) {
        throw new BadRequestException({ error: 'family_privacy_invalid' });
      }
      return [field, value];
    })) as FieldDefaults;
  }
  const presence = data.women.presence as Presence;
  if (!['verified', 'close', 'mahrams_women'].includes(presence)) {
    throw new BadRequestException({ error: 'family_privacy_invalid' });
  }
  return { men: fields(data.men, false), women: { ...fields(data.women, true), presence } };
}

export async function familyPrivacyGroup(c: Pool | PoolClient, id: string, lock = false) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw new NotFoundException({ error: 'family_not_found' });
  }
  const r = await c.query<{ id: string }>(
    `select canonical.id from kin_group alias join kin_group canonical on canonical.id = coalesce(alias.merged_into, alias.id)
      where alias.id = $1 and canonical.kind = 'family' and canonical.merged_into is null and canonical.archived_at is null ${lock ? 'for update of canonical' : ''}`, [id],
  );
  if (!r.rows[0]) throw new NotFoundException({ error: 'family_not_found' });
  return r.rows[0].id;
}

export async function getFamilyPrivacy(c: Pool | PoolClient, group: string): Promise<FamilyPrivacy> {
  const r = await c.query<FieldDefaults & { gender: 'm' | 'f'; presence: Presence | null }>(
    'select gender, profile, media, messaging, phone, city, presence from family_privacy_default where group_id = $1', [group],
  );
  const result = fallback();
  for (const { gender, presence, ...fields } of r.rows) {
    if (gender === 'm') result.men = fields;
    else result.women = { ...fields, presence: presence! };
  }
  return result;
}

export async function saveFamilyPrivacy(c: PoolClient, group: string, settings: FamilyPrivacy, actor: string) {
  const before = await getFamilyPrivacy(c, group);
  const rows = [{ gender: 'm', ...settings.men }, { gender: 'f', ...settings.women }];
  await c.query(`insert into family_privacy_default (group_id, gender, profile, media, messaging, phone, city, presence)
    select $1, gender, profile, media, messaging, phone, city, presence
      from jsonb_to_recordset($2::jsonb) as r(gender text, profile text, media text, messaging text, phone text, city text, presence text)
    on conflict (group_id, gender) do update set profile = excluded.profile, media = excluded.media,
      messaging = excluded.messaging, phone = excluded.phone, city = excluded.city, presence = excluded.presence`,
  [group, JSON.stringify(rows)]);
  await c.query("insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, 'family.privacy_defaults', $2, $3)",
    [actor, `group:${group}`, JSON.stringify({ before, after: settings })]);
}
