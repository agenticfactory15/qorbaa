#!/usr/bin/env node
/**
 * Deterministic proportional regression planner & executor for Qorbaa (F1.2b / #229).
 *
 * Modes:
 *   --plan (default) : prints selected levels, commands, review tier, and manual/device gates
 *   --run / --execute: executes selected automated commands, propagates failures, records receipt,
 *                      and NEVER marks manual/operational/physical-device gates as passed.
 *
 * Input modes:
 *   --changed [baseRef]   Discover committed + staged + unstaged + untracked + renamed (both paths) + deleted files.
 *                         Missing comparison base or Git failure escalates conservatively to Full regression.
 *   --files a,b,c         Deterministic path-list selection.
 *   --req <ID>            Requirement/clause-targeted test selection from docs/quality/trace-map.json.
 *   --smoke               Level 3 product-wide smoke plan.
 *   --full                Level 4 full applicable regression plan.
 *   --out <file.json>     Write structured execution receipt (with --run).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function cmd(bin, args) {
  return { bin, args, label: `${bin} ${args.join(' ')}` };
}

const CMD_TYPECHECK = cmd('pnpm', ['typecheck']);
const CMD_PNPM_TEST = cmd('pnpm', ['test']);
const CMD_TRACE_CHECK = cmd('node', ['tools/trace/trace.mjs', 'check']);
const CMD_TRACE_TESTS = cmd('node', ['--test', 'tools/trace/trace.test.mjs', 'tools/trace/verify.test.mjs']);
const CMD_ACCEPTANCE_CONTRACTS = cmd('node', ['--test', 'ops/acceptance/e2e-gate.test.cjs', 'ops/acceptance/release-result.test.cjs']);
const CMD_E2E_INTEGRATED = cmd('node', ['ops/acceptance/e2e-run.cjs', 'integrated']);
const CMD_E2E_FOUNDER = cmd('node', ['ops/acceptance/e2e-run.cjs', 'founder']);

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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/governance-state-175.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/auth.test.ts', 'test/invites.test.ts', 'test/join.test.ts', 'test/recovery.test.ts', 'test/policy.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/governance-state-175.test.ts', 'test/edit-restrictions.test.ts', 'test/changes-family.test.ts', 'test/policy.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/policy.test.ts', 'test/governance-state-175.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/fund-governance.test.ts', 'test/ihsan.test.ts', 'test/policy.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/imports.test.ts', 'test/import-choices.test.ts', 'test/founding.test.ts']),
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
      cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/push.test.ts', 'test/inbox.test.ts']),
    ],
    manualGates: ['DEV-PWA (runtime SW, offline shell-only cache, push payload)'],
  },
];

const BOUNDED_RULES = [
  {
    name: 'games-isolated',
    match: f => /^(services\/api\/src\/games\/|apps\/web\/src\/games\/)/.test(f),
    reviewTier: 'Low/Medium',
    commands: [cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', 'test/games.test.ts', 'test/games-reports.test.ts'])],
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
    match: f => /^(services\/api\/src\/(feed|timeline|gatherings|messages|locations|catalog|stats|analytics)\/|apps\/web\/src\/(feed|pages|components|styles)\/)/.test(f),
    reviewTier: 'Medium',
    commands: [cmd('pnpm', ['--filter', '@qurba/api', 'test']), cmd('pnpm', ['--filter', '@qurba/web', 'test'])],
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
    // Rename (Rxxx) or Copy (Cxxx): record BOTH original and destination paths
    if ((status.startsWith('R') || status.startsWith('C')) && parts.length >= 3) {
      files.push(parts[1], parts[2]);
    } else if (parts.length >= 2) {
      files.push(parts[1]);
    }
  }
  return files;
}

/**
 * Safely discover all changed files using execFileSync (zero shell interpolation):
 * committed (baseRef...HEAD), staged, unstaged, untracked, renamed (both paths), and deleted.
 * If baseRef is invalid/missing or git fails, returns ok:false so selection escalates conservatively.
 */
export function discoverChangedFiles(root, baseRef = 'origin/main') {
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    // Verify comparison base exists before diffing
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
  // If full `pnpm test` is already selected, omit redundant narrower package vitest/test commands
  const hasFullPnpmTest = byLabel.has(CMD_PNPM_TEST.label);
  const out = [];
  for (const c of byLabel.values()) {
    if (hasFullPnpmTest && c.bin === 'pnpm' && c.args[0] === '--filter') continue;
    out.push(c);
  }
  return out;
}

export function buildFullRegressionPlan(reasons, files = [], extraManualGates = []) {
  const triggeredRules = Array.isArray(reasons) ? reasons : [reasons];
  const commands = deduplicateCommands([
    CMD_TYPECHECK,
    CMD_PNPM_TEST,
    CMD_TRACE_CHECK,
    CMD_TRACE_TESTS,
    CMD_ACCEPTANCE_CONTRACTS,
    CMD_E2E_INTEGRATED,
    CMD_E2E_FOUNDER,
  ]);
  return {
    files,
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

export function selectForFiles(files, { discoveryError = null } = {}) {
  if (discoveryError) {
    return buildFullRegressionPlan(`conservative-escalation: ${discoveryError}`, files);
  }
  if (files.length === 0) {
    return {
      files: [],
      levels: ['None (no changed files detected)'],
      reviewTier: 'Low',
      triggeredRules: [],
      unboundedFiles: [],
      commands: [CMD_TRACE_CHECK],
      smoke: [],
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
  let allDocsOnly = true;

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
              rawCommands.push(cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', f.replace('services/api/', '')]));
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
    const full = buildFullRegressionPlan([...triggeredRules, ...(unboundedFiles.length ? ['unbounded-path'] : [])], files, [...manualGates]);
    full.unboundedFiles = unboundedFiles;
    return full;
  }

  rawCommands.push(CMD_TRACE_CHECK);
  const commands = deduplicateCommands(rawCommands);
  let levels;
  if (allDocsOnly) {
    levels = ['Targeted (docs/traceability static validation)'];
  } else if (maxEscalate === 'impact+critical') {
    levels = ['1 Targeted', '2 Impact-based (high-risk critical escalation)', '3 Product-wide smoke'];
    smoke.add('Applicable SM-* + required release-acceptance gate');
  } else {
    levels = ['1 Targeted', '2 Impact-based', '3 Product-wide smoke'];
  }

  return {
    files,
    levels,
    reviewTier,
    triggeredRules: [...triggeredRules],
    unboundedFiles,
    commands,
    smoke: [...smoke],
    manualGates: [...manualGates],
  };
}

export function selectForRequirement(root, reqId) {
  const map = JSON.parse(fs.readFileSync(path.join(root, 'docs/quality/trace-map.json'), 'utf8'));
  const hits = map.scenarios.filter(s => (s.requirements || []).includes(reqId) || (s.clauses || []).includes(reqId));
  const files = [...new Set(hits.map(h => h.file))];
  const methods = [...new Set(hits.map(h => h.method))];
  const rawCommands = [];
  for (const f of files) {
    if (f.startsWith('services/api/test/')) rawCommands.push(cmd('pnpm', ['--filter', '@qurba/api', 'exec', 'vitest', 'run', f.replace('services/api/', '')]));
    else if (f.startsWith('apps/web/src/__tests__/')) rawCommands.push(cmd('pnpm', ['--filter', '@qurba/web', 'exec', 'vitest', 'run', f.replace('apps/web/', '')]));
    else if (f.startsWith('packages/')) rawCommands.push(CMD_PNPM_TEST);
    else if (f.startsWith('ops/acceptance/')) rawCommands.push(CMD_ACCEPTANCE_CONTRACTS);
  }
  return { reqId, scenarioCount: hits.length, methods, files, commands: deduplicateCommands(rawCommands) };
}

/**
 * Execute automated commands in a plan, propagate failures, and record manual gates as not_automated.
 */
export function runVerificationPlan(plan, { root = DEFAULT_ROOT, runner = null, outPath = null } = {}) {
  const execResults = [];
  let allPassed = true;

  for (const c of plan.commands) {
    const started = Date.now();
    let statusCode;
    if (runner) {
      statusCode = runner(c);
    } else {
      const res = spawnSync(c.bin, c.args, {
        cwd: root,
        stdio: 'inherit',
        shell: process.platform === 'win32' && c.bin === 'pnpm',
      });
      statusCode = res.error ? 1 : (res.status ?? 1);
    }
    const durationMs = Date.now() - started;
    const passed = statusCode === 0;
    if (!passed) allPassed = false;
    execResults.push({
      command: c.label,
      status: passed ? 'passed' : 'failed',
      exitCode: statusCode,
      durationMs,
    });
  }

  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch { /* ignore */ }

  const receipt = {
    schema: 'qorbaa-verify-receipt-v1',
    commit,
    timestampUtc: new Date().toISOString(),
    ok: allPassed,
    levels: plan.levels,
    reviewTier: plan.reviewTier,
    automatedCommands: execResults,
    manualGates: (plan.manualGates || []).map(g => ({
      gate: g,
      status: 'manual_required',
      automated: false,
    })),
  };

  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  }
  return receipt;
}

function printPlan(plan) {
  console.log('=== Qorbaa Proportional Regression Plan (F1.2b) ===');
  console.log('Changed files:', plan.files.length ? plan.files.join(', ') : '(none)');
  console.log('Levels:', plan.levels.join(' | '));
  console.log('Independent review tier:', plan.reviewTier);
  if (plan.triggeredRules.length) console.log('Triggered rules:', plan.triggeredRules.join(', '));
  if (plan.unboundedFiles.length) console.log('Unbounded/unknown paths (conservative full escalation):', plan.unboundedFiles.join(', '));
  console.log('Automated commands:');
  for (const c of plan.commands) console.log(`  - ${c.label}`);
  if (plan.smoke.length) console.log('Smoke checklist:', plan.smoke.join(', '));
  if (plan.manualGates.length) console.log('Manual/device gates (NOT auto-completed):', plan.manualGates.join(', '));
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const execute = args.includes('--run') || args.includes('--execute');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

  let plan = null;
  if (args.includes('--smoke')) {
    plan = {
      files: [],
      levels: ['3 Product-wide smoke'],
      reviewTier: 'Medium',
      triggeredRules: ['explicit-smoke'],
      unboundedFiles: [],
      commands: [CMD_E2E_INTEGRATED, CMD_E2E_FOUNDER],
      smoke: ['SM-ID, SM-TREE, SM-FEED, SM-GAME, SM-GOV, SM-FUND, SM-NOT, SM-IMP, SM-KN, SM-SOC, SM-UX, SM-OPS'],
      manualGates: [],
    };
  } else if (args.includes('--full')) {
    plan = buildFullRegressionPlan('explicit-full');
  } else if (args.includes('--req') || args.includes('--requirement')) {
    const idx = args.includes('--req') ? args.indexOf('--req') : args.indexOf('--requirement');
    const reqId = args[idx + 1];
    if (!reqId) { console.error('Missing requirement ID'); process.exit(2); }
    const res = selectForRequirement(DEFAULT_ROOT, reqId);
    if (!execute) {
      console.log(JSON.stringify({ ...res, commands: res.commands.map(c => c.label) }, null, 2));
      process.exit(0);
    }
    plan = {
      files: res.files,
      levels: [`1 Targeted (${reqId})`],
      reviewTier: 'Medium',
      triggeredRules: [`requirement:${reqId}`],
      unboundedFiles: [],
      commands: res.commands,
      smoke: [],
      manualGates: [],
    };
  } else if (args.includes('--files')) {
    const idx = args.indexOf('--files');
    const files = (args[idx + 1] || '').split(',').map(s => s.trim()).filter(Boolean);
    plan = selectForFiles(files);
  } else if (args.includes('--changed')) {
    const idx = args.indexOf('--changed');
    const nextArg = args[idx + 1];
    const baseRef = nextArg && !nextArg.startsWith('--') ? nextArg : 'origin/main';
    const disc = discoverChangedFiles(DEFAULT_ROOT, baseRef);
    plan = selectForFiles(disc.files, { discoveryError: disc.ok ? null : disc.error });
  } else {
    console.error('Usage: node tools/trace/verify.mjs <--changed [baseRef] | --files a,b | --req FR-101 | --smoke | --full> [--plan | --run] [--out <receipt.json>]');
    process.exit(2);
  }

  printPlan(plan);
  if (execute) {
    console.log('\n--- Executing selected automated commands ---');
    const receipt = runVerificationPlan(plan, { root: DEFAULT_ROOT, outPath });
    console.log(`\nExecution summary: ok=${receipt.ok}, automated=${receipt.automatedCommands.length}, manual_not_automated=${receipt.manualGates.length}`);
    if (!receipt.ok) process.exit(1);
  }
}
