import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { sameName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { hashToken, looksLikeToken, newToken } from './tokens';

export const MAX_ATTEMPTS = 3;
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
  attemptsLeft: number;
}

interface InviteRow {
  id: string;
  kind: InviteKind;
  person_id: string;
  person_account: string | null;
  inviter_account_id: string;
  invitee_display_name: string;
  expires_at: Date;
  used_at: Date | null;
  declined_at: Date | null;
  attempts: number;
}

export type VerifyResult =
  | { verified: true; sessionToken: string; view: InviteView }
  | { verified: false; view: InviteView };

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
      `update invite set expires_at = now() where kind = 'personal' and inviter_account_id = $1 and used_at is null and declined_at is null and expires_at > now()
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
      `select i.id, i.kind, pr.person_id, p.account_id as person_account, i.inviter_account_id, i.invitee_display_name,
              i.expires_at, i.used_at, i.declined_at, i.attempts
         from invite i join person_record pr on pr.id = i.person_record_id join person p on p.id = pr.person_id
        where i.token_hash = $1 and i.kind in ('personal', 'recovery') ${lock ? 'for update of i' : ''}`,
      [hashToken(token)],
    );
    return r.rows[0] ?? null;
  }

  private state(i: InviteRow): InviteState {
    if (i.used_at || (i.kind === 'personal' && i.person_account)) return 'used';
    if (i.kind === 'recovery' && !i.person_account) return 'used';
    if (i.declined_at) return 'declined';
    if (i.attempts >= MAX_ATTEMPTS) return 'locked';
    if (i.expires_at.getTime() <= Date.now()) return 'expired';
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
    return {
      kind: i.kind,
      state: this.state(i),
      inviteeName: i.invitee_display_name,
      inviterName: n?.inviter ?? 'إدارة قُربى', // only the operator's founding invitations come from an account with no person
      givenName: n?.given ?? i.invitee_display_name,
      familyName: n?.group_name ?? n?.family ?? null,
      attemptsLeft: Math.max(0, MAX_ATTEMPTS - i.attempts),
    };
  }

  async get(token: string): Promise<InviteView | null> {
    const i = await this.load(this.pool, token);
    return i ? this.view(this.pool, i) : null;
  }

  /** The father's given name as the tree has it: the confirmed male parent, else the first stored ancestor name. */
  private async fatherNames(c: PoolClient, personId: string): Promise<string[]> {
    const r = await c.query<{ given: string }>(
      `select fpn.given
         from person_record cr
         join relation r on r.to_record = cr.id and r.type = 'PARENT_OF' and r.status = 'confirmed'
         join person_record fr on fr.id = r.from_record
         join person f on f.id = fr.person_id and f.gender = 'm'
         join person_name fpn on fpn.person_id = f.id
        where cr.person_id = $1`,
      [personId],
    );
    if (r.rows.length) return r.rows.map(x => x.given);
    const a = await c.query<{ first: string | null }>('select ancestor_names[1] as first from person_name where person_id = $1', [personId]);
    return a.rows[0]?.first ? [a.rows[0].first] : [];
  }

  /** Step 2 → 3a/3b. On success: account, session, verified case and an inbox note for the inviter, in one transaction. */
  async verify(token: string, fatherName: string, deviceLabel: string | null): Promise<VerifyResult | null> {
    return tx(this.pool, async c => {
      const i = await this.load(c, token, true);
      if (!i) return null;
      if (this.state(i) !== 'open') return { verified: false, view: await this.view(c, i) };
      const names = await this.fatherNames(c, i.person_id);
      if (!names.some(n => sameName(n, fatherName))) {
        await c.query('update invite set attempts = attempts + 1 where id = $1', [i.id]);
        i.attempts += 1;
        return { verified: false, view: await this.view(c, i) };
      }
      if (i.kind === 'recovery') {
        // D-080: back into his existing account; the lost devices' sessions end. Lineage verification is unchanged.
        const accountId = i.person_account!;
        await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [accountId]);
        await c.query('update invite set used_at = now() where id = $1', [i.id]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'recovered_by_relative', $2, $3) on conflict do nothing`,
          [i.inviter_account_id, `person:${i.person_id}`, `recovered:${i.id}`]);
        // The account's owner is told too, in his inbox: if it was not him, he sees who issued the link and can end the
        // session and report it (security review #1). An email notice comes with the mail provider.
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'account_recovered', $2, $3) on conflict do nothing`,
          [accountId, `inviter:${i.inviter_account_id}`, `recovered_self:${i.id}`]);
        const sessionToken = newToken();
        await c.query('insert into session (account_id, token_hash, device_label) values ($1, $2, $3)', [accountId, hashToken(sessionToken), deviceLabel]);
        i.used_at = new Date();
        return { verified: true, sessionToken, view: await this.view(c, i) };
      }
      const acc = await c.query<{ id: string }>('insert into account default values returning id');
      const accountId = acc.rows[0]!.id;
      await c.query('update person set account_id = $1, life_status = $3 where id = $2', [accountId, i.person_id, 'alive']);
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
      return { verified: true, sessionToken, view: await this.view(c, i) };
    });
  }

  /** D-080: a verified relative issues a recovery link for a REGISTERED member who lost his sign-in. Returns the raw token. */
  async createRecovery(inviterAccountId: string, personId: string): Promise<string> {
    const p = await this.pool.query<{ account_id: string | null; given: string }>('select p.account_id, pn.given from person p join person_name pn on pn.person_id = p.id where p.id = $1', [personId]);
    if (!p.rows[0]?.account_id) throw new Error('not registered');
    const rec = await this.pool.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId]);
    await this.pool.query(
      `update invite set expires_at = now() where kind = 'recovery' and used_at is null and expires_at > now() and person_record_id in (select id from person_record where person_id = $1)`, [personId]);
    const token = newToken();
    await this.pool.query(
      `insert into invite (kind, person_record_id, inviter_account_id, invitee_display_name, token_hash, expires_at)
       values ('recovery', $1, $2, $3, $4, now() + make_interval(days => $5))`,
      [rec.rows[0]!.id, inviterAccountId, p.rows[0].given, hashToken(token), INVITE_DAYS],
    );
    return token;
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
