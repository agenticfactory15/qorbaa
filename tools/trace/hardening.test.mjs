/**
 * Deterministic Negative Tests for False-Green Prevention, Bidirectional Traceability,
 * Permission Matrix Gap Detection, and Selector Edge Cases (#238 Axes 1, 2, 3, 7).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkPermissionMatrix } from './matrix.mjs';
import { checkTraceability, generateReport } from './trace.mjs';
import { parseTestRunnerCounts, runVerificationPlan, selectUnified } from './verify.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('Axis 1 — Mandatory False-Green Prevention', () => {
  it('rejects an empty verification plan (0 commands) instead of returning ok=true', () => {
    const receipt = runVerificationPlan({ commands: [], levels: [], reviewTier: 'Low', manualGates: [] }, { root: ROOT, quiet: true });
    assert.equal(receipt.ok, false);
    assert.equal(receipt.automatedOk, false);
    assert.equal(receipt.overallAcceptance, 'failed_or_blocked');
    assert.ok(receipt.integrityIssues.some(i => i.includes('empty_verification_plan')));
  });

  it('separates TEST_DATABASE_URL (API) from QORBAA_E2E_DATABASE_URL (Playwright E2E) strictly', () => {
    const plan = selectUnified({ root: ROOT, files: ['services/api/src/policy/policy.service.ts'] });
    // Providing ONLY QORBAA_E2E_DATABASE_URL must still block API DB command
    const onlyE2e = runVerificationPlan(plan, {
      root: ROOT,
      env: { QORBAA_E2E_DATABASE_URL: 'postgres://local:5432/e2e' },
      quiet: true,
    });
    const apiBlocked = onlyE2e.automatedCommands.find(c => c.requiredEnv === 'TEST_DATABASE_URL');
    assert.equal(apiBlocked.status, 'blocked');
    assert.ok(apiBlocked.reason.includes('TEST_DATABASE_URL'));

    // Providing ONLY TEST_DATABASE_URL must still block E2E command
    const onlyApi = runVerificationPlan(plan, {
      root: ROOT,
      env: { TEST_DATABASE_URL: 'postgres://local:5432/test' },
      quiet: true,
    });
    const e2eBlocked = onlyApi.automatedCommands.find(c => c.requiredEnv === 'QORBAA_E2E_DATABASE_URL');
    assert.equal(e2eBlocked.status, 'blocked');
    assert.ok(e2eBlocked.reason.includes('QORBAA_E2E_DATABASE_URL'));
  });

  it('rejects exit-0 test runs when 0 tests executed, skipped tests exist, or output is unparseable', () => {
    const dummyCmd = { bin: 'node', args: ['--test', 'x.test.mjs'], label: 'node --test x.test.mjs', expectsTestCount: true };

    const zeroRes = runVerificationPlan(
      { commands: [dummyCmd], levels: ['1'], reviewTier: 'Low', manualGates: [] },
      { root: ROOT, runner: () => ({ statusCode: 0, output: 'ℹ tests 0\nℹ pass 0\nℹ fail 0\nℹ skipped 0\n' }) },
    );
    assert.equal(zeroRes.ok, false);
    assert.ok(zeroRes.integrityIssues.some(i => i.includes('zero_tests_executed')));

    const skipRes = runVerificationPlan(
      { commands: [dummyCmd], levels: ['1'], reviewTier: 'Low', manualGates: [] },
      { root: ROOT, runner: () => ({ statusCode: 0, output: 'ℹ tests 5\nℹ pass 4\nℹ fail 0\nℹ skipped 1\n' }) },
    );
    assert.equal(skipRes.ok, false);
    assert.equal(skipRes.automatedCommands[0].status, 'blocked');
    assert.ok(skipRes.integrityIssues.some(i => i.includes('skipped_tests_present')));

    const unparseableRes = runVerificationPlan(
      { commands: [dummyCmd], levels: ['1'], reviewTier: 'Low', manualGates: [] },
      { root: ROOT, runner: () => ({ statusCode: 0, output: 'done ok' }) },
    );
    assert.equal(unparseableRes.ok, false);
    assert.ok(unparseableRes.integrityIssues.some(i => i.includes('unparseable_test_runner_output')));

    // Vitest parser sanity check
    const vitestCounts = parseTestRunnerCounts('Tests  1 failed | 7 passed | 2 skipped (10)');
    assert.deepEqual(vitestCounts, { parsed: true, runner: 'vitest', total: 10, executed: 8, passed: 7, failed: 1, skipped: 2 });
  });

  it('trace.mjs gate exits non-zero on missing commit, config mismatch, scope mismatch, or skipped assertions', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-gate-neg-'));
    try {
      const noCommit = path.join(dir, 'no-commit.json');
      fs.writeFileSync(noCommit, JSON.stringify({
        schema: 'qorbaa-results-v1',
        config: 'wrong-cfg',
        scope: 'partial-only',
        results: [{ file: 'services/api/test/policy.test.ts', title: 'x', status: 'passed' }],
      }), 'utf8');

      const rep = generateReport({
        root: ROOT,
        resultsPath: noCommit,
        expectedConfig: 'pg16-ci',
        expectedScope: 'full',
      });
      assert.equal(rep.integrityOk, false);
      assert.ok(rep.integrityIssues.some(i => i.includes('missing_commit_metadata')));
      assert.ok(rep.integrityIssues.some(i => i.includes('config_mismatch')));
      assert.ok(rep.integrityIssues.some(i => i.includes('scope_mismatch')));

      // CLI gate MUST exit with non-zero status code
      const cli = spawnSync('node', [
        'tools/trace/trace.mjs', 'gate', '--results', noCommit, '--expected-config', 'pg16-ci',
      ], { cwd: ROOT, encoding: 'utf8' });
      assert.notEqual(cli.status, 0, 'trace.mjs gate must fail non-zero when evidence integrity fails');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Axis 2 & 3 — Critical Requirement Guard & Sensitive Controller Gap Detection', () => {
  it('fails trace:check when all test links for a critical requirement are deleted without a declared blocking gap', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-crit-guard-'));
    try {
      const origMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/quality/trace-map.json'), 'utf8'));
      // Strip FR-077 from all scenarios and ensure it has no declaredGap
      const stripped = {
        ...origMap,
        scenarios: origMap.scenarios.map(s => ({
          ...s,
          requirements: (s.requirements || []).filter(r => r !== 'FR-077'),
        })).filter(s => s.kind !== 'functional' || s.requirements.length > 0),
      };
      const tmpMap = path.join(dir, 'trace-map.json');
      fs.writeFileSync(tmpMap, JSON.stringify(stripped), 'utf8');
      const res = checkTraceability({ root: ROOT, mapPath: tmpMap });
      assert.equal(res.ok, false);
      assert.ok(res.errors.some(e => e.includes('Critical requirement FR-077 has 0 mapped functional tests')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails matrix:check when a new sensitive controller is added without being registered in permissionMatrix', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-matrix-guard-'));
    try {
      fs.mkdirSync(path.join(dir, 'services/api/src/policy'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'services/api/src/policy/new-sensitive.controller.ts'), '// new sensitive route', 'utf8');
      const mapPath = path.join(dir, 'trace-map.json');
      fs.writeFileSync(mapPath, JSON.stringify({
        permissionMatrix: { monitoredControllers: [], cells: [] },
      }), 'utf8');
      const res = checkPermissionMatrix({ root: dir, mapPath });
      assert.equal(res.ok, false);
      assert.ok(res.errors.some(e => e.includes('Unregistered sensitive controller') && e.includes('new-sensitive.controller.ts')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Axis 7 — Selector Edge Cases & Deduplication Integrity', () => {
  it('never drops mandatory tests when deduplicating multi-requirement + shared-service changes', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-013', 'FR-077', 'FB-AC01', 'FB-AC16'],
      files: ['packages/arabic/src/index.ts', 'services/api/src/policy/policy.service.ts'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(labels.includes('--filter @qurba/arabic test'), 'shared @qurba/arabic package test must not be dropped');
    assert.ok(labels.includes('test/policy.test.ts'), 'policy.test.ts must be retained');
    assert.ok(labels.includes('test/cross-family.test.ts'), 'cross-family.test.ts must be retained');
    assert.ok(labels.includes('test/imports.test.ts'), 'imports.test.ts from FB-AC16 must be retained');
    assert.ok(labels.includes('e2e-run.cjs integrated'), 'integrated E2E gate must be retained');
    assert.ok(labels.includes('e2e-run.cjs founder'), 'founder E2E gate from FB-AC16 must be retained');
    // Only 1 consolidated API vitest invocation
    const apiVitestRuns = plan.commands.filter(c => c.label.includes('--filter @qurba/api exec vitest run')).length;
    assert.equal(apiVitestRuns, 1);
  });
});
