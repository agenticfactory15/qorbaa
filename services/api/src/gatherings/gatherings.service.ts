import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AccessService, IN_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { GovernanceService } from '../governance/governance.service';
import { cityLabel } from '../locations/catalog';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { normalizeName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { PolicyService } from '../policy/policy.service';
import { personOfAccount } from '../persons/persons';
import { TimelineService, shareAudience } from '../timeline/timeline.service';

// Family gatherings, first version (#30, D-118 §2). An idea and a poll before any date; the people asked are the
// organiser's confirmed relatives who joined, narrowed by a common grandfather, a city (only as the organiser may see
// it), men or women, and age (under 18 out unless he includes them). Everything the participants see of each other is
// counted, never named. The organiser may hide his name from them; the server keeps it. Nothing here is a calendar,
// a reminder or attendance management.

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const txt = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
const KINDS = ['sport', 'coffee', 'gathering', 'trip', 'other'] as const;
export const KIND_NAME: Record<string, string> = { sport: 'رياضة', coffee: 'جلسة قهوة', gathering: 'اجتماع', trip: 'رحلة', other: 'لقاء' };

export type AgeBand = 'youth' | 'middle' | 'elders';
const AGE_BANDS: AgeBand[] = ['youth', 'middle', 'elders'];
/** ages: owner's note 20 (2026-11-17): adult age bands to invite (null = every adult); minors stay a separate choice. */
export interface Target { ancestorId: string | null; city: string | null; gender: 'm' | 'f' | null; minors: boolean; ages?: AgeBand[] | null }
interface Row {
  id: string; family_id: string | null; organizer_account_id: string; organizer_person_id: string; hide_organizer: boolean; kind: string; title: string; idea: string | null;
  target: Target; invited: string[]; state: string; meet_date: string | null; meet_time: string | null; place: string | null; details: string | null; cancel_reason: string | null;
  attended: number | null; created_at: Date; updated_at: Date;
}
interface Q { id: string; ord: number; text: string; multi: boolean; options: string[] }

@Injectable()
export class GatheringsService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(TimelineService) private readonly timeline: TimelineService,
    @Inject(GovernanceService) private readonly gov: GovernanceService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {
    gov.register('gatherings.create', (a, x) => this.create(a, x[0] as Record<string, unknown>)); // #152: run again once approved
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const familyId = await this.access.activeLineageFamilyId(p.personId);
    const familyIds = await this.access.activeLineageFamilyIds(p.personId);
    const kin = (await this.kinship.engineFor(p.personId))!;
    return { ...p, accountId, familyId, familyIds, kin };
  }

  /** All ancestors of x through both parents (a gathering «عند الجد الرابع» includes his daughters' children). */
  private ancestors(kin: Kinship, x: string): Set<string> {
    const out = new Set<string>(); const st = [...kin.parents(x)];
    while (st.length) { const a = st.pop()!; if (out.has(a)) continue; out.add(a); st.push(...kin.parents(a)); }
    return out;
  }

  /** His father, grandfather… up to the eighth: the grandfathers he may gather the descendants of. */
  private nasab(kin: Kinship, me: string): string[] {
    const out: string[] = []; for (let f = kin.parents(me).find(p => kin.male(p)), n = 0; f && n < 8; f = kin.parents(f).find(p => kin.male(p)), n++) out.push(f);
    return out;
  }

  private cleanTarget(t: unknown, me: { personId: string; gender: 'm' | 'f'; kin: Kinship }): Target {
    const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
    const ancestorId = o.ancestorId === null || o.ancestorId === undefined || o.ancestorId === '' ? null : o.ancestorId;
    if (ancestorId !== null && (!isId(ancestorId) || !this.ancestors(me.kin, me.personId).has(ancestorId))) throw bad('target_invalid');
    const gender = o.gender === 'm' || o.gender === 'f' ? o.gender : null;
    // Women's gatherings are organised by women (privacy of women, D-101).
    if (gender === 'f' && me.gender !== 'f') throw bad('women_only_by_women');
    const city = cityLabel(txt(o.city).slice(0, 200));
    const ages = Array.isArray(o.ages) ? [...new Set(o.ages.filter((x): x is AgeBand => AGE_BANDS.includes(x as AgeBand)))] : [];
    return { ancestorId: ancestorId as string | null, city, gender, minors: o.minors === true, ages: ages.length && ages.length < AGE_BANDS.length ? ages : null };
  }

  /** The members a target reaches: joined, living, confirmed lineage relatives of the organiser's family, not blocked either way. */
  async targetMembers(me: { personId: string; accountId: string; familyId: string | null; kin: Kinship }, t: Target): Promise<string[]> {
    if (!me.familyId) return [];
    const rows = (await this.pool.query<{ id: string; account_id: string; gender: 'm' | 'f'; birth_year: number | null; birth_calendar: string | null; city: string | null; city_id: number | null }>(
      `select p.id, p.account_id, p.gender, p.birth_year, p.birth_calendar, p.city, p.city_id from person p
        where p.removed_at is null and p.account_id is not null and p.life_status <> 'deceased' and p.id <> $1
          and ${IN_LINEAGE_FAMILY_SQL('p.id', '$3::uuid')}
          and not exists (select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id) or (b.blocked_account_id = $2 and b.blocker_account_id = p.account_id))`,
      [me.personId, me.accountId, me.familyId])).rows;
    const now = new Date().getUTCFullYear();
    const out: string[] = [];
    for (const r of rows) {
      if (!me.kin.connected(me.personId, r.id)) continue;
      if (t.gender && r.gender !== t.gender) continue;
      if (t.ancestorId && r.id !== t.ancestorId && !this.ancestors(me.kin, r.id).has(t.ancestorId)) continue;
      const age = r.birth_year ? now - (r.birth_calendar === 'hijri_umq' ? Math.round(r.birth_year * 0.970229 + 621.5643) : r.birth_year) : null;
      if (!t.minors && age !== null && age < 18) continue;
      // Owner's note 20: an age band only as the organiser may see the birth year (a hidden year is never matched).
      if (t.ages && !(age !== null && age < 18)) {
        if (age === null || !(await this.policy.visible(me.personId, r.id, ['profile'])).has('profile')) continue;
        const b: AgeBand = age < 40 ? 'youth' : age < 60 ? 'middle' : 'elders';
        if (!t.ages.includes(b)) continue;
      }
      // A city only as the organiser may see it: a hidden city is never matched (nothing about it can be inferred).
      if (t.city) {
        if (!(await this.policy.visible(me.personId, r.id, ['city'])).has('city')) continue;
        if (normalizeName(cityLabel(r.city, r.city_id) ?? '') !== normalizeName(t.city)) continue;
      }
      out.push(r.account_id);
    }
    return out;
  }

  /** Choices for the organiser: his grandfathers, the cities he may see among his relatives, and the reach of a target. */
  async options(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const anc = this.nasab(me.kin, me.personId);
    const names = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [anc])).rows.map(x => [x.person_id, x.given]));
    const cityRows = me.familyId ? (await this.pool.query<{ id: string; city: string; city_id: number | null }>(
      `select p.id, p.city, p.city_id from person p where p.removed_at is null and p.account_id is not null and p.city is not null and p.id <> $2 and ${IN_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')}`, [me.familyId, me.personId])).rows : [];
    const cities = new Set<string>();
    for (const r of cityRows) {
      if (!(await this.policy.visible(me.personId, r.id, ['city'])).has('city')) continue;
      const label = cityLabel(r.city, r.city_id);
      if (label) cities.add(label);
    }
    const target = b.target ? this.cleanTarget(b.target, me) : { ancestorId: null, city: null, gender: null, minors: false };
    return {
      grandfathers: anc.map((id, i) => ({ id, name: names.get(id) ?? '', level: i + 1 })),
      cities: [...cities.keys()].sort(),
      reach: (await this.targetMembers(me, target)).length,
      myGender: me.gender,
    };
  }

  private cleanQuestions(v: unknown): { text: string; multi: boolean; options: string[] }[] {
    if (!Array.isArray(v) || v.length < 1 || v.length > 10) throw bad('questions_invalid');
    return v.map((q: Record<string, unknown>) => {
      const text = txt(q?.text); const options = Array.isArray(q?.options) ? (q.options as unknown[]).map(txt).filter(Boolean) : [];
      if (text.length < 3 || text.length > 200 || options.length < 2 || options.length > 8 || options.some(o => o.length > 80)) throw bad('questions_invalid');
      return { text, multi: q?.multi === true, options };
    });
  }

  /** «اقترح لقاءً»: the idea, its questions and its target; the people reached get one inbox item. */
  async create(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const title = txt(b.title), idea = txt(b.idea) || null;
    if (title.length < 3 || title.length > 120) throw bad('title_invalid');
    if (idea && idea.length > 1000) throw bad('idea_invalid');
    if (!KINDS.includes(b.kind as typeof KINDS[number])) throw bad('kind_invalid');
    const target = this.cleanTarget(b.target, me);
    const qs = this.cleanQuestions(b.questions);
    const invited = await this.targetMembers(me, target);
    if (!invited.length) throw bad('nobody_reached');
    const gated = await this.gov.gateContent(accountId, 'gatherings.create', [b], {}, { action: 'gathering', title }); // #152 D-219
    if (gated) return gated as never;
    const id = await tx(this.pool, async c => {
      const g = await c.query<{ id: string }>(
        `insert into gathering (family_id, organizer_account_id, organizer_person_id, hide_organizer, kind, title, idea, target, invited) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [me.familyId, accountId, me.personId, b.hideOrganizer === true, b.kind, title, idea, JSON.stringify(target), invited]);
      for (const [i, q] of qs.entries()) await c.query('insert into gathering_question (gathering_id, ord, text, multi, options) values ($1, $2, $3, $4, $5)', [g.rows[0]!.id, i, q.text, q.multi, q.options]);
      for (const a of invited) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'gathering', $2, $3) on conflict do nothing`, [a, `gathering:${g.rows[0]!.id}`, `gathering:${g.rows[0]!.id}:idea`]);
      return g.rows[0]!.id;
    });
    return { id, reached: invited.length };
  }

  private async row(id: unknown): Promise<Row> {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const r = (await this.pool.query<Row>('select *, meet_date::text as meet_date from gathering where id = $1', [id])).rows[0];
    if (!r) throw new NotFoundException({ error: 'not_found' });
    return r;
  }
  private canSee(r: Row, accountId: string) { return r.organizer_account_id === accountId || r.invited.includes(accountId); }

  /** Organiser's name for the participants, unless he hid it. */
  private async organizer(r: Row, me: { personId: string; kin: Kinship; accountId: string }): Promise<{ name: string; title: string | null; personId?: string; gender?: 'm' | 'f'; canMessage?: boolean }> {
    if (r.organizer_account_id === me.accountId) return { name: 'أنت', title: null };
    if (r.hide_organizer) return { name: 'أحد أقاربك', title: null };
    const row = (await this.pool.query<{ given: string; gender: 'm' | 'f' }>('select pn.given, p.gender from person_name pn join person p on p.id = pn.person_id where pn.person_id = $1', [r.organizer_person_id])).rows[0];
    const n = row?.given ?? '';
    // «راسله» (named): only when he did not hide his name, and only when the server says this viewer may write to him.
    const canMessage = (await this.policy.messageable(me.personId, [r.organizer_person_id])).has(r.organizer_person_id);
    return { name: n, title: me.kin.title(me.personId, r.organizer_person_id), personId: r.organizer_person_id, gender: row?.gender, canMessage };
  }

  async list(accountId: string) {
    const me = await this.me(accountId);
    const rows = (await this.pool.query<Row>(
      `select *, meet_date::text as meet_date from gathering
        where (family_id = any($1::uuid[]) or family_id is null)
          and (organizer_account_id = $2 or $2 = any(invited))
        order by created_at desc limit 50`, [me.familyIds, accountId])).rows;
    const answered = new Set((await this.pool.query<{ gathering_id: string }>('select gathering_id from gathering_response where account_id = $1', [accountId])).rows.map(x => x.gathering_id));
    const out = [];
    for (const r of rows) out.push({ id: r.id, kind: r.kind, kindName: KIND_NAME[r.kind], title: r.title, state: r.state, date: r.meet_date, createdAt: r.created_at.toISOString(), organizer: await this.organizer(r, me), mine: r.organizer_account_id === accountId, answered: answered.has(r.id), invited: r.invited.length });
    return out;
  }

  async view(accountId: string, id: string) {
    const me = await this.me(accountId);
    const r = await this.row(id);
    if (!this.canSee(r, accountId)) throw new NotFoundException({ error: 'not_found' });
    const qs = (await this.pool.query<Q>('select id, ord, text, multi, options from gathering_question where gathering_id = $1 order by ord', [r.id])).rows;
    const ans = (await this.pool.query<{ question_id: string; account_id: string; choices: number[] }>('select question_id, account_id, choices from gathering_answer where question_id = any($1::uuid[])', [qs.map(q => q.id)])).rows;
    const resp = (await this.pool.query<{ account_id: string; help: boolean; name_to_organizer: boolean; coming: string | null }>('select account_id, help, name_to_organizer, coming from gathering_response where gathering_id = $1', [r.id])).rows;
    const mine = r.organizer_account_id === accountId;
    let helpers: string[] = [];
    if (mine) {
      // Only those who chose to show their name, and only to the organiser.
      const ids = resp.filter(x => x.help && x.name_to_organizer).map(x => x.account_id);
      helpers = (await this.pool.query<{ given: string }>('select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = any($1::uuid[])', [ids])).rows.map(x => x.given);
    }
    const t = r.target;
    const ancName = t.ancestorId ? (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [t.ancestorId])).rows[0]?.given ?? null : null;
    return {
      id: r.id, kind: r.kind, kindName: KIND_NAME[r.kind], title: r.title, idea: r.idea, state: r.state, mine, hideOrganizer: r.hide_organizer,
      organizer: await this.organizer(r, me),
      target: { ancestor: ancName, city: t.city, gender: t.gender, minors: t.minors, ages: t.ages ?? null, invited: r.invited.length },
      when: r.state === 'idea' ? null : { date: r.meet_date, time: r.meet_time, place: r.state === 'cancelled' ? null : r.place, details: r.details },
      cancelReason: r.cancel_reason, attended: r.attended,
      questions: qs.map(q => ({ id: q.id, text: q.text, multi: q.multi, options: q.options, counts: q.options.map((_, i) => ans.filter(a => a.question_id === q.id && a.choices.includes(i)).length), mine: ans.find(a => a.question_id === q.id && a.account_id === accountId)?.choices ?? null })),
      responses: resp.length, help: resp.filter(x => x.help).length, helpers,
      coming: { yes: resp.filter(x => x.coming === 'yes').length, maybe: resp.filter(x => x.coming === 'maybe').length, no: resp.filter(x => x.coming === 'no').length },
      me: resp.find(x => x.account_id === accountId) ?? null,
      share: mine ? (await this.timeline.mine(accountId, 'gathering', [r.id])).get(r.id) ?? null : null,
    };
  }

  /** A participant's answers (and «سأساعد في التنظيم», «سأحضر»); answering again replaces them. */
  async answer(accountId: string, id: string, b: Record<string, unknown>) {
    const r = await this.row(id);
    if (!r.invited.includes(accountId)) throw new NotFoundException({ error: 'not_found' });
    if (r.state === 'cancelled' || r.state === 'done') throw new ConflictException({ error: 'closed' });
    const qs = (await this.pool.query<Q>('select id, multi, options from gathering_question where gathering_id = $1', [r.id])).rows;
    const answers = Array.isArray(b.answers) ? b.answers as { questionId?: unknown; choices?: unknown }[] : [];
    const coming = b.coming === 'yes' || b.coming === 'maybe' || b.coming === 'no' ? b.coming : null;
    if (coming && r.state !== 'confirmed') throw bad('not_confirmed');
    await tx(this.pool, async c => {
      for (const a of answers) {
        const q = qs.find(x => x.id === a.questionId);
        const ch = Array.isArray(a.choices) ? [...new Set((a.choices as unknown[]).map(Number))] : [];
        if (!q || !ch.length || ch.some(i => !Number.isInteger(i) || i < 0 || i >= q.options.length) || (!q.multi && ch.length > 1)) throw bad('answer_invalid');
        await c.query(`insert into gathering_answer (question_id, account_id, choices) values ($1, $2, $3) on conflict (question_id, account_id) do update set choices = excluded.choices, answered_at = now()`, [q.id, accountId, ch]);
      }
      await c.query(`insert into gathering_response (gathering_id, account_id, help, name_to_organizer, coming) values ($1, $2, $3, $4, $5)
                     on conflict (gathering_id, account_id) do update set help = excluded.help, name_to_organizer = excluded.name_to_organizer, coming = coalesce(excluded.coming, gathering_response.coming), updated_at = now()`,
        [r.id, accountId, b.help === true, b.help === true && b.nameToOrganizer === true, coming]);
    });
    return this.view(accountId, r.id);
  }

  /** «انسحب»: his answers and response are removed. */
  async withdraw(accountId: string, id: string) {
    const r = await this.row(id);
    if (!r.invited.includes(accountId)) throw new NotFoundException({ error: 'not_found' });
    await tx(this.pool, async c => {
      await c.query('delete from gathering_answer where account_id = $1 and question_id in (select id from gathering_question where gathering_id = $2)', [accountId, r.id]);
      await c.query('delete from gathering_response where account_id = $1 and gathering_id = $2', [accountId, r.id]);
    });
    return this.view(accountId, r.id);
  }

  private async own(accountId: string, id: string) {
    const r = await this.row(id);
    if (r.organizer_account_id !== accountId) throw new ForbiddenException({ error: 'not_allowed' });
    return r;
  }
  private async notify(c: { query: Pool['query'] }, r: Row, what: string) {
    for (const a of r.invited) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'gathering', $2, $3) on conflict do nothing`, [a, `gathering:${r.id}`, `gathering:${r.id}:${what}`]);
  }

  /** From idea to a confirmed meeting (date, time, place, details), or an update of it; the invited are told once. */
  async confirm(accountId: string, id: string, b: Record<string, unknown>) {
    const r = await this.own(accountId, id);
    if (r.state === 'cancelled' || r.state === 'done') throw new ConflictException({ error: 'closed' });
    const date = txt(b.date), time = txt(b.time) || null, place = txt(b.place), details = txt(b.details) || null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || Date.parse(date) < Date.now() - 86400_000) throw bad('date_invalid');
    if (place.length < 2 || place.length > 200 || (time?.length ?? 0) > 40 || (details?.length ?? 0) > 1000) throw bad('place_invalid');
    await tx(this.pool, async c => {
      await c.query(`update gathering set state = 'confirmed', meet_date = $2, meet_time = $3, place = $4, details = $5, updated_at = now() where id = $1`, [r.id, date, time, place, details]);
      await this.notify(c, r, `confirmed:${date}:${place}`);
    });
    return this.view(accountId, r.id);
  }

  async cancel(accountId: string, id: string, reasonIn: unknown) {
    const r = await this.own(accountId, id);
    if (r.state === 'cancelled' || r.state === 'done') throw new ConflictException({ error: 'closed' });
    const reason = txt(reasonIn);
    if (reason.length < 3) throw bad('reason_required');
    await tx(this.pool, async c => {
      await c.query(`update gathering set state = 'cancelled', cancel_reason = $2, updated_at = now() where id = $1`, [r.id, reason]);
      await this.notify(c, r, 'cancelled');
    });
    return this.view(accountId, r.id);
  }

  /** «تم اللقاء»: optionally how many came, and a card in the timeline if he chooses (#32; no place, no names). */
  async done(accountId: string, id: string, b: Record<string, unknown>) {
    const r = await this.own(accountId, id);
    if (r.state !== 'confirmed') throw new ConflictException({ error: 'not_confirmed' });
    const attended = b.attended === undefined || b.attended === null || b.attended === '' ? null : Number(b.attended);
    if (attended !== null && (!Number.isInteger(attended) || attended < 0 || attended > 5000)) throw bad('attended_invalid');
    const audience = shareAudience(b.share);
    await tx(this.pool, async c => {
      await c.query(`update gathering set state = 'done', attended = $2, updated_at = now() where id = $1`, [r.id, attended]);
      if (audience) await this.timeline.share(c, 'gathering', r.id, accountId, audience);
    });
    return this.view(accountId, r.id);
  }

  /**
   * Encouragement (#30): gatherings held in his family lately, counted by kind, with no names, places or dates; and
   * his own past ones with their titles. A count under two is not shown, so no single meeting can be pointed at.
   */
  async summary(accountId: string) {
    const me = await this.me(accountId);
    const rows = me.familyIds.length ? (await this.pool.query<{ kind: string; n: number }>(
      `select kind, count(*)::int as n from gathering where family_id = any($1::uuid[]) and state = 'done' and updated_at > now() - interval '180 days' group by kind`, [me.familyIds])).rows : [];
    const total = rows.reduce((s, x) => s + x.n, 0);
    const mine = (await this.pool.query<{ id: string; title: string; kind: string }>(
      `select id, title, kind from gathering where (family_id = any($1::uuid[]) or family_id is null) and state = 'done' and (organizer_account_id = $2 or $2 = any(invited)) order by updated_at desc limit 5`, [me.familyIds, accountId])).rows;
    return {
      lately: total >= 2 ? { total, byKind: rows.map(x => ({ kind: x.kind, name: KIND_NAME[x.kind], n: x.n })) } : null,
      mine: mine.map(x => ({ id: x.id, title: x.title, kindName: KIND_NAME[x.kind] })),
    };
  }

  /** «ادعُه إلى لقاء» from a relative's page: the nearest grandfather they share, to prefill the target. */
  async commonGrandfather(accountId: string, personId: string) {
    const me = await this.me(accountId);
    if (!isId(personId) || !me.kin.connected(me.personId, personId)) throw new NotFoundException({ error: 'not_found' });
    const theirs = this.ancestors(me.kin, personId); theirs.add(personId);
    const g = this.nasab(me.kin, me.personId).find(a => theirs.has(a)) ?? null;
    return { ancestorId: g, name: g ? (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [g])).rows[0]?.given ?? null : null };
  }
}
