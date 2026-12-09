#!/usr/bin/env node
/**
 * Deterministic proportional regression selector for Qorbaa (F1.2b / #229).
 *
 * Preserves all four approved regression levels (Targeted, Impact-based, Product-wide smoke,
 * Full applicable regression) and mandatory security/release gates.
 * Escalates conservatively on high-risk domains or unknown/unbounded paths.
 *
 * Usage:
 *   node tools/trace/verify.mjs --changed [baseRef]
 *   node tools/trace/verify.mjs --files <path1,path2,...>
 *   node tools/trace/verify.mjs --req <FR-101>
 *   node tools/trace/verify.mjs --smoke
 *   node tools/trace/verify.mjs --full
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAP_PATH = path.join(ROOT, 'docs/quality/trace-map.json');

const HIGH_RISK_RULES = [
  {
    name: 'database-migrations',
    match: f => f.startsWith('services/api/migrations/'),
    escalate: 'full',
    reviewTier: 'Critical',
    suites: ['pnpm test', 'node ops/acceptance/e2e-run.cjs integrated', 'node ops/acceptance/e2e-run.cjs founder'],
    manualGates: ['MAN-RESTORE (if schema/ACL rollback affected)'],
  },
  {
    name: 'shared-config-and-ci',
    match: f => /^(services\/api\/src\/config\/|package\.json$|pnpm-lock\.yaml$|tsconfig\.base\.json$|\.github\/workflows\/|ops\/acceptance\/)/.test(f),
    escalate: 'full',
    reviewTier: 'Critical',
    suites: ['pnpm test', 'node --test ops/acceptance/*.test.cjs', 'node ops/acceptance/e2e-run.cjs integrated', 'node ops/acceptance/e2e-run.cjs founder'],
    manualGates: [],
  },
  {
    name: 'policy-and-privacy',
    match: f => /^services\/api\/src\/(policy|profile)\//.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    suites: [
      'pnpm --filter @qurba/api exec vitest run test/policy.test.ts test/governance-state-175.test.ts',
      'node ops/acceptance/e2e-run.cjs integrated',
    ],
    manualGates: ['MAN-POL (cross-surface negative privacy matrix)'],
  },
  {
    name: 'identity-auth-and-invites',
    match: f => /^(services\/api\/src\/(identity|invites|join)\/|apps\/web\/src\/(auth|join|invite)\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    suites: [
      'pnpm --filter @qurba/api exec vitest run test/auth.test.ts test/invites.test.ts test/join.test.ts test/recovery.test.ts test/policy.test.ts',
      'node ops/acceptance/e2e-run.cjs integrated',
      'node ops/acceptance/e2e-run.cjs founder',
    ],
    manualGates: ['DEV-PWA (if session/install handoff affected)'],
  },
  {
    name: 'governance-and-roles',
    match: f => /^(services\/api\/src\/(governance|roles|moderation|changes)\/|apps\/web\/src\/(governance|moderation)\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    suites: [
      'pnpm --filter @qurba/api exec vitest run test/governance-state-175.test.ts test/edit-restrictions.test.ts test/changes-family.test.ts test/policy.test.ts',
      'node ops/acceptance/e2e-run.cjs integrated',
    ],
    manualGates: ['MAN-POL'],
  },
  {
    name: 'genealogy-and-kinship',
    match: f => /^(services\/api\/src\/(tree|kinship|relatives|persons)\/|packages\/kinship\/|apps\/web\/src\/tree\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'High',
    suites: [
      'pnpm --filter @qurba/kinship test',
      'pnpm --filter @qurba/api exec vitest run test/policy.test.ts test/governance-state-175.test.ts',
      'node ops/acceptance/e2e-run.cjs integrated',
    ],
    manualGates: [],
  },
  {
    name: 'financial-ihsan-and-fund',
    match: f => /^(services\/api\/src\/ihsan\/|apps\/web\/src\/ihsan\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    suites: [
      'pnpm --filter @qurba/api exec vitest run test/fund-governance.test.ts test/ihsan.test.ts test/policy.test.ts',
      'node ops/acceptance/e2e-run.cjs integrated',
    ],
    manualGates: ['MAN-FUND (off/dual/single profiles & redaction)'],
  },
  {
    name: 'imports-and-gedcom',
    match: f => /^(services\/api\/src\/imports\/|packages\/gedcom\/|apps\/web\/src\/imports\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'Critical',
    suites: [
      'pnpm --filter @qurba/gedcom test',
      'pnpm --filter @qurba/api exec vitest run test/imports.test.ts test/import-choices.test.ts test/founding.test.ts',
      'node ops/acceptance/e2e-run.cjs founder',
    ],
    manualGates: [],
  },
  {
    name: 'service-worker-and-notifications',
    match: f => /^(apps\/web\/public\/(sw\.js|manifest\.webmanifest)$|services\/api\/src\/(push|inbox)\/|apps\/web\/src\/notifications\/)/.test(f),
    escalate: 'impact+critical',
    reviewTier: 'High',
    suites: [
      'pnpm --filter @qurba/web exec vitest run src/__tests__/TextIntegrity.test.ts',
      'pnpm --filter @qurba/api exec vitest run test/push.test.ts test/inbox.test.ts',
    ],
    manualGates: ['DEV-PWA (runtime SW, offline shell-only cache, push payload)'],
  },
];

const BOUNDED_RULES = [
  {
    name: 'games-isolated',
    match: f => /^(services\/api\/src\/games\/|apps\/web\/src\/games\/)/.test(f),
    reviewTier: 'Low/Medium',
    suites: [
      'pnpm --filter @qurba/api exec vitest run test/games.test.ts test/games-reports.test.ts',
    ],
    smoke: ['SM-GAME', 'SM-TREE (smoke)', 'SM-FEED (smoke)'],
  },
  {
    name: 'docs-only',
    match: f => /^docs\/.*\.md$|^docs\/quality\/trace-map\.json$/.test(f),
    reviewTier: 'Low',
    suites: ['pnpm trace:check'],
    smoke: [],
  },
  {
    name: 'trace-tooling',
    match: f => /^tools\/trace\//.test(f),
    reviewTier: 'Medium',
    suites: ['pnpm trace:check'],
    smoke: [],
  },
  {
    name: 'design-tokens-or-arabic',
    match: f => /^(packages\/tokens\/|packages\/arabic\/|design-system\/)/.test(f),
    reviewTier: 'Medium',
    suites: ['pnpm --filter @qurba/tokens test', 'pnpm --filter @qurba/arabic test', 'pnpm --filter @qurba/web test'],
    smoke: ['SM-UX'],
  },
  {
    name: 'routine-domain-module',
    match: f => /^(services\/api\/src\/(feed|timeline|gatherings|messages|locations|catalog|stats|analytics)\/|apps\/web\/src\/(feed|pages|components|styles)\/)/.test(f),
    reviewTier: 'Medium',
    suites: ['pnpm --filter @qurba/api test', 'pnpm --filter @qurba/web test'],
    smoke: ['SM-FEED', 'SM-SOC', 'SM-UX'],
  },
  {
    name: 'tests-only',
    match: f => /^(services\/api\/test\/|apps\/web\/src\/__tests__\/|packages\/[^/]+\/test\/|tools\/[^/]+\/.*\.test\.)/.test(f),
    reviewTier: 'Low/Medium',
    suites: ['pnpm trace:check'],
    smoke: [],
  },
];

function getChangedFiles(baseRef) {
  const ref = baseRef || 'origin/main';
  try {
    const out = execSync(`git diff --name-only ${ref}...HEAD`, { cwd: ROOT, encoding: 'utf8' });
    const staged = execSync('git diff --name-only --cached', { cwd: ROOT, encoding: 'utf8' });
    const unstaged = execSync('git diff --name-only', { cwd: ROOT, encoding: 'utf8' });
    return [...new Set([...out.split(/\r?\n/), ...staged.split(/\r?\n/), ...unstaged.split(/\r?\n/)].filter(Boolean))];
  } catch {
    const unstaged = execSync('git status --porcelain', { cwd: ROOT, encoding: 'utf8' });
    return unstaged.split(/\r?\n/).filter(Boolean).map(l => l.slice(3).trim());
  }
}

function selectForFiles(files) {
  if (files.length === 0) {
    return {
      files: [],
      levels: ['None (no changed files detected)'],
      reviewTier: 'Low',
      triggeredRules: [],
      unboundedFiles: [],
      commands: ['pnpm trace:check'],
      smoke: [],
      manualGates: [],
    };
  }

  const triggeredRules = new Set();
  const commands = new Set();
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
        for (const s of r.suites) commands.add(s);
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
          for (const s of r.suites) commands.add(s);
          for (const sm of r.smoke) smoke.add(sm);
          // Add direct targeted test file if test file changed
          if (r.name === 'tests-only') {
            if (f.startsWith('services/api/test/')) commands.add(`pnpm --filter @qurba/api exec vitest run ${f.replace('services/api/', '')}`);
            else if (f.startsWith('apps/web/src/__tests__/')) commands.add(`pnpm --filter @qurba/web exec vitest run ${f.replace('apps/web/', '')}`);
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

  let levels;
  if (allDocsOnly) {
    levels = ['Targeted (docs/traceability static validation)'];
  } else if (maxEscalate === 'full') {
    levels = ['1 Targeted', '2 Impact-based', '3 Product-wide smoke', '4 Full applicable regression'];
    commands.add('pnpm test');
    commands.add('pnpm trace:check');
    commands.add('node --test ops/acceptance/*.test.cjs');
    commands.add('node ops/acceptance/e2e-run.cjs integrated');
    commands.add('node ops/acceptance/e2e-run.cjs founder');
    smoke.add('All SM-*');
  } else if (maxEscalate === 'impact+critical') {
    levels = ['1 Targeted', '2 Impact-based (high-risk critical escalation)', '3 Product-wide smoke'];
    commands.add('pnpm trace:check');
    smoke.add('Applicable SM-* + required release-acceptance gate');
  } else {
    levels = ['1 Targeted', '2 Impact-based', '3 Product-wide smoke'];
    commands.add('pnpm trace:check');
  }

  return {
    files,
    levels,
    reviewTier,
    triggeredRules: [...triggeredRules],
    unboundedFiles,
    commands: [...commands],
    smoke: [...smoke],
    manualGates: [...manualGates],
  };
}

function selectForRequirement(reqId) {
  const map = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  const hits = map.scenarios.filter(s => (s.requirements || []).includes(reqId) || (s.clauses || []).includes(reqId));
  const files = [...new Set(hits.map(h => h.file))];
  const methods = [...new Set(hits.map(h => h.method))];
  const commands = new Set();
  for (const f of files) {
    if (f.startsWith('services/api/test/')) commands.add(`pnpm --filter @qurba/api exec vitest run ${f.replace('services/api/', '')}`);
    else if (f.startsWith('apps/web/src/__tests__/')) commands.add(`pnpm --filter @qurba/web exec vitest run ${f.replace('apps/web/', '')}`);
    else if (f.startsWith('packages/')) commands.add(`pnpm test`);
    else if (f.startsWith('ops/acceptance/')) commands.add(`node --test ops/acceptance/*.test.cjs`);
  }
  return { reqId, scenarioCount: hits.length, methods, files, commands: [...commands] };
}

function printPlan(plan) {
  console.log('=== Qorbaa Proportional Regression Plan (F1.2b) ===');
  console.log('Changed files:', plan.files.length ? plan.files.join(', ') : '(none)');
  console.log('Levels:', plan.levels.join(' | '));
  console.log('Independent review tier:', plan.reviewTier);
  if (plan.triggeredRules.length) console.log('Triggered rules:', plan.triggeredRules.join(', '));
  if (plan.unboundedFiles.length) console.log('Unbounded/unknown paths (conservative full escalation):', plan.unboundedFiles.join(', '));
  console.log('Commands:');
  for (const c of plan.commands) console.log(`  - ${c}`);
  if (plan.smoke.length) console.log('Smoke checklist:', plan.smoke.join(', '));
  if (plan.manualGates.length) console.log('Manual/device gates (never silently skipped):', plan.manualGates.join(', '));
}

const args = process.argv.slice(2);
if (args.includes('--smoke')) {
  console.log('=== Level 3: Product-wide Smoke ===');
  console.log('Run: node ops/acceptance/e2e-run.cjs integrated && node ops/acceptance/e2e-run.cjs founder');
  console.log('Catalogue checklist: SM-ID, SM-TREE, SM-FEED, SM-GAME, SM-GOV, SM-FUND, SM-NOT, SM-IMP, SM-KN, SM-SOC, SM-UX, SM-OPS');
} else if (args.includes('--full')) {
  console.log('=== Level 4: Full Applicable Regression ===');
  console.log('Run: pnpm typecheck && pnpm test && pnpm trace:check && node --test ops/acceptance/*.test.cjs && node ops/acceptance/e2e-run.cjs integrated && node ops/acceptance/e2e-run.cjs founder');
  console.log('Manual/device/ops gates where applicable: MAN-POL, MAN-FUND, MAN-DATA, MAN-RESTORE, MAN-A11Y, DEV-PWA, DEV-NATIVE');
} else if (args.includes('--req') || args.includes('--requirement')) {
  const idx = args.includes('--req') ? args.indexOf('--req') : args.indexOf('--requirement');
  const reqId = args[idx + 1];
  if (!reqId) { console.error('Missing requirement ID'); process.exit(2); }
  const res = selectForRequirement(reqId);
  console.log(JSON.stringify(res, null, 2));
} else if (args.includes('--files')) {
  const idx = args.indexOf('--files');
  const files = (args[idx + 1] || '').split(',').map(s => s.trim()).filter(Boolean);
  printPlan(selectForFiles(files));
} else if (args.includes('--changed')) {
  const idx = args.indexOf('--changed');
  const baseRef = args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : 'origin/main';
  printPlan(selectForFiles(getChangedFiles(baseRef)));
} else {
  console.error('Usage: node tools/trace/verify.mjs <--changed [baseRef] | --files a,b | --req FR-101 | --smoke | --full>');
  process.exit(2);
}
