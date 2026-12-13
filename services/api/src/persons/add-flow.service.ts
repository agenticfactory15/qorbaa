import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { normalizeName } from '@qurba/arabic';
import { RelativesService, type AddRun, type RelationKind } from './relatives.service';

/**
 * WP2 (contract C2, D-273 amendment 3): adding relatives goes preview → confirm → save.
 * - Preview runs the same add() in a read-only transaction and stops before the first write. It never writes.
 * - Save needs `confirm: true` and the preview's fingerprint. It runs the preview again, refuses `stale_preview` when
 *   the input, the target's close graph or the match changed, then runs add() itself (which validates once more inside
 *   its write transaction and goes through governance).
 * - Batch previews every row, then on confirm checks every fingerprint before any write and saves row by row, each row
 *   atomic, with split outcomes (saved, gov_request, review, held, refused).
 * There is one add path (add()); this file only orders it.
 */

export type Outcome = 'will_create' | 'will_link_existing' | 'will_link_other_family' | 'will_request_link' | 'needs_approval' | 'ask_more_names'
  | 'possible_family_not_person' | 'already_linked' | 'not_allowed' | 'stale_preview';

type Input = { relation?: unknown; name?: unknown; alive?: unknown; otherParent?: unknown; options?: unknown };
type Preview = {
  outcome: Outcome; relationText: string; needsApproval: boolean; fingerprint?: string;
  effect?: { creates: boolean; linksExisting: boolean; otherFamily: boolean };
  ask?: unknown; personId?: string; reason?: unknown;
};
type RowStatus = 'saved' | 'gov_request' | 'review' | 'held' | 'refused';

const WORD: Record<RelationKind, string> = {
  father: 'أب', mother: 'أم', brother: 'أخ', sister: 'أخت', son: 'ابن', daughter: 'ابنة', husband: 'زوج', wife: 'زوجة', milk_mother: 'أم من الرضاع',
};
const MAX_ROWS = 50;
/**
 * Fingerprints are signed with a server key, so a client cannot make one without a preview (which counts against the
 * matching rate limit). In production NOTES_KEY is required (config/env.ts); the key here is derived from it, never the
 * same bytes. Without it (local development and tests) a per-process random key is used.
 */
const KEY = process.env.NOTES_KEY ? createHash('sha256').update(`wp2-add-fingerprint:${process.env.NOTES_KEY}`).digest() : randomBytes(32);
const sign = (v: unknown) => createHmac('sha256', KEY).update(JSON.stringify(v)).digest('hex');

/** Stable JSON: object keys sorted, so the same input always gives the same fingerprint. */
const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map(k => [k, stable((v as Record<string, unknown>)[k])])) : v;
const codeOf = (e: unknown) => {
  if (!(e instanceof HttpException)) return undefined;
  const r = e.getResponse();
  return typeof r === 'object' && r && 'error' in r ? String((r as { error: unknown }).error) : undefined;
};

@Injectable()
export class AddRelativesFlow {
  constructor(@Inject(RelativesService) private readonly relatives: RelativesService) {}

  /** The member may act on this target at all; otherwise one generic answer, whether it is hidden or missing (D-101). */
  private async allowed(accountId: string, nodeId: string) {
    try {
      return await this.relatives.access(accountId, nodeId);
    } catch (e) {
      if (e instanceof NotFoundException && codeOf(e) === 'not_found') throw new NotFoundException({ error: 'not_allowed' });
      throw e;
    }
  }

  private async snapshot(accountId: string, nodeId: string) {
    const { kin } = await this.allowed(accountId, nodeId);
    const parents = [...kin.parents(nodeId)].sort();
    return {
      parents,
      children: [...kin.children(nodeId)].sort(),
      spouses: kin.marriages(nodeId).map(m => `${m.spouse}:${m.ended ? 'ended' : 'current'}`).sort(),
      siblings: [...new Set(parents.flatMap(p => kin.children(p)))].filter(x => x !== nodeId).sort(),
    };
  }

  private text = async (b: Input, nodeId: string) => `${WORD[b.relation as RelationKind] ?? ''} ${await this.relatives.label(nodeId)}`.trim();

  /** Preview for the member: the questions the old single step answered with 409 become outcomes (C8). */
  async preview(accountId: string, nodeId: string, b: Input, skipLimit = false): Promise<Preview> {
    try {
      return await this.resolve(accountId, nodeId, b, skipLimit);
    } catch (e) {
      const err = codeOf(e);
      if (!(e instanceof ConflictException)) throw e;
      const body = e.getResponse() as Record<string, unknown>;
      const relationText = await this.text(b, nodeId);
      // `reason` keeps the existing code and details unchanged (C8: existing codes stay valid).
      const reason = body;
      if (err === 'same_name') return { outcome: 'already_linked', relationText, needsApproval: false, reason, personId: body.personId as string };
      if (err === 'relative_already_linked') return { outcome: 'already_linked', relationText, needsApproval: false, reason };
      if (err === 'relative_ask_name') return { outcome: 'ask_more_names', relationText, needsApproval: false, ask: body.ask, reason };
      throw e;
    }
  }

  /** Resolve one addition without writing; refusals are thrown with their existing codes. */
  private async resolve(accountId: string, nodeId: string, b: Input, skipLimit: boolean): Promise<Preview> {
    const head = await this.head(accountId, nodeId, b);
    const plan = await this.relatives.add(accountId, nodeId, b.relation, b.name, b.alive, b.otherParent, b.options, { dry: true, skipLimit });
    if (!('dry' in plan)) throw new Error('preview wrote');
    // D-293: a record for another family is added here and a link request goes to that family.
    const outcome: Outcome = plan.linkRequest && !plan.needsApproval ? 'will_request_link' : plan.existing
      ? (plan.limited ? 'will_link_other_family' : 'will_link_existing')
      : plan.possibleFamily
        ? 'possible_family_not_person'
        : plan.needsApproval
          ? 'needs_approval'
          : 'will_create';
    const fingerprint = `${head}.${sign([head, plan.existing, plan.limited, !!plan.needsApproval, !!plan.possibleFamily, !!plan.linkRequest])}`;
    return {
      outcome, relationText: await this.text(b, nodeId), needsApproval: !!plan.needsApproval, fingerprint,
      effect: { creates: !plan.existing, linksExisting: !!plan.existing, otherFamily: plan.limited || !!plan.linkRequest },
      ...(plan.existing && !plan.limited ? { personId: plan.existing } : {}),
    };
  }

  /** Helper for sibling modules (e.g. ProfileService) that share preview/confirm signing for add flows. */
  signData(v: unknown): string { return sign(v); }
  stableValue(v: unknown): unknown { return stable(v); }

  /** The options add() runs with once the member confirmed the preview: a shown match is linked, not asked again. */
  private confirmed(b: Input, p: Preview) {
    const opts = (b.options && typeof b.options === 'object' ? b.options : {}) as Record<string, unknown>;
    return p.outcome === 'will_link_existing' || p.outcome === 'will_link_other_family' ? { ...opts, match: 'link' } : b.options;
  }

  /** The part of the fingerprint known before matching: actor, target, input and the target's close graph. */
  private async head(accountId: string, nodeId: string, b: Input) {
    const graph = await this.snapshot(accountId, nodeId);
    return sign([accountId, nodeId, stable({ relation: b.relation, name: b.name, alive: b.alive, otherParent: b.otherParent, options: b.options }), graph]);
  }

  /**
   * Save-time check. A fingerprint whose signed head does not match is refused before any matching runs, so a save can
   * only skip the matching rate limit with a fingerprint the server issued at preview (which counted it).
   */
  private async check(accountId: string, nodeId: string, b: Input, fingerprint: unknown) {
    if (typeof fingerprint !== 'string' || !fingerprint.startsWith(`${await this.head(accountId, nodeId, b)}.`)) throw new ConflictException({ error: 'stale_preview', outcome: 'stale_preview' });
    const p = await this.resolve(accountId, nodeId, b, true);
    if (!p.fingerprint || p.fingerprint !== fingerprint) throw new ConflictException({ error: 'stale_preview', outcome: 'stale_preview' });
    return p;
  }

  async save(accountId: string, nodeId: string, b: Input & { confirm?: unknown; fingerprint?: unknown }, run: AddRun = {}) {
    if (b.confirm !== true) throw new BadRequestException({ error: 'confirm_required' });
    if (typeof b.fingerprint !== 'string' || !b.fingerprint) throw new BadRequestException({ error: 'fingerprint_required' });
    const p = await this.check(accountId, nodeId, b, b.fingerprint);
    return this.relatives.add(accountId, nodeId, b.relation, b.name, b.alive, b.otherParent, this.confirmed(b, p), { ...run, skipLimit: true });
  }

  async batch(accountId: string, nodeId: string, body: { rows?: unknown; confirm?: unknown }) {
    if (!Array.isArray(body.rows) || !body.rows.length) throw new BadRequestException({ error: 'rows_invalid' });
    if (body.rows.length > MAX_ROWS) throw new BadRequestException({ error: 'rows_too_many', max: MAX_ROWS });
    await this.allowed(accountId, nodeId);
    const rows = body.rows.map(r => (r && typeof r === 'object' ? r : {}) as Input & { targetRow?: unknown; fingerprint?: unknown });
    const dependsOn = rows.map((r, i) => (Number.isInteger(r.targetRow) && (r.targetRow as number) >= 0 && (r.targetRow as number) < i ? r.targetRow as number : null));
    // In-batch de-duplication (C1): the same relation and name on the same target is one person.
    const seen = new Map<string, number>();
    const duplicateOf = rows.map((r, i) => {
      const given = (r.name as { given?: unknown } | undefined)?.given;
      const key = JSON.stringify([dependsOn[i] ?? nodeId, r.relation, typeof given === 'string' ? normalizeName(given) : given]);
      const first = seen.get(key);
      if (first === undefined) seen.set(key, i);
      return first ?? null;
    });
    const attempt = async <T>(fn: () => Promise<T>) => {
      try { return { ok: await fn() }; } catch (e) { if (e instanceof HttpException) return { error: codeOf(e) ?? 'invalid', status: e.getStatus() }; throw e; }
    };

    if (body.confirm !== true) {
      const out = [];
      for (const [i, r] of rows.entries()) {
        if (duplicateOf[i] !== null) { out.push({ row: i, duplicateOf: duplicateOf[i] }); continue; }
        // A row on a person added earlier in this batch is resolved when that row is saved.
        if (dependsOn[i] !== null) { out.push({ row: i, outcome: 'will_create' as Outcome, dependsOn: dependsOn[i], provisional: true }); continue; }
        const p = await attempt(() => this.preview(accountId, nodeId, r));
        out.push({ row: i, ...('ok' in p ? p.ok : p) });
      }
      return { rows: out };
    }

    // Confirm: every fingerprint is checked against the current graph before the first write.
    const result: { row: number; status: RowStatus; error?: string; personId?: string | null; hiddenFromYou?: boolean; pending?: unknown; duplicateOf?: number }[] = [];
    const checked = new Map<number, Preview>();
    for (const [i, r] of rows.entries()) {
      if (duplicateOf[i] !== null) { result[i] = { row: i, status: 'review', error: 'duplicate_in_batch', duplicateOf: duplicateOf[i]! }; continue; }
      if (dependsOn[i] !== null) continue;
      if (typeof r.fingerprint !== 'string' || !r.fingerprint) { result[i] = { row: i, status: 'refused', error: 'fingerprint_required' }; continue; }
      const p = await attempt(() => this.check(accountId, nodeId, r, r.fingerprint));
      if ('ok' in p) checked.set(i, p.ok as Preview);
      else result[i] = { row: i, status: p.error === 'stale_preview' ? 'review' : 'refused', error: p.error };
    }
    for (const [i, r] of rows.entries()) {
      if (result[i]) continue;
      const dep = dependsOn[i];
      let target = nodeId;
      let opts = r.options;
      if (dep !== null) {
        const parent = result[dep as number];
        if (parent?.status !== 'saved' || !parent.personId) { result[i] = { row: i, status: 'held', error: 'prerequisite_not_saved' }; continue; }
        target = parent.personId;
        // Never previewed (its target did not exist yet): it may create, never link someone the member was not shown.
        if ((r.options as { match?: unknown } | undefined)?.match === 'link') { result[i] = { row: i, status: 'review', error: 'preview_required' }; continue; }
      } else opts = this.confirmed(r, checked.get(i)!);
      const s = await attempt(() => this.relatives.add(accountId, target, r.relation, r.name, r.alive, r.otherParent, opts, { skipLimit: dep === null }));
      if (!('ok' in s)) { result[i] = { row: i, status: s.error === 'relative_match_found' || s.error === 'relative_ask_name' ? 'review' : 'refused', error: s.error }; continue; }
      const v = s.ok as Record<string, unknown>;
      result[i] = 'pending' in v
        ? { row: i, status: 'gov_request', pending: v.pending }
        : { row: i, status: 'saved', personId: (v.personId as string | null) ?? null, ...(v.hiddenFromYou ? { hiddenFromYou: true } : {}) };
    }
    return { rows: result };
  }
}
