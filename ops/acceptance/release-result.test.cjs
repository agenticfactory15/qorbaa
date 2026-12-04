'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { identify, classify, result, FOUNDER_CHECKS } = require('./release-result.cjs');

const payload = { pull_request: { base: { sha: 'a'.repeat(40) }, head: { sha: 'b'.repeat(40) } } };
const tested = 'c'.repeat(40);
const pr = { event: 'pull_request', payload, tested, checkout: tested, run: '101', attempt: '2' };
const candidate = identify(pr);
const integrated = { ok: true, passed: 26, total: 26, required: 26, aborted: false,
  abortReason: null, failedChecks: [] };
const founder = { issue: 154, ok: true, passed: 5, checks: [...FOUNDER_CHECKS] };

function verdict(overrides = {}, evidence = {}) {
  return result({ candidate, classification: { candidate, mode: 'browser' },
    classifyStatus: 'success', browserStatus: 'success',
    readEvidence: suite => ({ candidate, suite, summary: suite === 'integrated' ? integrated : founder, ...evidence[suite] }),
    ...overrides });
}

test('PR head and tested merge SHA are distinct, manual runs use the selected SHA', () => {
  assert.notEqual(candidate.head, candidate.tested);
  assert.equal(candidate.head, payload.pull_request.head.sha);
  assert.equal(candidate.tested, tested);
  assert.throws(() => identify({ ...pr, checkout: candidate.head }), /Checkout/);
  assert.throws(() => identify({ ...pr, tested: candidate.head, checkout: candidate.head }), /identity/);
  assert.throws(() => identify({ ...pr, payload: {} }), /identity/);
  assert.throws(() => identify({ ...pr, attempt: '' }), /Run identity/);
  assert.throws(() => identify({ ...pr, event: 'pull_request_target' }), /Unsupported/);
  const manual = identify({ ...pr, event: 'workflow_dispatch', payload: {} });
  assert.deepEqual([manual.head, manual.tested, manual.base], [tested, tested, null]);
  assert.equal(classify(manual, () => assert.fail('Manual dispatch must always test the browser.')), 'browser');
  assert.throws(() => verdict({ candidate: manual, classification: { candidate: manual, mode: 'no-app-impact' },
    browserStatus: 'skipped' }), /Only pull requests/);
});

test('the real Git diff compares the event base with the tested merge and covers both sides of renames', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'qorbaa-release-diff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = args => execFileSync('git', ['-c', 'core.hooksPath=.git/no-hooks', '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgsign=false',
    '-c', 'user.name=Synthetic Test', '-c', 'user.email=synthetic@example.invalid', ...args], { cwd });
  git(['init', '-q', '-b', 'base']);
  writeFileSync(join(cwd, 'app.txt'), 'synthetic file\n');
  git(['add', '.']);
  git(['commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']).toString().trim();
  git(['checkout', '-qb', 'candidate-tip']);
  mkdirSync(join(cwd, 'docs'));
  writeFileSync(join(cwd, 'docs', 'guide.md'), 'synthetic docs\n');
  git(['add', '.']);
  git(['commit', '-qm', 'docs']);

  function mergeAndClassify() {
    const head = git(['rev-parse', 'HEAD']).toString().trim();
    git(['checkout', '-q', 'base']);
    git(['merge', '--no-ff', '-qm', 'candidate', 'candidate-tip']);
    const tested = git(['rev-parse', 'HEAD']).toString().trim();
    const classification = classify({ ...candidate, base, head, tested }, git);
    assert.throws(() => classify({ ...candidate, base, head: candidate.head, tested }, git), /merge parents/);
    return classification;
  }

  assert.equal(mergeAndClassify(), 'no-app-impact');
  git(['reset', '--hard', '-q', base]);
  git(['checkout', '-q', 'candidate-tip']);
  git(['mv', 'app.txt', 'docs/moved.md']);
  git(['commit', '-qm', 'move app file into docs']);
  assert.equal(mergeAndClassify(), 'browser');
});

test('unknown paths, modes or empty diffs require browsers and unreadable diffs block the result', () => {
  const parents = Buffer.from(`${candidate.tested} ${candidate.base} ${candidate.head}\n`);
  const classifyDiff = raw => classify(candidate, args => args[0] === 'rev-list' ? parents : Buffer.from(raw));
  assert.equal(classifyDiff(''), 'browser');
  for (const path of ['docs/qa.md\n', 'docs/résumé.md', 'docs/template.html', '.github/workflows/guide.md',
    'ops/acceptance/README.md', 'config/new-extension']) {
    assert.equal(classifyDiff(`:000000 100644 000 ab1 A\0${path}\0`), 'browser');
  }
  assert.equal(classifyDiff(':100644 120000 ac1 ab1 T\0docs/link.md\0'), 'browser');
  assert.equal(classifyDiff(':100644 100755 ac1 ab1 M\0docs/executable.md\0'), 'browser');
  assert.throws(() => classifyDiff(':000000 100644 000 ab1 A\0docs/truncated.md'), /Incomplete/);
  assert.throws(() => classify(candidate, args => {
    if (args[0] === 'rev-list') return parents;
    throw new Error('git diff failed');
  }), /git diff failed/);
});

test('the required result passes only for complete browser evidence or proven docs-only', () => {
  assert.match(verdict(), /integrated 26\/26, founder 5\/5/);
  assert.match(verdict({ classification: { candidate, mode: 'no-app-impact' }, browserStatus: 'skipped',
    readEvidence: () => assert.fail('Docs-only does not need browser evidence.') }), /No app impact/);
  assert.throws(() => verdict({ classification: { candidate, mode: 'no-app-impact' }, browserStatus: 'failure' }));
  assert.throws(() => verdict({ classification: { candidate, mode: 'unknown' } }));
  assert.throws(() => verdict({ classification: null }));
  for (const status of ['failure', 'cancelled', 'skipped', '']) {
    assert.throws(() => verdict({ classifyStatus: status }), /classification did not succeed/);
    assert.throws(() => verdict({ browserStatus: status }), /Browser jobs did not succeed/);
  }
});

test('a false assertion, abort, skip, incomplete report or missing artifact blocks the required job', () => {
  for (const summary of [undefined, { ...integrated, ok: false, passed: 25, failedChecks: ['synthetic assertion'] },
    { ...integrated, passed: 25 }, { ...integrated, aborted: true }, { ...integrated, total: 25 },
    { ...integrated, skipped: 1 }]) {
    assert.throws(() => verdict({}, { integrated: { summary } }), /integrated|Integrated/);
  }
  for (const summary of [undefined, { ...founder, checks: founder.checks.slice(0, 4) },
    { ...founder, checks: Array(5).fill(founder.checks[0]) }, { ...founder, ok: false },
    { ...founder, skipped: 1 }]) {
    assert.throws(() => verdict({}, { founder: { summary } }), /founder|Founder/);
  }
  assert.throws(() => verdict({ readEvidence: suite => suite === 'integrated'
    ? { candidate, suite, summary: integrated } : undefined }), /founder candidate identity mismatch/);
});

test('both evidence files must match the event, head, tested SHA and run attempt', () => {
  for (const field of ['event', 'head', 'tested', 'base', 'run', 'attempt']) {
    const stale = { ...candidate, [field]: 'different' };
    assert.throws(() => verdict({ classification: { candidate: stale, mode: 'browser' } }), /identity mismatch/);
    for (const suite of ['integrated', 'founder']) {
      assert.throws(() => verdict({}, { [suite]: { candidate: stale } }), /identity mismatch/);
    }
  }
  assert.throws(() => verdict({}, { founder: { suite: 'integrated' } }), /suite identity mismatch/);
});

test('workflow keeps one unconditional result for unfiltered PR and manual events', () => {
  const workflow = readFileSync(join(__dirname, '../../.github/workflows/release-acceptance.yml'), 'utf8');
  assert.match(workflow, /^on:\s+pull_request:\s+types: \[opened, synchronize, reopened, edited\]\s+workflow_dispatch:/m);
  assert.match(workflow, /^permissions:\s+contents: read\s+jobs:/m);
  assert.match(workflow, /required-result:\s+name: \$\{\{ github\.event_name == 'pull_request' && 'Qorbaa release acceptance' \|\| 'Qorbaa manual release acceptance' \}\}\s+needs: \[candidate, browser-acceptance\]\s+if: always\(\)/);
  assert.match(workflow, /matrix:\s+suite: \[integrated, founder\]\s+services:\s+postgres:\s+image: postgres:16/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.doesNotMatch(workflow, /pull_request_target|continue-on-error|secrets\.|persist-credentials: true/);
});
