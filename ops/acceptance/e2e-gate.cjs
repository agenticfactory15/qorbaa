'use strict';

const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

// 19 single checks and seven mobile layout routes in e2e-journeys.cjs.
const REQUIRED_CHECKS = 26;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function testDatabase(value) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !LOOPBACK.has(url.hostname) ||
      !url.port || url.pathname !== '/gov_e2e' || url.search || url.hash) {
    throw new Error('Acceptance requires an explicit local PostgreSQL port and disposable gov_e2e database.');
  }
  return url.href;
}

function summarize(results, aborted = false) {
  assert(Array.isArray(results), 'Acceptance results must be an array.');
  const passed = results.filter(r => r?.ok === true).length;
  const unique = new Set(results.map(r => r?.name)).size === results.length;
  const named = results.every(r => typeof r?.name === 'string' && r.name.trim());
  return { passed, total: results.length,
    ok: !aborted && passed === REQUIRED_CHECKS && results.length === REQUIRED_CHECKS && unique && named };
}

async function finishJourney({ run, results, output, log = console }) {
  let aborted = false;
  let abortReason = null;
  try {
    await run();
  } catch (error) {
    aborted = true;
    abortReason = error instanceof Error ? error.name : 'UnknownError';
    log.error('Acceptance aborted:', abortReason);
  }
  const summary = summarize(results, aborted);
  let evidenceSaved = false;
  try {
    writeFileSync(output, JSON.stringify(results, null, 1), { flag: 'wx' });
    writeFileSync(join(dirname(output), 'gate-summary.json'),
      JSON.stringify({ ...summary, aborted, abortReason, required: REQUIRED_CHECKS,
        failedChecks: results.filter(r => !r?.ok).map(r => r?.name ?? '(unnamed)') }, null, 1), { flag: 'wx' });
    evidenceSaved = true;
  } catch {
    log.error('Could not write complete acceptance evidence.');
  }
  const result = { ...summary, ok: summary.ok && evidenceSaved, aborted, evidenceSaved };
  log.log(result.passed + '/' + result.total + ' passed; ' +
    (result.ok ? 'acceptance gate passed' : 'acceptance gate failed') +
    ' (' + REQUIRED_CHECKS + ' required).');
  return result;
}

module.exports = { REQUIRED_CHECKS, testDatabase, summarize, finishJourney };
