import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { discoverChangedFiles, runVerificationPlan, selectForFiles } from './verify.mjs';

function makeTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-verify-test-'));
  const git = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init']);
  git(['config', 'user.name', 'test']);
  git(['config', 'user.email', 'test@example.com']);
  fs.mkdirSync(path.join(dir, 'services/api/src/policy'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'services/api/src/policy/old.ts'), 'export const a = 1;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'docs/keep.md'), 'hello\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'docs/delete-me.md'), 'bye\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-m', 'base']);
  git(['branch', '-M', 'main']);
  return { dir, git };
}

describe('verify.mjs conservative selection & execution (F1.2b)', () => {
  it('escalates conservatively to full regression when git comparison base is missing', () => {
    const { dir } = makeTempGitRepo();
    const disc = discoverChangedFiles(dir, 'refs/heads/does-not-exist');
    assert.equal(disc.ok, false);
    const plan = selectForFiles(disc.files, { discoveryError: disc.error });
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(plan.levels.some(l => l.includes('4 Full applicable regression')));
    assert.ok(plan.commands.some(c => c.label === 'pnpm test'));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('discovers untracked, deleted, and both sides of renamed files', () => {
    const { dir, git } = makeTempGitRepo();
    // Rename high-risk policy file into docs/ — BOTH old and new paths must be reported!
    git(['mv', 'services/api/src/policy/old.ts', 'docs/moved.ts']);
    // Delete a tracked file
    fs.unlinkSync(path.join(dir, 'docs/delete-me.md'));
    // Add an untracked file
    fs.writeFileSync(path.join(dir, 'docs/new-untracked.md'), 'new\n', 'utf8');

    const disc = discoverChangedFiles(dir, 'main');
    assert.equal(disc.ok, true);
    assert.ok(disc.files.includes('services/api/src/policy/old.ts'));
    assert.ok(disc.files.includes('docs/moved.ts'));
    assert.ok(disc.files.includes('docs/delete-me.md'));
    assert.ok(disc.files.includes('docs/new-untracked.md'));

    // Because original path was under policy/, selection MUST escalate!
    const plan = selectForFiles(disc.files);
    assert.equal(plan.reviewTier, 'Critical');
    assert.ok(plan.triggeredRules.includes('policy-and-privacy'));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('escalates high-risk domains and unknown paths while keeping isolated changes bounded', () => {
    const low = selectForFiles(['services/api/src/games/score.ts']);
    assert.equal(low.reviewTier, 'Low/Medium');
    assert.ok(!low.levels.some(l => l.includes('4 Full')));

    const policy = selectForFiles(['services/api/src/policy/policy.service.ts']);
    assert.equal(policy.reviewTier, 'Critical');
    assert.ok(policy.manualGates.some(g => g.includes('MAN-POL')));

    const unknown = selectForFiles(['unmapped-root/mystery.ts']);
    assert.equal(unknown.reviewTier, 'Critical');
    assert.ok(unknown.levels.some(l => l.includes('4 Full applicable regression')));
    assert.ok(unknown.unboundedFiles.includes('unmapped-root/mystery.ts'));

    const tooling = selectForFiles(['tools/trace/trace.mjs']);
    assert.ok(tooling.commands.some(c => c.label.includes('tools/trace/trace.test.mjs')));
    assert.ok(tooling.commands.some(c => c.label.includes('tools/trace/trace.mjs check')));
  });

  it('propagates command failures in execution mode and never marks manual gates as passed', () => {
    const plan = selectForFiles(['services/api/src/policy/policy.service.ts']);
    let ran = 0;
    const receipt = runVerificationPlan(plan, {
      runner: c => {
        ran++;
        return c.label.includes('e2e-run.cjs') ? 1 : 0;
      },
    });
    assert.equal(ran, plan.commands.length);
    assert.equal(receipt.ok, false);
    assert.ok(receipt.automatedCommands.some(r => r.status === 'failed' && r.exitCode === 1));
    assert.ok(receipt.manualGates.length > 0);
    assert.ok(receipt.manualGates.every(g => g.status === 'manual_required' && g.automated === false));
  });
});
