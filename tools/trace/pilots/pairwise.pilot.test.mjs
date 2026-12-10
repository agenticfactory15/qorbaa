/**
 * Bounded Constrained Pairwise / Combinatorial Pilot (#238 §3D).
 *
 * Covers the 9 R1 factors with domain forbidden-combination constraints,
 * achieves 100% valid 2-way pair coverage vs naive Cartesian (64,800 combos),
 * and appends explicit 3+ way critical security/state tuples.
 *
 * Policy invariant: Pairwise NEVER replaces the full critical security permission
 * matrix (§3A) or physical Android/iOS/provider acceptance gates (#227/#228).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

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

/** Domain validity constraints (returns null if valid, or reason string if forbidden). */
export function forbiddenReason(c) {
  // Branded app requires an active or suspended entitlement (never none-general)
  if (c.appSurface === 'branded-app' && c.entitlement === 'none-general') {
    return 'branded_app_requires_entitlement';
  }
  // General Qorbaa surface cannot have suspended family-app entitlement as its own app gate
  if (c.appSurface === 'general-qorbaa' && c.entitlement === 'suspended') {
    return 'general_surface_not_suspended_by_family_app';
  }
  // Per #234 A01 / FB-AC01: non-lineage & pending claimants NEVER receive branded-app home eligibility
  if (c.appSurface === 'branded-app' && (c.role === 'non-lineage-relative' || c.role === 'pending-claimant')) {
    return 'non_lineage_or_pending_denied_branded_app';
  }
  // Mandatory push policy belongs to branded-app entitlement; general Qorbaa is optional/unsupported
  if (c.appSurface === 'general-qorbaa' && (c.pushPolicy === 'mandatory-accepted' || c.pushPolicy === 'mandatory-denied')) {
    return 'general_surface_has_no_mandatory_push';
  }
  return null;
}

export function isValidCase(c) {
  return forbiddenReason(c) === null;
}

/** Deterministic greedy constrained 2-way (pairwise) generator. */
export function generateConstrainedPairwise(factors = R1_FACTORS) {
  const keys = Object.keys(factors);
  const validPairs = new Set();

  // Enumerate all pairs that participate in at least one valid assignment
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const ki = keys[i];
      const kj = keys[j];
      for (const vi of factors[ki]) {
        for (const vj of factors[kj]) {
          // Check if (ki=vi, kj=vj) is satisfiable with some completion
          if (canComplete({ [ki]: vi, [kj]: vj }, factors)) {
            validPairs.add(`${ki}=${vi}|${kj}=${vj}`);
          }
        }
      }
    }
  }

  const uncovered = new Set(validPairs);
  const suite = [];

  while (uncovered.size > 0) {
    // Seed from first uncovered pair
    const seedPair = uncovered.values().next().value;
    const [p1, p2] = seedPair.split('|');
    const [k1, v1] = p1.split('=');
    const [k2, v2] = p2.split('=');
    const row = { [k1]: v1, [k2]: v2 };

    // Greedily fill remaining factors maximizing newly covered valid pairs
    for (const k of keys) {
      if (row[k] !== undefined) continue;
      let bestVal = null;
      let bestGain = -1;
      for (const v of factors[k]) {
        const candidate = { ...row, [k]: v };
        if (!canComplete(candidate, factors)) continue;
        let gain = 0;
        for (const [ek, ev] of Object.entries(row)) {
          const pairKey = keys.indexOf(ek) < keys.indexOf(k) ? `${ek}=${ev}|${k}=${v}` : `${k}=${v}|${ek}=${ev}`;
          if (uncovered.has(pairKey)) gain++;
        }
        if (gain > bestGain) {
          bestGain = gain;
          bestVal = v;
        }
      }
      assert.notEqual(bestVal, null, `failed to complete valid row from ${seedPair}`);
      row[k] = bestVal;
    }

    assert.equal(isValidCase(row), true, `generated invalid case: ${forbiddenReason(row)}`);
    suite.push(row);

    // Mark all pairs covered by this row
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        uncovered.delete(`${keys[i]}=${row[keys[i]]}|${keys[j]}=${row[keys[j]]}`);
      }
    }
  }

  return { suite, totalValidPairs: validPairs.size };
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

/** Explicit mandatory 3+ way critical scenarios that 2-way pairwise alone cannot guarantee. */
export const CRITICAL_HIGHER_ORDER_TUPLES = [
  {
    id: 'HO-01',
    desc: 'iOS Safari + branded app + mandatory push denied + existing single account + family-slug invite',
    tuple: {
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
    desc: 'Revoked member + branded app + suspended entitlement + offline shell + logged-out returning',
    tuple: {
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
    desc: 'WhatsApp in-app iOS + non-lineage relative + family-slug invite + new user + flaky retry (must route to general Qorbaa)',
    tuple: {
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

describe('Constrained Pairwise / Combinatorial Pilot (#238 §3D)', () => {
  it('achieves 100% valid 2-way pair coverage over 9 R1 factors with dramatic compression vs 64,800 Cartesian', () => {
    const cartesianSize = Object.values(R1_FACTORS).reduce((acc, vals) => acc * vals.length, 1);
    assert.equal(cartesianSize, 64800);

    const { suite, totalValidPairs } = generateConstrainedPairwise(R1_FACTORS);
    assert.ok(totalValidPairs > 300, `expected >300 valid 2-way pairs, got ${totalValidPairs}`);
    assert.ok(suite.length <= 45, `expected compact pairwise suite (<=45), got ${suite.length}`);
    for (const row of suite) {
      assert.equal(isValidCase(row), true, `forbidden combination leaked: ${forbiddenReason(row)}`);
    }
  });

  it('rejects forbidden combinations (non-lineage on branded app, branded app without entitlement) and validates explicit 3+ way critical tuples', () => {
    assert.equal(
      forbiddenReason({ appSurface: 'branded-app', role: 'non-lineage-relative', entitlement: 'active', pushPolicy: 'mandatory-accepted' }),
      'non_lineage_or_pending_denied_branded_app',
    );
    assert.equal(
      forbiddenReason({ appSurface: 'branded-app', role: 'lineage-member', entitlement: 'none-general', pushPolicy: 'mandatory-accepted' }),
      'branded_app_requires_entitlement',
    );
    for (const ho of CRITICAL_HIGHER_ORDER_TUPLES) {
      assert.equal(isValidCase(ho.tuple), true, `${ho.id} must be a valid executable combination`);
    }
  });
});
