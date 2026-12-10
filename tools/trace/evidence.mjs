import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { validateSummary } = require('../../ops/acceptance/release-result.cjs');
const reporter = fileURLToPath(new URL('./node-evidence-reporter.mjs', import.meta.url));
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
export function gitIdentity(root) {
  try {
    const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' } }).trim();
    const commit = git(['rev-parse', '--verify', 'HEAD']);
    if (!sha(commit)) throw new Error('Invalid SHA');
    return { commit, worktreeDirty: git(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']) !== '' };
  } catch { return { commit: null, worktreeDirty: true }; }
}

export function executionConfig(env) {
  // Allowlisted non-secret settings and presence of isolated fixture configuration. Never store DSNs.
  return {
    profile: /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(env.QORBAA_VERIFY_PROFILE || '') ? env.QORBAA_VERIFY_PROFILE : null,
    node: process.version, platform: process.platform, arch: process.arch,
    ci: env.CI === 'true', apiDb: Boolean(env.TEST_DATABASE_URL), e2eDb: Boolean(env.QORBAA_E2E_DATABASE_URL),
    founderDb: Boolean(env.QORBAA_E2E_FOUNDER_DATABASE_URL),
    fundSingle: env.FUND_SINGLE_APPROVAL === 'allowed', browserOverride: Boolean(env.QORBAA_E2E_CHROMIUM),
  };
}
export function validConfig(c) {
  return c && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(c.profile || '') && /^v\d+\.\d+\.\d+/.test(c.node || '')
    && ['linux', 'darwin', 'win32'].includes(c.platform) && ['arm64', 'x64'].includes(c.arch)
    && ['ci', 'apiDb', 'e2eDb', 'founderDb', 'fundSingle', 'browserOverride'].every(k => typeof c[k] === 'boolean');
}
const cleanPath = (root, file) => typeof file === 'string' && file
  ? (path.isAbsolute(file) ? path.relative(root, file) : file).replaceAll('\\', '/') : '';
const title = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
function runtimeTitleMatches(spec, observed) {
  const expected = title(spec.title);
  if (!spec.parameterized) return observed === expected;
  const literal = part => part.replace(/\\([\[\]])/g, '$1').replace(/[.*+?^$\x7B\x7D()|[\]\\]/g, '\\$&');
  const pattern = expected.split(/\$\{[^}]+\}|\$[A-Za-z_]\w*|%[sdifjo#]/g).map(literal).join('.+?');
  return new RegExp('^' + pattern + '$','u').test(observed);
}

export function assertionsFromVitest(raw, root) {
  if (!Array.isArray(raw?.testResults) || raw.testResults.length === 0) throw new Error('missing Vitest suites');
  const results = [];
  for (const suite of raw.testResults) {
    const file = cleanPath(root, suite.name);
    if (!file || !Array.isArray(suite.assertionResults) || suite.assertionResults.length === 0) throw new Error('empty Vitest suite');
    for (const a of suite.assertionResults) {
      const name = title(a.title);
      if (!name || !['passed','failed','pending','skipped','todo'].includes(a.status)) throw new Error('invalid Vitest assertion');
      results.push({ file, title: name, status: ['passed','failed'].includes(a.status) ? a.status : 'skipped',
        ...(a.status === 'failed' ? { assertion: a.failureMessages?.some(x => /(?:AssertionError|expected [^\n]+ to (?:be|deeply equal|equal)|expected \d+ "[^"]+"[, ] got)/i.test(x)) === true } : {}) });
    }
  }
  return results;
}

function workspace(root, name) {
  for (const parent of ['apps','packages','services','spikes','tools']) {
    const folder = path.join(root, parent);
    if (!fs.existsSync(folder)) continue;
    for (const ent of fs.readdirSync(folder, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const loc = parent + '/' + ent.name;
      const spec = path.join(root, loc, 'package.json');
      if (!fs.existsSync(spec)) continue;
      const pkg = JSON.parse(fs.readFileSync(spec, 'utf8'));
      if (pkg.scripts?.test && (!name || pkg.name === name)) return { loc, test: pkg.scripts.test, name: pkg.name };
    }
  }
  return null;
}

function workspaces(root) {
  const dirs = ['apps','packages','services','spikes','tools'];
  return dirs.flatMap(dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(ent => {
    if (!ent.isDirectory()) return [];
    const loc = dir + '/' + ent.name;
    const spec = path.join(root, loc, 'package.json');
    if (!fs.existsSync(spec)) return [];
    const pkg = JSON.parse(fs.readFileSync(spec, 'utf8'));
    return pkg.scripts?.test ? [{ loc, test: pkg.scripts.test, name: pkg.name }] : [];
  })).sort((a,b) => a.loc.localeCompare(b.loc));
}

const isSpec = file => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
function stepForWorkspace(c, w, scenarios) {
  if (!w) throw new Error('unknown required test workspace');
  const targeted = c.args.includes('vitest') ? c.args.slice(c.args.indexOf('run') + 1).map(file => w.loc + '/' + file) : [];
  const expected = targeted.length ? targeted : [...new Set(scenarios.map(s => s.file).filter(f => f.startsWith(w.loc + '/') && isSpec(f)))].sort();
  if (c.args.includes('vitest') || /(?:^|&& )vitest run$/.test(w.test)) {
    if (!expected.length) throw new Error('Vitest workspace has no required test inventory');
    return { kind: 'vitest', label: w.name, command: c.args.includes('vitest') ? c : { bin:'pnpm', args:['--filter',w.name,'test'] }, expected };
  }
  if (w.test === 'node --test *.test.mjs' && expected.length) return { kind:'node', label:w.name, expected };
  if (w.loc === 'spikes/kinship' && w.test === 'node reference/run.mjs') return { kind:'spike-kinship', label:w.name, command:{bin:'pnpm',args:['--filter',w.name,'test']}, expected:[] };
  if (w.loc === 'spikes/tree-render' && w.test === 'node test-layout.mjs') return { kind:'spike-layout', label:w.name, command:{bin:'pnpm',args:['--filter',w.name,'test']}, expected:[] };
  return { kind:'unsupported', label:w.name, command:{ bin:'pnpm', args:['--filter',w.name,'test'] }, expected };
}

export function executionShape(command, root, scenarios) {
  if (command.bin === 'node' && command.args[0] === 'ops/acceptance/e2e-run.cjs') {
    return [{ kind:'e2e', label: command.args[1], command, expected: [] }];
  }
  if (command.bin === 'node' && command.args[0] === '--test') {
    return [{ kind:'node', label: command.label, expected: command.args.slice(1) }];
  }
  if (command.bin === 'pnpm' && (command.args.includes('test') || command.args.includes('vitest'))) {
    const packages = command.args[0] === '--filter' ? [workspace(root, command.args[1])] : workspaces(root);
    if (!packages.length) throw new Error('no required workspaces');
    return packages.map(w => stepForWorkspace(command, w, scenarios));
  }
  if (command.expectsTestCount) throw new Error('unrecognized required test runner');
  return [{ kind:'command', label:command.label, command, expected:[] }];
}

export function validateSteps(shape, evidence, scenarios) {
  if (!Array.isArray(evidence) || evidence.length !== shape.length) return 'missing execution steps';
  for (const [i, want] of shape.entries()) {
    const got = evidence[i];
    if (got?.kind !== want.kind || got.label !== want.label || got.exitCode !== 0 || got.problem) return 'failed, blocked, or mismatched execution step: ' + want.label;
    if (want.kind === 'e2e') {
      try { validateSummary(want.label, got.summary); } catch { return 'missing or incomplete E2E summary: ' + want.label; }
      if (want.label === 'integrated') {
        const expected = scenarios.filter(s => s.file === 'ops/acceptance/e2e-journeys.cjs').map(s => title(s.title)).sort();
        const checks = Array.isArray(got.checks) ? got.checks : [];
        const observed = checks.filter(c => c?.ok === true).map(c => title(c.name)).sort();
        if (expected.length !== got.summary.required || digest(observed) !== digest(expected) || checks.length !== expected.length) {
          return 'integrated check identities do not match the required catalogue';
        }
      }
      continue;
    }
    if (want.kind === 'command') continue;
    if (want.kind === 'spike-kinship' || want.kind === 'spike-layout') {
      const data = got.summary;
      const last = Array.isArray(data) ? data.at(-1) : null;
      if (!last || last.failures !== 0 || !Number.isSafeInteger(last.checks) || last.checks <= 0 ||
          (want.kind === 'spike-kinship' ? last.pairs !== 202 || last.checks !== 930
            : data.length !== 4 || data[0]?.size !== 10000 || data[1]?.size !== 100000 || data[2]?.nodes !== 2000)) {
        return 'missing or incomplete spike checks: ' + want.label;
      }
      continue;
    }
    if (!['node','vitest'].includes(want.kind) || !Array.isArray(got.results) || !got.results.length ||
        got.results.some(r => r.status !== 'passed' || !r.title || !r.file)) return 'required tests failed, skipped, or missing: ' + want.label;
    const actual = new Map();
    for (const row of got.results) {
      if (!actual.has(row.file)) actual.set(row.file, []);
      actual.get(row.file).push(title(row.title));
    }
    for (const file of want.expected) {
      if (!actual.has(file)) return 'required test file missing: ' + file;
    }
    const wantedFiles = new Set(want.expected);
    for (const s of scenarios) {
      if (wantedFiles.has(s.file) && !s.dynamic &&
          actual.get(s.file).filter(observed => runtimeTitleMatches(s, observed)).length < (s.occurrence || 1)) {
        return 'required assertion missing: ' + s.id;
      }
    }
  }
  return null;
}

export function executeStep(step, { root, env, quiet }) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-evidence-'));
  const stderr = { kind:step.kind, label:step.label, exitCode:null };
  try {
    let { bin, args } = step.command || {};
    const runEnv = { ...env };
    const out = path.join(temp, 'runner.json');
    if (step.kind === 'e2e') {
      runEnv.QORBAA_E2E_OUTPUT = path.join(temp, 'e2e');
      if (step.label === 'founder') runEnv.QORBAA_E2E_DATABASE_URL = env.QORBAA_E2E_FOUNDER_DATABASE_URL;
    }
    if (step.kind === 'vitest') args = [...args, '--reporter=json', '--outputFile=' + out];
    if (step.kind === 'node') {
      bin = process.execPath;
      args = ['--test', '--test-reporter=' + reporter, '--test-reporter-destination=' + out, ...step.expected];
    }
    const r = spawnSync(bin, args, { cwd:root, env:runEnv, encoding:'utf8', maxBuffer:16 * 1024 * 1024,
      shell:process.platform === 'win32' && bin === 'pnpm' });
    stderr.exitCode = r.status;
    if (r.error || r.signal) return { ...stderr, problem:'runner did not finish' };
    if (!quiet) {
      if (r.stdout) process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
    }
    if (step.kind.startsWith('spike-')) {
      const summary = (r.stdout || '').split(/\r?\n/).filter(l => l.startsWith('{')).map(l => JSON.parse(l));
      return { ...stderr, summary };
    }
    if (step.kind === 'unsupported') return { ...stderr, problem:'no structured test evidence adapter for workspace script' };
    if (step.kind === 'e2e') {
      const read = name => JSON.parse(fs.readFileSync(path.join(runEnv.QORBAA_E2E_OUTPUT,name),'utf8'));
      const summary = read('gate-summary.json');
      const checks = step.label === 'integrated' ? read('results.json').map(({name,ok}) => ({name,ok})) : undefined;
      return { ...stderr, summary, checks };
    }
    if (step.kind === 'vitest') return { ...stderr, results:assertionsFromVitest(JSON.parse(fs.readFileSync(out,'utf8')),root) };
    if (step.kind === 'node') {
      const data = JSON.parse(fs.readFileSync(out,'utf8'));
      return { ...stderr, results:data.map(r => ({ ...r, file:cleanPath(root,r.file) })) };
    }
    return stderr;
  } catch {
    return { ...stderr, problem:'missing, incomplete, or unreadable runner evidence' };
  } finally { fs.rmSync(temp, { recursive:true, force:true }); }
}
export function validateReceipt(receipt, plan, { root, expectedProfile, scenarios }) {
  const errors = [];
  const head = gitIdentity(root);
  if (receipt?.schema !== 'qorbaa-verify-receipt-v3' || receipt.source !== 'factory') return ['strict gate requires a factory v3 receipt'];
  if (!sha(head.commit) || head.commit !== receipt.commit || head.worktreeDirty || receipt.worktreeDirty !== false) errors.push('exact clean commit required');
  if (!validConfig(receipt.config) || !expectedProfile || receipt.config.profile !== expectedProfile) errors.push('known environment and expected profile required');
  if (receipt.planDigest !== digest(plan) || receipt.scopeDigest !== digest({ files:plan.files, requirements:plan.requirements })) errors.push('receipt scope does not match required plan');
  if (!plan.commands.length || receipt.automatedCommands?.length !== plan.commands.length) errors.push('missing or extra required commands');
  if (receipt.automatedOk !== true || receipt.integrityIssues?.length !== 0) errors.push('receipt contains failed or blocked execution');
  for (const [i, command] of plan.commands.entries()) {
    const actual = receipt.automatedCommands?.[i];
    if (actual?.command !== command.label || actual.status !== 'passed' || actual.exitCode !== 0) {
      errors.push('required command missing or failed: ' + command.label);
      continue;
    }
    try {
      const problem = validateSteps(executionShape(command, root, scenarios), actual.steps, scenarios);
      if (problem) errors.push(problem);
    } catch { errors.push('cannot reconstruct command inventory: ' + command.label); }
  }
  return errors;
}
