import { Inject, Injectable } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { sameName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { hashToken, looksLikeToken, newToken } from './tokens';
import { signInSaved } from '../persons/persons';
import { announceJoin } from '../persons/cross-family-join';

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
  canStartFamily?: boolean;
  attemptsLeft: number;
  /** He opened this person's place before and has not saved a sign-in yet: the link brings him back. */
  returning: boolean;
  /** Owner, 2026-11-25: «husband» when her father is not in the tree: she is asked her husband's first name instead. Left out when it is the father. */
  checkWith?: 'husband';
}

interface InviteRow {
  id: string;
  kind: InviteKind;
  person_id: string;
  person_account: string | null;
  person_saved: boolean;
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
      `select i.id, i.kind, pr.person_id, p.account_id as person_account, ${signInSaved('p.account_id')} as person_saved, i.inviter_account_id, i.invitee_display_name,
              i.expires_at, i.used_at, i.declined_at, i.attempts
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
    const check = this.state(i) === 'open' ? await this.checkNames(c, i.person_id) : null;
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
      ...(check?.about === 'husband' ? { checkWith: 'husband' as const } : {}),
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
         join relation r on r.to_record = cr.id and r.type = 'PARENT_OF' and r.status = 'confirmed' and not r.limited_family_link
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

  /** A woman's husband's given names, from confirmed marriages in the tree (the check when her father was never entered). */
  private async husbandNames(c: Pool | PoolClient, personId: string): Promise<string[]> {
    const r = await c.query<{ given: string }>(
      `select distinct hpn.given
         from person me
         join person_record mr on mr.person_id = me.id
         join relation r on r.type = 'SPOUSE_OF' and r.status = 'confirmed' and not r.limited_family_link and (r.from_record = mr.id or r.to_record = mr.id)
         join person_record hr on hr.id = case when r.from_record = mr.id then r.to_record else r.from_record end
         join person h on h.id = hr.person_id and h.gender = 'm' and h.removed_at is null and h.id <> me.id
         join person_name hpn on hpn.person_id = h.id
        where me.id = $1 and me.gender = 'f'`, [personId]);
    return r.rows.map(x => x.given);
  }

  /** What the check asks for and what answers it: the father's first name; for a woman whose father is not in the tree, her husband's. */
  private async checkNames(c: Pool | PoolClient, personId: string): Promise<{ about: 'father' | 'husband'; names: string[] }> {
    const father = await this.fatherNames(c as PoolClient, personId);
    if (father.length) return { about: 'father', names: father };
    const husband = await this.husbandNames(c, personId);
    return husband.length ? { about: 'husband', names: husband } : { about: 'father', names: [] };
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
      const { names } = await this.checkNames(c, i.person_id);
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
      if (i.kind === 'personal') {
        await c.query(
          `with candidate_family as (
             select m.group_id
             from membership m
             join kin_group g on g.id = m.group_id
             where m.person_id = $3::uuid and m.status = 'active' and m.basis = 'lineage'
               and g.kind = 'family' and g.archived_at is null and g.merged_into is null
           ), single_family as (
             select group_id from candidate_family
             where (select count(*) from candidate_family) = 1
           )
           insert into personal_invite_join_evidence
             (invite_id, inviter_account_id, joined_person_id, joined_account_id, family_id)
           select $1::uuid, $2::uuid, $3::uuid, $4::uuid, f.group_id
           from single_family f
           where $2::uuid <> $4::uuid
             and exists (
               select 1 from person p
               join account a on a.id = p.account_id and a.status = 'active'
               join membership m on m.person_id = p.id
               where p.account_id = $2::uuid and p.removed_at is null
                 and m.group_id = f.group_id and m.status = 'active'
             )
             and not exists (
               select 1 from verification_case v
               where v.target_person_id = $3::uuid and v.state = 'verified'
             )
             and not exists (
               select 1 from identity_link l
               where l.state = 'applied' and (l.from_person_id = $3::uuid or l.to_person_id = $3::uuid)
             )
           on conflict do nothing`,
          [i.id, i.inviter_account_id, i.person_id, accountId],
        );
      }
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
