import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { generateReport } from './trace.mjs';
import { runVerificationPlan, selectUnified } from './verify.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');

describe('Regression selector 8-scenario benchmark (§3) & evidence integrity (§4)', () => {
  it('Benchmark 1: mandatory field when adding a relative (--req FR-013 + --files) combines both inputs', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-013'],
      files: ['apps/web/src/tree/TreeActions.tsx'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'High');
    assert.ok(plan.triggeredRules.includes('requirement:FR-013'));
    assert.ok(plan.triggeredRules.includes('genealogy-and-kinship'));
    assert.ok(labels.includes('Invitations.test.tsx'), 'must include FR-013 web test');
    assert.ok(labels.includes('policy.test.ts'), 'must include downstream policy check');
    assert.ok(labels.includes('e2e-run.cjs integrated'), 'must include integrated browser gate');
  });

  it('Benchmark 2: cosmetic UI change stays bounded without heavy founder/migration suites', () => {
    const plan = selectUnified({ root: ROOT, files: ['apps/web/src/styles/app.css'] });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Low');
    assert.ok(labels.includes('pnpm --filter @qurba/web test'));
    assert.ok(!labels.includes('e2e-run.cjs founder'));
    assert.ok(plan.smoke.includes('SM-UX'));
  });

  it('Benchmark 3: women name privacy (--req FR-077 + policy.service.ts) escalates to Critical + MAN-POL', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-077'],
      files: ['services/api/src/policy/policy.service.ts'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(labels.includes('policy.test.ts'));
    assert.ok(labels.includes('governance-state-175.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs integrated'));
    assert.ok(plan.manualGates.some(g => g.includes('MAN-POL')));
  });

  it('Benchmark 4: GEDCOM import and rollback (--req FR-093,FR-106 + imports/) selects full import + founder gate', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-093', 'FR-106'],
      files: ['services/api/src/imports/imports.service.ts'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(labels.includes('@qurba/gedcom'));
    assert.ok(labels.includes('imports.test.ts'));
    assert.ok(labels.includes('founding.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs founder'));
  });

  it('Benchmark 5: authentication and invitation authorization (--req FR-002,FR-004 + identity/) escalates to Critical + DEV-PWA', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-002', 'FR-004'],
      files: ['services/api/src/identity/session.ts'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(labels.includes('auth.test.ts'));
    assert.ok(labels.includes('invites.test.ts'));
    assert.ok(labels.includes('recovery.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs integrated'));
    assert.ok(plan.manualGates.some(g => g.includes('DEV-PWA')));
  });

  it('Benchmark 6: financial approval (--req FR-105 + ihsan/) escalates to Critical + MAN-FUND', () => {
    const plan = selectUnified({
      root: ROOT,
      requirements: ['FR-105'],
      files: ['services/api/src/ihsan/fund-governance.service.ts'],
    });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(labels.includes('fund-governance.test.ts'));
    assert.ok(labels.includes('ihsan.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs integrated'));
    assert.ok(plan.manualGates.some(g => g.includes('MAN-FUND')));
  });

  it('Benchmark 7: database migration escalates to full applicable regression + MAN-RESTORE', () => {
    const plan = selectUnified({ root: ROOT, files: ['services/api/migrations/063_example.sql'] });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(plan.levels.some(l => l.includes('4 Full applicable regression')));
    assert.ok(labels.includes('pnpm typecheck'));
    assert.ok(labels.includes('pnpm test'));
    assert.ok(labels.includes('e2e-run.cjs integrated'));
    assert.ok(labels.includes('e2e-run.cjs founder'));
    assert.ok(plan.manualGates.some(g => g.includes('MAN-RESTORE')));
  });

  it('Benchmark 8: unknown-impact change escalates conservatively to full applicable regression', () => {
    const plan = selectUnified({ root: ROOT, files: ['custom/unmapped-service.ts'] });
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(plan.levels.some(l => l.includes('4 Full applicable regression')));
    assert.ok(plan.unboundedFiles.includes('custom/unmapped-service.ts'));
  });

  it('Evidence integrity (§4): blocks DB-dependent suites when TEST_DATABASE_URL is unset instead of allowing silent skipIf pass', () => {
    const plan = selectUnified({ root: ROOT, files: ['services/api/src/policy/policy.service.ts'] });
    const receipt = runVerificationPlan(plan, { root: ROOT, env: {} });
    assert.equal(receipt.automatedOk, false);
    assert.equal(receipt.overallAcceptance, 'failed_or_blocked');
    assert.ok(receipt.automatedCommands.some(c => c.status === 'blocked' && c.reason.includes('TEST_DATABASE_URL')));
  });

  it('Evidence integrity (§4): flags zero executed tests, skipped assertions, and stale commit mismatch', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-integrity-'));
    const zeroFile = path.join(dir, 'zero.json');
    fs.writeFileSync(zeroFile, JSON.stringify({ schema: 'qorbaa-results-v1', commit: 'deadbeef'.repeat(5), results: [] }), 'utf8');
    const repZero = generateReport({ root: ROOT, resultsPath: zeroFile });
    assert.equal(repZero.integrityOk, false);
    assert.ok(repZero.integrityIssues.some(i => i.includes('zero_tests_executed')));
    assert.ok(repZero.integrityIssues.some(i => i.includes('stale_commit_mismatch')));

    const skipFile = path.join(dir, 'skip.json');
    fs.writeFileSync(skipFile, JSON.stringify({
      schema: 'qorbaa-results-v1',
      results: [{ file: 'services/api/test/policy.test.ts', title: 'audience verified', status: 'skipped' }],
    }), 'utf8');
    const repSkip = generateReport({ root: ROOT, resultsPath: skipFile });
    assert.equal(repSkip.integrityOk, false);
    assert.ok(repSkip.integrityIssues.some(i => i.includes('skipped_or_blocked_assertions')));
    assert.ok(repSkip.unmappedReqs.length > 0, 'unmapped/future/manual requirements must be surfaced explicitly');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('Benchmark 9 (#234 R1): FB-AC01 non-lineage boundary combines cross-family, policy, and governance tests + MAN-POL', () => {
    const plan = selectUnified({ root: ROOT, requirements: ['FB-AC01'], files: ['services/api/src/policy/policy.service.ts'] });
    const labels = plan.commands.map(c => c.label).join('\n');
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(plan.triggeredRules.includes('requirement:FB-AC01'));
    assert.ok(plan.triggeredRules.includes('policy-and-privacy'));
    assert.ok(labels.includes('test/cross-family.test.ts'));
    assert.ok(labels.includes('test/policy.test.ts'));
    assert.ok(labels.includes('test/governance-state-175.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs integrated'));
    assert.ok(plan.manualGates.some(g => g.includes('MAN-POL')));
  });

  it('Benchmark 10 (#234 R1): multi-requirement FB-AC15,FB-AC16 + imports.service.ts deduplicates API vitest and includes founder gate', () => {
    const plan = selectUnified({ root: ROOT, requirements: ['FB-AC15', 'FB-AC16'], files: ['services/api/src/imports/imports.service.ts'] });
    const labels = plan.commands.map(c => c.label).join('\n');
    const apiVitestCount = plan.commands.filter(c => c.label.includes('--filter @qurba/api exec vitest run')).length;
    assert.equal(plan.reviewTier, 'Critical');
    assert.equal(apiVitestCount, 1, 'multiple API test files should be consolidated into one deduplicated vitest invocation');
    assert.ok(labels.includes('test/imports.test.ts'));
    assert.ok(labels.includes('test/founding.test.ts'));
    assert.ok(labels.includes('test/imports-quality-export.test.ts'));
    assert.ok(labels.includes('e2e-run.cjs founder'));
  });
});
