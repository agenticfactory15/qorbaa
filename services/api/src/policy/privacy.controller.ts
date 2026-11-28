import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { cityLabel } from '../locations/catalog';
import { hiddenFrom, type Presence } from './presence';
import { PRIVACY_AUDIENCES as AUDIENCES, PRIVACY_FIELDS as FIELDS, type PrivacyField as SettingField } from './family-privacy';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { SessionsService } from '../identity/sessions.service';
import { KinshipService } from '../kinship/kinship.service';
import { changeSet, personOfAccount } from '../persons/persons';
import { allowed, PolicyService, type Audience, type Field } from './policy.service';
import { limitedRelatives } from '../persons/limited-relatives';

// «خصوصيتي» (UX-SPEC §9), a relative's personal fields through the policy (NFR-020), silent block (FR-076),
// and the aggregate «اتصل»/«واتساب» counter (D-081).
@Controller()
export class PrivacyController {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(KinshipService) private readonly kinship: KinshipService,
  ) {}

  private async me(req: Request) {
    const s = await this.sessions.require(req);
    const p = await personOfAccount(this.pool, s.accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    return { accountId: s.accountId, ...p };
  }

  @Get('privacy')
  async get(@Req() req: Request) {
    const me = await this.me(req);
    const blocked = await this.pool.query<{ person_id: string; given: string }>(
      `select p.id as person_id, pn.given from block b join person p on p.account_id = b.blocked_account_id join person_name pn on pn.person_id = p.id
        where b.blocker_account_id = $1 order by b.created_at`, [me.accountId]);
    const preference = (await this.pool.query<Record<`${SettingField}_audience`, Audience> & { own: Record<`${SettingField}_audience`, Audience | null> | null; presence: Presence | null; own_presence: Presence | null }>(
      `select e.profile_audience, e.media_audience, e.messaging_audience, e.phone_audience, e.city_audience,
              e.presence_audience as presence, s.presence_audience as own_presence, to_jsonb(s) as own
         from effective_person_privacy e left join privacy_setting s on s.person_id = e.person_id where e.person_id = $1`, [me.personId],
    )).rows[0]!;
    return {
      audiences: Object.fromEntries(FIELDS.map(field => [field, preference[`${field}_audience`]])),
      options: AUDIENCES.filter(a => a !== 'mahrams_women' || me.gender === 'f'),
      reach: await this.policy.reach(me.personId),
      blocked: blocked.rows.map(b => ({ personId: b.person_id, name: b.given })),
      // D-154: a woman chooses who sees her name in the tree.
      presence: preference.presence,
      inherited: { ...Object.fromEntries(FIELDS.map(field => [field, preference.own?.[`${field}_audience`] == null])), presence: preference.own_presence === null },
      // Legacy preference retained for existing clients and stored data.
      kunya: me.gender === 'f' ? (await this.pool.query<{ kunya: string | null; on: boolean | null }>(
        'select pn.kunya, s.kunya_public as on from person_name pn left join privacy_setting s on s.person_id = pn.person_id where pn.person_id = $1', [me.personId])).rows.map(r => ({ value: r.kunya, public: !!r.on }))[0] ?? null : null,
    };
  }

  @Put('privacy/presence')
  async presence(@Req() req: Request, @Body() b: { audience?: unknown }) {
    const me = await this.me(req);
    if (me.gender !== 'f') throw new BadRequestException({ error: 'women_only' });
    if (b?.audience !== null && !['verified', 'close', 'mahrams_women'].includes(b?.audience as string)) throw new BadRequestException({ error: 'audience_invalid' });
    await tx(this.pool, async c => {
      await c.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [me.personId]);
      await c.query('update privacy_setting set presence_audience = $2, updated_at = now() where person_id = $1', [me.personId, b.audience]);
      await changeSet(c, me.accountId, 'privacy.presence', { person: me.personId, audience: b.audience });
    });
    return this.get(req);
  }

  /** Legacy D-147 setting. Tree labels follow D-154. */
  @Put('privacy/kunya')
  async kunya(@Req() req: Request, @Body() b: { public?: unknown; value?: unknown }) {
    const me = await this.me(req);
    if (me.gender !== 'f') throw new BadRequestException({ error: 'women_only' });
    if (typeof b?.public !== 'boolean') throw new BadRequestException({ error: 'value_invalid' });
    const value = typeof b.value === 'string' ? b.value.replace(/\s+/g, ' ').trim() : undefined;
    if (value !== undefined && (value.length > 40 || /[<>{}0-9]/.test(value))) throw new BadRequestException({ error: 'kunya_invalid' });
    await tx(this.pool, async c => {
      if (value !== undefined) await c.query('update person_name set kunya = $2 where person_id = $1', [me.personId, value || null]);
      const k = (await c.query<{ kunya: string | null }>('select kunya from person_name where person_id = $1', [me.personId])).rows[0]?.kunya;
      if (b.public && !k) throw new BadRequestException({ error: 'kunya_missing' });
      await c.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [me.personId]);
      await c.query('update privacy_setting set kunya_public = $2, updated_at = now() where person_id = $1', [me.personId, b.public]);
      await changeSet(c, me.accountId, 'privacy.kunya', { person: me.personId, public: b.public });
    });
    return this.get(req);
  }

  @Put('privacy')
  async set(@Req() req: Request, @Body() b: { field?: unknown; audience?: unknown }) {
    const me = await this.me(req);
    if (!FIELDS.includes(b?.field as SettingField)) throw new BadRequestException({ error: 'field_invalid' });
    if ((b?.audience !== null && !AUDIENCES.includes(b?.audience as Audience)) || (b.audience === 'mahrams_women' && me.gender !== 'f')) throw new BadRequestException({ error: 'audience_invalid' });
    const field = b.field as SettingField;
    await tx(this.pool, async c => {
      await c.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [me.personId]);
      await c.query(`update privacy_setting set ${field}_audience = $2, updated_at = now() where person_id = $1`, [me.personId, b.audience]);
      await changeSet(c, me.accountId, `privacy.${field}`, { person: me.personId, audience: b.audience });
    });
    return this.get(req);
  }

  /** A relative's page: lineage for every verified relative; personal fields only as their owner allows. */
  @Get('persons/:id/profile')
  async profile(@Req() req: Request, @Param('id') id: string) {
    const me = await this.me(req);
    if (!/^[0-9a-f-]{36}$/.test(id) || !(await this.kinship.connected(me.personId, id))) throw new NotFoundException({ error: 'not_found' });
    const kin = await this.kinship.engineFor(me.personId);
    if (kin && (await hiddenFrom(this.pool, kin, me.personId, [id])).size) throw new NotFoundException({ error: 'not_found' }); // D-101
    const FIELDS_SHOWN: Field[] = ['profile', 'phone', 'city', 'messaging'];
    let vis = await this.policy.visible(me.personId, id, FIELDS_SHOWN);
    type Row = { given: string; account_id: string | null; birth_calendar: string | null; birth_year: number | null; city: string | null; city_id: number | null; phone_e164: string | null; life_status: string };
    const load = async (pid: string) => (await this.pool.query<Row>(
      `select pn.given, p.account_id, p.birth_calendar, p.birth_year, p.city, p.city_id, p.phone_e164, p.life_status from person p join person_name pn on pn.person_id = p.id where p.id = $1`, [pid])).rows[0]!;
    let r = await load(id);
    let linked = false;
    // One card per person: a record linked to her own record in her family shows that record's details, by that owner's
    // audiences, judged on the engine that joins the two families. A veiled woman gives nothing (D-154, same as the tree).
    if (!r.account_id && id !== me.personId) {
      const scope = await limitedRelatives(this.pool, me.personId, me.accountId);
      const other = scope.linkedRecords.get(id), engine = other && scope.engines.get(other.id);
      if (other && engine && other.registered) {
        if (other.veiled) throw new NotFoundException({ error: 'not_found' });
        const subject = await this.policy.subject(other.id);
        if (subject) {
          const blocked = await this.policy.blockedEither(me.accountId, subject.accountId);
          vis = new Set(FIELDS_SHOWN.filter(f => allowed(engine, me.personId, me.gender, subject, f, blocked)));
          r = await load(other.id); linked = true;
        }
      }
    }
    const mine = id === me.personId;
    const blockedByMe = !linked && !!r.account_id && !!(await this.pool.query('select 1 from block where blocker_account_id = $1 and blocked_account_id = $2', [me.accountId, r.account_id])).rowCount;
    return {
      personId: id,
      name: r.given,
      registered: !!r.account_id,
      birth: vis.has('profile') && r.birth_year ? { calendar: r.birth_calendar, year: r.birth_year } : null,
      city: vis.has('city') ? cityLabel(r.city, r.city_id) : null,
      phone: vis.has('phone') && r.life_status !== 'deceased' ? r.phone_e164 : null,
      canBlock: !mine && !linked && !!r.account_id,
      blockedByMe,
    };
  }

  @Post('blocks')
  @HttpCode(200)
  async block(@Req() req: Request, @Body() b: { personId?: unknown }) {
    const me = await this.me(req);
    const id = typeof b?.personId === 'string' ? b.personId : '';
    if (!/^[0-9a-f-]{36}$/.test(id) || !(await this.kinship.connected(me.personId, id))) throw new NotFoundException({ error: 'not_found' });
    const t = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [id])).rows[0];
    if (!t?.account_id || t.account_id === me.accountId) throw new BadRequestException({ error: 'cannot_block' });
    await tx(this.pool, async c => {
      const ins = await c.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2) on conflict do nothing', [me.accountId, t.account_id]);
      if (ins.rowCount) await c.query(`insert into block_audit (blocker_account_id, blocked_account_id, action) values ($1, $2, 'block')`, [me.accountId, t.account_id]);
    });
    return { blocked: true }; // the blocked person is never told (FR-076)
  }

  @Delete('blocks/:personId')
  async unblock(@Req() req: Request, @Param('personId') id: string) {
    const me = await this.me(req);
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    await tx(this.pool, async c => {
      const del = await c.query('delete from block where blocker_account_id = $1 and blocked_account_id = (select account_id from person where id = $2)', [me.accountId, id]);
      if (del.rowCount) await c.query(`insert into block_audit (blocker_account_id, blocked_account_id, action) select $1, account_id, 'unblock' from person where id = $2`, [me.accountId, id]);
    });
    return { blocked: false };
  }

  /** D-081: aggregate taps only, never who tapped or for whom. */
  @Post('metrics/tap')
  @HttpCode(204)
  async tap(@Req() req: Request, @Body() b: { kind?: unknown }) {
    await this.sessions.require(req);
    if (b?.kind !== 'call' && b?.kind !== 'whatsapp') throw new BadRequestException({ error: 'kind_invalid' });
    await this.pool.query(`insert into metric_daily (key, count) values ($1, 1) on conflict (day, key) do update set count = metric_daily.count + 1`, [`tap_${b.kind}`]);
  }
}
