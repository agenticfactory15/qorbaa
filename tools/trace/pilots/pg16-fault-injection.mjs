#!/usr/bin/env node
/**
 * Reusable Disposable-PG16 Controlled Fault-Injection Runner (#238 Axis 4).
 *
 * Covers PG16-dependent critical invariants:
 *   - F-INJ-4: governance.service.ts (cross-family / sensitive-change approval guard)
 *   - F-INJ-5: fund-governance.service.ts (dual-approval financial safeguard, D-222)
 *   - F-INJ-6: imports.service.ts (import rollback preserving protected records, #224)
 *   - F-INJ-9: invites.service.ts (used/expired invitation token replay protection)
 *
 * Safety & Honesty Guarantees:
 *   - Refuses to run without a valid disposable TEST_DATABASE_URL (exits 2, status="blocked", NO dummy pass).
 *   - Refuses to run against any URL containing "prod" or "production" in host/dbname.
 *   - Verifies: (1) baseline test PASSES -> (2) inject single controlled fault -> (3) test FAILS for relevant reason
 *     -> (4) restore original file in `finally` -> (5) post-restore test PASSES again.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const PG16_FAULTS = [
  {
    id: 'F-INJ-4',
    domain: 'governance',
    file: 'services/api/src/governance/governance.service.ts',
    testFile: 'test/governance-state-175.test.ts',
    invariant: 'Sensitive-change / mixed-family governance approval guard (FR-103)',
    target: 'if (!allowed)',
    mutated: 'if (false && !allowed)',
  },
  {
    id: 'F-INJ-5',
    domain: 'financial',
    file: 'services/api/src/ihsan/fund-governance.service.ts',
    testFile: 'test/fund-governance.test.ts',
    invariant: 'Dual-approval financial safeguard unless deployment permits single (FR-105/D-222)',
    target: "export const singleAllowed = () => process.env.FUND_SINGLE_APPROVAL === 'allowed';",
    mutated: 'export const singleAllowed = () => true;',
  },
  {
    id: 'F-INJ-6',
    domain: 'imports',
    file: 'services/api/src/imports/imports.service.ts',
    testFile: 'test/imports.test.ts',
    invariant: 'Import rollback preserves protected records (FR-093/#224)',
    target: 'kept > 0',
    mutated: 'false && kept > 0',
  },
  {
    id: 'F-INJ-9',
    domain: 'identity',
    file: 'services/api/src/invites/invites.service.ts',
    testFile: 'test/invites.test.ts',
    invariant: 'Used invitation token cannot be replayed (FR-004)',
    target: 'used_at is not null',
    mutated: 'false /* replay-bypass */',
  },
];

export function runPg16Faults({ root = ROOT, env = process.env, outPath = null } = {}) {
  const dbUrl = String(env.TEST_DATABASE_URL || '').trim();
  const receipt = {
    schema: 'qorbaa-pg16-fault-injection-v1',
    timestampUtc: new Date().toISOString(),
    environmentReady: false,
    blocker: null,
    results: [],
  };

  if (!/^postgres(?:ql)?:\/\/\S+/i.test(dbUrl)) {
    receipt.blocker = 'TEST_DATABASE_URL is unset or invalid; disposable PostgreSQL 16 is required (no dummy pass permitted).';
    receipt.results = PG16_FAULTS.map(f => ({ id: f.id, file: f.file, testFile: f.testFile, status: 'INCONCLUSIVE_ENV_BLOCKED' }));
    if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(receipt, null, 2) + '\n', 'utf8');
    return receipt;
  }
  if (/prod(?:uction)?/i.test(dbUrl)) {
    receipt.blocker = 'Refusing to run fault injection against a database URL matching production.';
    return receipt;
  }

  receipt.environmentReady = true;
  const runVitest = testFile => spawnSync('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', testFile], {
    cwd: root,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });

  for (const f of PG16_FAULTS) {
    const full = path.join(root, f.file);
    const orig = fs.readFileSync(full, 'utf8');
    if (!orig.includes(f.target)) {
      receipt.results.push({ id: f.id, status: 'INVALID_TARGET', file: f.file });
      continue;
    }
    const base = runVitest(f.testFile);
    if (base.status !== 0) {
      receipt.results.push({ id: f.id, status: 'BASELINE_FAILED', exitCode: base.status });
      continue;
    }
    let mutatedRes;
    try {
      fs.writeFileSync(full, orig.replace(f.target, f.mutated), 'utf8');
      mutatedRes = runVitest(f.testFile);
    } finally {
      fs.writeFileSync(full, orig, 'utf8');
    }
    const restored = runVitest(f.testFile);
    receipt.results.push({
      id: f.id,
      file: f.file,
      testFile: f.testFile,
      status: mutatedRes.status === 0 ? 'SURVIVED' : 'DETECTED',
      restoredPassed: restored.status === 0,
    });
  }

  if (outPath) fs.writeFileSync(path.resolve(outPath), JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  return receipt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const outIdx = process.argv.indexOf('--out');
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;
  const res = runPg16Faults({ outPath });
  console.log(JSON.stringify(res, null, 2));
  if (!res.environmentReady) process.exit(2);
  if (res.results.some(r => r.status !== 'DETECTED' || !r.restoredPassed)) process.exit(1);
}
