'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const {
  classifyChangedFiles,
  checkDocsConsistency,
  discoverPrDiff,
  evaluateGate,
  parseNameStatus,
} = require('./foundation-scope.cjs');

describe('foundation-scope fail-closed CI routing', () => {
  it('selects docs mode only when every changed path is strictly docs/**/*.md on pull_request', () => {
    const res = classifyChangedFiles(['docs/product/SPEC.md', 'docs/quality/BASELINE-219.md'], {
      eventName: 'pull_request',
    });
    assert.equal(res.mode, 'docs');
    assert.equal(res.reason, 'pure_docs_markdown_only');
  });

  it('escalates to full mode for safety-affecting agent instructions, workflows, code, config, or unknown paths', () => {
    for (const p of [
      'AGENTS.md',
      'CLAUDE.md',
      '.github/pull_request_template.md',
      '.github/workflows/foundation.yml',
      'services/api/src/policy/policy.service.ts',
      'package.json',
      'docs/quality/trace-map.json',
      'docs/../README.md',
      'unknown-root-file.txt',
    ]) {
      const res = classifyChangedFiles(['docs/product/SPEC.md', p], { eventName: 'pull_request' });
      assert.equal(res.mode, 'full', `expected full mode for ${p}`);
    }
  });

  it('escalates conservatively to full mode on push events, empty diffs, or diff errors', () => {
    assert.equal(classifyChangedFiles(['docs/product/SPEC.md'], { eventName: 'push' }).mode, 'full');
    assert.equal(classifyChangedFiles([], { eventName: 'pull_request' }).mode, 'full');
    assert.equal(classifyChangedFiles(['docs/product/SPEC.md'], { eventName: 'pull_request', diffError: 'git_failed' }).mode, 'full');
  });

  it('captures both original and destination paths on rename so moving code into docs cannot bypass full checks', () => {
    const parsed = parseNameStatus('R100\tservices/api/src/policy/old.ts\tdocs/moved.md\n');
    assert.deepEqual(parsed, ['docs/moved.md', 'services/api/src/policy/old.ts']);
    assert.equal(classifyChangedFiles(parsed, { eventName: 'pull_request' }).mode, 'full');
  });

  it('escalates conservatively when git comparison SHAs are missing or invalid', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-ci-scope-'));
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    const missing = discoverPrDiff(dir, '', 'HEAD');
    assert.equal(missing.ok, false);
    const bad = discoverPrDiff(dir, '0000000000000000000000000000000000000000', 'HEAD');
    assert.equal(bad.ok, false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('checks docs consistency and catches broken relative links', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-docs-check-'));
    fs.mkdirSync(path.join(dir, 'docs/product'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs/product/A.md'), '# A\nSee [B](B.md).\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'docs/product/B.md'), '# B\n', 'utf8');
    assert.equal(checkDocsConsistency(dir, ['docs/product/A.md']).ok, true);

    fs.writeFileSync(path.join(dir, 'docs/product/A.md'), '# A\nSee [missing](NOPE.md).\n', 'utf8');
    const bad = checkDocsConsistency(dir, ['docs/product/A.md']);
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some(e => e.includes('broken relative link')));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('evaluates the required check gate fail-closed including lineage-deployment so no skipped/failed/tampered state passes', () => {
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'docs', fullResult: 'skipped', lineageResult: 'skipped' }).ok, true);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'full', fullResult: 'success', lineageResult: 'success' }).ok, true);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'full', fullResult: 'success', lineageResult: 'failure' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'full', fullResult: 'success', lineageResult: 'skipped' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'full', fullResult: 'skipped', lineageResult: 'success' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'full', fullResult: 'failure', lineageResult: 'success' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'failure', mode: 'docs', fullResult: 'skipped', lineageResult: 'skipped' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: 'unknown', fullResult: 'skipped', lineageResult: 'skipped' }).ok, false);
    assert.equal(evaluateGate({ classifyResult: 'success', mode: '', fullResult: 'skipped', lineageResult: 'skipped' }).ok, false);
  });
});
