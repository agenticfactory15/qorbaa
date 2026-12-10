#!/usr/bin/env node
/**
 * Deterministic proportional regression planner & executor for Qorbaa (F1.2b / #229).
 *
 * Unified selection: combines --req <ID[,ID2]> AND --changed [baseRef] / --files a,b
 * AND --smoke / --full without silently ignoring any input.
 *
 * Evidence integrity (§4):
 *   - Fails closed if an API DB suite is executed via --run without TEST_DATABASE_URL
 *     (prevents Vitest `describe.skipIf(!testUrl)` from producing a fake exit-0 pass).
 *   - Records commit SHA, dirty worktree state, and config in execution receipts.
 *   - Distinguishes automated execution success from overall acceptance; manual/device gates
 *     are ALWAYS recorded as `manual_required` (`automated: false`).
 *
 * Usage:
 *   node tools/trace/verify.mjs [--req FR-013,FR-077] [--changed [baseRef] | --files a,b] [--smoke | --full] [--plan | --run] [--out <receipt.json>]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, executionConfig, executionShape, executeStep, gitIdentity, sha, validateSteps } from './evidence.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function cmd(bin, args, { requiresDb = false, dbEnv = null, expectsTestCount = false } = {}) {
  const resolvedDbEnv = dbEnv || (requiresDb ? 'TEST_DATABASE_URL' : null);
  const resolvedExpectsCount = expectsTestCount || (bin === 'node' && args[0] === '--test') || args.includes('vitest') || (bin === 'pnpm' && args.includes('test'));
  return { bin, args, label: `${bin} ${args.join(' ')}`, requiresDb: Boolean(resolvedDbEnv), dbEnv: resolvedDbEnv, expectsTestCount: resolvedExpectsCount };
}

const CMD_TYPECHECK = cmd('pnpm', ['typecheck']);
const CMD_PNPM_TEST = cmd('pnpm', ['test'], { dbEnv: 'TEST_DATABASE_URL', expectsTestCount: true });
const CMD_TRACE_CHECK = cmd('node', ['tools/trace/trace.mjs', 'check']);
const CMD_MATRIX_CHECK = cmd('node', ['tools/trace/matrix.mjs', 'check']);
const CMD_TRACE_TESTS = cmd('node', ['--test', 'tools/trace/trace.test.mjs', 'tools/trace/verify.test.mjs', 'tools/trace/benchmark.test.mjs', 'tools/trace/hardening.test.mjs', 'tools/trace/pilots/property.pilot.test.mjs', 'tools/trace/pilots/pairwise.pilot.test.mjs'], { expectsTestCount: true });
const CMD_ACCEPTANCE_CONTRACTS = cmd('node', ['--test', 'ops/acceptance/e2e-gate.test.cjs', 'ops/acceptance/release-result.test.cjs', 'ops/acceptance/foundation-scope.test.cjs'], { expectsTestCount: true });
const CMD_E2E_INTEGRATED = cmd('node', ['ops/acceptance/e2e-run.cjs', 'integrated'], { dbEnv: 'QORBAA_E2E_DATABASE_URL' });
const CMD_E2E_FOUNDER = cmd('node', ['ops/acceptance/e2e-run.cjs', 'founder'], { dbEnv: 'QORBAA_E2E_FOUNDER_DATABASE_URL' });

// Compact downstream dependency map derived from REQUIREMENTS-TRACEABILITY.md §Implementation evidence
const REQ_HIGH_RISK_ESCALATION = {
  'FR-002': { rule: 'identity-auth-and-invites', reviewTier: 'Critical', manualGates: ['DEV-PWA (if session/install handoff affected)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-004': { rule: 'identity-auth-and-invites', reviewTier: 'Critical', manualGates: ['DEV-PWA (if session/install handoff affected)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-006': { rule: 'identity-auth-and-invites', reviewTier: 'Critical', manualGates: [], commands: [CMD_E2E_FOUNDER] },
  'FR-013': { rule: 'genealogy-and-kinship', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/governance-state-175.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FR-015': { rule: 'genealogy-and-kinship', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FR-060': { rule: 'financial-ihsan-and-fund', reviewTier: 'Critical', manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-061': { rule: 'financial-ihsan-and-fund', reviewTier: 'Critical', manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-062': { rule: 'financial-ihsan-and-fund', reviewTier: 'Critical', manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-076': { rule: 'policy-and-privacy', reviewTier: 'Critical', manualGates: ['MAN-POL (cross-surface negative privacy matrix)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-077': { rule: 'policy-and-privacy', reviewTier: 'Critical', manualGates: ['MAN-POL (cross-surface negative privacy matrix)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-093': { rule: 'imports-and-gedcom', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/gedcom', 'test']), CMD_E2E_FOUNDER] },
  'FR-103': { rule: 'governance-and-roles', reviewTier: 'Critical', manualGates: ['MAN-POL'], commands: [CMD_E2E_INTEGRATED] },
  'FR-105': { rule: 'financial-ihsan-and-fund', reviewTier: 'Critical', manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'], commands: [CMD_E2E_INTEGRATED] },
  'FR-106': { rule: 'imports-and-gedcom', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/gedcom', 'test']), CMD_E2E_FOUNDER] },
  'NFR-004': { rule: 'service-worker-and-notifications', reviewTier: 'High', manualGates: ['DEV-PWA (runtime SW, offline shell-only cache, push payload)'], commands: [] },
  'NFR-020': { rule: 'policy-and-privacy', reviewTier: 'Critical', manualGates: ['MAN-POL (cross-surface negative privacy matrix)'], commands: [CMD_E2E_INTEGRATED] },
  // #234 R1 family-building & acquisition canonical clauses (D-263–D-266)
  'FB-AC01': { rule: 'policy-and-privacy', reviewTier: 'Critical', manualGates: ['MAN-POL (cross-resource D-047 non-lineage boundary)'], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/cross-family.test.ts', 'test/policy.test.ts', 'test/governance-state-175.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC02': { rule: 'identity-auth-and-invites', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/cross-family.test.ts', 'test/join.test.ts'], { requiresDb: true }), CMD_E2E_FOUNDER] },
  'FB-AC03': { rule: 'identity-auth-and-invites', reviewTier: 'Critical', manualGates: ['MAN-POL'], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/join.test.ts', 'test/invites.test.ts', 'test/cross-family.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC04': { rule: 'identity-auth-and-invites', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/join.test.ts', 'test/auth.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC05': { rule: 'identity-auth-and-invites', reviewTier: 'Critical', manualGates: ['MAN-POL (no women-name/hint leakage)'], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/invites.test.ts', 'test/join.test.ts', 'test/policy.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC06': { rule: 'governance-and-roles', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/governance.test.ts', 'test/governance-state-175.test.ts', 'test/join.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC07': { rule: 'governance-and-roles', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/governance.test.ts', 'test/governance-state-175.test.ts', 'test/changes-family.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC08': { rule: 'genealogy-and-kinship', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/join.test.ts', 'test/relatives.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC09': { rule: 'policy-and-privacy', reviewTier: 'Medium', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/web', 'test']), CMD_E2E_FOUNDER] },
  'FB-AC10': { rule: 'genealogy-and-kinship', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/kinship', 'test']), cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/relatives.test.ts', 'test/policy.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC11': { rule: 'governance-and-roles', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/relatives.test.ts', 'test/governance.test.ts'], { requiresDb: true }), CMD_E2E_INTEGRATED] },
  'FB-AC12': { rule: 'policy-and-privacy', reviewTier: 'Medium', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/relatives.test.ts'], { requiresDb: true })] },
  'FB-AC13': { rule: 'imports-and-gedcom', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/gedcom', 'test']), cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/founding.test.ts'], { requiresDb: true }), CMD_E2E_FOUNDER] },
  'FB-AC14': { rule: 'imports-and-gedcom', reviewTier: 'Critical', manualGates: ['MAN-POL'], commands: [cmd('pnpm', ['--filter', '@qurba/gedcom', 'test']), cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/cross-family.test.ts'], { requiresDb: true }), CMD_E2E_FOUNDER] },
  'FB-AC15': { rule: 'imports-and-gedcom', reviewTier: 'High', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/imports-quality-export.test.ts'], { requiresDb: true }), CMD_E2E_FOUNDER] },
  'FB-AC16': { rule: 'imports-and-gedcom', reviewTier: 'Critical', manualGates: [], commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/founding.test.ts', 'test/governance.test.ts'], { requiresDb: true }), CMD_E2E_FOUNDER] },
};

const HIGH_RISK_RULES = [
  {
    name: 'database-migrations',
    match: f => f.startsWith('services/api/migrations/'),
    escalate: 'full',
    reviewTier: 'Critical',
    commands: [CMD_TYPECHECK, CMD_PNPM_TEST, CMD_ACCEPTANCE_CONTRACTS, CMD_E2E_INTEGRATED, CMD_E2E_FOUNDER],
    manualGates: ['MAN-RESTORE (if schema/ACL rollback affected)'],
  },
  {
    name: 'shared-config-and-ci',
    match: f => /^(services\/api\/src\/config\/|package\.json$|pnpm-lock\.yaml$|tsconfig\.base\.json$|\.github\/workflows\/|ops\/acceptance\/)/.test(f),
    escalate: 'full',
    reviewTier: 'Critical',
    commands: [CMD_TYPECHECK, CMD_PNPM_TEST, CMD_ACCEPTANCE_CONTRACTS, CMD_E2E_INTEGRATED, CMD_E2E_FOUNDER],
    manualGates: [],
  },
  {
    name: 'policy-and-privacy',
    match: f => /^services\/api\/src\/(policy|profile)\//.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/governance-state-175.test.ts'], { requiresDb: true }),
      CMD_E2E_INTEGRATED,
    ],
    manualGates: ['MAN-POL (cross-surface negative privacy matrix)'],
  },
  {
    name: 'identity-auth-and-invites',
    match: f => /^(services\/api\/src\/(identity|invites|join)\/|apps\/web\/src\/(auth|join|invite)\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/auth.test.ts', 'test/invites.test.ts', 'test/join.test.ts', 'test/recovery.test.ts', 'test/policy.test.ts'], { requiresDb: true }),
      CMD_E2E_INTEGRATED,
      CMD_E2E_FOUNDER,
    ],
    manualGates: ['DEV-PWA (if session/install handoff affected)'],
  },
  {
    name: 'governance-and-roles',
    match: f => /^(services\/api\/src\/(governance|roles|moderation|changes)\/|apps\/web\/src\/(governance|moderation)\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/governance-state-175.test.ts', 'test/edit-restrictions.test.ts', 'test/changes-family.test.ts', 'test/policy.test.ts'], { requiresDb: true }),
      CMD_E2E_INTEGRATED,
    ],
    manualGates: ['MAN-POL'],
  },
  {
    name: 'genealogy-and-kinship',
    match: f => /^(services\/api\/src\/(tree|kinship|relatives|persons)\/|packages\/kinship\/|apps\/web\/src\/tree\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'High',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/kinship', 'test']),
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/governance-state-175.test.ts'], { requiresDb: true }),
      CMD_E2E_INTEGRATED,
    ],
    manualGates: [],
  },
  {
    name: 'financial-ihsan-and-fund',
    match: f => /^(services\/api\/src\/ihsan\/|apps\/web\/src\/ihsan\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/fund-governance.test.ts', 'test/ihsan.test.ts', 'test/policy.test.ts'], { requiresDb: true }),
      CMD_E2E_INTEGRATED,
    ],
    manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'],
  },
  {
    name: 'imports-and-gedcom',
    match: f => /^(services\/api\/src\/imports\/|packages\/gedcom\/|apps\/web\/src\/imports\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/gedcom', 'test']),
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/import-choices.test.ts', 'test/founding.test.ts'], { requiresDb: true }),
      CMD_E2E_FOUNDER,
    ],
    manualGates: [],
  },
  {
    name: 'service-worker-and-notifications',
    match: f => /^(apps\/web\/public\/(sw\.js|manifest\.webmanifest)$|services\/api\/src\/(push|inbox)\/|apps\/web\/src\/notifications\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'High',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/web', 'exec', 'vitest', 'run', 'src/__tests__/TextIntegrity.test.ts']),
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/push.test.ts', 'test/inbox.test.ts'], { requiresDb: true }),
    ],
    manualGates: ['DEV-PWA (runtime SW, offline shell-only cache, push payload)'],
  },
];

const BOUNDED_RULES = [
  {
    name: 'games-isolated',
    match: f => /^(services\/api\/src\/games\/|apps\/web\/src\/games\/)/.test(f),
    reviewTier: 'Low/Medium',
    commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/games.test.ts', 'test/games-reports.test.ts'], { requiresDb: true })],
    smoke: ['SM-GAME', 'SM-TREE (smoke)', 'SM-FEED (smoke)'],
  },
  {
    name: 'trace-tooling',
    match: f => /^tools\/trace\//.test(f),
    reviewTier: 'Medium',
    commands: [CMD_TRACE_TESTS, CMD_TRACE_CHECK],
    smoke: [],
  },
  {
    name: 'docs-only',
    match: f => /^docs\/.*\.md$|^docs\/quality\/trace-map\.json$/.test(f),
    reviewTier: 'Low',
    commands: [CMD_TRACE_CHECK],
    smoke: [],
  },
  {
    name: 'root-agent-docs',
    match: f => /^(AGENTS\.md|CLAUDE\.md|\.github\/pull_request_template\.md)$/.test(f),
    reviewTier: 'Low/Medium',
    commands: [CMD_TRACE_CHECK],
    smoke: ['Hosted release-acceptance gate applies for non-docs/** files'],
  },
  {
    name: 'cosmetic-web-styles',
    match: f => /^apps\/web\/src\/styles\//.test(f),
    reviewTier: 'Low',
    commands: [cmd('pnpm', ['--filter', '@qurba/web', 'test'])],
    smoke: ['SM-UX'],
  },
  {
    name: 'design-tokens-or-arabic',
    match: f => /^(packages\/tokens\/|packages\/arabic\/|design-system\/)/.test(f),
    reviewTier: 'Medium',
    commands: [
      cmd('pnpm', ['--filter', '@qurba/tokens', 'test']),
      cmd('pnpm', ['--filter', '@qurba/arabic', 'test']),
      cmd('pnpm', ['--filter', '@qurba/web', 'test']),
    ],
    smoke: ['SM-UX'],
  },
  {
    name: 'routine-domain-module',
    match: f => /^(services\/api\/src\/(feed|timeline|gatherings|messages|locations|catalog|stats|analytics)\/|apps\/web\/src\/(feed|pages|components)\/)/.test(f),
    reviewTier: 'Medium',
    commands: [cmd('pnpm', ['--filter', '@qurba/api', 'test'], { requiresDb: true }), cmd('pnpm', ['--filter', '@qurba/web', 'test'])],
    smoke: ['SM-FEED', 'SM-SOC', 'SM-UX'],
  },
  {
    name: 'tests-only',
    match: f => /^(services\/api\/test\/|apps\/web\/src\/__tests__\/|packages\/[^/]+\/test\/|tools\/[^/]+\/.*\.test\.)/.test(f),
    reviewTier: 'Low/Medium',
    commands: [CMD_TRACE_CHECK],
    smoke: [],
  },
];

function parseNameStatus(stdout) {
  const files = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split('\t');
    const status = parts[0] || '';
    if ((status.startsWith('R') || status.startsWith('C')) && parts.length >= 3) {
      files.push(parts[1], parts[2]);
    } else if (parts.length >= 2) {
      files.push(parts[1]);
    }
  }
  return files;
}

export function discoverChangedFiles(root, baseRef = 'origin/main') {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    git(['rev-parse', '--verify', `${baseRef}^{commit}`]);
  } catch (err) {
    return {
      ok: false,
      baseRef,
      error: `Git comparison base "${baseRef}" is unavailable: ${(err.stderr || err.message || '').toString().trim()}`,
      files: [],
    };
  }
  try {
    const committed = parseNameStatus(git(['diff', '--name-status', '-M', `${baseRef}...HEAD`]));
    const staged = parseNameStatus(git(['diff', '--name-status', '-M', '--cached']));
    const unstaged = parseNameStatus(git(['diff', '--name-status', '-M']));
    const untracked = git(['ls-files', '--others', '--exclude-standard'])
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    const files = [...new Set([...committed, ...staged, ...unstaged, ...untracked])].sort();
    return { ok: true, baseRef, error: null, files };
  } catch (err) {
    return {
      ok: false,
      baseRef,
      error: `Git change discovery failed: ${(err.stderr || err.message || '').toString().trim()}`,
      files: [],
    };
  }
}

function deduplicateCommands(cmdList) {
  const byLabel = new Map();
  for (const c of cmdList) byLabel.set(c.label, c);
  const hasFullPnpmTest = byLabel.has(CMD_PNPM_TEST.label);
  const hasFullApiTest = byLabel.has('pnpm --filter @qurba/api test');
  const hasFullWebTest = byLabel.has('pnpm --filter @qurba/web test');

  // Consolidate multiple individual vitest files per workspace into one deduplicated vitest invocation
  const apiVitestFiles = new Set();
  const webVitestFiles = new Set();
  const others = [];

  for (const c of byLabel.values()) {
    if (hasFullPnpmTest && c.bin === 'pnpm' && c.args[0] === '--filter') continue;
    if (c.bin === 'pnpm' && c.args[0] === '--filter' && c.args[1] === '@qurba/api' && c.args[2] === 'exec' && c.args[3] === 'vitest' && c.args[4] === 'run') {
      if (hasFullApiTest) continue;
      for (const f of c.args.slice(5)) apiVitestFiles.add(f);
      continue;
    }
    if (c.bin === 'pnpm' && c.args[0] === '--filter' && c.args[1] === '@qurba/web' && c.args[2] === 'exec' && c.args[3] === 'vitest' && c.args[4] === 'run') {
      if (hasFullWebTest) continue;
      for (const f of c.args.slice(5)) webVitestFiles.add(f);
      continue;
    }
    others.push(c);
  }

  if (apiVitestFiles.size > 0) {
    others.unshift(cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', ...[...apiVitestFiles].sort()], { requiresDb: true }));
  }
  if (webVitestFiles.size > 0) {
    others.unshift(cmd('pnpm', ['--filter', '@qurba/web', 'exec', 'vitest', 'run', ...[...webVitestFiles].sort()]));
  }
  return others;
}

export function buildFullRegressionPlan(reasons, files = [], extraManualGates = [], requirements = []) {
  const triggeredRules = Array.isArray(reasons) ? reasons : [reasons];
  const commands = deduplicateCommands([
    CMD_TYPECHECK,
    CMD_PNPM_TEST,
    CMD_TRACE_CHECK,
    CMD_MATRIX_CHECK,
    CMD_TRACE_TESTS,
    CMD_ACCEPTANCE_CONTRACTS,
    CMD_E2E_INTEGRATED,
    CMD_E2E_FOUNDER,
  ]);
  return {
    files,
    requirements,
    levels: ['1 Targeted', '2 Impact-based', '3 Product-wide smoke', '4 Full applicable regression'],
    reviewTier: 'Critical',
    triggeredRules,
    unboundedFiles: [],
    commands,
    smoke: ['All SM-*'],
    manualGates: [...new Set([
      ...extraManualGates,
      'MAN-POL, MAN-FUND, MAN-DATA, MAN-RESTORE, MAN-A11Y, DEV-PWA, DEV-NATIVE (where applicable)',
    ])],
  };
}

export function selectForRequirement(root, reqId) {
  const mapPath = path.join(root, 'docs/quality/trace-map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const hits = map.scenarios.filter(s => (s.requirements || []).includes(reqId) || (s.clauses || []).includes(reqId));
  const files = [...new Set(hits.map(h => h.file))].sort();
  const methods = [...new Set(hits.map(h => h.method))].sort();
  const rawCommands = [];
  for (const f of files) {
    if (f.startsWith('services/api/test/')) rawCommands.push(cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', f.replace('services/api/', '')], { requiresDb: true }));
    else if (f.startsWith('apps/web/src/__tests__/')) rawCommands.push(cmd('pnpm', ['--filter', '@qurba/web', 'exec', 'vitest', 'run', f.replace('apps/web/', '')]));
    else if (f.startsWith('packages/')) {
      const pkg = f.split('/')[1];
      rawCommands.push(cmd('pnpm', ['--filter', `@qurba/${pkg}`, 'test']));
    }
    else if (f.startsWith('ops/acceptance/')) rawCommands.push(CMD_ACCEPTANCE_CONTRACTS);
  }
  const baseReq = reqId.split('.')[0];
  const riskMeta = REQ_HIGH_RISK_ESCALATION[baseReq] || null;
  if (riskMeta) rawCommands.push(...riskMeta.commands);
  return {
    reqId,
    scenarioCount: hits.length,
    methods,
    files,
    riskMeta,
    commands: deduplicateCommands(rawCommands),
  };
}

/**
 * Unified selector: combines requirement IDs + changed files + optional smoke/full flags
 * into one deduplicated, conservatively escalated regression plan.
 */
export function selectUnified({
  root = DEFAULT_ROOT,
  files = [],
  requirements = [],
  discoveryError = null,
  forceSmoke = false,
  forceFull = false,
} = {}) {
  if (forceFull || discoveryError) {
    const reason = discoveryError ? `conservative-escalation: ${discoveryError}` : 'explicit-full';
    return buildFullRegressionPlan([reason], files, [], requirements);
  }

  if (files.length === 0 && requirements.length === 0 && forceSmoke) {
    return {
      files: [],
      requirements: [],
      levels: ['3 Product-wide smoke'],
      reviewTier: 'Medium',
      triggeredRules: ['explicit-smoke'],
      unboundedFiles: [],
      commands: [CMD_E2E_INTEGRATED, CMD_E2E_FOUNDER],
      smoke: ['SM-ID, SM-TREE, SM-FEED, SM-GAME, SM-GOV, SM-FUND, SM-NOT, SM-IMP, SM-KN, SM-SOC, SM-UX, SM-OPS'],
      manualGates: [],
    };
  }

  const triggeredRules = new Set();
  const rawCommands = [];
  const smoke = new Set();
  const manualGates = new Set();
  const unboundedFiles = [];
  let maxEscalate = 'bounded';
  let reviewTier = 'Low';
  const tierRank = { Low: 1, 'Low/Medium': 2, Medium: 3, High: 4, Critical: 5 };
  const bumpTier = t => { if (tierRank[t] > tierRank[reviewTier]) reviewTier = t; };
  let allDocsOnly = files.length > 0 && requirements.length === 0;

  // 1. Evaluate requirement-linked tests & downstream dependencies
  for (const reqId of requirements) {
    const r = selectForRequirement(root, reqId);
    triggeredRules.add(`requirement:${reqId}`);
    if (r.scenarioCount === 0 && !r.riskMeta) {
      // Unknown or unmapped requirement -> escalate conservatively
      triggeredRules.add(`unmapped-requirement:${reqId}`);
      maxEscalate = 'full';
      bumpTier('Critical');
      continue;
    }
    rawCommands.push(...r.commands);
    if (r.riskMeta) {
      triggeredRules.add(r.riskMeta.rule);
      bumpTier(r.riskMeta.reviewTier);
      for (const mg of r.riskMeta.manualGates) manualGates.add(mg);
      if (maxEscalate !== 'full') maxEscalate = 'impact+critical';
    } else {
      bumpTier('Medium');
    }
  }

  // 2. Evaluate changed files
  for (const f of files) {
    if (!/^docs\//.test(f)) allDocsOnly = false;
    let matched = false;
    for (const r of HIGH_RISK_RULES) {
      if (r.match(f)) {
        matched = true;
        triggeredRules.add(r.name);
        bumpTier(r.reviewTier);
        rawCommands.push(...r.commands);
        for (const m of r.manualGates) manualGates.add(m);
        if (r.escalate === 'full') maxEscalate = 'full';
        else if (maxEscalate !== 'full') maxEscalate = 'impact+critical';
      }
    }
    if (!matched) {
      for (const r of BOUNDED_RULES) {
        if (r.match(f)) {
          matched = true;
          triggeredRules.add(r.name);
          bumpTier(r.reviewTier);
          rawCommands.push(...r.commands);
          for (const sm of r.smoke) smoke.add(sm);
          if (r.name === 'tests-only') {
            if (f.startsWith('services/api/test/')) {
              rawCommands.push(cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', f.replace('services/api/', '')], { requiresDb: true }));
              if (/(policy|governance|fund-governance|ihsan|imports|founding|auth|invites|recovery)/.test(f)) bumpTier('High');
            } else if (f.startsWith('apps/web/src/__tests__/')) {
              rawCommands.push(cmd('pnpm', ['--filter', '@qurba/web', 'exec', 'vitest', 'run', f.replace('apps/web/', '')]));
            } else if (f.startsWith('packages/')) {
              rawCommands.push(CMD_PNPM_TEST);
            } else if (f.startsWith('tools/')) {
              rawCommands.push(cmd('node', ['--test', f]));
            }
          }
          break;
        }
      }
    }
    if (!matched) {
      unboundedFiles.push(f);
      maxEscalate = 'full';
      bumpTier('Critical');
    }
  }

  if (maxEscalate === 'full') {
    const full = buildFullRegressionPlan(
      [...triggeredRules, ...(unboundedFiles.length ? ['unbounded-path'] : [])],
      files,
      [...manualGates],
      requirements,
    );
    full.unboundedFiles = unboundedFiles;
    return full;
  }

  if (forceSmoke) {
    rawCommands.push(CMD_E2E_INTEGRATED, CMD_E2E_FOUNDER);
    smoke.add('All SM-*');
  }

  rawCommands.push(CMD_TRACE_CHECK);
  if (files.some(f => /^(services\/api\/|tools\/trace\/|docs\/quality\/trace-map\.json$)/.test(f))) rawCommands.push(CMD_MATRIX_CHECK);
  const commands = deduplicateCommands(rawCommands);
  let levels;
  if (files.length === 0 && requirements.length === 0) {
    levels = ['None (no changed files or requirements specified)'];
  } else if (allDocsOnly) {
    levels = ['Targeted (docs/traceability static validation)'];
  } else if (maxEscalate === 'impact+critical') {
    levels = ['1 Targeted', '2 Impact-based (high-risk critical escalation)', '3 Product-wide smoke'];
    smoke.add('Applicable SM-* + required release-acceptance gate');
  } else {
    levels = ['1 Targeted', '2 Impact-based', '3 Product-wide smoke'];
  }

  return {
    files,
    requirements,
    levels,
    reviewTier,
    triggeredRules: [...triggeredRules],
    unboundedFiles,
    commands,
    smoke: [...smoke],
    manualGates: [...manualGates],
  };
}

// Backwards-compatible wrapper
export function selectForFiles(files, { discoveryError = null } = {}) {
  return selectUnified({ files, discoveryError });
}

export function parseTestRunnerCounts(output) {
  const text = String(output || '').replace(/\x1b\[[0-9;]*m/g, '');
  const summaries = text.split(/\r?\n/).filter(line => /^[^\r\n]*?\bTests\s+\d+\s+(?:passed|failed|skipped|todo)/.test(line));
  if (summaries.length > 1) {
    const parsed = summaries.map(line => parseTestRunnerCounts(line.slice(line.search(/\bTests\s+/))));
    const sum = key => parsed.reduce((n, p) => n+p[key], 0);
    return { parsed:parsed.every(p => p.parsed), runner:'vitest', total:sum('total'), executed:sum('executed'), passed:sum('passed'), failed:sum('failed'), skipped:sum('skipped') };
  }
  // Node.js built-in test runner summary (TAP or spec reporter: `ℹ tests 29` or `# tests 29`)
  const nodeTests = text.match(/(?:ℹ|#)\s*tests\s+(\d+)/i);
  if (nodeTests) {
    const total = Number(nodeTests[1]);
    const passed = Number((text.match(/(?:ℹ|#)\s*pass\s+(\d+)/i) || [])[1] || 0);
    const failed = Number((text.match(/(?:ℹ|#)\s*fail\s+(\d+)/i) || [])[1] || 0);
    const skipped = Number((text.match(/(?:ℹ|#)\s*skipped\s+(\d+)/i) || [])[1] || 0)
      + Number((text.match(/(?:ℹ|#)\s*todo\s+(\d+)/i) || [])[1] || 0)
      + Number((text.match(/(?:ℹ|#)\s*cancelled\s+(\d+)/i) || [])[1] || 0);
    return { parsed: true, runner: 'node:test', total, executed: passed + failed, passed, failed, skipped };
  }
  // Vitest summary: `Tests  8 passed (8)` / `Tests  1 failed | 7 passed | 2 skipped (10)`
  const vitestLine = text.match(/^\s*Tests\s+(.+)$/m);
  if (vitestLine) {
    const s = vitestLine[1];
    const passed = Number((s.match(/(\d+)\s+passed/) || [])[1] || 0);
    const failed = Number((s.match(/(\d+)\s+failed/) || [])[1] || 0);
    const skipped = Number((s.match(/(\d+)\s+skipped/) || [])[1] || 0)
      + Number((s.match(/(\d+)\s+todo/) || [])[1] || 0);
    const total = Number((s.match(/\((\d+)\)/) || [])[1] || (passed + failed + skipped));
    return { parsed: true, runner: 'vitest', total, executed: passed + failed, passed, failed, skipped };
  }
  return { parsed: false, runner: 'unknown', total: 0, executed: 0, passed: 0, failed: 0, skipped: 0 };
}

function isValidPostgresUrl(val) {
  return typeof val === 'string' && /^postgres(?:ql)?:\/\/\S+/i.test(val.trim());
}

/**
 * Execute automated commands in a plan with mandatory false-green prevention (#238 Axis 1):
 *   - Rejects empty plans (never marks 0 commands as passed).
 *   - Separates TEST_DATABASE_URL (API Vitest) from QORBAA_E2E_DATABASE_URL (Playwright E2E) and validates URI syntax.
 *   - Never relies on exit code 0 alone for test runners: parses actual executed/passed/failed/skipped counts
 *     and fails closed on 0 executed tests, skipped tests, or unparseable output.
 *   - Distinguishes automated execution success from overall acceptance (manual/evaluator gates NEVER auto-pass).
 */
export function runVerificationPlan(plan, { root = DEFAULT_ROOT, runner = null, outPath = null, env = process.env, quiet = false } = {}) {
  const gitBefore = gitIdentity(root);
  const config = executionConfig(env);
  const mapFile = path.join(root, 'docs/quality/trace-map.json');
  const scenarios = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, 'utf8')).scenarios : [];
  const execResults = [];
  const integrityIssues = [];
  const commands = Array.isArray(plan?.commands) ? plan.commands : [];
  let automatedOk = commands.length > 0;
  if (commands.length === 0) {
    integrityIssues.push('empty_verification_plan: plan contains 0 automated commands');
  }

  const hasApiDb = isValidPostgresUrl(env.TEST_DATABASE_URL);
  const hasE2eDb = isValidPostgresUrl(env.QORBAA_E2E_DATABASE_URL);

  for (const c of commands) {
    const started = Date.now();
    const requiredEnv = c.dbEnv || (c.requiresDb ? 'TEST_DATABASE_URL' : null);
    if (!runner && requiredEnv) {
      const envVal = env[requiredEnv];
      if (!isValidPostgresUrl(envVal)) {
        automatedOk = false;
        const reason = `missing_or_invalid_prerequisite: ${requiredEnv} must be a valid postgres:// URI (refusing silent skipIf pass)`;
        integrityIssues.push(`${c.label}: ${reason}`);
        execResults.push({
          command: c.label,
          status: 'blocked',
          requiredEnv,
          reason,
          exitCode: 2,
          counts: null,
          durationMs: 0,
        });
        continue;
      }
    }

    let statusCode;
    let combinedOutput = '';
    let steps = null;
    let problem = null;
    if (runner) {
      const r = runner(c);
      statusCode = typeof r === 'number' ? r : r?.statusCode ?? 1;
      combinedOutput = typeof r === 'number' ? '' : String(r?.output || '');
    } else {
      try {
        const shape = executionShape(c, root, scenarios);
        steps = shape.map(step => executeStep(step, { root, env, quiet }));
        problem = validateSteps(shape, steps, scenarios);
        statusCode = problem ? 1 : 0;
      } catch {
        statusCode = 1;
        problem = 'required execution inventory could not be resolved';
      }
    }
    const durationMs = Date.now() - started;

    let status = statusCode === 0 ? 'passed' : 'failed';
    let reason = problem;
    let counts = null;

    if (runner && c.expectsTestCount && combinedOutput.length > 0) {
      counts = parseTestRunnerCounts(combinedOutput);
      if (statusCode === 0) {
        if (!counts.parsed) {
          status = 'failed';
          reason = 'unparseable_test_runner_output: exit 0 without verifiable test counts';
        } else if (counts.executed === 0) {
          status = 'failed';
          reason = 'zero_tests_executed: test runner exited 0 with 0 executed tests';
        } else if (counts.failed > 0) {
          status = 'failed';
          reason = `failed_tests_present: ${counts.failed} test(s) failed`;
        } else if (counts.skipped > 0) {
          status = 'blocked';
          reason = `skipped_tests_present: ${counts.skipped} test(s) skipped/todo`;
        }
      }
    }

    if (status !== 'passed') {
      automatedOk = false;
      if (reason) integrityIssues.push(`${c.label}: ${reason}`);
    }
    execResults.push({
      command: c.label,
      status,
      ...(requiredEnv ? { requiredEnv } : {}),
      ...(reason ? { reason } : {}),
      exitCode: statusCode,
      counts,
      steps,
      durationMs,
    });
  }

  const { commit, worktreeDirty } = gitIdentity(root);
  if (!runner && (!sha(commit) || commit !== gitBefore.commit || worktreeDirty || gitBefore.worktreeDirty)) {
    integrityIssues.push('execution provenance requires one exact clean checkout before and after the run');
    automatedOk = false;
  }
  const manualGates = (plan?.manualGates || []).map(g => ({
    gate: g,
    status: 'manual_required',
    automated: false,
  }));

  const receipt = {
    schema: 'qorbaa-verify-receipt-v3',
    source: runner ? 'injected' : 'factory',
    planDigest: digest(plan),
    scopeDigest: digest({ files:plan?.files, requirements:plan?.requirements }),
    commit,
    worktreeDirty,
    config: { ...config, apiDb: hasApiDb, e2eDb: hasE2eDb },
    scope: { files: plan?.files || [], requirements: plan?.requirements || [] },
    timestampUtc: new Date().toISOString(),
    ok: automatedOk && integrityIssues.length === 0,
    automatedOk,
    integrityIssues,
    overallAcceptance: !automatedOk || integrityIssues.length > 0
      ? 'failed_or_blocked'
      : manualGates.length > 0
        ? 'pending_manual_and_evaluator_gates'
        : 'automated_only_passed',
    levels: plan?.levels || [],
    reviewTier: plan?.reviewTier || 'Unknown',
    automatedCommands: execResults,
    manualGates,
  };

  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), JSON.stringify(receipt, null, 2) + '\n', { encoding:'utf8', flag:'wx' });
  }
  return receipt;
}

function printPlan(plan) {
  console.log('=== Qorbaa Proportional Regression Plan (F1.2b) ===');
  if (plan.requirements && plan.requirements.length) console.log('Requirements:', plan.requirements.join(', '));
  console.log('Changed files:', plan.files.length ? plan.files.join(', ') : '(none)');
  console.log('Levels:', plan.levels.join(' | '));
  console.log('Independent review tier:', plan.reviewTier);
  if (plan.triggeredRules.length) console.log('Triggered rules:', plan.triggeredRules.join(', '));
  if (plan.unboundedFiles.length) console.log('Unbounded/unknown paths (conservative full escalation):', plan.unboundedFiles.join(', '));
  console.log('Automated commands:');
  for (const c of plan.commands) console.log(`  - ${c.label}${c.requiresDb ? ' [requires DB]' : ''}`);
  if (plan.smoke.length) console.log('Smoke checklist:', plan.smoke.join(', '));
  if (plan.manualGates.length) console.log('Manual/device gates (NOT auto-completed):', plan.manualGates.join(', '));
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const execute = args.includes('--run') || args.includes('--execute');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

  const requirements = [];
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--req' || args[i] === '--requirement') && args[i + 1] && !args[i + 1].startsWith('--')) {
      for (const r of args[i + 1].split(',').map(s => s.trim()).filter(Boolean)) requirements.push(r);
    }
  }

  let files = [];
  let discoveryError = null;
  let evidenceBase = null;
  if (args.includes('--files')) {
    const idx = args.indexOf('--files');
    files.push(...(args[idx + 1] || '').split(',').map(s => s.trim()).filter(Boolean));
  }
  if (args.includes('--changed')) {
    const idx = args.indexOf('--changed');
    const nextArg = args[idx + 1];
    const baseRef = nextArg && !nextArg.startsWith('--') ? nextArg : 'origin/main';
    evidenceBase = sha(baseRef) ? baseRef : null;
    const disc = discoverChangedFiles(DEFAULT_ROOT, baseRef);
    if (!disc.ok) discoveryError = disc.error;
    else files.push(...disc.files);
  }
  files = [...new Set(files)].sort();

  const forceSmoke = args.includes('--smoke');
  const forceFull = args.includes('--full');
  if (requirements.length === 0 && files.length === 0 && !discoveryError && !forceSmoke && !forceFull) {
    console.error('Usage: node tools/trace/verify.mjs [--req FR-013,FR-077] [--changed [baseRef] | --files a,b] [--smoke | --full] [--plan | --run] [--out <receipt.json>]');
    process.exit(2);
  }

  const plan = selectUnified({ root: DEFAULT_ROOT, files, requirements, discoveryError, forceSmoke, forceFull });
  plan.base = evidenceBase;
  printPlan(plan);
  if (execute) {
    console.log('\n--- Executing selected automated commands ---');
    const receipt = runVerificationPlan(plan, { root: DEFAULT_ROOT, outPath });
    console.log(`\nExecution summary: automatedOk=${receipt.automatedOk}, overallAcceptance=${receipt.overallAcceptance}, automated=${receipt.automatedCommands.length}, manual_not_automated=${receipt.manualGates.length}`);
    if (!receipt.automatedOk) process.exit(1);
  }
}
