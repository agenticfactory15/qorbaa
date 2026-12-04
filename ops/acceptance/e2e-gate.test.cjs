'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { REQUIRED_CHECKS, testDatabase, summarize } = require('./e2e-gate.cjs');

const full = () => Array.from({ length: REQUIRED_CHECKS }, (_, i) => ({ name: 'check-' + i, ok: true }));
test('only a complete successful suite passes', () => {
  assert.equal(summarize(full()).ok, true);
  assert.equal(summarize([]).ok, false);
  assert.equal(summarize(full().slice(1)).ok, false);
  assert.equal(summarize([...full(), ...full()]).ok, false);
  const repeated = full();
  repeated[0].name = repeated[1].name;
  assert.equal(summarize(repeated).ok, false);
  const unnamed = full();
  unnamed[0].name = '';
  assert.equal(summarize(unnamed).ok, false);
  const malformed = full();
  malformed[0].ok = 'true';
  assert.equal(summarize(malformed).ok, false);
});

test('rejects remote databases, other names and connection overrides', () => {
  assert.match(testDatabase('postgres://runner@127.0.0.1:54329/gov_e2e'), /\/gov_e2e$/);
  for (const value of ['postgres://remote.example:54329/gov_e2e',
    'postgres://127.0.0.1:54329/production', 'postgres://127.0.0.1/gov_e2e',
    'postgres://localhost:54329/gov_e2e?host=remote.example',
    'https://localhost:54329/gov_e2e']) assert.throws(() => testDatabase(value));
});

test('one false check fails the CLI even though the run resolved', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qorbaa-gate-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const outfile = path.join(dir, 'results.json');
  const childCode = [
    "const {finishJourney,REQUIRED_CHECKS}=require(process.argv[1]);",
    "const results=[];",
    "const run=async()=>{for(let i=0;i<REQUIRED_CHECKS;i++){results.push({name:'check-'+i,ok:i!==0});}};",
    "finishJourney({run,results,output:process.argv[2]}).then(result=>{process.exitCode=result.ok?0:1;});",
  ].join('');
  const result = spawnSync(process.execPath, ['-e', childCode, path.join(__dirname, 'e2e-gate.cjs'), outfile],
    { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /25\/26 passed; acceptance gate failed/);
  assert.equal(JSON.parse(readFileSync(outfile, 'utf8')).length, REQUIRED_CHECKS);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'gate-summary.json'), 'utf8')).ok, false);
});

test('exceptions and absent evidence always produce a failing result', async t => {
  const { finishJourney } = require('./e2e-gate.cjs');
  const dir = mkdtempSync(path.join(tmpdir(), 'qorbaa-gate-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = { log() {}, error() {} };
  const outfile = path.join(dir, 'partial.json');
  assert.equal((await finishJourney({ run: async () => { throw new Error('test abort'); },
    results: full(), output: outfile, log })).ok, false);
  assert.equal(JSON.parse(readFileSync(outfile, 'utf8')).length, REQUIRED_CHECKS);
  const summary = JSON.parse(readFileSync(path.join(dir, 'gate-summary.json'), 'utf8'));
  assert.equal(summary.passed, REQUIRED_CHECKS);
  assert.equal(summary.aborted, true);
  assert.equal(summary.ok, false);
  assert.equal((await finishJourney({ run: async () => {}, results: full(),
    output: path.join(dir, 'missing', 'results.json'), log })).ok, false);
});
