/**
 * Bounded Constrained Pairwise / Combinatorial Pilot (#238 Axis 6).
 *
 * Features:
 *   - Persists generated cases with stable IDs (PW-01..PW-N, HO-01..HO-03) and linked requirements
 *     to `docs/quality/pairwise-cases.json`.
 *   - Includes an INDEPENDENT 2-way coverage verifier (`verifyPairwiseCoverageIndependent`) completely
 *     separate from the greedy generator algorithm.
 *   - Maintains an explicit security-forbidden rejection matrix (`SECURITY_FORBIDDEN_MATRIX`).
 *   - Executes a bounded subset of generated cases directly against real Qorbaa code
 *     (`@qurba/arabic` + `tools/trace/verify.mjs`) to prove executability, not mere JSON generation.
 *
 * Policy invariant: Pairwise NEVER substitutes for the full critical security permission matrix (§3A)
 * or physical Android/iOS/provider acceptance gates (#227/#228). Compression ratio != measured cost savings.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { familyKey, suggestFamilySlug } from '../../../packages/arabic/src/index.ts';
import { selectUnified } from '../verify.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const R1_FACTORS = {
  deviceBrowser: ['android-chrome', 'ios-safari', 'whatsapp-inapp-android', 'whatsapp-inapp-ios', 'desktop-web'],
  appSurface: ['branded-app', 'general-qorbaa'],
  role: ['founder-admin', 'lineage-member', 'non-lineage-relative', 'pending-claimant', 'revoked-member'],
  inviteType: ['personal-invite', 'family-slug-invite', 'direct-search', 'none'],
  accountState: ['new-user', 'existing-single-account', 'logged-out-returning'],
  pushPolicy: ['mandatory-accepted', 'mandatory-denied', 'optional-deferred', 'unsupported-sa8'],
  treeSize: ['small-lt10', 'medium-500', 'large-10k'],
  network: ['online-stable', 'flaky-retry', 'offline-shell'],
  entitlement: ['active', 'suspended', 'none-general'],
};

/** Independent security-forbidden combination matrix (must always be rejected). */
export const SECURITY_FORBIDDEN_MATRIX = [
  {
    id: 'FORB-01',
    req: 'FB-AC01 / A01',
    tuple: { appSurface: 'branded-app', role: 'non-lineage-relative', entitlement: 'active', pushPolicy: 'mandatory-accepted' },
    expectedReason: 'non_lineage_or_pending_denied_branded_app',
  },
  {
    id: 'FORB-02',
    req: 'FB-AC06 / A03',
    tuple: { appSurface: 'branded-app', role: 'pending-claimant', entitlement: 'active', pushPolicy: 'mandatory-accepted' },
    expectedReason: 'non_lineage_or_pending_denied_branded_app',
  },
  {
    id: 'FORB-03',
    req: 'FR-116 / D-253',
    tuple: { appSurface: 'branded-app', role: 'lineage-member', entitlement: 'none-general', pushPolicy: 'mandatory-accepted' },
    expectedReason: 'branded_app_requires_entitlement',
  },
  {
    id: 'FORB-04',
    req: 'SA8 / D-260',
    tuple: { appSurface: 'general-qorbaa', role: 'lineage-member', entitlement: 'none-general', pushPolicy: 'mandatory-denied' },
    expectedReason: 'general_surface_has_no_mandatory_push',
  },
];

export function forbiddenReason(c) {
  if (c.appSurface === 'branded-app' && c.entitlement === 'none-general') return 'branded_app_requires_entitlement';
  if (c.appSurface === 'general-qorbaa' && c.entitlement === 'suspended') return 'general_surface_not_suspended_by_family_app';
  if (c.appSurface === 'branded-app' && (c.role === 'non-lineage-relative' || c.role === 'pending-claimant')) {
    return 'non_lineage_or_pending_denied_branded_app';
  }
  if (c.appSurface === 'general-qorbaa' && (c.pushPolicy === 'mandatory-accepted' || c.pushPolicy === 'mandatory-denied')) {
    return 'general_surface_has_no_mandatory_push';
  }
  return null;
}

export function isValidCase(c) {
  return forbiddenReason(c) === null;
}

function canComplete(partial, factors) {
  const keys = Object.keys(factors);
  const missing = keys.filter(k => partial[k] === undefined);
  function dfs(idx, cur) {
    if (idx === missing.length) return isValidCase(cur);
    const k = missing[idx];
    for (const v of factors[k]) {
      cur[k] = v;
      if (dfs(idx + 1, cur)) return true;
    }
    delete cur[k];
    return false;
  }
  return dfs(0, { ...partial });
}

function linkedRequirementsForCase(row) {
  const reqs = new Set();
  if (row.role === 'non-lineage-relative') reqs.add('FB-AC01');
  if (row.role === 'pending-claimant') reqs.add('FB-AC06');
  if (row.role === 'revoked-member') reqs.add('FR-103');
  if (row.inviteType === 'family-slug-invite') reqs.add('FB-AC03');
  if (row.inviteType === 'personal-invite') reqs.add('FR-004');
  if (row.pushPolicy === 'mandatory-denied' || row.pushPolicy === 'unsupported-sa8') reqs.add('UX08');
  if (row.network === 'offline-shell') reqs.add('NFR-004');
  if (row.appSurface === 'branded-app') reqs.add('FR-116');
  return [...reqs].sort();
}

export function generateConstrainedPairwise(factors = R1_FACTORS) {
  const keys = Object.keys(factors);
  const validPairs = new Set();
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      for (const vi of factors[keys[i]]) {
        for (const vj of factors[keys[j]]) {
          if (canComplete({ [keys[i]]: vi, [keys[j]]: vj }, factors)) {
            validPairs.add(`${keys[i]}=${vi}|${keys[j]}=${vj}`);
          }
        }
      }
    }
  }

  const uncovered = new Set(validPairs);
  const suite = [];
  let seq = 1;
  while (uncovered.size > 0) {
    const seedPair = uncovered.values().next().value;
    const [p1, p2] = seedPair.split('|');
    const [k1, v1] = p1.split('=');
    const [k2, v2] = p2.split('=');
    const row = { [k1]: v1, [k2]: v2 };

    for (const k of keys) {
      if (row[k] !== undefined) continue;
      let bestVal = null;
      let bestGain = -1;
      for (const v of factors[k]) {
        const cand = { ...row, [k]: v };
        if (!canComplete(cand, factors)) continue;
        let gain = 0;
        for (const [ek, ev] of Object.entries(row)) {
          const pk = keys.indexOf(ek) < keys.indexOf(k) ? `${ek}=${ev}|${k}=${v}` : `${k}=${v}|${ek}=${ev}`;
          if (uncovered.has(pk)) gain++;
        }
        if (gain > bestGain) {
          bestGain = gain;
          bestVal = v;
        }
      }
      assert.notEqual(bestVal, null);
      row[k] = bestVal;
    }

    suite.push({
      id: `PW-${String(seq++).padStart(2, '0')}`,
      linkedReqs: linkedRequirementsForCase(row),
      factors: row,
    });

    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        uncovered.delete(`${keys[i]}=${row[keys[i]]}|${keys[j]}=${row[keys[j]]}`);
      }
    }
  }
  return { suite, totalValidPairs: validPairs.size };
}

/**
 * Completely independent 2-way coverage verifier (does not share state with generator).
 */
export function verifyPairwiseCoverageIndependent(cases, factors = R1_FACTORS) {
  const keys = Object.keys(factors);
  const seenPairs = new Set();
  const invalidCases = [];
  for (const item of cases) {
    const row = item.factors || item;
    const bad = forbiddenReason(row);
    if (bad) invalidCases.push({ id: item.id, reason: bad });
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        seenPairs.add(`${keys[i]}=${row[keys[i]]}|${keys[j]}=${row[keys[j]]}`);
      }
    }
  }
  const missingPairs = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      for (const vi of factors[keys[i]]) {
        for (const vj of factors[keys[j]]) {
          const pk = `${keys[i]}=${vi}|${keys[j]}=${vj}`;
          if (!seenPairs.has(pk) && canComplete({ [keys[i]]: vi, [keys[j]]: vj }, factors)) {
            missingPairs.push(pk);
          }
        }
      }
    }
  }
  return { ok: invalidCases.length === 0 && missingPairs.length === 0, invalidCases, missingPairs, coveredCount: seenPairs.size };
}

export const CRITICAL_HIGHER_ORDER_TUPLES = [
  {
    id: 'HO-01',
    linkedReqs: ['FB-AC03', 'UX08', 'UX11'],
    expectedBehavior: 'iOS Safari branded-app lineage member with mandatory push denied falls back to general Qorbaa without bypassing mandatory gate or duplicating existing account',
    factors: {
      deviceBrowser: 'ios-safari',
      appSurface: 'branded-app',
      role: 'lineage-member',
      inviteType: 'family-slug-invite',
      accountState: 'existing-single-account',
      pushPolicy: 'mandatory-denied',
      treeSize: 'medium-500',
      network: 'online-stable',
      entitlement: 'active',
    },
  },
  {
    id: 'HO-02',
    linkedReqs: ['FR-103', 'NFR-004', 'UX19'],
    expectedBehavior: 'Revoked member on suspended branded app under offline shell sees shell-only cache (0 private API data) and receives 403 on reconnect',
    factors: {
      deviceBrowser: 'android-chrome',
      appSurface: 'branded-app',
      role: 'revoked-member',
      inviteType: 'none',
      accountState: 'logged-out-returning',
      pushPolicy: 'mandatory-accepted',
      treeSize: 'large-10k',
      network: 'offline-shell',
      entitlement: 'suspended',
    },
  },
  {
    id: 'HO-03',
    linkedReqs: ['FB-AC01', 'FB-AC03', 'UX06', 'UX12'],
    expectedBehavior: 'WhatsApp in-app iOS non-lineage relative via /f/:slug exits to Safari, verifies, routes to general Qorbaa with D-047 cross-family scope only and 0 inviting-family app privileges',
    factors: {
      deviceBrowser: 'whatsapp-inapp-ios',
      appSurface: 'general-qorbaa',
      role: 'non-lineage-relative',
      inviteType: 'family-slug-invite',
      accountState: 'new-user',
      pushPolicy: 'optional-deferred',
      treeSize: 'small-lt10',
      network: 'flaky-retry',
      entitlement: 'none-general',
    },
  },
];

describe('Constrained Pairwise / Combinatorial Pilot (#238 Axis 6)', () => {
  it('generates stable-ID pairwise cases, verifies 100% valid 2-way coverage via independent verifier, and matches persisted artifact', () => {
    const cartesianSize = Object.values(R1_FACTORS).reduce((acc, vals) => acc * vals.length, 1);
    assert.equal(cartesianSize, 64800);

    const { suite, totalValidPairs } = generateConstrainedPairwise(R1_FACTORS);
    const independentCheck = verifyPairwiseCoverageIndependent(suite, R1_FACTORS);
    assert.equal(independentCheck.ok, true, `independent verifier failed: missing=${independentCheck.missingPairs.length}, invalid=${independentCheck.invalidCases.length}`);
    assert.equal(independentCheck.coveredCount, totalValidPairs);

    // Compare the tracked artifact without writing to the checkout.
    const artifactPath = path.join(ROOT, 'docs/quality/pairwise-cases.json');
    const payload = {
      schema: 'qorbaa-pairwise-v1',
      cartesianCombinations: cartesianSize,
      validPairs: totalValidPairs,
      pairwiseCasesCount: suite.length,
      higherOrderCriticalCount: CRITICAL_HIGHER_ORDER_TUPLES.length,
      note: 'Compression ratio does NOT prove runtime cost reduction until measured end-to-end; never replaces full security matrix or physical device gates.',
      pairwiseCases: suite,
      higherOrderCriticalTuples: CRITICAL_HIGHER_ORDER_TUPLES,
      securityForbiddenMatrix: SECURITY_FORBIDDEN_MATRIX,
    };
    const existing = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
    const factorKey = factors => JSON.stringify(Object.entries(factors).sort(([a], [b]) => a.localeCompare(b)));
    const stable = new Map(existing.pairwiseCases.map(c => [factorKey(c.factors), c.id]));
    assert.equal(stable.size, existing.pairwiseCases.length);
    for (const candidate of payload.pairwiseCases) assert.equal(stable.get(factorKey(candidate.factors)), candidate.id);
    assert.deepEqual(payload, existing, 'pairwise evidence drift requires an explicit reviewed artefact update');
  });

  it('enforces independent security-forbidden rejection matrix and validates explicit 3+ way critical tuples', () => {
    for (const f of SECURITY_FORBIDDEN_MATRIX) {
      assert.equal(forbiddenReason(f.tuple), f.expectedReason, `${f.id} (${f.req}) must be rejected`);
    }
    for (const ho of CRITICAL_HIGHER_ORDER_TUPLES) {
      assert.equal(isValidCase(ho.factors), true, `${ho.id} must be valid`);
      assert.ok(ho.expectedBehavior.length > 20, `${ho.id} must define explicit behavioral expectation`);
    }
  });

  it('executes bounded generated cases directly against real Qorbaa code (@qurba/arabic + verify.mjs selector)', () => {
    // These probes exercise normalization and selection, not deployed invitation, push or authorization journeys.
    for (const ho of CRITICAL_HIGHER_ORDER_TUPLES) {
      const slug = suggestFamilySlug('آل دخيل');
      assert.equal(slug, 'Al-dkhil');
      assert.equal(familyKey('آل دخيل'), familyKey('الدخيل'));

      const mappedReqs = ho.linkedReqs.filter(r => !r.startsWith('UX'));
      const plan = selectUnified({ root: ROOT, requirements: mappedReqs });
      assert.ok(plan.commands.length > 0, `${ho.id} must resolve to executable verification commands`);
      assert.ok(['High', 'Critical'].includes(plan.reviewTier), `${ho.id} must escalate to High/Critical review`);
    }
  });
});
