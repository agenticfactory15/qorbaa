/**
 * Bounded Property-Based & Model-Based Pilot (#238 §3C).
 *
 * Zero external dependencies — deterministic seeded Mulberry32 PRNG + minimal shrinking.
 * Distinguishes generated examples (randomized trials) from unique canonical requirements.
 *
 * Covers:
 *  1. Arabic normalization & familyKey idempotence / prefix-unification invariants (@qurba/arabic)
 *  2. Genealogy graph cycle safety, unconfirmed/disputed edge isolation & non-lineage boundary (D-045/D-047/A01)
 *  3. #234 GAP-R1 / GAP-R2 New Lineage Claim state-machine invariants (waves, 7d TTL, disputes, atomic close)
 *  4. #237 U08 13-item equal-weight completion score invariants (1 / 0.5 / 0 / excluded, zero denominator)
 *  5. Import plan-hash & idempotent split-outcome bulk-save invariants (D08 / GAP-R4)
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { familyKey, normalizeName, sameName, toE164 } from '../../../packages/arabic/src/index.ts';

const DEFAULT_SEED = 20261210;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

/** Minimal shrinker: shrinks an array-shaped counterexample while predicate remains failing. */
function shrinkArray(arr, fails) {
  let cur = [...arr];
  let improved = true;
  while (improved && cur.length > 1) {
    improved = false;
    for (let i = 0; i < cur.length; i++) {
      const cand = cur.slice(0, i).concat(cur.slice(i + 1));
      if (fails(cand)) {
        cur = cand;
        improved = true;
        break;
      }
    }
  }
  return cur;
}

describe('Property-based & model-based pilot (#238 §3C, seed=20261210)', () => {
  it('Property 1 (@qurba/arabic): normalizeName and familyKey are idempotent and invariant under diacritics/alef/ال prefix', () => {
    const rng = mulberry32(DEFAULT_SEED);
    const roots = ['دخيل', 'عتيبة', 'شمّر', 'حربي', 'سبيعي', 'عبد الله', 'إبراهيم', 'أحمد', 'موسى', 'فاطمة'];
    const prefixes = ['', 'ال', 'ال ', 'آل ', 'أَلْ ', 'اَل'];
    const diacritics = ['', '\u064e', '\u064f', '\u0650', '\u0651', '\u0640'];

    for (let trial = 0; trial < 200; trial++) {
      const base = pick(rng, roots);
      const noisy = [...base].map(ch => ch + pick(rng, diacritics)).join('');
      const withPrefix = pick(rng, prefixes) + noisy;

      // Idempotence: f(f(x)) === f(x)
      assert.equal(normalizeName(normalizeName(noisy)), normalizeName(noisy), `trial ${trial}`);
      assert.equal(familyKey(familyKey(withPrefix)), familyKey(withPrefix), `trial ${trial}`);
      // Prefix invariance: آل/ال variations map to the same canonical familyKey
      assert.equal(familyKey(withPrefix), familyKey(base), `trial ${trial}: "${withPrefix}" vs "${base}"`);
      assert.equal(sameName(base, noisy), true, `trial ${trial}`);
    }

    // E.164 Saudi phone normalization invariant across ASCII & Arabic-Indic digits
    const arDigits = '٠١٢٣٤٥٦٧٨٩';
    for (let trial = 0; trial < 100; trial++) {
      let tail = '';
      for (let k = 0; k < 8; k++) tail += Math.floor(rng() * 10);
      const ascii = `05${tail}`;
      const arabic = '٠٥' + [...tail].map(d => arDigits[Number(d)]).join('');
      assert.equal(toE164(ascii), `+9665${tail}`, `trial ${trial}`);
      assert.equal(toE164(arabic), `+9665${tail}`, `trial ${trial}`);
    }
  });

  it('Property 2 (Genealogy graph model): cycles terminate safely and unconfirmed/disputed edges never grant lineage membership', () => {
    const rng = mulberry32(DEFAULT_SEED + 1);

    function reachableConfirmedAncestors(edges, start) {
      const adj = new Map();
      for (const e of edges) {
        if (e.kind !== 'P' || e.status !== 'confirmed') continue;
        if (!adj.has(e.to)) adj.set(e.to, []);
        adj.get(e.to).push(e.from);
      }
      const seen = new Set([start]);
      const queue = [start];
      while (queue.length) {
        const cur = queue.shift();
        for (const p of adj.get(cur) || []) {
          if (!seen.has(p)) {
            seen.add(p);
            queue.push(p);
          }
        }
      }
      return seen;
    }

    const statuses = ['confirmed', 'unconfirmed', 'disputed'];
    const kinds = ['P', 'S', 'M'];
    for (let trial = 0; trial < 150; trial++) {
      const nodeCount = 4 + Math.floor(rng() * 8);
      const nodes = Array.from({ length: nodeCount }, (_, i) => `P${i}`);
      const edges = [];
      const edgeCount = 3 + Math.floor(rng() * 16);
      for (let e = 0; e < edgeCount; e++) {
        edges.push({
          kind: pick(rng, kinds),
          from: pick(rng, nodes),
          to: pick(rng, nodes),
          status: pick(rng, statuses),
        });
      }
      // Inject deliberate cycle P0 -> P1 -> P0 to prove cycle termination
      edges.push({ kind: 'P', from: 'P0', to: 'P1', status: 'confirmed' });
      edges.push({ kind: 'P', from: 'P1', to: 'P0', status: 'confirmed' });

      const anc = reachableConfirmedAncestors(edges, 'P0');
      assert.ok(anc.size <= nodeCount, `cycle traversal must stay bounded (trial ${trial})`);

      // Removing all non-confirmed/non-P edges must yield the exact same confirmed ancestor set
      const confirmedOnly = edges.filter(e => e.kind === 'P' && e.status === 'confirmed');
      assert.deepEqual(
        [...anc].sort(),
        [...reachableConfirmedAncestors(confirmedOnly, 'P0')].sort(),
        `unconfirmed/disputed/non-P edges leaked into lineage (trial ${trial})`,
      );
    }
  });

  it('Property 3 (#234 GAP-R1/GAP-R2 model): lineage claim state machine preserves thresholds, 2-wave limit, atomic close, and post-confirm dispute safety', () => {
    const rng = mulberry32(DEFAULT_SEED + 2);
    const modes = [
      { mode: 'flexible', required: 1 },
      { mode: 'balanced', required: 2 },
      { mode: 'conservative', required: 'moderator' },
    ];
    const events = ['confirm', 'dont_know', 'dispute', 'expire_7d', 'moderator_approve'];

    function runClaimTrace(modeCfg, trace) {
      let state = 'pending_confirm';
      let wave = 1;
      let confirms = 0;
      let pendingRequests = 3;
      let membershipGranted = false;
      let moderatorApproved = false;
      let personalScopeAlive = true;

      for (const ev of trace) {
        if (ev === 'confirm' && state === 'pending_confirm' && pendingRequests > 0) {
          confirms++;
          pendingRequests--;
          if (typeof modeCfg.required === 'number' && confirms >= modeCfg.required) {
            state = 'confirmed';
            membershipGranted = true;
            pendingRequests = 0; // atomic close of remaining requests
          }
        } else if (ev === 'moderator_approve' && state === 'pending_confirm' && modeCfg.required === 'moderator') {
          state = 'confirmed';
          membershipGranted = true;
          moderatorApproved = true;
          pendingRequests = 0;
        } else if (ev === 'dont_know' && state === 'pending_confirm') {
          // Non-blocking per GAP-R2
        } else if (ev === 'dispute') {
          if (state === 'pending_confirm') {
            state = 'disputed';
            pendingRequests = 0;
          } else if (state === 'confirmed') {
            // Post-confirm objection opens standard #152 dispute WITHOUT auto-revoking membership
            state = 'confirmed_under_dispute';
          }
        } else if (ev === 'expire_7d' && state === 'pending_confirm') {
          if (wave < 2) {
            wave++;
            pendingRequests = 3;
          } else {
            state = 'expired_unlinked';
            pendingRequests = 0;
          }
        }

        // Invariants checked after EVERY transition:
        if (!personalScopeAlive) return { ok: false, reason: 'personal_scope_lost' };
        if (wave > 2) return { ok: false, reason: 'exceeded_2_waves' };
        if (state === 'confirmed' && pendingRequests !== 0) return { ok: false, reason: 'unclosed_pending_after_confirm' };
        if (state === 'confirmed_under_dispute' && !membershipGranted) return { ok: false, reason: 'auto_revoked_on_dispute' };
        if (state === 'disputed' && membershipGranted) return { ok: false, reason: 'linked_despite_pre_confirm_dispute' };
        if (state === 'expired_unlinked' && membershipGranted) return { ok: false, reason: 'linked_after_expiry' };
        if (modeCfg.required === 'moderator' && state === 'confirmed' && !moderatorApproved) {
          return { ok: false, reason: 'conservative_bypassed_moderator' };
        }
      }
      return { ok: true, state, wave, membershipGranted };
    }

    for (let trial = 0; trial < 200; trial++) {
      const modeCfg = pick(rng, modes);
      const len = 1 + Math.floor(rng() * 12);
      const trace = Array.from({ length: len }, () => pick(rng, events));
      const res = runClaimTrace(modeCfg, trace);
      assert.equal(res.ok, true, `mode=${modeCfg.mode} trace=${JSON.stringify(trace)} err=${res.reason}`);
    }

    // Verify shrinker utility minimizes a synthetic failing trace deterministically
    const failing = ['dont_know', 'confirm', 'expire_7d', 'dispute'];
    const minimized = shrinkArray(failing, t => t.includes('dispute'));
    assert.deepEqual(minimized, ['dispute']);
  });

  it('Property 4 (#237 U08 model): 13-item equal-weight completion score stays in [0,100], handles zero denominator, and never fakes multi-member completion', () => {
    const rng = mulberry32(DEFAULT_SEED + 3);
    const states = ['done', 'partial', 'missing', 'not_applicable', 'dismissed_reminder'];
    const weightOf = s => (s === 'done' ? 1 : s === 'partial' ? 0.5 : 0);
    const applicable = s => s !== 'not_applicable' && s !== 'dismissed_reminder';

    function computeCompletion(items) {
      assert.equal(items.length, 13);
      const active = items.filter(applicable);
      if (active.length === 0) return { denominator: 0, percent: null };
      const sum = active.reduce((acc, s) => acc + weightOf(s), 0);
      return { denominator: active.length, percent: Math.round((sum / active.length) * 100) };
    }

    for (let trial = 0; trial < 150; trial++) {
      const items = Array.from({ length: 13 }, () => pick(rng, states));
      const res = computeCompletion(items);
      if (res.denominator === 0) {
        assert.equal(res.percent, null, 'zero applicable denominator must not emit misleading 0% or 100%');
      } else {
        assert.ok(res.percent >= 0 && res.percent <= 100, `out of bounds: ${res.percent}`);
      }
    }
    // Explicit zero-denominator & exact-value boundary assertions (not just numeric range)
    assert.deepEqual(computeCompletion(Array(13).fill('not_applicable')), { denominator: 0, percent: null });
    assert.deepEqual(computeCompletion(Array(13).fill('dismissed_reminder')), { denominator: 0, percent: null });
    assert.deepEqual(computeCompletion(Array(13).fill('done')), { denominator: 13, percent: 100 });
    assert.deepEqual(computeCompletion(Array(13).fill('missing')), { denominator: 13, percent: 0 });
    assert.deepEqual(
      computeCompletion(['done', 'partial', 'missing', 'done', ...Array(9).fill('not_applicable')]),
      { denominator: 4, percent: 63 }, // (1 + 0.5 + 0 + 1) / 4 = 2.5/4 = 62.5% -> 63%
    );
  });

  it('Property 5 (#234 GAP-R4/D08 model): split-outcome bulk save is idempotent and withholds rows dependent on unapproved prerequisites', () => {
    const rng = mulberry32(DEFAULT_SEED + 4);
    const kinds = ['clean', 'needs_approval', 'ambiguous'];

    function executeBulk(rows, savedKeys = new Set()) {
      const outcomes = [];
      for (const r of rows) {
        if (savedKeys.has(r.key)) {
          outcomes.push({ key: r.key, status: 'idempotent_existing' });
          continue;
        }
        if (r.dependsOn && !savedKeys.has(r.dependsOn)) {
          outcomes.push({ key: r.key, status: 'withheld_dependency' });
          continue;
        }
        if (r.kind === 'clean') {
          savedKeys.add(r.key);
          outcomes.push({ key: r.key, status: 'saved' });
        } else if (r.kind === 'needs_approval') {
          outcomes.push({ key: r.key, status: 'queued_gov_request' });
        } else {
          outcomes.push({ key: r.key, status: 'deferred_ambiguous' });
        }
      }
      return { outcomes, savedKeys };
    }

    for (let trial = 0; trial < 100; trial++) {
      const n = 2 + Math.floor(rng() * 8);
      const rows = [];
      for (let i = 0; i < n; i++) {
        rows.push({
          key: `row-${i}`,
          kind: pick(rng, kinds),
          dependsOn: i > 0 && rng() < 0.35 ? `row-${i - 1}` : null,
        });
      }
      const first = executeBulk(rows);
      // No dependent row may be saved if its prerequisite was not saved
      for (const r of rows) {
        if (r.dependsOn && !first.savedKeys.has(r.dependsOn)) {
          assert.equal(first.savedKeys.has(r.key), false, `dependent row ${r.key} saved without prerequisite ${r.dependsOn}`);
        }
      }
      // Retry with same keys must be idempotent (no duplicate saves)
      const beforeSize = first.savedKeys.size;
      const second = executeBulk(rows, new Set(first.savedKeys));
      assert.equal(second.savedKeys.size, beforeSize, 'retry must not duplicate or mutate saved set');
    }
  });
});
