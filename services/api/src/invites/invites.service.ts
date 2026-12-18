import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { sameName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { hashToken, looksLikeToken, newToken } from './tokens';
import { signInSaved } from '../persons/persons';
import { announceJoin } from '../persons/cross-family-join';

export const MAX_ATTEMPTS = 10; // D-303 (owner, 2026-12-17): was 3
export const INVITE_DAYS = 14;
export const INVITES_PER_DAY = 50; // FR-094
export const BULK_MAX = 20;

export type InviteState = 'open' | 'used' | 'expired' | 'locked' | 'declined';
export type InviteKind = 'personal' | 'recovery';

/** What the invitee may see before he is verified. Never the stored father's name (UX-SPEC §8.1, 3b). */
export interface InviteView {
  kind: InviteKind;
  state: InviteState;
  inviteeName: string;
  inviterName: string;
  givenName: string;
  familyName: string | null;
  canStartFamily?: boolean;
  attemptsLeft: number;
  /** He opened this person's place before and has not saved a sign-in yet: the link brings him back. */
  returning: boolean;
  /**
   * Whose first name the check asks for, from a confirmed stored relation (GAP-R3): the father; when the inviter is the
   * father (his name is on the invite, D-279), the grandfather or else the mother; for a woman whose father is not in
   * the tree, her husband (owner, 2026-11-25); else a recorded child. Never what the invite shows.
   */
  checkWith?: Check;
  /** No safe question exists: the relatives confirm instead (F4-04); no attempt is spent. */
  fallback?: 'relatives_confirm';
}

export type Check = 'father' | 'grandfather' | 'mother' | 'husband' | 'child' | 'sibling' | 'uncle';
interface Named { id: string | null; given: string }

interface InviteRow {
  id: string;
  kind: InviteKind;
  person_id: string;
  person_account: string | null;
  person_saved: boolean;
  inviter_account_id: string;
  invitee_display_name: string;
  expires_at: Date;
  expired_now?: boolean;
  used_at: Date | null;
  declined_at: Date | null;
  attempts: number;
}

export type VerifyResult =
  | { verified: true; sessionToken: string; view: InviteView }
  | { verified: false; view: InviteView };
const FAMILY_ONLY = 'and not r.limited_family_link';

@Injectable()
export class InvitesService {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  /**
   * Creates a personal invitation for a person in the tree; returns the raw token once (only its hash is stored).
   * An older open link for the same person from the same inviter is closed, so "resend" gives a fresh single-use link.
   */
  async createPersonal(inviterAccountId: string, personId: string, inviteeDisplayName: string): Promise<string> {
    const token = newToken();
    const rec = await this.pool.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId]);
    if (!rec.rows[0]) throw new Error('person has no record');
    await this.pool.query(
      `update invite set expires_at = now() - interval '1 millisecond' where kind = 'personal' and inviter_account_id = $1 and used_at is null and declined_at is null and expires_at > now()
          and person_record_id in (select id from person_record where person_id = $2)`, [inviterAccountId, personId]);
    await this.pool.query(
      `insert into invite (kind, person_record_id, inviter_account_id, invitee_display_name, token_hash, expires_at)
       values ('personal', $1, $2, $3, $4, now() + make_interval(days => $5))`,
      [rec.rows[0].id, inviterAccountId, inviteeDisplayName, hashToken(token), INVITE_DAYS],
    );
    return token;
  }

  private async load(c: Pool | PoolClient, token: string, lock = false): Promise<InviteRow | null> {
    if (!looksLikeToken(token)) return null;
    const r = await c.query<InviteRow>(
      `select i.id, i.kind, pr.person_id, p.account_id as person_account, ${signInSaved('p.account_id')} as person_saved, i.inviter_account_id, i.invitee_display_name,
              i.expires_at, (i.expires_at <= now()) as expired_now, i.used_at, i.declined_at, i.attempts
         from invite i join person_record pr on pr.id = i.person_record_id join person p on p.id = pr.person_id and p.removed_at is null
        where i.token_hash = $1 and i.kind in ('personal', 'recovery') ${lock ? 'for update of i' : ''}`,
      [hashToken(token)],
    );
    return r.rows[0] ?? null;
  }

  private state(i: InviteRow): InviteState {
    // A person who saved his sign-in has joined for good; one who did not may be invited again (D-092), and his own
    // link keeps working until it expires, reopening the same account (owner's review: a daughter stopped at the
    // e-mail step and could not come back).
    if (i.person_saved) return 'used';
    if (i.kind === 'recovery') return 'expired'; // relatives' recovery links were removed by D-092
    if (i.used_at && !i.person_account) return 'used'; // the account was detached from this person
    if (i.declined_at) return 'declined';
    if (i.attempts >= MAX_ATTEMPTS) return 'locked';
    // D-148 (owner, 2026-11-18): a member who joined by this link and has no e-mail (no saved sign-in) keeps entering
    // by it, with his father's name each time, also after it would have expired; it is his way in until he saves one.
    if (i.used_at && i.person_account) return 'open';
    if (i.expired_now ?? i.expires_at.getTime() <= Date.now()) return 'expired';
    return 'open';
  }

  private async view(c: Pool | PoolClient, i: InviteRow): Promise<InviteView> {
    const r = await c.query<{ given: string; family: string | null; group_name: string | null; inviter: string | null }>(
      `select pn.given, pn.family,
              (select g.name from membership m join kin_group g on g.id = m.group_id
                where m.person_id = $1 and m.basis = 'lineage' and g.kind = 'family' limit 1) as group_name,
              (select ipn.given from person ip join person_name ipn on ipn.person_id = ip.id where ip.account_id = $2) as inviter
         from person_name pn where pn.person_id = $1`,
      [i.person_id, i.inviter_account_id],
    );
    const n = r.rows[0];
    const check = this.state(i) === 'open' ? await this.checkNames(c, i.person_id, i.inviter_account_id, i.invitee_display_name) : null;
    return {
      kind: i.kind,
      state: this.state(i),
      inviteeName: i.invitee_display_name,
      inviterName: n?.inviter ?? 'إدارة قُربى', // only the operator's founding invitations come from an account with no person
      givenName: n?.given ?? i.invitee_display_name,
      familyName: n?.group_name ?? n?.family ?? null,
      ...(i.kind === 'personal' && i.used_at && !n?.group_name ? { canStartFamily: true } : {}),
      attemptsLeft: Math.max(0, MAX_ATTEMPTS - i.attempts),
      returning: !!i.person_account && !i.person_saved,
      ...(check ? check.about ? { checkWith: check.about } : { fallback: 'relatives_confirm' as const } : {}),
    };
  }

  async get(token: string): Promise<InviteView | null> {
    const i = await this.load(this.pool, token);
    return i ? this.view(this.pool, i) : null;
  }

  /** A person's confirmed parents in the tree (not cross-family limited links), with their given names. */
  private async parentsOf(c: Pool | PoolClient, personId: string, gender: 'm' | 'f'): Promise<Named[]> {
    const r = await c.query<Named>(
      `select f.id, fpn.given
         from person_record cr
         join relation r on r.to_record = cr.id and r.type = 'PARENT_OF' and r.status = 'confirmed' ${FAMILY_ONLY}
         join person_record fr on fr.id = r.from_record
         join person f on f.id = fr.person_id and f.gender = $2 and f.removed_at is null
         join person_name fpn on fpn.person_id = f.id
        where cr.person_id = $1`,
      [personId, gender],
    );
    return r.rows;
  }

  /** The father's given name as the tree has it: the confirmed male parent, else the first stored ancestor name. */
  private async fatherNames(c: Pool | PoolClient, personId: string): Promise<Named[]> {
    const fathers = await this.parentsOf(c, personId, 'm');
    if (fathers.length) return fathers;
    const a = await c.query<{ first: string | null }>('select ancestor_names[1] as first from person_name where person_id = $1', [personId]);
    return a.rows[0]?.first ? [{ id: null, given: a.rows[0].first }] : [];
  }

  /** The grandfather (the father's father), from the tree or else the second stored ancestor name. */
  private async grandfatherNames(c: Pool | PoolClient, personId: string, fathers: Named[]): Promise<Named[]> {
    const out: Named[] = [];
    for (const f of fathers) if (f.id) out.push(...await this.parentsOf(c, f.id, 'm'));
    if (out.length) return out;
    const a = await c.query<{ second: string | null }>('select ancestor_names[2] as second from person_name where person_id = $1', [personId]);
    return a.rows[0]?.second ? [{ id: null, given: a.rows[0].second }] : [];
  }

  /** His brothers and sisters: the other children of his recorded parents. */
  private async siblingNames(c: Pool | PoolClient, personId: string): Promise<Named[]> {
    const parents = [...await this.parentsOf(c, personId, 'm'), ...await this.parentsOf(c, personId, 'f')].filter(p => p.id);
    const out = new Map<string, Named>();
    for (const p of parents) for (const ch of await this.childNames(c, p.id!)) if (ch.id && ch.id !== personId) out.set(ch.id, ch);
    return [...out.values()];
  }

  /** His father's brothers (paternal uncles). */
  private async unclesOf(c: Pool | PoolClient, fathers: Named[]): Promise<Named[]> {
    const out = new Map<string, Named>();
    for (const f of fathers) {
      if (!f.id) continue;
      for (const g of await this.parentsOf(c, f.id, 'm')) {
        if (!g.id) continue;
        const kids = await this.childNames(c, g.id);
        const sons = await c.query<{ id: string }>("select id from person where id = any($1::uuid[]) and gender = 'm'", [kids.map(x => x.id)]);
        const male = new Set(sons.rows.map(r => r.id));
        for (const ch of kids) if (ch.id && ch.id !== f.id && male.has(ch.id)) out.set(ch.id, ch);
      }
    }
    return [...out.values()];
  }

  /** A woman's husband's given names, from confirmed marriages in the tree (the check when her father was never entered). */
  private async husbandNames(c: Pool | PoolClient, personId: string): Promise<Named[]> {
    const r = await c.query<Named>(
      `select distinct h.id, hpn.given
         from person me
         join person_record mr on mr.person_id = me.id
         join relation r on r.type = 'SPOUSE_OF' and r.status = 'confirmed' and not r.limited_family_link and (r.from_record = mr.id or r.to_record = mr.id)
         join person_record hr on hr.id = case when r.from_record = mr.id then r.to_record else r.from_record end
         join person h on h.id = hr.person_id and h.gender = 'm' and h.removed_at is null and h.id <> me.id
         join person_name hpn on hpn.person_id = h.id
        where me.id = $1 and me.gender = 'f'`, [personId]);
    return r.rows;
  }

  /** GAP-R3: a recorded child, sons or daughters (men's and women's names are both allowed in the check). */
  private async childNames(c: Pool | PoolClient, personId: string): Promise<Named[]> {
    const r = await c.query<Named>(
      `select distinct ch.id, cpn.given
         from person_record pr
         join relation r on r.from_record = pr.id and r.type = 'PARENT_OF' and r.status = 'confirmed' ${FAMILY_ONLY}
         join person_record cr on cr.id = r.to_record
         join person ch on ch.id = cr.person_id and ch.removed_at is null and ch.id <> pr.person_id
         join person_name cpn on cpn.person_id = ch.id
        where pr.person_id = $1`, [personId]);
    return r.rows;
  }

  /**
   * What the check asks for and what answers it (GAP-R3, D-279). The invite shows the inviter's first name, so a
   * relative who is the inviter is never the question: when the inviter is the father, the grandfather is asked, else
   * the mother. Then, as before, a woman's husband when her father is not in the tree, then a recorded child. With no
   * safe question at all, `about` is null: the relatives confirm instead (F4-04).
   */
  private async checkNames(c: Pool | PoolClient, personId: string, inviterAccount: string | null, displayName = ''): Promise<{ about: Check | null; names: string[] }> {
    const inviter = inviterAccount ? (await c.query<Named>(
      'select p.id, n.given from person p join person_name n on n.person_id = p.id where p.account_id = $1 and p.removed_at is null', [inviterAccount])).rows[0] ?? null : null;
    // The invite also shows the name the inviter typed for the invitee («سلمان بن خالد»): any name in it is disclosed too.
    const words = displayName.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const shown = [...words, ...words.slice(1).map((w, k) => words[k] + w), ...words.slice(1).map((w, k) => `${words[k]} ${w}`)];
    const disclosed = (x: Named) => shown.some(w => sameName(w, x.given)) || (!!inviter && (x.id ? x.id === inviter.id : sameName(x.given, inviter.given)));
    const safe = (xs: Named[]) => xs.length && !xs.some(disclosed) ? xs.map(x => x.given) : null;
    const options: [Check, () => Promise<Named[]>][] = [];
    const fathers = await this.fatherNames(c, personId);
    if (fathers.length && fathers.some(disclosed)) {
      options.push(['grandfather', () => this.grandfatherNames(c, personId, fathers)], ['mother', () => this.parentsOf(c, personId, 'f')]);
    } else options.push(['father', async () => fathers]);
    options.push(['husband', () => this.husbandNames(c, personId)], ['child', () => this.childNames(c, personId)]);
    // Owner report 2026-12-13: a personal invitation always asks something when the tree knows it. A brother or sister,
    // then a paternal uncle: never shown on the invitation, and the inviter's own name never counts (disclosed above).
    options.push(['sibling', async () => this.siblingNames(c, personId)], ['uncle', async () => this.unclesOf(c, fathers)]);
    for (const [about, load] of options) {
      const names = safe(await load());
      if (names) return { about, names };
    }
    return { about: null, names: [] };
  }

  /**
   * F4-04: the invitation behind a relatives' confirmation. Only an open invitation for a person without an account,
   * and only when no safe question exists; it is used up at once, so the same link cannot open a second request.
   */
  async fallbackTarget(c: PoolClient, token: string): Promise<{ inviteId: string; personId: string; inviterAccountId: string }> {
    const target = await this.load(c, token);
    if (!target) throw new NotFoundException();
    await c.query('select id from person where id = $1 for update', [target.person_id]);
    const i = await this.load(c, token, true);
    if (!i || i.person_id !== target.person_id || this.state(i) !== 'open' || i.person_account) throw new ConflictException({ error: 'invite_closed' });
    if ((await this.checkNames(c, i.person_id, i.inviter_account_id, i.invitee_display_name)).about) throw new ConflictException({ error: 'check_available' });
    await c.query('update invite set used_at = now() where id = $1', [i.id]);
    return { inviteId: i.id, personId: i.person_id, inviterAccountId: i.inviter_account_id };
  }

  /** Step 2 → 3a/3b. On success: account, session, verified case and an inbox note for the inviter, in one transaction. */
  async verify(token: string, fatherName: string, deviceLabel: string | null): Promise<VerifyResult | null> {
    return tx(this.pool, async c => {
      const target = await this.load(c, token);
      if (!target) return null;
      // Both account reset and invitation verification lock the person before touching their invitation.
      await c.query('select id from person where id = $1 for update', [target.person_id]);
      const i = await this.load(c, token, true);
      if (!i || i.person_id !== target.person_id) return null;
      if (this.state(i) !== 'open') return { verified: false, view: await this.view(c, i) };
      const { about, names } = await this.checkNames(c, i.person_id, i.inviter_account_id, i.invitee_display_name);
      // No safe question: nothing to answer, so no attempt is spent; the page offers the relatives' confirmation.
      if (!about) return { verified: false, view: await this.view(c, i) };
      if (!names.some(n => sameName(n, fatherName))) {
        await c.query('update invite set attempts = attempts + 1 where id = $1', [i.id]);
        i.attempts += 1;
        return { verified: false, view: await this.view(c, i) };
      }
      if (i.person_account) {
        // D-092: he joined before but never saved his sign-in. The invitation reopens the SAME account (his posts and
        // notes stay) on this device; the old device's sessions end, and he is told who sent the invitation.
        const p = (await c.query<{ account_id: string | null; saved: boolean }>(
          `select account_id, ${signInSaved('account_id')} as saved from person where id = $1 for update`, [i.person_id])).rows[0]!;
        if (p.saved || p.account_id !== i.person_account) { i.person_saved = true; return { verified: false, view: await this.view(c, i) }; }
        const accountId = i.person_account;
        await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [accountId]);
        await c.query('update invite set used_at = now() where id = $1', [i.id]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'account_reopened', $2, $3) on conflict do nothing`,
          [accountId, `inviter:${i.inviter_account_id}`, `reopened:${i.id}`]);
        const sessionToken = newToken();
        await c.query('insert into session (account_id, token_hash, device_label) values ($1, $2, $3)', [accountId, hashToken(sessionToken), deviceLabel]);
        i.used_at = new Date();
        track(accountId, 'account_reopened');
        return { verified: true, sessionToken, view: await this.view(c, i) };
      }
      const acc = await c.query<{ id: string }>('insert into account default values returning id');
      const accountId = acc.rows[0]!.id;
      await c.query('update person set account_id = $1, life_status = $3 where id = $2', [accountId, i.person_id, 'alive']);
      await announceJoin(c, i.person_id);
      await c.query('update invite set used_at = now() where id = $1', [i.id]);
      await c.query(
        `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, closed_at)
         values ($1, 'personal_invite', $2, 0, 'verified', now())`,
        [accountId, i.person_id],
      );
      await c.query(
        `insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'invitee_joined', $2, $3)
         on conflict (account_id, dedupe_key) do nothing`,
        [i.inviter_account_id, `person:${i.person_id}`, `joined:${i.person_id}`],
      );
      const sessionToken = newToken();
      await c.query('insert into session (account_id, token_hash, device_label) values ($1, $2, $3)', [accountId, hashToken(sessionToken), deviceLabel]);
      i.used_at = new Date();
      track(accountId, 'member_joined', { via: 'invite' });
      return { verified: true, sessionToken, view: await this.view(c, i) };
    });
  }

  /** Step 3c «لست أنا»: close the link and tell the inviter kindly. Nothing about the visitor is stored. */
  async notMe(token: string): Promise<InviteView | null> {
    return tx(this.pool, async c => {
      const i = await this.load(c, token, true);
      if (!i) return null;
      if (this.state(i) === 'open') {
        await c.query('update invite set declined_at = now() where id = $1', [i.id]);
        await c.query(
          `insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'invite_not_him', $2, $3)
           on conflict (account_id, dedupe_key) do nothing`,
          [i.inviter_account_id, `person:${i.person_id}`, `not_him:${i.id}`],
        );
        i.declined_at = new Date();
      }
      return this.view(c, i);
    });
  }
}
