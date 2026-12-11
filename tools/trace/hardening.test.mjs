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
import { assertionsFromVitest, digest, executionConfig, executeStep, validateReceipt, validateSteps } from './evidence.mjs';
import { classifyMutation, runPg16Faults } from './pilots/pg16-fault-injection.mjs';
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
    const onlyE2e = runVerificationPlan({ ...plan, commands:plan.commands.filter(c => c.dbEnv === 'TEST_DATABASE_URL') }, {
      root: ROOT,
      env: { QORBAA_E2E_DATABASE_URL: 'postgres://local:5432/e2e' },
      quiet: true,
    });
    const apiBlocked = onlyE2e.automatedCommands.find(c => c.requiredEnv === 'TEST_DATABASE_URL');
    assert.equal(apiBlocked.status, 'blocked');
    assert.ok(apiBlocked.reason.includes('TEST_DATABASE_URL'));

    // Providing ONLY TEST_DATABASE_URL must still block E2E command
    const onlyApi = runVerificationPlan({ ...plan, commands:plan.commands.filter(c => c.dbEnv === 'QORBAA_E2E_DATABASE_URL') }, {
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
        criticalRequirements: origMap.criticalRequirements.filter(r => r !== 'FR-077'),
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
      fs.mkdirSync(path.join(dir, 'services/api/src/new-area'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'services/api/src/new-area/new-sensitive.controller.ts'), '// new sensitive route', 'utf8');
      fs.writeFileSync(path.join(dir, 'services/api/src/new-area/records.service.ts'), "const sql = 'select component_id from person';", 'utf8');
      const mapPath = path.join(dir, 'trace-map.json');
      fs.writeFileSync(mapPath, JSON.stringify({
        permissionMatrix: { monitoredControllers: [], cells: [] },
      }), 'utf8');
      const res = checkPermissionMatrix({ root: dir, mapPath });
      assert.equal(res.ok, false);
      assert.ok(res.errors.some(e => e.includes('Unregistered sensitive controller') && e.includes('new-sensitive.controller.ts')));
      assert.ok(res.errors.some(e => e.includes('Unregistered component/access consumer') && e.includes('records.service.ts')));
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

describe('Independent review evidence guards', () => {
  it('rejects missing required assertions even when the exact test file passed', () => {
    const file = 'test/policy.test.ts';
    const step = { kind:'vitest', label:'api', expected:[file] };
    const scenarios = [{id:'SC-APPROVAL',file,title:'denies access'}];
    const results = assertionsFromVitest({ testResults:[{name:file,assertionResults:[{title:'allows ordinary reads',status:'passed'}]}] }, ROOT);
    assert.match(validateSteps([step],[{...step,exitCode:0,results}],scenarios),/required assertion missing/);
    assert.match(validateSteps([step,{...step,label:'web'}],[{...step,exitCode:0,results}],scenarios),/missing execution steps/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-node-reporter-'));
    try {
      fs.writeFileSync(path.join(dir,'smoke.test.mjs'), "import { test } from 'node:test'; test('named case', () => {});\n");
      const shape = {kind:'node',label:'real-node',expected:['smoke.test.mjs']};
      const actual = executeStep(shape,{root:dir,env:process.env,quiet:true});
      assert.equal(validateSteps([shape],[actual],[{id:'named',file:'smoke.test.mjs',title:'named case'}]),null);
    } finally {
      fs.rmSync(dir,{recursive:true,force:true});
    }
  });

  it('rejects missing, partial, or aborted E2E summaries despite successful exit', () => {
    const step = { kind:'e2e', label:'integrated', expected:[] };
    for (const summary of [undefined,{ ok:true, passed:1 },{ok:true,passed:26,total:26,required:26,aborted:true,abortReason:null,failedChecks:[]}]) {
      assert.match(validateSteps([step],[{...step,exitCode:0,summary}],[]),/incomplete E2E summary/);
    }
  });

  it('does not ignore skipped tests in a later pnpm workspace summary', () => {
    const result = parseTestRunnerCounts('packages/a test:  Tests  3 passed (3)\nservices/b test:  Tests  1 passed | 2 skipped (3)');
    assert.equal(result.total,6);
    assert.equal(result.skipped,2);
  });

  it('rejects partial receipts and caller labels with no known clean provenance', () => {
    const plan={files:['a','b'],requirements:[],commands:[]};
    const wrong={schema:'qorbaa-results-v1',commit:'74df922',config:'ci',source:'factory'};
    assert.match(validateReceipt(wrong,plan,{root:ROOT,expectedProfile:'ci',scenarios:[]})[0],/requires a factory/);
    const receipt={schema:'qorbaa-verify-receipt-v3',source:'factory',commit:'74df922',worktreeDirty:true,
      config:executionConfig({}),planDigest:digest({...plan,files:['a']}),automatedCommands:[]};
    const failures=validateReceipt(receipt,plan,{root:ROOT,expectedProfile:'ci',scenarios:[]});
    assert.ok(failures.some(x=>x.includes('exact clean')));
    assert.ok(failures.some(x=>x.includes('environment')));
    assert.ok(failures.some(x=>x.includes('scope')));
  });

  it('never credits a fault for compile errors or missing baseline and restored assertions', async () => {
    const base={fileOk:true,exitCode:0,rows:[{title:'expected refusal',status:'passed'}]};
    const bad={fileOk:false,exitCode:1,rows:[]};
    const unrelated={fileOk:true,exitCode:1,rows:[{title:'expected refusal',status:'failed',assertion:false,signature:true}]};
    const good={fileOk:true,exitCode:1,rows:[{title:'expected refusal',status:'failed',assertion:true,signature:true}]};
    assert.equal(classifyMutation(base,bad,base,'expected refusal'),'INCONCLUSIVE_MUTANT');
    assert.equal(classifyMutation(base,unrelated,base,'expected refusal'),'INCONCLUSIVE_MUTANT');
    assert.equal(classifyMutation(base,good,bad,'expected refusal'),'RESTORE_UNVERIFIED');
    assert.equal(classifyMutation(bad,good,base,'expected refusal'),'BASELINE_BLOCKED');
    assert.equal(classifyMutation(base,good,base,'expected refusal'),'DETECTED');
    const external=await runPg16Faults({root:ROOT,env:{TEST_DATABASE_URL:'postgres://127.0.0.1:5555/other_test'}});
    assert.equal(external.environmentReady,false);
  });
});
