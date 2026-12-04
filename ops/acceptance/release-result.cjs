'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { REQUIRED_CHECKS } = require('./e2e-gate.cjs');

const FOUNDER_CHECKS = [
  'public founder and moderator persisted',
  'real GEDCOM preview does not write a tree member',
  'committed founder import persisted one confirmed child link',
  'primary invitation appears automatically and one click saves its share link',
  'saved invitation resolves for a fresh visitor without any message sent',
];
const SUITES = ['integrated', 'founder'];
const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && value.length === 40;
const sequence = value => typeof value === 'string' && /^[1-9][0-9]*$/.test(value) && value === value.trim();

function identify({ event, payload, tested, checkout, run, attempt }) {
  assert(sha(tested) && tested === checkout, 'Checkout does not match the event SHA.');
  assert(sequence(run) && sequence(attempt), 'Run identity is missing or invalid.');
  if (event === 'workflow_dispatch') {
    return { event, head: tested, tested, base: null, run, attempt };
  }
  assert.equal(event, 'pull_request', 'Unsupported candidate event.');
  const head = payload?.pull_request?.head?.sha;
  const base = payload?.pull_request?.base?.sha;
  assert(sha(head) && sha(base) && head !== base && tested !== head && tested !== base,
    'Pull request candidate identity is missing or invalid.');
  return { event, head, tested, base, run, attempt };
}

function classify(candidate, git) {
  if (candidate.event === 'workflow_dispatch') return 'browser';
  const { base, tested, head } = candidate;
  assert.equal(git(['rev-list', '--parents', '-n', '1', tested]).toString().trim(),
    `${tested} ${base} ${head}`, 'PR merge parents do not match the event base and head.');

  // Raw NUL-delimited records expose file modes and both sides of renames as delete/add.
  const diff = git(['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--no-textconv',
    '--no-relative', '--ignore-submodules=none', base, tested, '--']).toString('latin1');
  if (diff === '') return 'browser';
  const records = diff.split('\0');
  assert(records.pop() === '' && records.length % 2 === 0, 'Incomplete candidate diff.');
  let docsOnly = true;
  for (let i = 0; i < records.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/.exec(records[i]);
    const path = records[i + 1];
    assert(match && path, 'Unrecognized candidate diff record.');
    const [, before, after, status] = match;
    const regular = (status === 'A' && before === '000000' && after === '100644') ||
      (status === 'M' && before === '100644' && after === '100644') ||
      (status === 'D' && before === '100644' && after === '000000');
    const markdown = path.endsWith('.md') && /^docs\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.md$/.test(path);
    docsOnly = docsOnly && regular && markdown;
  }
  return docsOnly ? 'no-app-impact' : 'browser';
}

function validateSummary(suite, summary) {
  assert(summary?.ok === true, `${suite} acceptance did not report success.`);
  if (suite === 'integrated') {
    assert.deepEqual(summary, { ok: true, passed: REQUIRED_CHECKS, total: REQUIRED_CHECKS,
      required: REQUIRED_CHECKS, aborted: false, abortReason: null, failedChecks: [] },
    'Integrated evidence must show every check passed without an abort.');
    return REQUIRED_CHECKS;
  }
  assert.equal(suite, 'founder', 'Unknown browser suite.');
  assert.deepEqual(summary, { issue: 154, ok: true, passed: FOUNDER_CHECKS.length, checks: FOUNDER_CHECKS },
    'Founder evidence must show every required check passed.');
  return FOUNDER_CHECKS.length;
}

function result({ candidate, classification, classifyStatus, browserStatus, readEvidence }) {
  assert.equal(classifyStatus, 'success', 'Candidate classification did not succeed.');
  assert.deepEqual(classification?.candidate, candidate, 'Classification candidate identity mismatch.');
  if (classification.mode === 'no-app-impact') {
    assert.equal(candidate.event, 'pull_request', 'Only pull requests can qualify as docs-only.');
    assert.equal(browserStatus, 'skipped', 'Unexpected browser job state for docs-only candidate.');
    return 'No app impact (docs-only).';
  }
  assert.equal(classification.mode, 'browser', 'Missing or unknown candidate classification.');
  assert.equal(browserStatus, 'success', 'Browser jobs did not succeed.');
  const counts = SUITES.map(suite => {
    const evidence = readEvidence(suite);
    assert.deepEqual(evidence?.candidate, candidate, `${suite} candidate identity mismatch.`);
    assert.equal(evidence.suite, suite, 'Browser suite identity mismatch.');
    const passed = validateSummary(suite, evidence.summary);
    return `${suite} ${passed}/${passed}`;
  });
  return `Browser acceptance passed (${counts.join(', ')}).`;
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function main([command, suite]) {
  const env = process.env;
  const git = args => execFileSync('git', args, { maxBuffer: 8 * 1024 * 1024,
    env: { ...env, GIT_NO_REPLACE_OBJECTS: '1' } });
  const candidate = identify({ event: env.GITHUB_EVENT_NAME, payload: readJson(env.GITHUB_EVENT_PATH),
    tested: env.GITHUB_SHA, checkout: git(['rev-parse', 'HEAD']).toString().trim(),
    run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT });

  if (command === 'classify') {
    const mode = classify(candidate, git);
    appendFileSync(env.GITHUB_OUTPUT, `mode=${mode}\nclassification=${JSON.stringify({ candidate, mode })}\n`);
  } else if (command === 'verify' || command === 'record') {
    assert.deepEqual(JSON.parse(env.CLASSIFICATION), { candidate, mode: 'browser' }, 'Browser checkout identity mismatch.');
    if (command === 'record') {
      const summary = readJson(join(env.QORBAA_E2E_OUTPUT, 'gate-summary.json'));
      validateSummary(suite, summary);
      writeFileSync(join(env.QORBAA_E2E_OUTPUT, 'release-evidence.json'),
        JSON.stringify({ candidate, suite, summary }, null, 2), { flag: 'wx' });
    }
  } else {
    assert.equal(command, 'result', 'Unknown release result command.');
    const identity = `Event: ${candidate.event}\n\nHead SHA: ${candidate.head}\n\nTested SHA: ${candidate.tested}\n\n` +
      `Base SHA: ${candidate.base ?? '(manual)'}\n\nRun: ${candidate.run}, attempt ${candidate.attempt}\n\n`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, identity);
    const verdict = result({ candidate, classification: JSON.parse(env.CLASSIFICATION || 'null'),
      classifyStatus: env.CLASSIFY_STATUS, browserStatus: env.BROWSER_STATUS,
      readEvidence: name => readJson(join(env.RUNNER_TEMP, 'qorbaa-release-evidence',
        `browser-acceptance-${candidate.run}-${candidate.attempt}-${name}`, 'release-evidence.json')) });
    appendFileSync(env.GITHUB_STEP_SUMMARY, verdict + '\n');
    console.log(verdict);
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    // Avoid printing evidence contents or raw subprocess output on errors.
    console.error('Release acceptance validation failed:', error.code === 'ERR_ASSERTION'
      ? error.message : error.name);
    process.exitCode = 1;
  }
}

module.exports = { identify, classify, validateSummary, result, FOUNDER_CHECKS };
