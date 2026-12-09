#!/usr/bin/env node
'use strict';

/**
 * Fail-closed change classifier & docs consistency check for .github/workflows/foundation.yml.
 *
 * Policy:
 *   - `mode=docs` ONLY when event is `pull_request`, git diff succeeds with >= 1 file,
 *     and EVERY changed path (including BOTH original and destination paths of renames/copies)
 *     strictly matches `^docs/.+\.md$` (no `..`, no AGENTS.md/CLAUDE.md/.github/**, no code/config/tests).
 *   - `mode=full` for all code, config, tests, verification tooling, safety-affecting agent
 *     instructions (`AGENTS.md`, `CLAUDE.md`, `.github/pull_request_template.md`), push events,
 *     empty diffs, unreadable diffs, missing SHAs, or any unknown path.
 *   - `gate` enforces fail-closed final verdict for the required `check` status check.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DOCS_ONLY_RE = /^docs\/(?:[^/\0]+\/)*[^/\0]+\.md$/;

function isSafePureDocPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) return false;
  if (relPath.includes('..') || relPath.includes('\\') || relPath.startsWith('/')) return false;
  return DOCS_ONLY_RE.test(relPath);
}

function parseNameStatus(stdout) {
  const files = [];
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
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
  return [...new Set(files)].sort();
}

function classifyChangedFiles(files, { eventName = 'pull_request', diffError = null } = {}) {
  if (eventName !== 'pull_request') {
    return { mode: 'full', reason: `event:${eventName}`, files, nonDocFiles: files };
  }
  if (diffError) {
    return { mode: 'full', reason: `diff_error:${diffError}`, files: [], nonDocFiles: [] };
  }
  if (!Array.isArray(files) || files.length === 0) {
    return { mode: 'full', reason: 'empty_diff', files: [], nonDocFiles: [] };
  }
  const nonDocFiles = files.filter(f => !isSafePureDocPath(f));
  if (nonDocFiles.length > 0) {
    return { mode: 'full', reason: 'non_doc_paths_present', files, nonDocFiles };
  }
  return { mode: 'docs', reason: 'pure_docs_markdown_only', files, nonDocFiles: [] };
}

function discoverPrDiff(root, baseSha, headSha) {
  if (!baseSha || !headSha) {
    return { ok: false, files: [], error: 'missing_base_or_head_sha' };
  }
  try {
    const out = execFileSync('git', ['diff', '--name-status', '-M', `${baseSha}...${headSha}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, files: parseNameStatus(out), error: null };
  } catch (err) {
    const msg = (err.stderr || err.message || 'git_diff_failed').toString().trim();
    return { ok: false, files: [], error: msg };
  }
}

/**
 * Lightweight consistency validation for pure docs-only PRs:
 *   1. Each changed existing docs/*.md file is readable UTF-8 and non-empty.
 *   2. Every relative local Markdown link `[text](relative/path)` resolves to an existing file in the repo.
 *   3. If mechanical traceability tooling (`tools/trace/trace.mjs` + `docs/quality/trace-map.json`) exists, run it.
 */
function checkDocsConsistency(root, files) {
  const errors = [];
  let checkedFiles = 0;
  let checkedLinks = 0;

  for (const rel of files) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue; // deleted doc file
    checkedFiles++;
    const content = fs.readFileSync(full, 'utf8');
    if (content.trim().length === 0) {
      errors.push(`${rel}: file is empty`);
      continue;
    }
    const dir = path.dirname(full);
    // Strip fenced code blocks before checking Markdown links
    const withoutCode = content.replace(/```[\s\S]*?```/g, '');
    for (const m of withoutCode.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1];
      if (/^(?:https?:|mailto:|#)/i.test(target)) continue;
      const cleanTarget = target.split('#')[0].split('?')[0];
      if (!cleanTarget) continue;
      checkedLinks++;
      const resolved = path.resolve(dir, cleanTarget);
      if (!resolved.startsWith(path.resolve(root))) {
        errors.push(`${rel}: link escapes repository root -> ${target}`);
      } else if (!fs.existsSync(resolved)) {
        errors.push(`${rel}: broken relative link -> ${target}`);
      }
    }
  }

  // Run trace:check if present on this branch
  const traceScript = path.join(root, 'tools/trace/trace.mjs');
  const traceMap = path.join(root, 'docs/quality/trace-map.json');
  if (fs.existsSync(traceScript) && fs.existsSync(traceMap)) {
    try {
      execFileSync(process.execPath, [traceScript, 'check'], { cwd: root, stdio: 'pipe' });
    } catch (err) {
      errors.push(`trace:check failed: ${(err.stderr || err.stdout || err.message || '').toString().trim()}`);
    }
  }

  return { ok: errors.length === 0, checkedFiles, checkedLinks, errors };
}

/**
 * Fail-closed gate evaluation for the required `check` job.
 */
function evaluateGate({ classifyResult, mode, fullResult, lineageResult }) {
  if (classifyResult !== 'success') {
    return { ok: false, reason: `classify_not_success:${classifyResult || 'missing'}` };
  }
  if (mode === 'docs') {
    const fullOk = fullResult === 'skipped' || fullResult === 'success';
    const lineageOk = lineageResult === 'skipped' || lineageResult === 'success';
    if (fullOk && lineageOk) {
      return { ok: true, reason: 'docs_only_verified' };
    }
    return { ok: false, reason: `unexpected_job_result_for_docs:full=${fullResult || 'missing'},lineage=${lineageResult || 'missing'}` };
  }
  if (mode === 'full') {
    if (fullResult !== 'success') {
      return { ok: false, reason: `full_foundation_not_success:${fullResult || 'missing'}` };
    }
    if (lineageResult !== 'success') {
      return { ok: false, reason: `lineage_deployment_not_success:${lineageResult || 'missing'}` };
    }
    return { ok: true, reason: 'full_foundation_and_lineage_verified' };
  }
  return { ok: false, reason: `invalid_or_missing_mode:${mode || 'missing'}` };
}

function writeGitHubOutputs(outputs) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${String(v).replace(/\r?\n/g, ' ')}`);
  fs.appendFileSync(outFile, lines.join('\n') + '\n', 'utf8');
}

if (require.main === module) {
  const [cmd] = process.argv.slice(2);
  const root = process.cwd();

  if (cmd === 'classify') {
    const eventName = process.env.GITHUB_EVENT_NAME || 'pull_request';
    const baseSha = process.env.PR_BASE_SHA || '';
    const headSha = process.env.PR_HEAD_SHA || process.env.GITHUB_SHA || '';
    let result;
    if (eventName !== 'pull_request') {
      result = classifyChangedFiles([], { eventName });
    } else {
      const diff = discoverPrDiff(root, baseSha, headSha);
      result = classifyChangedFiles(diff.files, { eventName, diffError: diff.ok ? null : diff.error });
    }
    console.log(`foundation-scope: mode=${result.mode} reason=${result.reason} files=${result.files.length}`);
    if (result.nonDocFiles.length > 0) {
      console.log(`  non-doc paths (first 10): ${result.nonDocFiles.slice(0, 10).join(', ')}`);
    }
    if (result.mode === 'docs') {
      const docsCheck = checkDocsConsistency(root, result.files);
      console.log(`docs-consistency: ok=${docsCheck.ok} files=${docsCheck.checkedFiles} links=${docsCheck.checkedLinks}`);
      if (!docsCheck.ok) {
        for (const e of docsCheck.errors) console.error('  ERR:', e);
        process.exit(1);
      }
    }
    writeGitHubOutputs({ mode: result.mode, reason: result.reason });
  } else if (cmd === 'gate') {
    const verdict = evaluateGate({
      classifyResult: process.env.CLASSIFY_RESULT || '',
      mode: process.env.SCOPE_MODE || '',
      fullResult: process.env.FULL_RESULT || '',
      lineageResult: process.env.LINEAGE_RESULT || '',
    });
    console.log(`foundation-gate: ok=${verdict.ok} reason=${verdict.reason}`);
    if (!verdict.ok) process.exit(1);
  } else {
    console.error('Usage: node ops/acceptance/foundation-scope.cjs <classify|gate>');
    process.exit(2);
  }
}

module.exports = {
  isSafePureDocPath,
  parseNameStatus,
  classifyChangedFiles,
  discoverPrDiff,
  checkDocsConsistency,
  evaluateGate,
};
