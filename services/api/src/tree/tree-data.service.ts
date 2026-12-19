import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { writeGedcom, type OutPerson } from '@qurba/gedcom';
import { PG } from '../db/db';
import { kinNodes } from '../access/access.service';
import { inScopeIds } from '../access/scope-check';
import { KinshipService } from '../kinship/kinship.service';
import { RateLimiter } from '../identity/rate-limit';
import { hiddenFrom } from '../policy/presence';
import { lineageGroup, personOfAccount } from '../persons/persons';
import { buildXlsx, COLUMNS } from '../imports/table';

// Owner's notes of 2026-11-24: «جودة البيانات» (data that needs correcting, each with its fix) and exporting the tree as
// GEDCOM or Excel. Both read only the viewer's verified relatives (his family component, D-046) and apply the same
// rules as the tree: a woman whose name he may not see is «كريمة» with no dates (D-101, D-154) and is never listed for
// correction; members who blocked him, or whom he blocked, are left out; disputed and unconfirmed links are not shared
// (D-017, D-030). No phone, city, notes or any private field is read.

type Cal = 'greg' | 'hijri_umq';
interface Row {
  id: string; given: string; gender: 'm' | 'f'; life_status: string; account_id: string | null; family: string | null; group_id: string | null;
  birth_calendar: Cal | null; birth_year: number | null; death_calendar: Cal | null; death_year: number | null;
}
export type QualityCode = 'birth_future' | 'maybe_hijri' | 'too_old' | 'death_before_birth' | 'born_after_child' | 'parent_too_young' | 'born_after_father_death'
  | 'no_father' | 'spouse_in_family' | 'duplicate' | 'not_connected'
  // #305 (owner, 2026-12-19): lineage and completeness checks, corrected from the person's facts sheet («علاقاته», D-313).
  | 'two_fathers' | 'mother_not_wife' | 'no_mother' | 'status_unknown_old' | 'no_family';
export interface QualityIssue {
  code: QualityCode; personId: string; name: string; nasab: string; detail: string | null;
  /** The editor that fixes it: facts (years, alive), adding the father, a duplicate, the person's family, or the import. */
  fix: 'facts' | 'father' | 'dup' | 'family' | 'import' | null;
  href: string | null;
  /** Registered members correct their own data. */
  own: boolean;
  gender: 'm' | 'f';
  /** D-307: one of his own entries outside his tree, corrected from the page itself (its card is not in his tree). */
  edit?: true;
}

const greg = (calendar: Cal, year: number) => (calendar === 'greg' ? year : Math.round(year * 32 / 33 + 622));
const AR = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);
const yearText = (calendar: Cal, year: number) => `${AR(year)}${calendar === 'hijri_umq' ? 'هـ' : 'م'}`;
export const EXPORT_LIMIT = { bucket: 'tree:export', max: 20, windowMinutes: 60 };
const PER_CODE = 300;

@Injectable()
export class TreeDataService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RateLimiter) private readonly limits: RateLimiter) {}

  /** The viewer's family as he may see it: rows, masked women, and his engine. */
  private async scope(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) throw new NotFoundException({ error: 'no_person' });
    const nodes = kinNodes(kin, me.personId);
    const scopedIds = [...(await inScopeIds(this.pool, kin, me.personId, nodes, { allowUnattachedFamilyNodes: true }))];
    const r = scopedIds.length
      ? await this.pool.query<Row>(
        `select p.id, pn.given, p.gender, p.life_status, p.account_id, p.birth_calendar, p.birth_year, p.death_calendar, p.death_year,
                g.id as group_id, coalesce(g.name, pn.family) as family
           from person p join person_name pn on pn.person_id = p.id
           left join lateral (select g.id, g.name from membership m join kin_group g on g.id = m.group_id
                               where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active' and g.kind = 'family' order by g.id limit 1) g on true
          where p.id = any($1::uuid[]) and p.removed_at is null
            and not exists (select from block b where (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)
                                                    or (b.blocked_account_id = $2 and b.blocker_account_id = p.account_id))`,
        [scopedIds, accountId])
      : { rows: [] as Row[] };
    const rows = new Map(r.rows.filter(x => kin.has(x.id)).map(x => [x.id, x]));
    const masked = await hiddenFrom(this.pool, kin, me.personId, rows.keys());
    return { me: me.personId, kin, rows, masked };
  }

  // ---- «جودة البيانات» ----------------------------------------------------------------------------------------------

  async quality(accountId: string): Promise<{ issues: QualityIssue[]; counts: Partial<Record<QualityCode, number>>; people: number }> {
    const { me, kin, rows, masked } = await this.scope(accountId);
    const visible = (id: string) => rows.has(id) && !masked.has(id);
    const nameOf = (id: string) => (masked.has(id) ? 'كريمة' : rows.get(id)?.given ?? '؟');
    const father = (x: string) => kin.parents(x).find(p => kin.male(p) && rows.has(p)) ?? null;
    const nasab = (x: string) => {
      const out = [nameOf(x)];
      for (let f = father(x), n = 0; f && n < 3; f = father(f), n++) out.push(`${n === 0 && !kin.male(x) ? 'بنت' : 'بن'} ${nameOf(f)}`);
      return out.join(' ');
    };
    const issues: QualityIssue[] = [];
    const counts: Partial<Record<QualityCode, number>> = {};
    const add = (code: QualityCode, id: string, detail: string | null, fix: QualityIssue['fix'], href: string | null = null) => {
      counts[code] = (counts[code] ?? 0) + 1;
      if (counts[code]! > PER_CODE) return;
      const own = !!rows.get(id)!.account_id && id !== me;
      issues.push({ code, personId: id, name: nameOf(id), nasab: nasab(id), detail, fix: own && fix !== 'dup' ? null : fix, href, own, gender: rows.get(id)!.gender });
    };
    const birth = (r: Row) => (r.birth_year && r.birth_calendar ? greg(r.birth_calendar, r.birth_year) : null);
    const death = (r: Row) => (r.death_year && r.death_calendar ? greg(r.death_calendar, r.death_year) : null);
    const thisYear = new Date().getUTCFullYear();
    const myGroup = await lineageGroup(this.pool, me);

    // The founder of his family: the fatherless man of the family with the most descendants.
    const desc = (x: string) => { const seen = new Set<string>(); const st = [x]; while (st.length) for (const c of kin.children(st.pop()!)) if (!seen.has(c) && rows.has(c)) { seen.add(c); st.push(c); } return seen.size; };
    let founder: string | null = null, most = -1;
    for (const r of rows.values()) if (r.gender === 'm' && r.group_id === myGroup && !father(r.id)) { const n = desc(r.id); if (n > most) { most = n; founder = r.id; } }

    const siblingsSeen = new Set<string>();
    for (const r of rows.values()) {
      if (!visible(r.id)) continue; // D-101: a woman he may not see is never listed (her editor is closed to him too)
      const b = birth(r), d = death(r);
      if (b !== null && b > thisYear) add('birth_future', r.id, yearText(r.birth_calendar!, r.birth_year!), 'facts');
      else if (b !== null && r.birth_calendar === 'greg' && r.birth_year! > 1250 && r.birth_year! < 1700) add('maybe_hijri', r.id, yearText('greg', r.birth_year!), 'facts');
      else if (b !== null && r.life_status !== 'deceased' && thisYear - b > 110) add('too_old', r.id, yearText(r.birth_calendar!, r.birth_year!), 'facts');
      if (b !== null && d !== null && d < b) add('death_before_birth', r.id, `${yearText(r.birth_calendar!, r.birth_year!)} · ${yearText(r.death_calendar!, r.death_year!)}`, 'facts');
      if (b !== null) {
        for (const c of kin.children(r.id)) {
          const cr = rows.get(c); const cb = cr ? birth(cr) : null;
          if (cb === null) continue;
          if (cb <= b) { add('born_after_child', r.id, nameOf(c), 'facts'); break; }
          if (cb - b < 12) { add('parent_too_young', r.id, nameOf(c), 'facts'); break; }
        }
      }
      const f = father(r.id);
      const fr = f ? rows.get(f)! : null;
      const fd = fr ? death(fr) : null;
      if (b !== null && fd !== null && b > fd + 1) add('born_after_father_death', r.id, nameOf(f!), 'facts');
      // «عدم وجود آباء»: only for his own family (those of other families have their own line), never its founder.
      if (!f && myGroup && r.group_id === myGroup && r.id !== founder) {
        const spouses = kin.marriages(r.id).map(m => m.spouse).filter(s => rows.has(s));
        const marriedIn = spouses.length > 0 && (r.gender === 'f' || spouses.some(s => !!father(s)));
        if (marriedIn) { if (!r.account_id) add('spouse_in_family', r.id, r.family, 'family'); }
        else add('no_father', r.id, null, 'father');
      }
      // #305: more than one father; a mother who is not among the father's wives; no mother though the father has wives.
      const pars = kin.parents(r.id).filter(p => rows.has(p));
      const dads = pars.filter(p => kin.male(p)), mom = pars.find(p => !kin.male(p)) ?? null;
      if (dads.length > 1) add('two_fathers', r.id, dads.map(nameOf).join('، '), 'facts');
      if (f && mom && !kin.marriages(f).some(m => m.spouse === mom)) add('mother_not_wife', r.id, nameOf(mom), 'facts');
      if (f && !mom && kin.marriages(f).some(m => rows.has(m.spouse))) add('no_mother', r.id, null, 'facts');
      if (b !== null && r.life_status !== 'deceased' && r.life_status !== 'alive' && thisYear - b >= 100 && thisYear - b <= 110) add('status_unknown_old', r.id, yearText(r.birth_calendar!, r.birth_year!), 'facts');
      if (!r.group_id && !r.family) add('no_family', r.id, null, 'family');
      // Two brothers or two sisters of the same father with the same name: maybe one person entered twice.
      if (f) {
        const key = `${f}|${r.gender}|${normalizeName(r.given)}`;
        if (siblingsSeen.has(key)) continue;
        const same = kin.children(f).filter(c => c !== r.id && visible(c) && rows.get(c)!.gender === r.gender && normalizeName(rows.get(c)!.given) === normalizeName(r.given));
        if (same.length) { siblingsSeen.add(key); add('duplicate', r.id, `${AR(same.length + 1)} بالاسم نفسه من الأب نفسه`, 'dup'); }
      }
    }
    // His own entries that are not connected to his tree (an import waiting for its link, a relative added apart).
    // D-307 (owner, 2026-12-18): each is told apart at a glance (nasab, family, how it touches his tree, the import it
    // came from) and can be corrected from here. The nasab follows only fathers he entered himself, then the names he
    // typed, so nothing of another tree is revealed; a person of his tree is named as the tree names them (D-101).
    const apart = await this.pool.query<{ id: string; given: string; gender: 'm' | 'f'; typed: string[] | null; family: string | null; batch: string | null; file: string | null; joined: boolean }>(
      `select distinct on (p.id) p.id, pn.given, p.gender, pn.ancestor_names as typed, coalesce(g.name, pn.family) as family,
              pr.import_batch_id as batch, b.file_name as file, p.account_id is not null as joined
         from person_record pr join person p on p.id = pr.person_id join person_name pn on pn.person_id = p.id
         left join import_batch b on b.id = pr.import_batch_id
         left join lateral (select g.name from membership m join kin_group g on g.id = m.group_id
                             where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active' and g.kind = 'family' order by g.id limit 1) g on true
        where pr.created_by = $1 and p.removed_at is null and not (p.id = any($2::uuid[]))
          and not exists (select from person_record o where o.person_id = p.id and o.created_by is distinct from $1)
        order by p.id, pr.import_batch_id nulls last limit ${PER_CODE + 1}`, [accountId, kinNodes(kin, me)]);
    const apartIds = apart.rows.slice(0, PER_CODE).map(x => x.id);
    const fathers = new Map<string, string[]>();
    const touches = new Map<string, { other: string; type: string; parent: boolean }>();
    if (apartIds.length) {
      const up = await this.pool.query<{ start: string; n: number; given: string }>(
        `with recursive up(start, person, n) as (
           select x, x, 0 from unnest($1::uuid[]) x
           union all
           select up.start, fp.person_id, up.n + 1 from up
             join person_record cr on cr.person_id = up.person
             join relation r on r.to_record = cr.id and r.type = 'PARENT_OF' and r.status = 'confirmed' and not r.limited_family_link
             join person_record fp on fp.id = r.from_record
             join person f on f.id = fp.person_id and f.gender = 'm' and f.removed_at is null
            where up.n < 3
              and exists (select from person_record mine where mine.person_id = f.id and mine.created_by = $2)
              and not exists (select from person_record o where o.person_id = f.id and o.created_by is distinct from $2))
         select distinct on (up.start, up.n) up.start, up.n, pn.given from up join person_name pn on pn.person_id = up.person
          where up.n > 0 order by up.start, up.n, pn.given`, [apartIds, accountId]);
      for (const x of up.rows) { const l = fathers.get(x.start) ?? []; if (l.length === x.n - 1) l.push(x.given); fathers.set(x.start, l); }
      const near = await this.pool.query<{ id: string; other: string; type: string; parent: boolean }>(
        `select distinct on (xr.person_id) xr.person_id as id, o.person_id as other, r.type, r.from_record = xr.id as parent
           from person_record xr
           join relation r on (r.from_record = xr.id or r.to_record = xr.id) and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status in ('confirmed', 'unconfirmed')
           join person_record o on o.id = case when r.from_record = xr.id then r.to_record else r.from_record end
          where xr.person_id = any($1::uuid[]) and o.person_id = any($2::uuid[])
          order by xr.person_id, r.type desc, o.person_id`, [apartIds, [...rows.keys()]]);
      for (const x of near.rows) touches.set(x.id, x);
    }
    const short = (x: string) => { const f = father(x); return f ? `${nameOf(x)} ${kin.male(x) ? 'بن' : 'بنت'} ${nameOf(f)}` : nameOf(x); };
    for (const x of apart.rows) {
      counts.not_connected = (counts.not_connected ?? 0) + 1;
      if (counts.not_connected > PER_CODE) continue;
      const linked = fathers.get(x.id) ?? [];
      const typed = (x.typed ?? []).filter(Boolean);
      const line = [...linked, ...typed.slice(linked.length)].slice(0, 3); // the fathers he linked, then the names he typed
      const fullName = [x.given, ...line.map((n, i) => `${i === 0 && x.gender === 'f' ? 'بنت' : 'بن'} ${n}`)].join(' ');
      const t = touches.get(x.id);
      const link = t && rows.has(t.other)
        ? `${t.type === 'SPOUSE_OF' ? (x.gender === 'm' ? 'زوج' : 'زوجة') : t.parent ? (x.gender === 'm' ? 'والد' : 'والدة') : (x.gender === 'm' ? 'ابن' : 'بنت')} ${short(t.other)}`
        : null;
      const family = x.family ? (x.family.startsWith('عائلة') ? x.family : `عائلة ${x.family}`) : null;
      const source = x.batch ? (x.file ? `من الاستيراد «${x.file}»` : 'من استيراد') : null;
      issues.push({
        code: 'not_connected', personId: x.id, name: x.given, nasab: fullName, detail: [link, family, source].filter(Boolean).join(' · ') || null,
        fix: x.batch ? 'import' : null, href: x.batch ? `/import/${x.batch}` : null, own: false, gender: x.gender, ...(x.joined ? {} : { edit: true as const }),
      });
    }
    return { issues, counts, people: rows.size };
  }

  // ---- Export ---------------------------------------------------------------------------------------------------------

  /** The people and links he may see, in the GEDCOM model. */
  private async model(accountId: string) {
    await this.limits.consume(EXPORT_LIMIT, accountId);
    const { kin, rows, masked } = await this.scope(accountId);
    const ids = [...rows.keys()];
    const people: OutPerson[] = ids.map(id => {
      const r = rows.get(id)!;
      if (masked.has(id)) return { id, given: 'كريمة', surname: null, sex: 'f', birth: null, death: null, deceased: false }; // D-154
      return {
        id, given: r.given, surname: r.family, sex: r.gender,
        birth: r.birth_year && r.birth_calendar ? { calendar: r.birth_calendar, year: r.birth_year } : null,
        death: r.death_year && r.death_calendar ? { calendar: r.death_calendar, year: r.death_year } : null,
        deceased: r.life_status === 'deceased',
      };
    });
    const links = await this.pool.query<{ type: string; a: string; b: string; ended: string | null }>(
      `select r.type, fp.person_id as a, tp.person_id as b,
              (select e.end_reason from marriage_event e where e.relation_id = r.id and e.kind = 'end' order by e.end_reason limit 1) as ended
         from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
        where r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
          and fp.person_id = any($1::uuid[]) and tp.person_id = any($1::uuid[])`, [ids]);
    const seen = new Set<string>();
    const parentLinks: { parent: string; child: string }[] = [], spouseLinks: { husb: string; wife: string; divorced: boolean }[] = [];
    for (const l of links.rows) {
      if (l.type === 'PARENT_OF') {
        // The tree's own parents (the engine keeps one copy of each and drops disputed ones).
        if (!kin.parents(l.b).includes(l.a) || seen.has(`${l.a}>${l.b}`)) continue;
        seen.add(`${l.a}>${l.b}`); parentLinks.push({ parent: l.a, child: l.b });
      } else {
        const [h, w] = rows.get(l.a)?.gender === 'm' ? [l.a, l.b] : [l.b, l.a];
        const divorced = !!l.ended && l.ended !== 'death' && l.ended !== 'unknown';
        if (seen.has(`${h}=${w}|${divorced}`)) continue;
        seen.add(`${h}=${w}|${divorced}`); spouseLinks.push({ husb: h, wife: w, divorced });
      }
    }
    return { people, parentLinks, spouseLinks, masked: masked.size };
  }

  static NOTE = [
    'صادر من قُربى. فيه من يحق لك رؤيتهم من أقاربك فقط، كما يظهرون لك في الشجرة.',
    'من لا يحق لك رؤية اسمها تظهر باسم «كريمة» بلا تواريخ. لا هواتف ولا مدن ولا ملاحظات ولا صلات متنازع عليها.',
    'هذا الملف خاص: لا تشاركه إلا مع من يحق له رؤية ما فيه.',
  ];

  async gedcom(accountId: string): Promise<string> {
    const m = await this.model(accountId);
    return writeGedcom({ ...m, note: TreeDataService.NOTE });
  }

  /** The same columns as the Excel import template (#82), so the file can be read back; plus the lineage to read it. */
  async xlsx(accountId: string): Promise<Uint8Array> {
    const m = await this.model(accountId);
    const num = new Map(m.people.map((p, i) => [p.id, String(i + 1)]));
    const fatherOf = new Map<string, string>(), motherOf = new Map<string, string>();
    const sex = new Map(m.people.map(p => [p.id, p.sex]));
    for (const l of m.parentLinks) (sex.get(l.parent) === 'm' ? fatherOf : motherOf).set(l.child, l.parent);
    const spouses = new Map<string, string[]>();
    for (const s of m.spouseLinks) if (!s.divorced) { spouses.set(s.husb, [...(spouses.get(s.husb) ?? []), s.wife]); spouses.set(s.wife, [...(spouses.get(s.wife) ?? []), s.husb]); }
    const given = new Map(m.people.map(p => [p.id, p.given]));
    const nasab = (id: string) => { const out = [given.get(id)!]; for (let f = fatherOf.get(id), n = 0; f && n < 5; f = fatherOf.get(f), n++) out.push(`${n === 0 && sex.get(id) === 'f' ? 'بنت' : 'بن'} ${given.get(f)}`); return out.join(' '); };
    const y = (d: OutPerson['birth']) => (d ? `${d.year}${d.calendar === 'hijri_umq' ? 'هـ' : ''}` : '');
    const rows: string[][] = [[...COLUMNS, 'النسب']];
    for (const p of m.people) rows.push([
      num.get(p.id)!, p.given, p.surname ?? '', p.sex === 'm' ? 'ذكر' : 'أنثى', fatherOf.has(p.id) ? num.get(fatherOf.get(p.id)!)! : '', motherOf.has(p.id) ? num.get(motherOf.get(p.id)!)! : '',
      (spouses.get(p.id) ?? []).map(s => num.get(s)!).join('،'), y(p.birth), p.deceased || p.death ? 'نعم' : '', y(p.death), nasab(p.id),
    ]);
    return buildXlsx([
      { name: 'الأشخاص', rows, widths: [10, 16, 16, 9, 12, 12, 16, 13, 9, 12, 40] },
      { name: 'عن الملف', rows: [['عن الملف'], ...TreeDataService.NOTE.map(n => [n]), [`عدد الأشخاص: ${AR(m.people.length)}`]], widths: [110] },
    ]);
  }
}
