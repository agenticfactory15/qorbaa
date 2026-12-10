#!/usr/bin/env node
/**
 * Deterministic traceability validator & report generator for Qorbaa (F1.1 / #229).
 *
 * Single authoritative mapping: docs/quality/trace-map.json
 * Zero external dependencies — runs on plain Node.js.
 *
 * Guarantees:
 *   - Strips JS/TS/Python comments before extracting test declarations (a title in a comment
 *     or unrelated string is NEVER accepted as a live test declaration).
 *   - Scans the entire repository for test files so new unmapped test files & declarations fail check.
 *   - Distinguishes confirmed declarations from explicitly-marked dynamic loop assertions;
 *     never silently counts unresolved entries as validated.
 *   - Handles duplicate titles via 1-based `occurrence` and parameterized tests via `parameterized: true`.
 *   - Detects conflicting inline `// @req` (or `# @req`) annotations vs `trace-map.json`.
 *   - Aggregates execution results conservatively (worst-case: failed > blocked > skipped > passed > not run)
 *     so one passing duplicate/parameterized case can NEVER conceal a failed case.
 *   - Rejects unsupported/unrecognized result JSON formats explicitly.
 *
 * Usage:
 *   node tools/trace/trace.mjs check
 *   node tools/trace/trace.mjs report [--write] [--results <json>] [--commit <sha>] [--config <label>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { discoverChangedFiles, selectUnified } from './verify.mjs';
import { digest, executionConfig, gitIdentity, sha, validateReceipt } from './evidence.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const VALID_METHODS = new Set(['static-guard', 'unit', 'web-dom', 'api-db', 'browser-e2e', 'ops-drill', 'prototype']);
const VALID_KINDS = new Set(['functional', 'internal', 'prototype']);
const VALID_ADEQUACY = new Set(['partial', 'independently-verified', 'not-applicable']);
const STATUS_SEVERITY = { failed: 5, blocked: 4, skipped: 3, passed: 2, 'not run': 1 };

function readUtf8(p) {
  return fs.readFileSync(p, 'utf8');
}

export function normalizeTitle(s) {
  return String(s)
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\`/g, '`')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strip JS/TS comments (`//...` and `/*...*\/`) while preserving string literals and newlines
 * so line numbers remain exact and commented-out tests are never matched.
 */
export function stripJsComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    // String or template literal: copy verbatim
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = src[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += src[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }
    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    // Block comment (preserve newlines for accurate line numbers)
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractInlineReq(rawLines, lineIdx) {
  const found = [];
  for (let k = Math.max(0, lineIdx - 2); k <= lineIdx; k++) {
    const line = rawLines[k] || '';
    const m = line.match(/(?:\/\/|#)\s*@req\s+([^\r\n]+)/i);
    if (m) {
      for (const id of m[1].matchAll(/\b(?:(?:FR|NFR|CR)-\d+(?:\.[a-z])?|FB-AC\d+)\b/g)) {
        found.push(id[0]);
      }
    }
  }
  return [...new Set(found)];
}

/**
 * Extract live test declarations from a file (comment-safe).
 */
export function extractDeclarations(root, relFile) {
  const fullPath = path.join(root, relFile);
  if (!fs.existsSync(fullPath)) return null;
  const rawSrc = readUtf8(fullPath);
  const rawLines = rawSrc.split(/\r?\n/);
  const decls = [];

  if (relFile.endsWith('.py')) {
    for (let i = 0; i < rawLines.length; i++) {
      // Only actual Python def statements at valid indentation (not inside comments)
      const m = rawLines[i].match(/^\s*def\s+(test_[A-Za-z0-9_]+)\s*\(/);
      if (m) {
        decls.push({ title: m[1], line: i + 1, parameterized: false, inlineReqs: extractInlineReq(rawLines, i) });
      }
    }
    return decls;
  }

  const code = stripJsComments(rawSrc);

  if (relFile === 'tests/scenarios.js') {
    const codeLines = code.split(/\r?\n/);
    for (let i = 0; i < codeLines.length; i++) {
      const m = codeLines[i].match(/^\s*\[\s*(['"])((?:\\.|(?!\1).)+)\1\s*,/);
      if (m) decls.push({ title: normalizeTitle(m[2]), line: i + 1, parameterized: false, inlineReqs: [] });
    }
    return decls;
  }

  if (relFile.startsWith('ops/acceptance/e2e-')) {
    const codeLines = code.split(/\r?\n/);
    for (let i = 0; i < codeLines.length; i++) {
      const m = codeLines[i].match(/\b(?:recorded|check)\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/);
      if (m && !m[2].includes('${')) {
        decls.push({
          title: normalizeTitle(m[2]),
          line: i + 1,
          parameterized: false,
          inlineReqs: extractInlineReq(rawLines, i),
        });
      }
    }
    if (decls.length > 0) return decls;
  }

  return extractJsTestCalls(rawSrc, rawLines);
}

/**
 * Lexer-based JS/TS test declaration extractor.
 * Skips comments AND never scans inside outer string/template literals, so fixture strings
 * like `"it('fake', ...)"` or commented-out tests are NEVER treated as live test declarations.
 */
function extractJsTestCalls(rawSrc, rawLines) {
  const decls = [];
  const n = rawSrc.length;
  let i = 0;
  let line = 1;

  function skipWsAndComments() {
    while (i < n) {
      const ch = rawSrc[i];
      if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
      if (ch === '\n') { line++; i++; continue; }
      if (ch === '/' && rawSrc[i + 1] === '/') {
        i += 2;
        while (i < n && rawSrc[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && rawSrc[i + 1] === '*') {
        i += 2;
        while (i < n && !(rawSrc[i] === '*' && rawSrc[i + 1] === '/')) {
          if (rawSrc[i] === '\n') line++;
          i++;
        }
        i += 2;
        continue;
      }
      break;
    }
  }

  function readStringLiteral() {
    const quote = rawSrc[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') return null;
    i++;
    let val = '';
    while (i < n) {
      const c = rawSrc[i];
      if (c === '\\' && i + 1 < n) {
        val += c + rawSrc[i + 1];
        if (rawSrc[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (c === '\n') line++;
      i++;
      if (c === quote) return val;
      val += c;
    }
    return val;
  }

  function skipBalancedParens() {
    if (rawSrc[i] !== '(') return false;
    let depth = 0;
    while (i < n) {
      const ch = rawSrc[i];
      if (ch === "'" || ch === '"' || ch === '`') { readStringLiteral(); continue; }
      if (ch === '/' && rawSrc[i + 1] === '/') { i += 2; while (i < n && rawSrc[i] !== '\n') i++; continue; }
      if (ch === '/' && rawSrc[i + 1] === '*') {
        i += 2;
        while (i < n && !(rawSrc[i] === '*' && rawSrc[i + 1] === '/')) { if (rawSrc[i] === '\n') line++; i++; }
        i += 2;
        continue;
      }
      if (ch === '\n') line++;
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; i++; if (depth === 0) return true; continue; }
      i++;
    }
    return false;
  }

  while (i < n) {
    skipWsAndComments();
    if (i >= n) break;
    const ch = rawSrc[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      readStringLiteral();
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const prevChar = i > 0 ? rawSrc[i - 1] : '';
      const start = i;
      const startLine = line;
      while (i < n && /[A-Za-z0-9_$]/.test(rawSrc[i])) i++;
      const ident = rawSrc.slice(start, i);
      if ((ident === 'it' || ident === 'test') && prevChar !== '.') {
        const savedI = i;
        const savedLine = line;
        let isEach = false;
        let isSkipped = false;
        skipWsAndComments();
        if (rawSrc[i] === '.') {
          i++;
          skipWsAndComments();
          const modStart = i;
          while (i < n && /[A-Za-z0-9_$]/.test(rawSrc[i])) i++;
          const mod = rawSrc.slice(modStart, i);
          if (['skip', 'only', 'concurrent', 'todo'].includes(mod)) {
            if (mod === 'skip' || mod === 'todo') isSkipped = true;
            skipWsAndComments();
            if (rawSrc[i] === '.') {
              i++;
              skipWsAndComments();
              const m2Start = i;
              while (i < n && /[A-Za-z0-9_$]/.test(rawSrc[i])) i++;
              if (rawSrc.slice(m2Start, i) === 'each') {
                isEach = true;
                skipWsAndComments();
                skipBalancedParens();
                skipWsAndComments();
              }
            }
          } else if (mod === 'each') {
            isEach = true;
            skipWsAndComments();
            skipBalancedParens();
            skipWsAndComments();
          } else {
            i = savedI;
            line = savedLine;
            continue;
          }
        }
        if (rawSrc[i] === '(') {
          i++;
          skipWsAndComments();
          const rawTitle = readStringLiteral();
          if (rawTitle !== null) {
            const title = normalizeTitle(rawTitle);
            const isParam = isEach || /\$\{[^}]+\}|\$[A-Za-z0-9_.]+|%[sdifjoO]/.test(title);
            decls.push({
              title,
              line: startLine,
              parameterized: isParam,
              skipped: isSkipped,
              inlineReqs: extractInlineReq(rawLines, startLine - 1),
            });
            continue;
          }
        }
        i = savedI;
        line = savedLine;
      }
      continue;
    }
    i++;
  }
  return decls;
}

export function discoverRepoTestFiles(root) {
  const results = [];
  const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', 'prototype']);
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (/\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$|^test_.*\.py$/.test(ent.name)) {
        results.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    }
  }
  walk(root);
  return results.sort();
}

function titleMatchesLive(mappedTitle, liveTitle, parameterized) {
  const a = normalizeTitle(mappedTitle);
  const b = normalizeTitle(liveTitle);
  if (a === b) return true;
  if (parameterized) {
    const stripVars = s => s.replace(/\$\{[^}]+\}|\$[A-Za-z0-9_.]+|%[sdifjoO]/g, '<VAR>');
    if (stripVars(a) === stripVars(b)) return true;
  }
  return false;
}

export function loadCanonicalIds(root) {
  const specPath = path.join(root, 'docs/product/SPEC.md');
  const brandedPath = path.join(root, 'docs/product/FAMILY-BRANDED-APPS.md');
  const rtmPath = path.join(root, 'docs/quality/REQUIREMENTS-TRACEABILITY.md');
  const reqIds = new Set();
  if (fs.existsSync(specPath)) {
    for (const m of readUtf8(specPath).matchAll(/^\| ((?:FR|NFR|CR)-\d+) \|/gm)) reqIds.add(m[1]);
  }
  if (fs.existsSync(brandedPath)) {
    for (const m of readUtf8(brandedPath).matchAll(/^\| (FR-\d+) \|/gm)) reqIds.add(m[1]);
  }
  const clauseIds = new Set();
  if (fs.existsSync(rtmPath)) {
    for (const m of readUtf8(rtmPath).matchAll(/<a name="[^"]+"><\/a>((?:FR|NFR|CR)-\d+\.[a-z])/g)) clauseIds.add(m[1]);
  }
  const fbPath = path.join(root, 'docs/product/FAMILY-BUILDING-234.md');
  if (fs.existsSync(fbPath)) {
    for (const m of readUtf8(fbPath).matchAll(/\*\*(FB-AC\d+)\b/g)) clauseIds.add(m[1]);
  }
  return { reqIds, clauseIds };
}

export function checkTraceability({ root = DEFAULT_ROOT, mapPath = path.join(root, 'docs/quality/trace-map.json') } = {}) {
  const map = JSON.parse(readUtf8(mapPath));
  const { reqIds, clauseIds } = loadCanonicalIds(root);
  const errors = [];
  const warnings = [];
  const seenIds = new Set();
  const byFile = new Map();

  for (const s of map.scenarios) {
    if (!/^SC-[A-Z0-9]{8}$/.test(s.id)) errors.push(`Invalid scenario ID: ${s.id}`);
    if (seenIds.has(s.id)) errors.push(`Duplicate scenario ID: ${s.id}`);
    seenIds.add(s.id);

    if (!VALID_METHODS.has(s.method)) errors.push(`${s.id}: invalid method "${s.method}"`);
    if (!VALID_KINDS.has(s.kind)) errors.push(`${s.id}: invalid kind "${s.kind}"`);
    if (!VALID_ADEQUACY.has(s.adequacy)) errors.push(`${s.id}: invalid adequacy "${s.adequacy}"`);
    if (/#L\d+/.test(s.file)) errors.push(`${s.id}: file contains forbidden #L line anchor (${s.file})`);

    if (s.kind === 'functional' && (!s.requirements || s.requirements.length === 0)) {
      errors.push(`${s.id}: functional scenario missing requirements`);
    }
    if (reqIds.size > 0) {
      for (const r of s.requirements || []) {
        if (!reqIds.has(r)) errors.push(`${s.id}: unknown requirement ID ${r}`);
      }
    }
    if (clauseIds.size > 0) {
      for (const c of s.clauses || []) {
        if (!clauseIds.has(c)) errors.push(`${s.id}: unknown clause ID ${c}`);
      }
    }

    if (!byFile.has(s.file)) byFile.set(s.file, []);
    byFile.get(s.file).push(s);
  }

  // Detect new unmapped test files across the entire repository
  const repoTestFiles = discoverRepoTestFiles(root);
  for (const tf of repoTestFiles) {
    if (!byFile.has(tf)) {
      errors.push(`Unmapped test file in repository: ${tf}`);
    }
  }

  let confirmedCount = 0;
  let dynamicCount = 0;

  for (const [relFile, entries] of byFile.entries()) {
    const fullPath = path.join(root, relFile);
    if (!fs.existsSync(fullPath)) {
      errors.push(`Missing test file: ${relFile} (${entries.length} scenarios)`);
      continue;
    }

    const decls = extractDeclarations(root, relFile);
    const codeStripped = relFile.endsWith('.py') ? readUtf8(fullPath) : stripJsComments(readUtf8(fullPath));

    // Check for ambiguous duplicate titles in trace-map.json without distinct `occurrence`
    const mapTitleCounts = new Map();
    for (const e of entries) {
      const k = `${normalizeTitle(e.title)}#${e.occurrence || 1}`;
      if (mapTitleCounts.has(k)) {
        errors.push(`${e.id}: ambiguous duplicate mapping for "${e.title}" (occurrence ${e.occurrence || 1}) in ${relFile}`);
      }
      mapTitleCounts.set(k, e.id);
    }

    const usedDeclIndices = new Set();

    for (const entry of entries) {
      // Explicit dynamic runner assertions (e.g. route-loop assertions in ops/acceptance/e2e-journeys.cjs)
      if (entry.dynamic === true) {
        const routeMatch = entry.title.match(/(\/[a-z0-9/-]+)/i);
        const token = routeMatch ? routeMatch[1] : normalizeTitle(entry.title);
        if (codeStripped.includes(token)) {
          dynamicCount++;
        } else {
          errors.push(`${entry.id}: dynamic assertion target not found in ${relFile} -> "${entry.title}"`);
        }
        continue;
      }

      const targetOcc = entry.occurrence || 1;
      let seenOcc = 0;
      let matchedIdx = -1;
      for (let i = 0; i < decls.length; i++) {
        if (titleMatchesLive(entry.title, decls[i].title, entry.parameterized)) {
          seenOcc++;
          if (seenOcc === targetOcc) {
            matchedIdx = i;
            break;
          }
        }
      }

      if (matchedIdx < 0) {
        // NEVER fall back to raw substring search in file (prevents comments/strings from masking deleted tests)
        errors.push(`${entry.id}: declaration not found in ${relFile} -> "${entry.title}" (occurrence ${targetOcc}; renamed, deleted, or commented out?)`);
      } else {
        usedDeclIndices.add(matchedIdx);
        confirmedCount++;
        const matchedDecl = decls[matchedIdx];
        if (matchedDecl.skipped) {
          warnings.push(`${entry.id}: mapped test declaration is marked .skip/.todo in ${relFile} -> "${entry.title}"`);
        }
        if (matchedDecl.inlineReqs.length > 0) {
          if (entry.kind !== 'functional') {
            errors.push(`${entry.id}: inline @req (${matchedDecl.inlineReqs.join(', ')}) in ${relFile}:${matchedDecl.line} conflicts with non-functional kind "${entry.kind}"`);
          } else {
            const mappedAll = new Set([...(entry.requirements || []), ...(entry.clauses || [])]);
            for (const ir of matchedDecl.inlineReqs) {
              if (!mappedAll.has(ir)) {
                errors.push(`${entry.id}: inline @req ${ir} in ${relFile}:${matchedDecl.line} conflicts with trace-map.json (${[...mappedAll].join(', ')})`);
              }
            }
          }
        }
      }
    }

    // Detect unmapped live declarations (including unmapped duplicate occurrences!)
    for (let i = 0; i < decls.length; i++) {
      if (!usedDeclIndices.has(i)) {
        errors.push(`Unmapped live test declaration in ${relFile}:${decls[i].line} -> "${decls[i].title}"`);
      }
    }
  }

  // Critical requirement guard (#238 Axis 2): deleting all test links of a critical requirement
  // MUST fail trace:check unless an explicit declared blocking gap exists in trace-map.json.
  const linkedByReq = new Map();
  for (const s of map.scenarios) {
    if (s.kind !== 'functional') continue;
    for (const r of s.requirements || []) {
      linkedByReq.set(r, (linkedByReq.get(r) || 0) + 1);
    }
  }
  const declaredGaps = map.declaredGaps || {};
  // Check every canonical requirement. Removing a label from criticalRequirements cannot remove this obligation.
  for (const critReq of new Set([...reqIds, ...(map.criticalRequirements || [])])) {
    const count = linkedByReq.get(critReq) || 0;
    const gap = declaredGaps[critReq];
    if (count === 0 && !(gap && gap.ticket && gap.reason)) {
      errors.push(`Critical requirement ${critReq} has 0 mapped functional tests and no explicit declared blocking gap`);
    }
  }

  for (const [id, clause] of Object.entries(map.clauseRegistry || {})) {
    if (!(clause.parentReqs || []).length || clause.parentReqs.some(r => !reqIds.has(r))) errors.push(id + ': invalid or missing canonical parent');
    const linked = map.scenarios.some(s => s.kind === 'functional' && s.clauses?.includes(id));
    if (!linked && !clause.gap) errors.push(id + ': no functional scenario or explicit gap');
  }
  return {
    ok: errors.length === 0,
    reqCount: reqIds.size,
    clauseCount: clauseIds.size + Object.keys(map.clauseRegistry || {}).filter(k => !clauseIds.has(k)).length,
    totalMapped: map.scenarios.length,
    confirmedCount,
    dynamicCount,
    filesVerified: byFile.size,
    errors,
    warnings,
  };
}

/**
 * Ingest execution results strictly; reject unrecognized formats explicitly.
 * Aggregates multiple runtime assertions (e.g., parameterized rows or duplicate titles)
 * using worst-case severity so one passing case can NEVER hide a failed case.
 */
export function parseExecutionResults(root, resultsPath) {
  if (!resultsPath) return { supported: true, format: 'none', byKey: new Map(), rawCommit: null };
  const raw = JSON.parse(readUtf8(path.resolve(resultsPath)));
  const byKey = new Map();

  function recordStatus(relFile, title, status) {
    const normStatus = ['passed', 'failed', 'skipped', 'blocked', 'not run'].includes(status)
      ? status
      : status === 'pending' || status === 'todo' ? 'skipped' : 'failed';
    const key = `${relFile}\0${normalizeTitle(title)}`;
    const prev = byKey.get(key) || { worst: 'not run', counts: {} };
    prev.counts[normStatus] = (prev.counts[normStatus] || 0) + 1;
    if ((STATUS_SEVERITY[normStatus] || 0) > (STATUS_SEVERITY[prev.worst] || 0)) {
      prev.worst = normStatus;
    }
    byKey.set(key, prev);
  }

  // Format 1: Vitest JSON (--reporter=json)
  if (Array.isArray(raw.testResults)) {
    let executedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    for (const suite of raw.testResults) {
      const rel = path.relative(root, suite.name || '').replace(/\\/g, '/');
      for (const a of suite.assertionResults || []) {
        const st = a.status || 'failed';
        if (st === 'skipped' || st === 'pending' || st === 'todo') skippedCount++;
        else {
          executedCount++;
          if (st !== 'passed') failedCount++;
        }
        recordStatus(rel, a.title || '', st);
      }
    }
    return { supported: true, format: 'vitest-json', byKey, rawCommit: raw.commit || null, rawConfig: raw.config || null, rawScope: raw.scope || null, executedCount, skippedCount, failedCount };
  }

  // Format 2: Qorbaa normalized results JSON ({ schema: "qorbaa-results-v1", commit?, config?, scope?, results: [{ file, title, status }] })
  if (raw.schema === 'qorbaa-results-v1' && Array.isArray(raw.results)) {
    let executedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    for (const r of raw.results) {
      const st = r.status || 'failed';
      if (st === 'skipped' || st === 'blocked' || st === 'not run') skippedCount++;
      else {
        executedCount++;
        if (st !== 'passed') failedCount++;
      }
      recordStatus(String(r.file || '').replace(/\\/g, '/'), r.title || '', st);
    }
    return { supported: true, format: 'qorbaa-results-v1', byKey, rawCommit: raw.commit || null, rawConfig: raw.config || null, rawScope: raw.scope || null, executedCount, skippedCount, failedCount };
  }

  throw new Error(`Unsupported or unrecognized execution results format in ${resultsPath}. Supported: Vitest JSON (testResults[]) or qorbaa-results-v1.`);
}

const resolveGitState = gitIdentity;

export function generateReport({
  root = DEFAULT_ROOT,
  mapPath = path.join(root, 'docs/quality/trace-map.json'),
  resultsPath = null,
  commit = null,
  config = 'default',
  expectedConfig = null,
  expectedScope = null,
  allowDirty = false,
  write = false,
} = {}) {
  const parsed = parseExecutionResults(root, resultsPath);
  const map = JSON.parse(readUtf8(mapPath));
  const { reqIds } = loadCanonicalIds(root);
  const gitState = resolveGitState(root);
  const resolvedCommit = commit || parsed.rawCommit || gitState.commit;
  const resolvedConfig = parsed.rawConfig || config;

  // Mandatory evidence integrity checks (#238 Axis 1):
  // Never mistake 0 tests, skipped/failed assertions, missing/stale commits, dirty trees,
  // or mismatched config/scope for an acceptable gate result.
  const integrityIssues = [];
  if (resultsPath) {
    if ((parsed.executedCount || 0) === 0) {
      integrityIssues.push('zero_tests_executed: results file contains 0 executed assertions');
    }
    if ((parsed.failedCount || 0) > 0) {
      integrityIssues.push(`failed_assertions_present: ${parsed.failedCount} assertion(s) failed`);
    }
    if ((parsed.skippedCount || 0) > 0) {
      integrityIssues.push(`skipped_or_blocked_assertions: ${parsed.skippedCount} assertion(s) were skipped/blocked (possible missing prerequisite such as TEST_DATABASE_URL)`);
    }
    if (!sha(parsed.rawCommit)) {
      integrityIssues.push('missing_commit_metadata: execution results lack commit SHA provenance');
    } else if (parsed.rawCommit !== gitState.commit || (commit && commit !== parsed.rawCommit)) {
      integrityIssues.push(`stale_commit_mismatch: results commit "${parsed.rawCommit}" != current HEAD "${gitState.commit}"`);
    }
    if (gitState.worktreeDirty && !allowDirty) {
      integrityIssues.push('dirty_worktree: execution evidence recorded on uncommitted working tree');
    }
    if (expectedConfig && parsed.rawConfig !== expectedConfig) {
      integrityIssues.push(`config_mismatch: expected "${expectedConfig}", got "${parsed.rawConfig || 'missing'}"`);
    }
    if (expectedScope && parsed.rawScope !== expectedScope) {
      integrityIssues.push(`scope_mismatch: expected "${expectedScope}", got "${parsed.rawScope || 'missing'}"`);
    }
  }

  const byReq = new Map();
  for (const r of [...reqIds].sort()) {
    byReq.set(r, { total: 0, methods: {}, adequacy: new Set(), statuses: {}, worstStatus: 'not run' });
  }

  let internalCount = 0;
  let protoCount = 0;
  for (const s of map.scenarios) {
    if (s.kind === 'internal') { internalCount++; continue; }
    if (s.kind === 'prototype') { protoCount++; continue; }

    // Look up execution status (worst-case across duplicate/parameterized runs)
    let st = 'not run';
    const exactHit = parsed.byKey.get(`${s.file}\0${normalizeTitle(s.title)}`);
    if (exactHit) {
      st = exactHit.worst;
    } else if (s.parameterized && parsed.byKey.size > 0) {
      // Match all expanded parameterized runtime titles for this file & pattern
      const pattern = normalizeTitle(s.title)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\\$\\\{[^}]+\\\}|\\\$[A-Za-z0-9_.]+|%[sdifjoO]/g, '.+');
      const re = new RegExp(`^${pattern}$`);
      let matchedWorst = null;
      for (const [k, val] of parsed.byKey.entries()) {
        const [f, t] = k.split('\0');
        if (f === s.file && re.test(t)) {
          if (!matchedWorst || STATUS_SEVERITY[val.worst] > STATUS_SEVERITY[matchedWorst]) {
            matchedWorst = val.worst;
          }
        }
      }
      if (matchedWorst) st = matchedWorst;
    }

    for (const r of s.requirements || []) {
      const bucket = byReq.get(r);
      if (!bucket) continue;
      bucket.total++;
      bucket.methods[s.method] = (bucket.methods[s.method] || 0) + 1;
      bucket.adequacy.add(s.adequacy);
      bucket.statuses[st] = (bucket.statuses[st] || 0) + 1;
      if ((STATUS_SEVERITY[st] || 0) > (STATUS_SEVERITY[bucket.worstStatus] || 0)) {
        bucket.worstStatus = st;
      }
    }
  }

  const lines = [
    '# Generated Traceability Summary (F1.1)',
    '',
    '> **Do not edit manually.** Generated by `pnpm trace:report` from [`docs/quality/trace-map.json`](trace-map.json).',
    '> **Rule:** Test linkage and passing execution never imply adequate coverage. `Adequacy` is evaluator-maintained only. Duplicate/parameterized cases aggregate by worst-case status (`failed` > `blocked` > `skipped` > `passed` > `not run`).',
    '',
    `- **Commit:** \`${resolvedCommit}\` · **Worktree:** \`${gitState.worktreeDirty ? 'dirty' : 'clean'}\` · **Config:** \`${resolvedConfig}\``,
    `- **Canonical requirements:** ${reqIds.size}`,
    `- **Mapped automated declarations:** ${map.scenarios.length} (${map.scenarios.length - internalCount - protoCount} functional, ${internalCount} internal technical, ${protoCount} prototype-only — 0 \`#L\` line anchors)`,
    `- **Execution input:** ${resultsPath ? `\`${resultsPath}\` (${parsed.format})` : 'none (all cases reported as `not run`)'}`,
    ...(integrityIssues.length ? [`- **Evidence integrity warnings (NEVER count as clean pass):** ${integrityIssues.join('; ')}`] : []),
    '',
    '| Requirement | Linked cases | Verification methods | Evaluator adequacy | Execution status |',
    '|---|---:|---|---|---|',
  ];

  const unmappedReqs = [];
  for (const [r, b] of byReq.entries()) {
    if (b.total === 0) {
      unmappedReqs.push(r);
      continue;
    }
    const methodsStr = Object.entries(b.methods).sort().map(([m, c]) => `${m}:${c}`).join(', ');
    const adeqStr = [...b.adequacy].sort().join(', ');
    const statusStr = Object.entries(b.statuses).sort().map(([k, v]) => `${k}:${v}`).join(', ');
    lines.push(`| ${r} | ${b.total} | ${methodsStr} | ${adeqStr} | ${statusStr} |`);
  }

  if (unmappedReqs.length > 0) {
    lines.push('', `## Requirements with 0 mapped automated tests (${unmappedReqs.length})`, '', unmappedReqs.join(', '));
  }

  // Clause-level coverage table (#238 Axis 2: #234 FB-AC01..16 + #237 UX01..37 from single registry)
  const clauseRegistry = map.clauseRegistry || {};
  const clauseKeys = Object.keys(clauseRegistry).sort();
  if (clauseKeys.length > 0) {
    const scenariosByClause = new Map();
    for (const s of map.scenarios) {
      for (const c of s.clauses || []) {
        scenariosByClause.set(c, (scenariosByClause.get(c) || 0) + 1);
      }
    }
    lines.push(
      '',
      `## Acceptance Clause Coverage (#234 FB-AC & #237 UX — ${clauseKeys.length} clauses)`,
      '',
      '| Clause ID | Source | Parent Reqs | Lifecycle Status | Direct Mapped Tests | Gap / Ticket |',
      '|---|---|---|---|---:|---|',
    );
    for (const cid of clauseKeys) {
      const meta = clauseRegistry[cid];
      const linked = scenariosByClause.get(cid) || 0;
      lines.push(`| ${cid} | ${meta.source} | ${(meta.parentReqs || []).join(', ') || '—'} | \`${meta.status}\` | ${linked} | ${meta.gap || '—'} |`);
    }
  }

  const output = lines.join('\n') + '\n';
  if (write) {
    fs.writeFileSync(path.join(root, 'docs/quality/TRACEABILITY-GENERATED.md'), output, 'utf8');
  }
  return {
    output,
    byReq,
    unmappedReqs,
    integrityOk: integrityIssues.length === 0,
    integrityIssues,
    commit: resolvedCommit,
    worktreeDirty: gitState.worktreeDirty,
    config: resolvedConfig,
    format: parsed.format,
  };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'check') {
    const res = checkTraceability();
    console.log('trace:check summary:');
    console.log(`  Canonical IDs: ${res.reqCount} requirements, ${res.clauseCount} clauses`);
    console.log(`  Mapped scenarios: ${res.totalMapped} (confirmed=${res.confirmedCount}, dynamic=${res.dynamicCount})`);
    console.log(`  Files verified: ${res.filesVerified}, #L anchors: 0`);
    console.log(`  Errors: ${res.errors.length}, Warnings: ${res.warnings.length}`);
    if (res.errors.length > 0) {
      console.error('\nErrors (first 25):');
      for (const e of res.errors.slice(0, 25)) console.error('  ERR:', e);
      process.exit(1);
    }
  } else if (cmd === 'report' || cmd === 'gate') {
    const write = rest.includes('--write');
    const strict = cmd === 'gate' || rest.includes('--strict');
    const allowDirty = rest.includes('--allow-dirty');
    const getArg = flag => { const i = rest.indexOf(flag); return i >= 0 ? rest[i + 1] : null; };
    const resultsPath = getArg('--results');
    if (strict) {
      const base = getArg('--base');
      const expectedProfile = getArg('--expected-config');
      if (!resultsPath || !sha(base) || !expectedProfile || write ||
          ['--commit','--config','--allow-dirty','--expected-scope'].some(flag => rest.includes(flag))) {
        console.error('Strict evidence requires --results, exact --base SHA and --expected-config profile. Overrides and report writes are forbidden.');
        process.exit(1);
      }
      try {
        const identity = gitIdentity(DEFAULT_ROOT);
        if (!sha(identity.commit) || base === identity.commit) throw new Error('distinct exact base and candidate are required');
        if (process.env.GITHUB_ACTIONS === 'true') {
          const event = JSON.parse(readUtf8(process.env.GITHUB_EVENT_PATH));
          const submitted = event.pull_request;
          const label = execFileSync('git', ['rev-list','--parents','-n','1',identity.commit],
            { cwd:DEFAULT_ROOT, encoding:'utf8', env:{...process.env,GIT_NO_REPLACE_OBJECTS:'1'} }).trim();
          if (process.env.GITHUB_EVENT_NAME !== 'pull_request' || process.env.GITHUB_SHA !== identity.commit ||
              submitted?.base?.sha !== base || !sha(submitted?.head?.sha) ||
              label !== [identity.commit,base,submitted.head.sha].join(' ')) throw new Error('candidate does not match trusted event');
        }
        execFileSync('git', ['merge-base', '--is-ancestor', base, identity.commit], { cwd:DEFAULT_ROOT, stdio:'ignore' });
        const changed = discoverChangedFiles(DEFAULT_ROOT, base);
        const plan = selectUnified({ root:DEFAULT_ROOT, files:changed.files, discoveryError:changed.ok ? null : changed.error, forceFull:rest.includes('--full') });
        plan.base = base;
        const receipt = JSON.parse(readUtf8(path.resolve(resultsPath)));
        const scenarios = JSON.parse(readUtf8(path.join(DEFAULT_ROOT,'docs/quality/trace-map.json'))).scenarios;
        const errors = validateReceipt(receipt, plan, { root:DEFAULT_ROOT, expectedProfile, scenarios });
        const expectedSettings = { ...executionConfig(process.env), profile:expectedProfile };
        if (digest(receipt.config) !== digest(expectedSettings)) errors.push('execution settings differ from verifier environment');
        if (errors.length) {
          for (const issue of errors) console.error('ERR:', issue);
          process.exit(1);
        }
        console.log('AUTOMATED EVIDENCE VERIFIED; independent acceptance and manual gates remain separate.');
      } catch {
        console.error('Strict gate cannot resolve a clean checkout, exact base, plan or receipt.');
        process.exit(1);
      }
      process.exit(0);
    }
    const res = generateReport({
      write,
      resultsPath,
      commit: getArg('--commit'),
      config: getArg('--config') || 'default',
      expectedConfig: getArg('--expected-config'),
      expectedScope: getArg('--expected-scope'),
      allowDirty,
    });
    if (write) console.log(`Wrote docs/quality/TRACEABILITY-GENERATED.md (commit=${res.commit}, format=${res.format})`);
    else if (cmd === 'report') process.stdout.write(res.output);
    if (strict && !res.integrityOk) {
      console.error('EVIDENCE INTEGRITY GATE FAILED:');
      for (const issue of res.integrityIssues) console.error('  ERR:', issue);
      process.exit(1);
    }
    if (cmd === 'gate') {
      console.log(`EVIDENCE INTEGRITY GATE PASSED (commit=${res.commit}, format=${res.format}) — note: automated evidence only; manual/evaluator gates remain separate.`);
    }
  } else {
    console.error('Usage: node tools/trace/trace.mjs <check|report|gate> [--write] [--strict] [--results <json>] [--commit <sha>] [--config <label>] [--expected-config <label>] [--expected-scope <label>] [--allow-dirty]; strict gate: --results <receipt.json> --base <40-character SHA> --expected-config <profile> [--full]');
    process.exit(2);
  }
}
