// Family governance policy (#152, docs/product/FAMILY-GOVERNANCE-152.md §2, §4, §5). The three modes are templates of
// one policy: each category has the scope that may submit it and the way it is approved. A custom policy is a full
// set of rules (never a difference from a template), so an old version keeps its meaning if a template changes.

export const SCOPES = ['SELF', 'DEGREE_1', 'DEGREE_2', 'CLOSE', 'ALL', 'MODERATOR'] as const;
export type Scope = (typeof SCOPES)[number];
export const APPROVALS = ['DIRECT', 'TWO_RELATIVES', 'MODERATOR_APPROVAL'] as const;
export type Approval = (typeof APPROVALS)[number];
export const MODES = ['flexible', 'balanced', 'conservative'] as const;
export type Mode = (typeof MODES)[number] | 'custom';

export const CATEGORIES = [
  'family_name', 'add_paternal', 'add_completion', 'name_paternal', 'name_completion', 'facts', 'status_first',
  'status_sensitive', 'relation_change', 'remove', 'merge', 'import', 'content', 'direct_help',
] as const;
export type Category = (typeof CATEGORIES)[number];
export interface Rule { scope: Scope; approval: Approval }
export type Rules = Record<Category, Rule>;

/** Categories every mode keeps for the moderator: the family's name and imports (D-216, matrix rows 1 and 13). */
export const FIXED: readonly Category[] = ['family_name', 'import'];
/** Content is published directly or after the moderator's approval (D-219); two relatives is not one of its ways. */
const CONTENT_APPROVALS: readonly Approval[] = ['DIRECT', 'MODERATOR_APPROVAL'];

const r = (scope: Scope, approval: Approval): Rule => ({ scope, approval });
const MOD = r('MODERATOR', 'DIRECT');

export const TEMPLATES: Record<(typeof MODES)[number], Rules> = {
  flexible: {
    family_name: MOD, add_paternal: r('ALL', 'DIRECT'), add_completion: r('ALL', 'DIRECT'), name_paternal: r('ALL', 'DIRECT'),
    name_completion: r('ALL', 'DIRECT'), facts: r('ALL', 'DIRECT'), status_first: r('ALL', 'DIRECT'), status_sensitive: r('CLOSE', 'TWO_RELATIVES'),
    relation_change: r('ALL', 'TWO_RELATIVES'), remove: r('ALL', 'TWO_RELATIVES'), merge: r('ALL', 'TWO_RELATIVES'), import: MOD,
    content: r('ALL', 'DIRECT'), direct_help: r('ALL', 'DIRECT'),
  },
  balanced: {
    family_name: MOD, add_paternal: r('ALL', 'TWO_RELATIVES'), add_completion: r('CLOSE', 'DIRECT'), name_paternal: r('ALL', 'TWO_RELATIVES'),
    name_completion: r('CLOSE', 'DIRECT'), facts: r('CLOSE', 'DIRECT'), status_first: r('CLOSE', 'DIRECT'), status_sensitive: r('CLOSE', 'TWO_RELATIVES'),
    relation_change: r('CLOSE', 'TWO_RELATIVES'), remove: r('CLOSE', 'TWO_RELATIVES'), merge: r('CLOSE', 'TWO_RELATIVES'), import: MOD,
    content: r('ALL', 'MODERATOR_APPROVAL'), direct_help: r('ALL', 'MODERATOR_APPROVAL'),
  },
  conservative: {
    family_name: MOD, add_paternal: r('CLOSE', 'MODERATOR_APPROVAL'), add_completion: r('DEGREE_1', 'DIRECT'), name_paternal: r('CLOSE', 'MODERATOR_APPROVAL'),
    name_completion: r('DEGREE_1', 'DIRECT'), facts: r('DEGREE_1', 'DIRECT'), status_first: r('DEGREE_1', 'DIRECT'), status_sensitive: r('DEGREE_1', 'MODERATOR_APPROVAL'),
    relation_change: r('CLOSE', 'MODERATOR_APPROVAL'), remove: r('CLOSE', 'MODERATOR_APPROVAL'), merge: r('CLOSE', 'MODERATOR_APPROVAL'), import: MOD,
    content: r('ALL', 'MODERATOR_APPROVAL'), direct_help: r('ALL', 'MODERATOR_APPROVAL'),
  },
};

/** The mode a set of rules reads as: a template's name when it equals one, else «مخصص». */
export function modeOf(rules: Rules): Mode {
  for (const m of MODES) if (CATEGORIES.every(c => rules[c].scope === TEMPLATES[m][c].scope && rules[c].approval === TEMPLATES[m][c].approval)) return m;
  return 'custom';
}

/**
 * A full, valid rule set from what the settings screen sent: the chosen mode, then any changed rules on top of it
 * (D-216: the other rules stay as they were). Unworkable combinations are refused, never repaired silently.
 */
export function buildRules(base: unknown, changes: unknown): Rules | { error: string } {
  const start = typeof base === 'string' && (MODES as readonly string[]).includes(base) ? TEMPLATES[base as (typeof MODES)[number]]
    : base && typeof base === 'object' ? base as Rules : null;
  if (!start) return { error: 'mode_invalid' };
  const out = {} as Rules;
  for (const c of CATEGORIES) out[c] = { ...(start[c] ?? TEMPLATES.flexible[c]) };
  if (changes !== undefined && changes !== null) {
    if (typeof changes !== 'object' || Array.isArray(changes)) return { error: 'rules_invalid' };
    for (const [k, v] of Object.entries(changes as Record<string, unknown>)) {
      if (!(CATEGORIES as readonly string[]).includes(k)) return { error: 'category_invalid' };
      const rule = v as Partial<Rule> | null;
      if (!rule || typeof rule !== 'object') return { error: 'rules_invalid' };
      out[k as Category] = { scope: rule.scope as Scope, approval: rule.approval as Approval };
    }
  }
  return validate(out);
}

export function validate(rules: Rules): Rules | { error: string } {
  for (const c of CATEGORIES) {
    const x = rules[c];
    if (!x || !(SCOPES as readonly string[]).includes(x.scope) || !(APPROVALS as readonly string[]).includes(x.approval)) return { error: 'rules_invalid' };
    if (FIXED.includes(c) && (x.scope !== 'MODERATOR' || x.approval !== 'DIRECT')) return { error: 'fixed_category' };
    // The moderator acts directly within what he can approve; asking him to wait for others is not workable.
    if (x.scope === 'MODERATOR' && x.approval !== 'DIRECT') return { error: 'unworkable' };
    // «الشخص نفسه» cannot be asked to find two other relatives to approve his own edit of someone else; it is for own data only.
    if (x.scope === 'SELF' && c !== 'facts' && c !== 'content') return { error: 'unworkable' };
    if ((c === 'content' || c === 'direct_help') && (!CONTENT_APPROVALS.includes(x.approval) || x.scope === 'SELF')) return { error: 'unworkable' };
  }
  return rules;
}

/** A version saved before a category existed reads that category from its mode's template («مرنة» for a custom one). */
export function complete(mode: string, rules: Partial<Rules>): Rules {
  const base = (MODES as readonly string[]).includes(mode) ? TEMPLATES[mode as (typeof MODES)[number]] : TEMPLATES.flexible;
  const out = { ...rules } as Rules;
  for (const c of CATEGORIES) if (!out[c]) out[c] = base[c];
  return out;
}

/** Strictness, to combine several categories touched by one save (§2 «الأثر المركّب»: the strictest rule governs). */
export const APPROVAL_RANK: Record<Approval, number> = { DIRECT: 0, TWO_RELATIVES: 1, MODERATOR_APPROVAL: 2 };
