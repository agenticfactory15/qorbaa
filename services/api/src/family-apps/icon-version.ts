import { createHash } from 'node:crypto';

/**
 * Owner report 2026-12-16: a new logo did not reach the installed app, WhatsApp or notifications, because the icon address
 * never changed and every cache kept the old picture. Each icon address carries `?v=` from the stored icon and colours,
 * so a new logo is a new address. The SQL form and the TypeScript form give the same value for the same stored branding.
 */
const PARTS = ['iconPng', 'iconPng192', 'themeColor', 'backgroundColor'] as const;

export function iconVersion(branding: Record<string, unknown> | null | undefined): string {
  const b = branding ?? {};
  const joined = PARTS.map(k => (typeof b[k] === 'string' ? (b[k] as string) : '')).join('|');
  return createHash('md5').update(joined, 'utf8').digest('hex').slice(0, 10);
}

/** `alias` is the family_app table alias in the query. */
export function iconVersionSql(alias: string): string {
  return `left(md5(${PARTS.map(k => `coalesce(${alias}.branding->>'${k}', '')`).join(` || '|' || `)}), 10)`;
}

export function iconPath(appId: string, spec: '192.png' | '512.png' | 'maskable-512.png', version: string): string {
  return `/api/family-apps/${appId}/icon/${spec}?v=${version}`;
}
