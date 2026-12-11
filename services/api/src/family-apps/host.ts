import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { appOrigin } from '../identity/mail';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const RESERVED_SUBDOMAINS = new Set(['www', 'api', 'app', 'admin', 'preview', 'staging', 'auth', 'mail']);

export function familyLabel(host: string): string | null {
  const base = new URL(appOrigin()).hostname;
  const suffix = host.endsWith('.localhost') && process.env.NODE_ENV !== 'production' ? '.localhost' : `.${base}`;
  if (!host.endsWith(suffix)) return null;
  const label = host.slice(0, -suffix.length);
  return LABEL.test(label) && !RESERVED_SUBDOMAINS.has(label) ? label : null;
}

/** Express consults forwarding headers only when the connected proxy is trusted. Reject ambiguous values before it does. */
export function requestOrigin(req: Request): string | null {
  const trusted = req.app.get('trust proxy fn')(req.socket.remoteAddress, 0);
  const active = trusted ? ['host', 'x-forwarded-host', 'x-forwarded-proto', 'origin'] : ['host', 'origin'];
  for (const key of active) {
    const raw = req.get(key);
    if (raw?.includes(',') || req.rawHeaders.filter((value, i) => i % 2 === 0 && value.toLowerCase() === key).length > 1) return null;
  }
  const authority = req.host;
  if (!authority || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(authority)) return null;
  if (req.protocol !== 'https' && req.protocol !== 'http') return null;
  try { return new URL(`${req.protocol}://${authority}`).origin; } catch { return null; }
}

export function generalOrigin(origin: string | null): boolean {
  if (origin === appOrigin()) return true;
  if (!origin || process.env.NODE_ENV === 'production') return false;
  return ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
}

/** Registered, currently served family origin. Label validation alone never authorizes a request. */
export async function publishedHost(db: Pool | PoolClient, origin: string | null) {
  if (!origin || process.env.FAMILY_APPS_ENABLED !== '1' || generalOrigin(origin)) return null;
  const url = new URL(origin);
  const central = new URL(appOrigin());
  const local = process.env.NODE_ENV !== 'production' && url.hostname.endsWith('.localhost');
  if (!local && (url.protocol !== central.protocol || url.port !== central.port)) return null;
  const label = familyLabel(url.hostname);
  if (!label) return null;
  return (await db.query<{ id: string; kin_group_id: string; subdomain_label: string }>(
    `select a.id, a.kin_group_id, a.subdomain_label from family_app_alias al
       join family_app a on a.id = al.app_id join kin_group g on g.id = a.kin_group_id
      where al.label = $1 and al.retired_at is null and a.subdomain_label = al.label
        and a.status = 'published' and a.entitlement_state in ('trial', 'active', 'grace')
        and g.archived_at is null and g.merged_into is null`, [label])).rows[0] ?? null;
}
