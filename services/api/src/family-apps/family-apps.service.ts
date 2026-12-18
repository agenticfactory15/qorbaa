import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { AccessService } from '../access/access.service';
import { PG, tx } from '../db/db';
import { appOrigin } from '../identity/mail';
import { RateLimiter } from '../identity/rate-limit';
import { deviceLabel, setSessionCookie } from '../identity/session';
import { SessionsService } from '../identity/sessions.service';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { personOfAccount } from '../persons/persons';
import { RolesService } from '../roles/roles.service';
import { defaultFamilySlug, reserveFamilySlug } from '../join/family';
import { iconPath, iconVersion } from './icon-version';
import { renderAppIconPng } from './png';
import { familyLabel, generalOrigin, publishedHost, requestOrigin, RESERVED_SUBDOMAINS } from './host';

// WP5 (ADR-1/2/3/5, D-274): independent family apps host resolution, per-host manifest/icons,
// cross-origin SSO handoff, lineage app eligibility CTE, and install/member-exposure lock signals.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function hasAccessiblePrimaryContrast(hex: string): boolean {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const lum = (h: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (1 + 0.05) / (lum(hex) + 0.05);
  return ratio >= 4.5;
}
const ALLOWED_OPTIONAL_MODULES = new Set(['feed', 'family_history', 'gatherings', 'ihsan', 'games']);
const INSTALL_SIGNALS = new Set(['install_accepted', 'appinstalled', 'standalone_launch']);
const EXPOSURE_SIGNAL = 'member_exposure';
const HANDOFF_TTL_SECONDS = 120;

const GENERAL_MANIFEST_FALLBACK = {
  id: '/',
  name: 'قُربى',
  short_name: 'قُربى',
  description: 'صِل رحمك يصلك ربك',
  lang: 'ar',
  dir: 'rtl',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#F7F2E9',
  theme_color: '#1C5953',
  categories: ['social', 'lifestyle'],
  prefer_related_applications: false,
  icons: [
    { src: '/icons/qurba-app-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    { src: '/icons/qurba-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/qurba-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/qurba-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

function loadGeneralManifest(): Record<string, unknown> {
  for (let d = __dirname; d !== dirname(d); d = dirname(d)) {
    const p = join(d, 'apps', 'web', 'public', 'manifest.webmanifest');
    if (existsSync(p)) {
      try {
        return JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
      } catch {
        break;
      }
    }
  }
  return GENERAL_MANIFEST_FALLBACK;
}

const GENERAL_MANIFEST = loadGeneralManifest();

export interface FamilyAppPublic {
  id: string;
  subdomainLabel: string;
  coBranded: boolean;
  mandatoryPush: boolean;
  hiddenModules: string[];
  branding: {
    name: string;
    shortName: string;
    description: string;
    themeColor: string;
    backgroundColor: string;
    secondaryColor: string;
    theme: string | number;
    logoMode: string;
    symbol: number;
    logoDataUrl: string | null;
    /** Owner report 2026-12-14: the chosen logo drawn as PNG by the wizard (512 and 192), served as the app icon and link preview. */
    iconPng: string | null;
    iconPng192: string | null;
    /** Owner note 2026-12-16: the app's light top-bar colour, computed by the wizard; the manifest's theme colour. */
    surfaceColor: string | null;
    welcome: string;
    inviteText: string;
    inviteMessage: string;
    notifName: string;
    cover: number;
  };
}

interface DraftSnapshot {
  coBranded?: boolean;
  mandatoryPush?: boolean;
  branding?: Record<string, unknown>;
  hiddenModules?: string[];
}

interface AppRow {
  id: string;
  kin_group_id: string;
  subdomain_label: string;
  status: 'draft' | 'published' | 'suspended' | 'retired';
  co_branded: boolean;
  mandatory_push: boolean;
  branding: Record<string, unknown>;
  hidden_modules: string[];
  draft: DraftSnapshot | null;
  entitlement_state: string;
  published_revision_id: string | null;
  first_install_at: Date | null;
  first_exposed_at: Date | null;
}

/** JPEG width and height from its first start-of-frame marker, or null. */
function jpegSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1]!;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

/**
 * A drawn icon data URL decoded, only when it really is a PNG or JPEG of the given square size. Owner report 2026-12-16:
 * an uploaded photo drawn as PNG was too large and was dropped, so the wizard falls back to JPEG for photos.
 */
export function iconOfSize(url: string, size: number): { buf: Buffer; type: 'image/png' | 'image/jpeg' } | null {
  const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (url.startsWith('data:image/jpeg;')) {
    const d = jpegSize(buf);
    return d && d.w === size && d.h === size ? { buf, type: 'image/jpeg' } : null;
  }
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || sig.some((v, i) => buf[i] !== v) || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return buf.readUInt32BE(16) === size && buf.readUInt32BE(20) === size ? { buf, type: 'image/png' } : null;
}

@Injectable()
export class FamilyAppsService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RolesService) private readonly roles: RolesService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  isEnabled(): boolean {
    return process.env.FAMILY_APPS_ENABLED === '1';
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) throw new NotFoundException({ error: 'feature_disabled' });
  }

  /** Extracts subdomain label from `<label>.<baseHost>` or `<label>.localhost`. Returns null for general hosts. */
  extractSubdomainLabel(hostHeader: string | undefined): string | null {
    if (!hostHeader || hostHeader.includes(',')) return null;
    return familyLabel(hostHeader.toLowerCase().replace(/:\d+$/, ''));
  }

  private sanitizeBranding(raw: Record<string, unknown>, fallbackName: string) {
    const str = (v: unknown, def: string, max = 120) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : def;
    const color = (v: unknown, def: string) =>
      typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : def;
    const name = str(raw.name, fallbackName, 80);
    const shortName = str(raw.shortName ?? raw.short_name, name, 40);
    const themeVal =
      typeof raw.theme === 'number' && Number.isInteger(raw.theme) && raw.theme >= -1 && raw.theme <= 20
        ? raw.theme
        : typeof raw.theme === 'string' && /^[a-z0-9_-]{1,24}$/i.test(raw.theme.trim())
          ? raw.theme.trim()
          : 0;
    const logoDataUrl =
      typeof raw.logoDataUrl === 'string' &&
      raw.logoDataUrl.length <= 700_000 &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw.logoDataUrl)
        ? raw.logoDataUrl
        : null;
    const png = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null;
    const intBounded = (v: unknown, def: number, min: number, max: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def;
    return {
      name,
      shortName,
      description: str(raw.description, `مجتمع ${shortName} الخاص على قُربى`, 180),
      themeColor: color(raw.themeColor ?? raw.theme_color, '#1C5953'),
      backgroundColor: color(raw.backgroundColor ?? raw.background_color, '#F7F2E9'),
      secondaryColor: color(raw.secondaryColor ?? raw.secondary_color, '#C49A4A'),
      theme: themeVal,
      logoMode: raw.logoMode === 'symbol' || raw.logoMode === 'upload' ? raw.logoMode : 'name',
      symbol: intBounded(raw.symbol, 0, 0, 10),
      logoDataUrl,
      iconPng: png(raw.iconPng, 500_000),
      iconPng192: png(raw.iconPng192, 200_000),
      surfaceColor: typeof raw.surfaceColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.surfaceColor.trim()) ? raw.surfaceColor.trim() : null,
      welcome: str(raw.welcome, `حيّاك الله في ${shortName}`, 90),
      inviteText: str(raw.inviteText, 'مجتمع عائلتنا في جوالاتنا — انضم إلى عائلتنا', 120),
      inviteMessage: str(raw.inviteMessage, '', 600),
      notifName: str(raw.notifName, shortName, 24),
      cover: intBounded(raw.cover, 0, 0, 10),
    };
  }

  private sanitizeHiddenModules(v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    const seen = new Set<string>();
    for (const item of v) {
      if (typeof item === 'string' && ALLOWED_OPTIONAL_MODULES.has(item)) seen.add(item);
    }
    return [...seen];
  }

  private async activePerson(accountId: string) {
    const r = await this.pool.query<{ id: string }>(
      `select p.id
         from person p
         join account a on a.id = p.account_id
        where p.account_id = $1::uuid
          and p.removed_at is null
          and a.status = 'active'
        limit 1`,
      [accountId],
    );
    return r.rows[0]?.id ?? null;
  }

  private async resolveHostApp(req: Request): Promise<AppRow | null> {
    const origin = requestOrigin(req);
    const hostApp = await publishedHost(this.pool, origin);
    if (!hostApp) return null;
    return (await this.pool.query<AppRow>(
      `select * from family_app where id = $1 and subdomain_label = $2 and status = 'published'
          and entitlement_state in ('trial', 'active', 'grace')`, [hostApp.id, hostApp.subdomain_label])).rows[0] ?? null;
  }

  /** #265 P1 (R5): the family's current public invite slug (already public through /f/<slug>), or null. */
  private async familyInviteSlug(kinGroupId: string): Promise<string | null> {
    const r = await this.pool.query<{ slug: string }>(
      `select n.slug from kin_group g
         join family_invite_name n on n.slug = lower(g.invite_slug) and n.group_id = g.id and n.revoked_at is null
        where g.id = $1 and g.archived_at is null and g.merged_into is null`, [kinGroupId]);
    return r.rows[0]?.slug ?? null;
  }

  async byHost(req: Request): Promise<(FamilyAppPublic & { centralOrigin: string; iconVersion: string; inviteSlug: string | null }) | { kind: 'general' }> {
    if (generalOrigin(requestOrigin(req))) return { kind: 'general' };
    const app = await this.resolveHostApp(req);
    if (!app) throw new NotFoundException({ error: 'app_unavailable', generalOrigin: appOrigin() });
    const session = await this.sessions.current(req);
    if (session && !app.first_exposed_at
      && !await this.roles.has(session.accountId, 'super_admin')
      && !await this.roles.has(session.accountId, 'family_moderator', app.kin_group_id)) {
      // Recheck the label under the update lock; a concurrent rename must not expose a retired origin.
      const exposed = await this.pool.query(
        `update family_app set first_exposed_at = coalesce(first_exposed_at, now())
          where id = $1 and subdomain_label = $2 and status = 'published'
            and entitlement_state in ('trial', 'active', 'grace')`, [app.id, app.subdomain_label]);
      if (!exposed.rowCount) throw new NotFoundException({ error: 'app_unavailable', generalOrigin: appOrigin() });
    }
    return {
      centralOrigin: appOrigin(),
      id: app.id,
      subdomainLabel: app.subdomain_label,
      coBranded: app.co_branded,
      mandatoryPush: app.mandatory_push,
      hiddenModules: app.hidden_modules ?? [],
      branding: this.sanitizeBranding(app.branding ?? {}, app.subdomain_label),
      iconVersion: iconVersion(app.branding),
      inviteSlug: await this.familyInviteSlug(app.kin_group_id),
    };
  }

  async manifest(req: Request): Promise<Record<string, unknown>> {
    const app = await this.resolveHostApp(req);
    if (!app) {
      if (generalOrigin(requestOrigin(req))) return GENERAL_MANIFEST;
      throw new NotFoundException({ error: 'app_unavailable', generalOrigin: appOrigin() });
    }
    const b = this.sanitizeBranding(app.branding ?? {}, app.subdomain_label);
    const v = iconVersion(app.branding);
    const typeOf = (drawn: string | null) => (drawn?.startsWith('data:image/jpeg;') ? 'image/jpeg' : 'image/png');
    return {
      id: '/',
      name: b.name,
      short_name: b.shortName,
      description: b.description,
      lang: 'ar',
      dir: 'rtl',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: b.backgroundColor,
      // Owner note 2026-12-16: the bar takes the app's own top-bar colour, as the page does (family-apps/branding.tsx).
      theme_color: b.surfaceColor ?? b.backgroundColor,
      prefer_related_applications: false,
      icons: [
        { src: iconPath(app.id, '192.png', v), sizes: '192x192', type: typeOf(b.iconPng192), purpose: 'any' },
        { src: iconPath(app.id, '512.png', v), sizes: '512x512', type: typeOf(b.iconPng), purpose: 'any' },
        { src: iconPath(app.id, 'maskable-512.png', v), sizes: '512x512', type: typeOf(b.iconPng), purpose: 'maskable' },
      ],
    };
  }

  async iconPng(appId: string, spec: string): Promise<{ buf: Buffer; type: 'image/png' | 'image/jpeg' }> {
    this.assertEnabled();
    if (!UUID_RE.test(appId)) throw new NotFoundException({ error: 'app_not_found' });
    const parsed: { size: 192 | 512; maskable: boolean } | null =
      spec === '192.png' ? { size: 192, maskable: false } :
      spec === '512.png' ? { size: 512, maskable: false } :
      spec === 'maskable-512.png' ? { size: 512, maskable: true } :
      null;
    if (!parsed) throw new NotFoundException({ error: 'icon_not_found' });
    const r = await this.pool.query<{ branding: Record<string, unknown> }>(
      `select branding
         from family_app
        where id = $1::uuid
          and status = 'published'
          and entitlement_state in ('trial', 'active', 'grace')`,
      [appId],
    );
    const app = r.rows[0];
    if (!app) throw new NotFoundException({ error: 'app_not_found' });
    const b = this.sanitizeBranding(app.branding ?? {}, 'قُربى');
    const drawn = parsed.size === 192 ? b.iconPng192 : b.iconPng;
    const custom = drawn ? iconOfSize(drawn, parsed.size) : null;
    if (custom) return custom;
    return {
      type: 'image/png',
      buf: renderAppIconPng({
        size: parsed.size,
        maskable: parsed.maskable,
        primaryColor: b.themeColor,
        backgroundColor: b.backgroundColor,
      }),
    };
  }

  /** ADR-5 / E3 v2: delegates eligible lineage/hierarchy evaluation to AccessService.appEligible (single source of truth). */
  async eligibility(accountId: string) {
    this.assertEnabled();
    const personId = await this.activePerson(accountId);
    const selected = (await this.pool.query<{ selected_app_id: string | null }>(
      'select selected_app_id from account where id = $1::uuid', [accountId],
    )).rows[0]?.selected_app_id ?? null;
    if (!personId) return { apps: [], eligibleApps: [], primaryAppId: selected, hierarchyCorrupt: false };

    const { groups, hierarchy_corrupt: hierarchyCorrupt } = await this.access.appEligible(personId);
    if (!groups.length) {
      return { apps: [], eligibleApps: [], primaryAppId: selected, hierarchyCorrupt };
    }
    const r = await this.pool.query<{
      group_id: string; kind: string; name: string;
      app_id: string; subdomain_label: string; co_branded: boolean;
      mandatory_push: boolean; hidden_modules: string[] | null; branding: Record<string, unknown> | null;
    }>(
      `select fa.kin_group_id as group_id, kg.kind, kg.name,
              fa.id as app_id, fa.subdomain_label, fa.co_branded, fa.mandatory_push, fa.hidden_modules, fa.branding
         from family_app fa
         join kin_group kg on kg.id = fa.kin_group_id
        where fa.kin_group_id = any($1::uuid[])
          and fa.status = 'published'
          and fa.entitlement_state in ('trial', 'active', 'grace')`,
      [groups.map(g => g.id)],
    );

    const byGroup = new Map(r.rows.map(row => [row.group_id, row]));
    const seenApps = new Set<string>();
    const apps: Array<FamilyAppPublic & { kind: string; kinGroupId: string; groupName: string }> = [];
    for (const grp of groups) {
      const row = byGroup.get(grp.id);
      if (!row || seenApps.has(row.app_id)) continue;
      seenApps.add(row.app_id);
      apps.push({
        id: row.app_id,
        kinGroupId: row.group_id,
        kind: row.kind,
        groupName: row.name,
        subdomainLabel: row.subdomain_label,
        coBranded: !!row.co_branded,
        mandatoryPush: !!row.mandatory_push,
        hiddenModules: row.hidden_modules ?? [],
        branding: this.sanitizeBranding(row.branding ?? {}, row.name),
      });
    }
    return {
      apps,
      eligibleApps: apps,
      primaryAppId: apps.some(a => a.id === selected) ? selected : null,
      hierarchyCorrupt,
    };
  }

  async selectPrimaryApp(accountId: string, appId: unknown) {
    this.assertEnabled();
    if (appId === null) {
      await tx(this.pool, async c => {
        await c.query('update account set selected_app_id = null where id = $1', [accountId]);
        await c.query('delete from device where account_id = $1 and app_id is not null', [accountId]);
      });
      return { selectedAppId: null };
    }
    if (typeof appId !== 'string' || !UUID_RE.test(appId)) {
      throw new BadRequestException({ error: 'app_id_invalid' });
    }
    const { apps } = await this.eligibility(accountId);
    if (!apps.some(a => a.id === appId)) {
      throw new ForbiddenException({ error: 'ineligible_app' });
    }
    await tx(this.pool, async c => {
      await c.query('update account set selected_app_id = $2 where id = $1', [accountId, appId]);
      await c.query('delete from device where account_id = $1 and app_id is not null and app_id <> $2', [accountId, appId]);
      await c.query('update family_app set first_exposed_at = coalesce(first_exposed_at, now()) where id = $1', [appId]);
    });
    return { selectedAppId: appId };
  }

  private async isAllowedTargetOrigin(targetOrigin: unknown): Promise<{ origin: string; label: string | null } | null> {
    if (typeof targetOrigin !== 'string') return null;
    let u: URL;
    try { u = new URL(targetOrigin); } catch { return null; }
    if (u.origin !== targetOrigin) return null;
    if (targetOrigin === appOrigin()) return { origin: targetOrigin, label: null };
    const app = await publishedHost(this.pool, targetOrigin);
    return app ? { origin: targetOrigin, label: app.subdomain_label } : null;
  }

  /** ADR-2: issues single-use SHA-256 hashed ticket bound to an allowlisted origin + PKCE-style challengeHash. */
  async issueHandoff(req: Request, accountId: string, body: Record<string, unknown>) {
    this.assertEnabled();
    await this.limits.consume({ bucket: 'sso:issue', max: 30, windowMinutes: 10 }, accountId);
    const allowed = await this.isAllowedTargetOrigin(body.targetOrigin);
    if (!allowed) throw new ForbiddenException({ error: 'origin_refused' });
    if (allowed.label) {
      const target = await publishedHost(this.pool, allowed.origin);
      const { apps } = await this.eligibility(accountId);
      if (!target || !apps.some(app => app.id === target.id)) throw new ForbiddenException({ error: 'app_ineligible' });
    }
    const ch = typeof body.challengeHash === 'string' ? body.challengeHash.trim() : '';
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(ch)) throw new BadRequestException({ error: 'challenge_invalid' });

    const ticket = newToken();
    const expires = await tx(this.pool, async c => {
      await c.query('delete from sso_handoff_ticket where expires_at <= now() or consumed_at < now() - interval \'1 hour\'');
      const r = await c.query<{ expires_at: Date }>(
        `insert into sso_handoff_ticket (ticket_hash, challenge_hash, account_id, target_origin, expires_at)
         values ($1, $2, $3, $4, now() + make_interval(secs => $5))
         returning expires_at`,
        [hashToken(ticket), ch, accountId, allowed.origin, HANDOFF_TTL_SECONDS],
      );
      return r.rows[0]!.expires_at;
    });
    return { ticket, expiresAt: expires.toISOString(), hostOrigin: req.get('host') ?? null };
  }

  /** ADR-2 & D-274: redeems ticket atomically on target origin, sets host-only cookie, and records install lock. */
  async redeemHandoff(req: Request, res: Response, body: Record<string, unknown>) {
    this.assertEnabled();
    const ip = req.ip || 'unknown';
    await this.limits.consume({ bucket: 'sso:redeem', max: 30, windowMinutes: 10 }, ip);

    const ticket = typeof body.ticket === 'string' ? body.ticket.trim() : '';
    const verifier = typeof body.verifier === 'string' ? body.verifier.trim() : '';
    if (!looksLikeToken(ticket) || !/^[A-Za-z0-9_-]{32,128}$/.test(verifier)) {
      throw new BadRequestException({ error: 'ticket_invalid' });
    }

    const row = (await this.pool.query<{
      ticket_hash: string; challenge_hash: string; account_id: string; target_origin: string;
      expires_at: Date; consumed_at: Date | null; failed_attempts: number;
    }>(
      `select ticket_hash, challenge_hash, account_id, target_origin, expires_at, consumed_at, failed_attempts
         from sso_handoff_ticket where ticket_hash = $1`,
      [hashToken(ticket)],
    )).rows[0];

    if (!row || row.consumed_at !== null || row.expires_at.getTime() <= Date.now() || row.failed_attempts >= 5) {
      throw new BadRequestException({ error: 'ticket_invalid' });
    }

    const targetHost = new URL(row.target_origin).hostname.toLowerCase();
    if (requestOrigin(req) !== row.target_origin || req.get('origin') !== row.target_origin) {
      throw new ForbiddenException({ error: 'origin_refused' });
    }

    const computed = createHash('sha256').update(verifier).digest('base64url');
    const a = Buffer.from(computed);
    const b = Buffer.from(row.challenge_hash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      await this.pool.query(
        `update sso_handoff_ticket
            set failed_attempts = failed_attempts + 1,
                consumed_at = case when failed_attempts + 1 >= 5 then now() else consumed_at end
          where ticket_hash = $1 and consumed_at is null`,
        [hashToken(ticket)],
      );
      throw new ForbiddenException({ error: 'challenge_failed' });
    }

    const sessionToken = await tx(this.pool, async c => {
      const upd = await c.query<{ account_id: string }>(
        `update sso_handoff_ticket
            set consumed_at = now()
          where ticket_hash = $1 and consumed_at is null and expires_at > now() and failed_attempts < 5
          returning account_id`,
        [hashToken(ticket)],
      );
      if (!upd.rowCount) throw new BadRequestException({ error: 'ticket_invalid' });
      const accId = upd.rows[0]!.account_id;
      const accOk = await c.query(`select 1 from account where id = $1 and status = 'active'`, [accId]);
      if (!accOk.rowCount) throw new ForbiddenException({ error: 'account_unavailable' });

      const label = this.extractSubdomainLabel(targetHost);
      if (label) {
        const targetApp = (await c.query<{ id: string }>(
          `select a.id
             from family_app_alias al
             join family_app a on a.id = al.app_id
            where al.label = $1
              and al.retired_at is null
              and a.status = 'published'
              and a.entitlement_state in ('trial', 'active', 'grace')`,
          [label],
        )).rows[0];
        if (!targetApp) throw new ForbiddenException({ error: 'app_unavailable' });
        const { apps } = await this.eligibility(accId);
        if (!apps.some(app => app.id === targetApp.id)) {
          throw new ForbiddenException({ error: 'app_ineligible' });
        }
        const locked = await c.query(
          `update family_app set first_install_at = coalesce(first_install_at, now())
            where id = $1 and subdomain_label = $2 and status = 'published'
              and entitlement_state in ('trial', 'active', 'grace')`, [targetApp.id, label]);
        if (!locked.rowCount) throw new ForbiddenException({ error: 'app_unavailable' });
      }
      return this.sessions.create(accId, deviceLabel(req), c);
    });

    setSessionCookie(res, sessionToken);
    return { ok: true };
  }

  /** D-274: permanently lock first_install_at / first_exposed_at on install or member exposure signal. */
  async recordSignal(appId: string, accountId: string, signal: unknown, hostLabel?: string) {
    this.assertEnabled();
    if (!UUID_RE.test(appId)) throw new NotFoundException({ error: 'app_not_found' });
    const isInstall = typeof signal === 'string' && INSTALL_SIGNALS.has(signal);
    const isExposure = signal === EXPOSURE_SIGNAL;
    if (!isInstall && !isExposure) throw new BadRequestException({ error: 'signal_invalid' });

    const { apps } = await this.eligibility(accountId);
    if (!apps.some(app => app.id === appId)) throw new ForbiddenException({ error: 'not_eligible' });

    const col = isInstall ? 'first_install_at' : 'first_exposed_at';
    const r = await this.pool.query<{ first_install_at: Date | null; first_exposed_at: Date | null }>(
      `update family_app
          set ${col} = coalesce(${col}, now()),
              updated_at = now()
        where id = $1::uuid
          and status = 'published'
          and entitlement_state in ('trial', 'active', 'grace')
          and ($2::text is null or subdomain_label = $2)
        returning first_install_at, first_exposed_at`,
      [appId, hostLabel ?? null],
    );
    if (!r.rowCount) throw new NotFoundException({ error: 'app_not_found' });
    return {
      firstInstallAt: r.rows[0]!.first_install_at?.toISOString() ?? null,
      firstExposedAt: r.rows[0]!.first_exposed_at?.toISOString() ?? null,
    };
  }

  // ---- Moderator config, preview, publish, rollback (C5 / C7 / TECH-PLAN WP5/WP6 shared service) ----

  private async requireModerator(accountId: string, groupId: string) {
    if (!UUID_RE.test(groupId)) throw new NotFoundException({ error: 'group_not_found' });
    const personId = await this.activePerson(accountId);
    if (!personId) throw new ForbiddenException({ error: 'not_moderator' });
    const g = (await this.pool.query<{ name: string; kind: string }>(
      `select name, kind from kin_group where id = $1::uuid and archived_at is null and merged_into is null`,
      [groupId],
    )).rows[0];
    if (!g) throw new NotFoundException({ error: 'group_not_found' });
    if (g.kind !== 'family') throw new ForbiddenException({ error: 'not_family_group' });

    const isSuper = await this.roles.has(accountId, 'super_admin');
    if (isSuper) return g;

    const isMod = (await this.pool.query(
      `select 1
         from role_assignment ra
         join membership m on m.group_id = ra.scope_id and m.person_id = $2
        where ra.account_id = $1::uuid
          and ra.role = 'family_moderator'
          and ra.scope_type = 'group'
          and ra.scope_id = $3::uuid
          and ra.ends is null
          and ra.starts <= now()
          and m.basis = 'lineage'
          and m.status = 'active'
        limit 1`,
      [accountId, personId, groupId],
    )).rowCount;
    if (!isMod) throw new ForbiddenException({ error: 'not_moderator' });
    return g;
  }

  private formatDraft(app: AppRow) {
    const activeDraft = app.draft ?? {};
    const brandingRaw = (activeDraft.branding as Record<string, unknown> | undefined) ?? app.branding ?? {};
    const coBranded = typeof activeDraft.coBranded === 'boolean' ? activeDraft.coBranded : app.co_branded;
    const mandatoryPush = typeof activeDraft.mandatoryPush === 'boolean' ? activeDraft.mandatoryPush : app.mandatory_push;
    const hiddenModules = Array.isArray(activeDraft.hiddenModules) ? activeDraft.hiddenModules : (app.hidden_modules ?? []);
    return {
      id: app.id,
      kinGroupId: app.kin_group_id,
      subdomainLabel: app.subdomain_label,
      addressLocked: !!(app.first_install_at || app.first_exposed_at),
      status: app.status,
      coBranded,
      mandatoryPush,
      branding: this.sanitizeBranding(brandingRaw, app.subdomain_label),
      hiddenModules,
      entitlementState: app.entitlement_state,
      publishedRevisionId: app.published_revision_id,
      hasUnpublishedDraft: app.draft !== null,
    };
  }

  private assertEditable(app: AppRow) {
    if (app.status === 'suspended' || app.status === 'retired' || app.entitlement_state === 'expired') {
      throw new ConflictException({ error: 'app_unavailable' });
    }
  }

  /**
   * D-312: the family the wizard works on, for the people who may edit its app. The platform admin opens the wizard from
   * «العائلات» for a family he does not belong to, where the member family page refuses him; its name comes from here.
   */
  async appFamily(accountId: string, groupId: string) {
    this.assertEnabled();
    const g = await this.requireModerator(accountId, groupId);
    return { id: groupId, name: g.name };
  }

  async getDraft(accountId: string, groupId: string) {
    this.assertEnabled();
    await this.requireModerator(accountId, groupId);
    const r = await this.pool.query<AppRow>('select * from family_app where kin_group_id = $1::uuid', [groupId]);
    const app = r.rows[0];
    return app ? this.formatDraft(app) : null;
  }

  async saveDraft(accountId: string, groupId: string, body: Record<string, unknown>) {
    this.assertEnabled();
    const g = await this.requireModerator(accountId, groupId);

    const label = typeof body.subdomainLabel === 'string' ? body.subdomainLabel.trim().toLowerCase() : null;
    if (label && (!LABEL_RE.test(label) || RESERVED_SUBDOMAINS.has(label))) {
      throw new BadRequestException({ error: 'subdomain_invalid' });
    }

    return tx(this.pool, async c => {
      const existing = (await c.query<AppRow>('select * from family_app where kin_group_id = $1::uuid for update', [groupId])).rows[0];
      if (!existing) {
        if (!label) throw new BadRequestException({ error: 'subdomain_required' });
        await c.query(`select pg_advisory_xact_lock(hashtextextended('family_app_alias:' || $1, 0))`, [label]);
        const taken = await c.query('select 1 from family_app_alias where label = $1', [label]);
        if (taken.rowCount) throw new ConflictException({ error: 'subdomain_taken' });
        const branding = this.sanitizeBranding((body.branding as Record<string, unknown>) ?? {}, g.name);
        if (!hasAccessiblePrimaryContrast(branding.themeColor)) throw new BadRequestException({ error: 'contrast_too_low' });
        const hidden = this.sanitizeHiddenModules(body.hiddenModules);
        const ins = await c.query<AppRow>(
          `insert into family_app (kin_group_id, subdomain_label, co_branded, mandatory_push, branding, hidden_modules, created_by)
           values ($1, $2, $3, $4, $5::jsonb, $6::text[], $7) returning *`,
          [groupId, label, body.coBranded !== false, body.mandatoryPush !== false, JSON.stringify(branding), hidden, accountId],
        );
        const app = ins.rows[0]!;
        await c.query(`insert into family_app_alias (label, app_id) values ($1, $2)`, [label, app.id]);
        await this.roles.audit(c, accountId, 'family_app.draft_created', `family_app:${app.id}`, { label });
        return this.formatDraft(app);
      }

      this.assertEditable(existing);

      if (label && label !== existing.subdomain_label) {
        if (existing.first_install_at || existing.first_exposed_at) {
          throw new ConflictException({ error: 'address_locked' });
        }
        await c.query(`select pg_advisory_xact_lock(hashtextextended('family_app_alias:' || $1, 0))`, [label]);
        const taken = await c.query('select 1 from family_app_alias where label = $1 and app_id <> $2', [label, existing.id]);
        if (taken.rowCount) throw new ConflictException({ error: 'subdomain_taken' });
        await c.query('update family_app_alias set retired_at = now() where app_id = $1 and label = $2', [existing.id, existing.subdomain_label]);
        const aliasUpd = await c.query(
          `insert into family_app_alias (label, app_id) values ($1, $2)
           on conflict (label) do update set retired_at = null where family_app_alias.app_id = $2
           returning app_id`,
          [label, existing.id],
        );
        if (!aliasUpd.rowCount) throw new ConflictException({ error: 'subdomain_taken' });
      }

      const prevDraft = existing.draft ?? {};
      const nextBranding = body.branding
        ? this.sanitizeBranding(body.branding as Record<string, unknown>, g.name)
        : (prevDraft.branding ?? existing.branding);
      if (body.branding && !hasAccessiblePrimaryContrast(String((nextBranding as { themeColor?: unknown }).themeColor ?? ''))) {
        throw new BadRequestException({ error: 'contrast_too_low' });
      }
      const nextCoBranded = body.coBranded === undefined
        ? (typeof prevDraft.coBranded === 'boolean' ? prevDraft.coBranded : existing.co_branded)
        : body.coBranded === true;
      const nextMandatoryPush = body.mandatoryPush === undefined
        ? (typeof prevDraft.mandatoryPush === 'boolean' ? prevDraft.mandatoryPush : existing.mandatory_push)
        : body.mandatoryPush === true;
      const nextHidden = body.hiddenModules === undefined
        ? (Array.isArray(prevDraft.hiddenModules) ? prevDraft.hiddenModules : existing.hidden_modules)
        : this.sanitizeHiddenModules(body.hiddenModules);

      const updSql = existing.status === 'published'
        ? `update family_app
              set subdomain_label = $2,
                  draft = $3::jsonb,
                  updated_at = now()
            where id = $1
            returning *`
        : `update family_app
              set subdomain_label = $2,
                  co_branded = $3,
                  mandatory_push = $4,
                  branding = $5::jsonb,
                  hidden_modules = $6::text[],
                  draft = null,
                  updated_at = now()
            where id = $1
            returning *`;

      const updParams = existing.status === 'published'
        ? [
            existing.id,
            label ?? existing.subdomain_label,
            JSON.stringify({
              branding: nextBranding,
              coBranded: nextCoBranded,
              mandatoryPush: nextMandatoryPush,
              hiddenModules: nextHidden,
            }),
          ]
        : [
            existing.id,
            label ?? existing.subdomain_label,
            nextCoBranded,
            nextMandatoryPush,
            JSON.stringify(nextBranding),
            nextHidden,
          ];

      const updated = (await c.query<AppRow>(updSql, updParams)).rows[0]!;
      await this.roles.audit(c, accountId, 'family_app.draft_updated', `family_app:${existing.id}`, {});
      return this.formatDraft(updated);
    });
  }

  async publish(accountId: string, groupId: string) {
    this.assertEnabled();
    await this.requireModerator(accountId, groupId);
    return tx(this.pool, async c => {
      const app = (await c.query<AppRow>('select * from family_app where kin_group_id = $1::uuid for update', [groupId])).rows[0];
      if (!app) throw new NotFoundException({ error: 'app_not_found' });
      this.assertEditable(app);
      const d = app.draft ?? {};
      const liveBranding = d.branding ?? app.branding;
      const liveCoBranded = typeof d.coBranded === 'boolean' ? d.coBranded : app.co_branded;
      const liveMandatoryPush = typeof d.mandatoryPush === 'boolean' ? d.mandatoryPush : app.mandatory_push;
      const liveHidden = Array.isArray(d.hiddenModules) ? this.sanitizeHiddenModules(d.hiddenModules) : app.hidden_modules;

      const maxVer = (await c.query<{ v: number }>('select coalesce(max(version), 0)::int as v from family_app_revision where app_id = $1', [app.id])).rows[0]!.v;
      const snapshot = {
        branding: liveBranding,
        coBranded: liveCoBranded,
        mandatoryPush: liveMandatoryPush,
        hiddenModules: liveHidden,
      };
      const rev = (await c.query<{ id: string; version: number }>(
        `insert into family_app_revision (app_id, version, snapshot, author_account_id) values ($1, $2, $3::jsonb, $4) returning id, version`,
        [app.id, maxVer + 1, JSON.stringify(snapshot), accountId],
      )).rows[0]!;
      await c.query(
        `update family_app
            set branding = $2::jsonb,
                co_branded = $3,
                mandatory_push = $4,
                hidden_modules = $5::text[],
                draft = null,
                status = 'published',
                published_revision_id = $6,
                updated_at = now()
          where id = $1`,
        [app.id, JSON.stringify(liveBranding), liveCoBranded, liveMandatoryPush, liveHidden, rev.id],
      );
      // D-292: the app address starts the member journey, which verifies relatives through the family's link: make sure one exists.
      const { rows: [fam] } = await c.query<{ invite_slug: string | null; name: string }>('select invite_slug, name from kin_group where id = $1', [groupId]);
      if (fam && !fam.invite_slug) await reserveFamilySlug(c, groupId, accountId, defaultFamilySlug(fam.name, groupId));
      await this.roles.audit(c, accountId, 'family_app.published', `family_app:${app.id}`, { version: rev.version });
      return { appId: app.id, version: rev.version, revisionId: rev.id };
    });
  }

  async revisions(accountId: string, groupId: string) {
    this.assertEnabled();
    await this.requireModerator(accountId, groupId);
    const app = (await this.pool.query<{ id: string }>('select id from family_app where kin_group_id = $1::uuid', [groupId])).rows[0];
    if (!app) return [];
    const r = await this.pool.query<{ id: string; version: number; snapshot: Record<string, unknown>; created_at: Date }>(
      `select id, version, snapshot, created_at from family_app_revision where app_id = $1 order by version desc`, [app.id],
    );
    return r.rows.map(x => ({ id: x.id, version: x.version, snapshot: x.snapshot, createdAt: x.created_at.toISOString() }));
  }

  async rollback(accountId: string, groupId: string, version: number) {
    this.assertEnabled();
    if (!Number.isInteger(version) || version < 1) throw new BadRequestException({ error: 'version_invalid' });
    await this.requireModerator(accountId, groupId);
    return tx(this.pool, async c => {
      const app = (await c.query<AppRow>('select * from family_app where kin_group_id = $1::uuid for update', [groupId])).rows[0];
      if (!app) throw new NotFoundException({ error: 'app_not_found' });
      this.assertEditable(app);
      const target = (await c.query<{ id: string; snapshot: Record<string, unknown> }>(
        `select id, snapshot from family_app_revision where app_id = $1 and version = $2`, [app.id, version],
      )).rows[0];
      if (!target) throw new NotFoundException({ error: 'revision_not_found' });
      const s = target.snapshot;
      // C7: subdomain_label is never in revision snapshot and never unlocked on rollback.
      const updated = (await c.query<AppRow>(
        `update family_app
            set branding = coalesce($2::jsonb, branding),
                co_branded = coalesce($3, co_branded),
                mandatory_push = coalesce($4, mandatory_push),
                hidden_modules = coalesce($5::text[], hidden_modules),
                draft = null,
                published_revision_id = $6,
                updated_at = now()
          where id = $1
          returning *`,
        [
          app.id,
          s.branding ? JSON.stringify(s.branding) : null,
          typeof s.coBranded === 'boolean' ? s.coBranded : null,
          typeof s.mandatoryPush === 'boolean' ? s.mandatoryPush : null,
          Array.isArray(s.hiddenModules) ? this.sanitizeHiddenModules(s.hiddenModules) : null,
          target.id,
        ],
      )).rows[0]!;
      await this.roles.audit(c, accountId, 'family_app.rollback', `family_app:${app.id}`, { toVersion: version });
      return this.formatDraft(updated);
    });
  }

  // ---- Family-wide announcements (WP7 / Decision 3 / Decision 4 / D-055 / D-130) ----

  async listAnnouncements(accountId: string, groupId: string) {
    this.assertEnabled();
    await this.requireModerator(accountId, groupId);
    const app = (await this.pool.query<{ id: string }>('select id from family_app where kin_group_id = $1::uuid', [groupId])).rows[0];
    if (!app) return [];
    const r = await this.pool.query<{ id: string; body: string; recipient_count: number; created_at: Date }>(
      `select id, body, recipient_count, created_at
         from family_announcement
        where app_id = $1
        order by created_at desc
        limit 50`,
      [app.id],
    );
    return r.rows.map(x => ({
      id: x.id,
      body: x.body,
      recipientCount: x.recipient_count,
      createdAt: x.created_at.toISOString(),
    }));
  }

  async createAnnouncement(accountId: string, groupId: string, rawBody: unknown) {
    this.assertEnabled();
    await this.requireModerator(accountId, groupId);
    // Technical anti-flooding protection only (no fixed product quota per owner decision).
    await this.limits.consume({ bucket: 'family_app:ann_flood', max: 60, windowMinutes: 1 }, `${accountId}:${groupId}`);
    const bodyText = typeof rawBody === 'string' ? rawBody.trim() : '';
    if (!bodyText || bodyText.length > 280 || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(bodyText)) {
      throw new BadRequestException({ error: 'announcement_body_invalid' });
    }

    return tx(this.pool, async c => {
      const app = (await c.query<AppRow>(
        'select * from family_app where kin_group_id = $1::uuid for update',
        [groupId],
      )).rows[0];
      if (!app || app.status !== 'published' || !['trial', 'active', 'grace'].includes(app.entitlement_state)) {
        throw new ConflictException({ error: 'app_unavailable' });
      }

      const dup = await c.query(
        `select 1 from family_announcement
          where kin_group_id = $1::uuid
            and author_account_id = $2::uuid
            and body = $3
            and created_at >= now() - interval '60 seconds'
          limit 1`,
        [groupId, accountId, bodyText],
      );
      if (dup.rowCount) {
        throw new ConflictException({ error: 'duplicate_announcement' });
      }

      const recipientAccountIds = await this.access.appEligibleAccountsForGroup(groupId);

      const ann = (await c.query<{ id: string; created_at: Date }>(
        `insert into family_announcement (app_id, kin_group_id, author_account_id, body, recipient_count)
         values ($1, $2, $3, $4, $5)
         returning id, created_at`,
        [app.id, groupId, accountId, bodyText, recipientAccountIds.length],
      )).rows[0]!;

      if (recipientAccountIds.length > 0) {
        await c.query(
          `insert into inbox_item (account_id, kind, object_ref, dedupe_key)
           select acc_id, 'family_announcement', $2, $3 || ':' || acc_id::text
             from unnest($1::uuid[]) as acc_id
           on conflict (account_id, dedupe_key) do nothing`,
          [recipientAccountIds, `announcement:${ann.id}`, `ann:${ann.id}`],
        );
      }

      await this.roles.audit(c, accountId, 'family_app.announcement_sent', `family_announcement:${ann.id}`, {
        recipientCount: recipientAccountIds.length,
      });

      return {
        id: ann.id,
        body: bodyText,
        recipientCount: recipientAccountIds.length,
        createdAt: ann.created_at.toISOString(),
      };
    });
  }

  // ---- Privacy-preserving KSA PostgreSQL analytics & manual entitlement (WP9 / Decision 6) ----

  async recordMetric(req: Request, appId: string, rawKind: unknown) {
    this.assertEnabled();
    if (!UUID_RE.test(appId)) throw new BadRequestException({ error: 'app_id_invalid' });
    const kind =
      rawKind === 'invite_open' || rawKind === 'install' || rawKind === 'onboarding_complete'
        ? rawKind
        : null;
    if (!kind) throw new BadRequestException({ error: 'metric_kind_invalid' });

    const ip = req.ip || 'unknown';
    await this.limits.consume({ bucket: 'family_app:metric_ip', max: 180, windowMinutes: 15 }, ip);
    await this.limits.consume({ bucket: 'family_app:metric', max: 60, windowMinutes: 15 }, `${ip}:${appId}`);

    const r = await this.pool.query<{ app_id: string }>(
      `with eligible as (
         select id
           from family_app
          where id = $1::uuid
            and status = 'published'
            and entitlement_state in ('trial', 'active', 'grace')
       )
       insert into family_app_daily_metric (app_id, day, invite_opens, installs, onboarding_complete)
       select id, current_date, $2, $3, $4 from eligible
       on conflict (app_id, day) do update
         set invite_opens = family_app_daily_metric.invite_opens + excluded.invite_opens,
             installs = family_app_daily_metric.installs + excluded.installs,
             onboarding_complete = family_app_daily_metric.onboarding_complete + excluded.onboarding_complete
       returning app_id`,
      [appId, kind === 'invite_open' ? 1 : 0, kind === 'install' ? 1 : 0, kind === 'onboarding_complete' ? 1 : 0],
    );
    if (!r.rows[0]) throw new NotFoundException({ error: 'app_not_found' });
    return { ok: true };
  }

  async getAnalytics(accountId: string, groupId: string) {
    this.assertEnabled();
    if (!UUID_RE.test(groupId)) throw new BadRequestException({ error: 'group_id_invalid' });
    await this.requireModerator(accountId, groupId);

    const suppressSmallCell = (raw: unknown) => {
      const n = Math.max(0, Number(raw ?? 0));
      return n >= 1 && n < 5 ? { suppressed: true, value: null } : { suppressed: false, value: n };
    };

    const app = (await this.pool.query<{ id: string }>('select id from family_app where kin_group_id = $1::uuid', [groupId])).rows[0];
    if (!app) {
      return {
        windowDays: 30,
        inviteOpens: { suppressed: false, value: 0 },
        installs: { suppressed: false, value: 0 },
        onboardingComplete: { suppressed: false, value: 0 },
      };
    }

    const row = (await this.pool.query<{ invite_opens: string; installs: string; onboarding_complete: string }>(
      `select coalesce(sum(invite_opens), 0)::bigint as invite_opens,
              coalesce(sum(installs), 0)::bigint as installs,
              coalesce(sum(onboarding_complete), 0)::bigint as onboarding_complete
         from family_app_daily_metric
        where app_id = $1
          and day between current_date - 29 and current_date`,
      [app.id],
    )).rows[0]!;

    return {
      windowDays: 30,
      inviteOpens: suppressSmallCell(row.invite_opens),
      installs: suppressSmallCell(row.installs),
      onboardingComplete: suppressSmallCell(row.onboarding_complete),
    };
  }

  async adminSetEntitlement(adminAccountId: string, appId: string, body: Record<string, unknown>) {
    this.assertEnabled();
    if (!UUID_RE.test(appId)) throw new BadRequestException({ error: 'app_id_invalid' });

    const validStatuses = new Set<AppRow['status']>(['draft', 'published', 'suspended', 'retired']);
    const validStates = new Set(['trial', 'active', 'grace', 'expired']);

    const nextStatus =
      body.status !== undefined
        ? typeof body.status === 'string' && validStatuses.has(body.status as AppRow['status'])
          ? (body.status as AppRow['status'])
          : null
        : undefined;
    const nextEntitlement =
      body.entitlementState !== undefined
        ? typeof body.entitlementState === 'string' && validStates.has(body.entitlementState)
          ? body.entitlementState
          : null
        : undefined;

    if (nextStatus === null || nextEntitlement === null || (nextStatus === undefined && nextEntitlement === undefined)) {
      throw new BadRequestException({ error: 'entitlement_patch_invalid' });
    }

    const reason = typeof body.reason === 'string' ? body.reason.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 300) : '';

    return tx(this.pool, async c => {
      const app = (await c.query<AppRow>('select * from family_app where id = $1::uuid for update', [appId])).rows[0];
      if (!app) throw new NotFoundException({ error: 'app_not_found' });

      const resolvedStatus = nextStatus ?? app.status;
      const resolvedEntitlement = nextEntitlement ?? app.entitlement_state;
      if (resolvedStatus === 'published' && !app.published_revision_id) {
        throw new ConflictException({ error: 'not_published_yet' });
      }

      await c.query(
        `update family_app
            set status = $2,
                entitlement_state = $3,
                updated_at = now()
          where id = $1::uuid`,
        [appId, resolvedStatus, resolvedEntitlement],
      );

      await this.roles.audit(c, adminAccountId, 'family_app.entitlement', `family_app:${appId}`, {
        prevStatus: app.status,
        nextStatus: resolvedStatus,
        prevEntitlementState: app.entitlement_state,
        nextEntitlementState: resolvedEntitlement,
        reason,
      });

      return {
        id: app.id,
        status: resolvedStatus,
        entitlementState: resolvedEntitlement,
      };
    });
  }
}
