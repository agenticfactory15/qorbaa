import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { allowed, type Audience, type Subject } from '../policy/policy.service';
import { hiddenFrom } from '../policy/presence';
import { personOfAccount } from '../persons/persons';

// «التعديلات» in «عائلتي»: a read-only timeline of the changes that were EXECUTED in the viewer's family (change_set.executed_at
// and family_id, migration 055). Every visibility decision is made here, on the server: the target, the actor, each value,
// the reason and the kinship description are checked separately, and what the viewer may not see is replaced or left out.
// The kinship shown is computed now (editor to edited person), never at the time of the edit. audit_log is never read.

const PAGE = 20;
const SCAN = 40;
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type KinScope = 'self' | 'immediate' | 'close' | 'distant' | 'unknown';
export interface FamilyChange {
  id: string; kind: string; label: string; at: string; state: 'applied' | 'reverted';
  /** The person changed. `personId` (and so the link) is present only when the viewer may see him. */
  person: { personId: string | null; name: string } | null;
  /** Who made the change; `personId` only when allowed. Null when the change was not made by a member. */
  actor: { personId: string | null; name: string } | null;
  /** «صلة القرابة الحالية»: the editor's relation to the edited person, as it is now. */
  kinship: { scope: KinScope; scopeLabel: string; title: string | null } | null;
  details: { diff: { field: string; before: string; after: string }[]; reason: string | null; revertedAt: string | null };
}
export interface FamilyChanges { familyId: string | null; items: FamilyChange[]; next: string | null }

const LABEL: Record<string, string> = {
  'relative.add_father': 'إضافة أب', 'relative.add_mother': 'إضافة أم', 'relative.add_son': 'إضافة ابن', 'relative.add_daughter': 'إضافة بنت',
  'relative.add_brother': 'إضافة أخ', 'relative.add_sister': 'إضافة أخت', 'relative.add_wife': 'إضافة زوجة', 'relative.add_husband': 'إضافة زوج',
  'relative.add_milk_mother': 'إضافة أم من الرضاع', 'relative.link_milk_mother': 'ربط أم من الرضاع', 'relative.set_mother': 'تحديد الأم',
  'relative.family_reference': 'ربط قريب بعائلته', 'relative.family_leave': 'إخراج قريب من العائلة',
  'person.facts': 'تعديل بيانات شخص', 'person.remove': 'حذف شخص من الشجرة', remove_person: 'حذف شخص من الشجرة',
  identity_link: 'دمج شخصين مكررين', 'profile.birth': 'تعديل سنة الميلاد', 'profile.name_details': 'تعديل الكنية واللقب',
  'profile.add_maternal_uncle': 'إضافة خال', 'change.revert': 'تراجع عن تعديل',
  gedcom_import: 'استيراد ملف شجرة', gedcom_rollback: 'التراجع عن استيراد', founding_import: 'الاستيراد التأسيسي', tree_prune: 'تنظيف شجرة مستوردة',
};
const labelOf = (kind: string) => LABEL[kind] ?? (kind.startsWith('profile.add_') || kind.startsWith('relative.add_') ? 'إضافة قريب' : 'تعديل في الشجرة');
const BULK = new Set(['gedcom_import', 'gedcom_rollback', 'founding_import', 'tree_prune']);
const SCOPE_LABEL: Record<KinScope, string> = { self: 'نفسه', immediate: 'أسرته المباشرة', close: 'أقاربه القريبون', distant: 'أقاربه البعيدون', unknown: 'صلة غير محددة' };
const AR = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);

interface Row { id: string; kind: string; state: 'applied' | 'reverted'; reason: string | null; payload: Record<string, unknown>; author: string | null; target: string | null; ts: string; at: Date }
interface PersonRow { id: string; gender: 'm' | 'f'; account_id: string | null; removed: boolean; given: string | null; family: string | null; deceased: boolean }

/** The pure comparison: only an allow-list of fields recorded in both the before and the after of the change; never the phone. */
export function safeDiff(kind: string, payload: Record<string, unknown>): { field: string; before: string; after: string }[] {
  const b = payload.before as Record<string, unknown> | undefined, a = payload.after as Record<string, unknown> | undefined;
  if (!b || !a || typeof b !== 'object' || typeof a !== 'object') return [];
  const out: { field: string; before: string; after: string }[] = [];
  const text = (v: unknown) => (v === null || v === '' ? '—' : String(v));
  const year = (cal: unknown, y: unknown) => (typeof cal === 'string' && Number.isInteger(y) && (cal === 'greg' || cal === 'hijri_umq') ? `${AR(y as number)} ${cal === 'greg' ? 'م' : 'هـ'}` : undefined);
  const names = (kind === 'person.facts' ? [['given', 'الاسم'], ['family', 'العائلة'], ['kunya', 'الكنية'], ['nickname', 'اللقب']] : [['kunya', 'الكنية'], ['nickname', 'اللقب']]) as [string, string][];
  const nb = (kind === 'person.facts' ? b.names : b) as Record<string, unknown> | undefined;
  const na = (kind === 'person.facts' ? a.names : a) as Record<string, unknown> | undefined;
  if (kind === 'person.facts') {
    const life = { alive: 'حي', deceased: 'متوفى', unknown: 'غير معروف' } as Record<string, string>;
    if (typeof a.life_status === 'string' && typeof b.life_status === 'string' && a.life_status !== b.life_status && life[a.life_status] && life[b.life_status]) {
      out.push({ field: 'الحالة', before: life[b.life_status]!, after: life[a.life_status]! });
    }
    for (const [k, label] of [['birth', 'الميلاد'], ['death', 'الوفاة']] as const) {
      if (a[k] === undefined) continue; // not recorded as a change
      const before = year(b[`${k}_calendar`], b[`${k}_year`]) ?? (b[`${k}_year`] === null ? '—' : undefined);
      const nv = a[k] as { calendar?: unknown; year?: unknown } | null;
      const after = nv === null ? '—' : year(nv?.calendar, nv?.year);
      if (before !== undefined && after !== undefined && before !== after) out.push({ field: label, before, after });
    }
    if (a.city !== undefined && (typeof a.city === 'string' || a.city === null) && (typeof b.city === 'string' || b.city === null) && a.city !== b.city) out.push({ field: 'المدينة', before: text(b.city), after: text(a.city) });
  }
  if (nb && na && typeof nb === 'object' && typeof na === 'object') {
    for (const [k, label] of names) {
      const x = nb[k], y = na[k];
      // A part that was not part of the edit is not recorded (undefined): skipped, never guessed.
      if (y === undefined || x === undefined || !(typeof x === 'string' || x === null) || !(typeof y === 'string' || y === null) || x === y) continue;
      out.push({ field: label, before: text(x), after: text(y) });
    }
  }
  return out;
}

/** «عمّه»: the engine's second-person title turned to the editor's third person. */
const his = (title: string, male: boolean) => title.replace(/ك(?=\s|[،.()]|$)/g, male ? 'ه' : 'ها');

@Injectable()
export class FamilyLogService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  /** The families the viewer belongs to (his own active memberships), lineage first. */
  private async familiesOf(personId: string): Promise<string[]> {
    const r = await this.pool.query<{ id: string }>(
      `select g.id from membership m join kin_group g on g.id = m.group_id and g.kind = 'family' and g.archived_at is null and g.merged_into is null
        where m.person_id = $1 and m.status = 'active' order by (m.basis = 'lineage') desc, g.id`, [personId]);
    return r.rows.map(x => x.id);
  }

  async list(accountId: string, o: { cursor?: unknown; family?: unknown }): Promise<FamilyChanges> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const mine = await this.familiesOf(me.personId);
    // The family comes from the viewer's own membership; a family id from the client counts only among his own.
    if (o.family !== undefined && o.family !== null && o.family !== '' && (typeof o.family !== 'string' || !mine.includes(o.family))) throw new ForbiddenException({ error: 'not_in_family' });
    const family = typeof o.family === 'string' && o.family ? o.family : mine[0];
    if (!family) return { familyId: null, items: [], next: null };
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) return { familyId: family, items: [], next: null };
    let after: { ts: string; id: string } | null = null;
    if (typeof o.cursor === 'string' && o.cursor) {
      try {
        const [ts, id] = JSON.parse(Buffer.from(o.cursor, 'base64url').toString()) as [string, string];
        if (typeof ts !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:?\d\d)?$/.test(ts) || typeof id !== 'string' || !ID.test(id)) throw new Error('bad');
        after = { ts, id };
      } catch { throw new NotFoundException({ error: 'cursor_invalid' }); }
    }
    const items: FamilyChange[] = [];
    let last: { ts: string; id: string } | null = null;
    let more = false;
    for (;;) {
      const rows = await this.rows(family, after, SCAN);
      if (!rows.length) { more = false; break; }
      const built = await this.build(me.personId, kin, rows);
      let stoppedAt = -1;
      for (let i = 0; i < rows.length; i++) {
        const item = built.get(rows[i]!.id);
        if (item) items.push(item);
        if (items.length >= PAGE) { stoppedAt = i; break; }
      }
      const cut = stoppedAt >= 0 ? rows[stoppedAt]! : rows[rows.length - 1]!;
      last = { ts: cut.ts, id: cut.id };
      if (stoppedAt >= 0) { more = stoppedAt < rows.length - 1 || rows.length === SCAN; break; }
      if (rows.length < SCAN) { more = false; break; }
      after = last;
    }
    return { familyId: family, items, next: more && last ? Buffer.from(JSON.stringify([last.ts, last.id])).toString('base64url') : null };
  }

  private static toRow(x: { id: string; kind: string; state: 'applied' | 'reverted'; reason: string | null; payload_json: Record<string, unknown> | null; author_account_id: string | null; target_person_id: string | null; ts: string; executed_at: Date }): Row {
    return { id: x.id, kind: x.kind, state: x.state, reason: x.reason, payload: x.payload_json ?? {}, author: x.author_account_id, target: x.target_person_id, ts: x.ts, at: x.executed_at };
  }

  /** Executed changes of the family, newest first, strictly after the cursor on (executed_at, id): no repeats, no gaps. */
  private async rows(family: string, after: { ts: string; id: string } | null, n: number): Promise<Row[]> {
    const r = await this.pool.query(
      `select id, kind, state, reason, payload_json, author_account_id, target_person_id, executed_at::text as ts, executed_at
         from change_set
        where family_id = $1 and executed_at is not null and state in ('applied', 'reverted') and kind not like 'privacy.%'
          and ($2::timestamptz is null or (executed_at, id) < ($2::timestamptz, $3::uuid))
        order by executed_at desc, id desc limit $4`, [family, after?.ts ?? null, after?.id ?? null, n]);
    return r.rows.map(FamilyLogService.toRow);
  }

  /** One event exactly as this viewer may read it (ticket #147, reports on edits): null when it is not in his family or nothing of it may be shown to him. */
  async find(accountId: string, changeId: unknown): Promise<(FamilyChange & { familyId: string }) | null> {
    if (typeof changeId !== 'string' || !ID.test(changeId)) return null;
    const me = await personOfAccount(this.pool, accountId);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    if (!me || !kin) return null;
    const r = await this.pool.query(
      `select id, kind, state, reason, payload_json, author_account_id, target_person_id, executed_at::text as ts, executed_at, family_id
         from change_set where id = $1 and executed_at is not null and state in ('applied', 'reverted') and kind not like 'privacy.%' and family_id is not null`, [changeId]);
    const x = r.rows[0];
    if (!x || !(await this.familiesOf(me.personId)).includes(x.family_id)) return null;
    const item = (await this.build(me.personId, kin, [FamilyLogService.toRow(x)])).get(x.id);
    return item ? { ...item, familyId: x.family_id as string } : null;
  }

  private async build(viewer: string, kin: Kinship, rows: Row[]): Promise<Map<string, FamilyChange>> {
    const str = (v: unknown) => (typeof v === 'string' && ID.test(v) ? v : null);
    // 1. who each change is about (the added person for an addition), in batch.
    const subjectOf = new Map<string, string | null>();
    const needAdded: Row[] = [];
    for (const x of rows) {
      const p = x.payload;
      const base = x.target ?? str(p.node) ?? str(p.person);
      const added = x.kind.startsWith('relative.add_') || x.kind.startsWith('profile.add_') ? str(p.added) : null;
      if (!added && (x.kind.startsWith('relative.add_') || x.kind.startsWith('profile.add_'))) needAdded.push(x); // older rows: from the links the change made
      subjectOf.set(x.id, BULK.has(x.kind) ? null : added ?? base);
    }
    if (needAdded.length) {
      const r = await this.pool.query<{ cs: string; a: string; b: string }>(
        `select r.change_set_id as cs, fp.person_id as a, tp.person_id as b from relation r
           join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
          where r.change_set_id = any($1::uuid[]) order by r.created_at, r.id`, [needAdded.map(x => x.id)]);
      for (const x of needAdded) {
        const base = x.target ?? str(x.payload.node) ?? str(x.payload.person);
        const link = r.rows.find(l => l.cs === x.id && (l.a !== base || l.b !== base));
        if (link) subjectOf.set(x.id, link.a !== base ? link.a : link.b);
      }
    }
    // 2. the people involved: the changed persons and the editors' own persons.
    const authors = [...new Set(rows.map(x => x.author).filter((x): x is string => !!x))];
    const actorPerson = new Map((await this.pool.query<{ account_id: string; id: string }>('select account_id, id from person where account_id = any($1::uuid[])', [authors])).rows.map(x => [x.account_id, x.id]));
    const ids = [...new Set([...subjectOf.values(), ...actorPerson.values()].filter((x): x is string => !!x))];
    const people = new Map((await this.pool.query<PersonRow & { removed_at: Date | null }>(
      `select p.id, p.gender, p.account_id, p.removed_at is not null as removed, n.given, n.family, p.life_status = 'deceased' as deceased
         from person p left join person_name n on n.person_id = p.id where p.id = any($1::uuid[])`, [ids])).rows.map(x => [x.id, x as PersonRow]));
    const hidden = await hiddenFrom(this.pool, kin, viewer, ids); // D-101, D-154, D-204 (women's names)
    const viewerAccount = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [viewer])).rows[0]?.account_id ?? null;
    const blocks = new Set<string>();
    if (viewerAccount) for (const b of (await this.pool.query<{ a: string; b: string }>('select blocker_account_id as a, blocked_account_id as b from block where blocker_account_id = $1 or blocked_account_id = $1', [viewerAccount])).rows) blocks.add(b.a === viewerAccount ? b.b : b.a);
    // 3. what the viewer may see of each person.
    const sees = (id: string | null | undefined): boolean => {
      if (!id) return false;
      if (id === viewer) return true;
      const p = people.get(id);
      if (!p) return false;
      if (p.removed) return p.gender === 'm'; // a removed man's line stays readable by the family; a removed woman's visibility cannot be established
      return kin.has(id) && kin.connected(viewer, id) && !hidden.has(id);
    };
    const named = (id: string) => { const p = people.get(id)!; return [p.given, p.family].filter(Boolean).join(' ') || 'قريب'; };
    const subjects = new Map<string, Subject>();
    for (const r of (await this.pool.query<{ account_id: string | null; id: string; gender: 'm' | 'f'; profile_audience: Audience; media_audience: Audience; messaging_audience: Audience; phone_audience: Audience; city_audience: Audience }>(
      `select p.id, p.account_id, p.gender, s.profile_audience, s.media_audience, s.messaging_audience, s.phone_audience, s.city_audience
         from person p join effective_person_privacy s on s.person_id = p.id where p.id = any($1::uuid[]) and p.account_id is not null`, [ids])).rows) {
      subjects.set(r.id, { personId: r.id, accountId: r.account_id, gender: r.gender, audiences: { profile: r.profile_audience, media: r.media_audience, messaging: r.messaging_audience, phone: r.phone_audience, city: r.city_audience } });
    }
    const viewerGender = kin.male(viewer) ? 'm' : 'f';
    // 4. when each reverted change was undone.
    const revertedIds = rows.filter(x => x.state === 'reverted').map(x => x.id);
    const revertedAt = new Map((revertedIds.length ? (await this.pool.query<{ id: string; at: Date }>(
      'select reverts_change_set_id as id, min(executed_at) as at from change_set where reverts_change_set_id = any($1::uuid[]) and executed_at is not null group by 1', [revertedIds])).rows : []).map(x => [x.id, x.at]));
    // 5. each editor's kinship engine (one per family component).
    const engines = new Map<string, Kinship | null>();
    const engineOf = async (person: string) => {
      const c = (await this.kinship.componentOf(person)).component ?? person;
      if (!engines.has(c)) engines.set(c, await this.kinship.engineFor(person));
      return engines.get(c)!;
    };

    const out = new Map<string, FamilyChange>();
    for (const x of rows) {
      const sid = subjectOf.get(x.id) ?? null;
      const aid = x.author ? actorPerson.get(x.author) ?? null : null;
      const bulk = BULK.has(x.kind);
      const subjectOk = bulk || (!!sid && sees(sid));
      const actorOk = !!aid && sees(aid) && !(x.author && blocks.has(x.author));
      if (!bulk && !subjectOk && !actorOk) continue; // nothing of this event may be shown: leave it out
      const person = bulk || !sid ? null : subjectOk ? { personId: people.get(sid)?.removed ? null : sid, name: named(sid) } : { personId: null, name: 'قريب' };
      const actor = x.author ? actorOk ? { personId: aid, name: named(aid!) } : { personId: null, name: 'أحد الأعضاء' } : null;
      // The event type itself is shortened when the person it concerns is hidden.
      const label = bulk || subjectOk || !sid ? labelOf(x.kind) : 'تعديل في الشجرة';
      // Values and the reason need the person AND the editor to be visible, and no block with either.
      const tgt = sid ? people.get(sid) : undefined;
      const blockedWithTarget = !!tgt?.account_id && blocks.has(tgt.account_id);
      const valuesOk = !bulk && subjectOk && !!sid && actorOk && !blockedWithTarget;
      let diff = valuesOk ? safeDiff(x.kind, x.payload) : [];
      if (diff.length && tgt?.account_id && sid !== viewer) {
        const s = subjects.get(sid!);
        if (!s || !allowed(kin, viewer, viewerGender, s, 'city', false)) diff = diff.filter(d => d.field !== 'المدينة');
        if (!s || !allowed(kin, viewer, viewerGender, s, 'profile', false)) diff = diff.filter(d => !['الكنية', 'اللقب'].includes(d.field));
      }
      const typed = x.reason ?? (typeof x.payload.reason === 'string' ? x.payload.reason : null);
      const reason = valuesOk && !['change.revert'].includes(x.kind) ? typed : null;
      // Kinship (editor to edited, now) only when both are visible and in the editor's own tree.
      let kinship: FamilyChange['kinship'] = null;
      if (!bulk && subjectOk && actorOk && sid && aid && x.kind !== 'change.revert') kinship = await this.kinshipOf(await engineOf(aid), aid, sid);
      out.set(x.id, {
        id: x.id, kind: x.kind, label, at: x.at.toISOString(), state: x.state, person, actor, kinship,
        details: { diff, reason, revertedAt: x.state === 'reverted' ? revertedAt.get(x.id)?.toISOString() ?? null : null },
      });
    }
    return out;
  }

  /** The four scopes: «نفسه», «أسرته المباشرة» (parents, children, siblings, spouse), «أقاربه القريبون» (D-047), «أقاربه البعيدون». */
  private async kinshipOf(kin: Kinship | null, actor: string, target: string): Promise<NonNullable<FamilyChange['kinship']>> {
    const make = (scope: KinScope, title: string | null = null) => ({ scope, scopeLabel: SCOPE_LABEL[scope], title });
    if (actor === target) return make('self');
    if (!kin || !kin.has(actor) || !kin.has(target) || !kin.connected(actor, target)) return make('unknown');
    const raw = kin.title(actor, target);
    const title = raw ? his(raw, kin.male(actor)) : null;
    const siblings = kin.parents(actor).some(p => kin.parents(target).includes(p));
    const direct = kin.parents(actor).includes(target) || kin.children(actor).includes(target) || siblings || kin.marriages(actor).some(m => m.spouse === target);
    if (direct) return make('immediate', title);
    return make(kin.close(actor, target) ? 'close' : 'distant', title);
  }
}
