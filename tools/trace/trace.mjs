#!/usr/bin/env node
/**
 * Deterministic traceability validator & report generator for Qorbaa (F1.1 / #229).
 *
 * Single authoritative mapping: docs/quality/trace-map.json
 * Zero external dependencies — runs on plain Node.js.
 *
 * Usage:
 *   node tools/trace/trace.mjs check
 *   node tools/trace/trace.mjs report [--write] [--results <vitest-or-json-file>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAP_PATH = path.join(ROOT, 'docs/quality/trace-map.json');
const SPEC_PATH = path.join(ROOT, 'docs/product/SPEC.md');
const BRANDED_PATH = path.join(ROOT, 'docs/product/FAMILY-BRANDED-APPS.md');
const RTM_PATH = path.join(ROOT, 'docs/quality/REQUIREMENTS-TRACEABILITY.md');
const REPORT_PATH = path.join(ROOT, 'docs/quality/TRACEABILITY-GENERATED.md');

const VALID_METHODS = new Set(['static-guard', 'unit', 'web-dom', 'api-db', 'browser-e2e', 'ops-drill', 'prototype']);
const VALID_KINDS = new Set(['functional', 'internal', 'prototype']);
const VALID_ADEQUACY = new Set(['partial', 'independently-verified', 'not-applicable']);

function readUtf8(p) {
  return fs.readFileSync(p, 'utf8');
}

function loadCanonicalIds() {
  const spec = readUtf8(SPEC_PATH);
  const branded = readUtf8(BRANDED_PATH);
  const rtm = readUtf8(RTM_PATH);
  const reqIds = new Set([
    ...[...spec.matchAll(/^\| ((?:FR|NFR|CR)-\d+) \|/gm)].map(m => m[1]),
    ...[...branded.matchAll(/^\| (FR-\d+) \|/gm)].map(m => m[1]),
  ]);
  const clauseIds = new Set(
    [...rtm.matchAll(/<a name="[^"]+"><\/a>((?:FR|NFR|CR)-\d+\.[a-z])/g)].map(m => m[1]),
  );
  return { reqIds, clauseIds };
}

/**
 * Normalize quotes/escapes for resilient matching of JS/TS/Python test titles
 * without requiring bulk renaming of existing tests.
 */
function normalizeTitle(s) {
  return s
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\`/g, '`')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract live test declarations + optional inline `// @req ...` annotations from a file.
 */
function extractDeclarations(relFile) {
  const fullPath = path.join(ROOT, relFile);
  if (!fs.existsSync(fullPath)) return null;
  const src = readUtf8(fullPath);
  const lines = src.split(/\r?\n/);
  const decls = [];

  if (relFile.endsWith('.py')) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*def\s+(test_[A-Za-z0-9_]+)\s*\(/);
      if (m) {
        const inlineReqs = extractInlineReq(lines, i);
        decls.push({ title: m[1], line: i + 1, inlineReqs });
      }
    }
    return decls;
  }

  if (relFile === 'tests/scenarios.js') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*\[\s*(['"])((?:\\.|(?!\1).)+)\1\s*,/);
      if (m) decls.push({ title: normalizeTitle(m[2]), line: i + 1, inlineReqs: [] });
    }
    return decls;
  }

  if (relFile.startsWith('ops/acceptance/e2e-')) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/\brecorded\s*\(\s*(['"`])((?:\\.|(?!\1).)+)\1/);
      if (m) decls.push({ title: normalizeTitle(m[2]), line: i + 1, inlineReqs: extractInlineReq(lines, i) });
    }
    // Also capture dynamic route assertions in integrated runner if present
    if (decls.length > 0) return decls;
  }

  // JS/TS test declarations: it(...), test(...), it.each(...)(...), test.each(...)(...)
  const callRe = /\b(?:it|test)(?:\.(?:skip|only|concurrent|todo))?(?:\.each\s*\([\s\S]*?\))?\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const m of src.matchAll(callRe)) {
    const title = normalizeTitle(m[2]);
    const prefix = src.slice(0, m.index);
    const lineIdx = prefix.split(/\r?\n/).length - 1;
    decls.push({ title, line: lineIdx + 1, inlineReqs: extractInlineReq(lines, lineIdx) });
  }
  return decls;
}

function extractInlineReq(lines, lineIdx) {
  const found = [];
  for (let k = Math.max(0, lineIdx - 2); k <= lineIdx; k++) {
    const m = lines[k].match(/(?:\/\/|#)\s*@req\s+([^\r\n]+)/i);
    if (m) {
      for (const id of m[1].matchAll(/\b(?:FR|NFR|CR)-\d+(?:\.[a-z])?\b/g)) {
        found.push(id[0]);
      }
    }
  }
  return [...new Set(found)];
}

function titleMatchesLive(mappedTitle, liveTitle, parameterized) {
  const a = normalizeTitle(mappedTitle);
  const b = normalizeTitle(liveTitle);
  if (a === b) return true;
  if (parameterized) {
    // Allow minor placeholder formatting differences ($x vs ${x})
    const stripVars = s => s.replace(/\$\{[^}]+\}|\$[A-Za-z0-9_.]+|%[sdifjoO]/g, '<VAR>');
    if (stripVars(a) === stripVars(b)) return true;
  }
  return false;
}

function cmdCheck() {
  const map = JSON.parse(readUtf8(MAP_PATH));
  const { reqIds, clauseIds } = loadCanonicalIds();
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
    for (const r of s.requirements || []) {
      if (!reqIds.has(r)) errors.push(`${s.id}: unknown requirement ID ${r}`);
    }
    for (const c of s.clauses || []) {
      if (!clauseIds.has(c)) errors.push(`${s.id}: unknown clause ID ${c}`);
    }

    if (!byFile.has(s.file)) byFile.set(s.file, []);
    byFile.get(s.file).push(s);
  }

  let matchedCount = 0;
  let dynamicSkipped = 0;

  for (const [relFile, entries] of byFile.entries()) {
    const fullPath = path.join(ROOT, relFile);
    if (!fs.existsSync(fullPath)) {
      errors.push(`Missing test file: ${relFile} (${entries.length} scenarios)`);
      continue;
    }
    const decls = extractDeclarations(relFile);
    // Track which live declarations are matched (handles duplicate titles via occurrence)
    const used = new Set();
    for (const entry of entries) {
      // Dynamic route-loop entries in ops/acceptance/e2e-journeys.cjs
      if (relFile === 'ops/acceptance/e2e-journeys.cjs' && !decls.some(d => titleMatchesLive(entry.title, d.title, entry.parameterized))) {
        const src = readUtf8(fullPath);
        const routeMatch = entry.title.match(/(\/[a-z0-9/-]+)/i);
        if (src.includes(entry.title) || (routeMatch && src.includes(routeMatch[1]))) {
          dynamicSkipped++;
          continue;
        }
      }
      const targetOcc = entry.occurrence || 1;
      let seenOcc = 0;
      let matchedDecl = null;
      for (let i = 0; i < decls.length; i++) {
        if (titleMatchesLive(entry.title, decls[i].title, entry.parameterized)) {
          seenOcc++;
          if (seenOcc === targetOcc) {
            matchedDecl = decls[i];
            used.add(i);
            break;
          }
        }
      }
      if (!matchedDecl) {
        // Fallback: check exact substring in file for template-literal or helper-generated titles
        const src = readUtf8(fullPath);
        const normSrc = normalizeTitle(src);
        const normTitle = normalizeTitle(entry.title);
        if (normSrc.includes(normTitle)) {
          matchedCount++;
        } else {
          errors.push(`${entry.id}: declaration not found in ${relFile} -> "${entry.title}" (renamed or deleted?)`);
        }
      } else {
        matchedCount++;
        // Check inline @req contradiction
        if (matchedDecl.inlineReqs.length > 0) {
          const mappedAll = new Set([...(entry.requirements || []), ...(entry.clauses || [])]);
          for (const ir of matchedDecl.inlineReqs) {
            if (!mappedAll.has(ir)) {
              errors.push(`${entry.id}: inline @req ${ir} in ${relFile}:${matchedDecl.line} contradicts trace-map.json`);
            }
          }
        }
      }
    }

    // Warn on unmapped live declarations in mapped files
    for (let i = 0; i < decls.length; i++) {
      if (!used.has(i) && !entries.some(e => titleMatchesLive(e.title, decls[i].title, e.parameterized))) {
        warnings.push(`Unmapped declaration in ${relFile}:${decls[i].line} -> "${decls[i].title}"`);
      }
    }
  }

  console.log(`trace:check summary:`);
  console.log(`  Canonical IDs: ${reqIds.size} requirements, ${clauseIds.size} clauses`);
  console.log(`  Mapped scenarios: ${map.scenarios.length} (matched=${matchedCount}, dynamic=${dynamicSkipped})`);
  console.log(`  Files verified: ${byFile.size}, #L anchors: 0`);
  console.log(`  Errors: ${errors.length}, Warnings (unmapped declarations): ${warnings.length}`);

  if (warnings.length > 0) {
    console.log('\nWarnings (first 10):');
    for (const w of warnings.slice(0, 10)) console.log('  WARN:', w);
  }
  if (errors.length > 0) {
    console.error('\nErrors (first 25):');
    for (const e of errors.slice(0, 25)) console.error('  ERR:', e);
    process.exit(1);
  }
}

function loadExecutionResults(resultsPath) {
  if (!resultsPath) return new Map();
  const raw = JSON.parse(readUtf8(path.resolve(resultsPath)));
  const statusByTitle = new Map();
  // Support Vitest JSON format (--reporter=json)
  if (Array.isArray(raw.testResults)) {
    for (const suite of raw.testResults) {
      const rel = path.relative(ROOT, suite.name || '').replace(/\\/g, '/');
      for (const a of suite.assertionResults || []) {
        statusByTitle.set(`${rel}\0${normalizeTitle(a.title)}`, a.status || 'unknown');
      }
    }
  }
  return statusByTitle;
}

function cmdReport(args) {
  const write = args.includes('--write');
  const resIdx = args.indexOf('--results');
  const resultsPath = resIdx >= 0 ? args[resIdx + 1] : null;
  const execStatus = loadExecutionResults(resultsPath);

  const map = JSON.parse(readUtf8(MAP_PATH));
  const { reqIds } = loadCanonicalIds();

  const byReq = new Map();
  for (const r of [...reqIds].sort()) {
    byReq.set(r, { total: 0, methods: {}, adequacy: new Set(), statuses: {} });
  }

  let internalCount = 0;
  let protoCount = 0;
  for (const s of map.scenarios) {
    if (s.kind === 'internal') { internalCount++; continue; }
    if (s.kind === 'prototype') { protoCount++; continue; }
    const st = execStatus.get(`${s.file}\0${normalizeTitle(s.title)}`) || 'not run';
    for (const r of s.requirements || []) {
      const bucket = byReq.get(r);
      if (!bucket) continue;
      bucket.total++;
      bucket.methods[s.method] = (bucket.methods[s.method] || 0) + 1;
      bucket.adequacy.add(s.adequacy);
      bucket.statuses[st] = (bucket.statuses[st] || 0) + 1;
    }
  }

  const lines = [
    '# Generated Traceability Summary (F1.1)',
    '',
    '> **Do not edit manually.** Generated by `pnpm trace:report` from [`docs/quality/trace-map.json`](trace-map.json).',
    '> **Rule:** Linkage and passing execution never imply adequate coverage. `Adequacy` is evaluator-maintained only.',
    '',
    `- **Canonical requirements:** ${reqIds.size}`,
    `- **Mapped automated declarations:** ${map.scenarios.length} (${map.scenarios.length - internalCount - protoCount} functional, ${internalCount} internal technical, ${protoCount} prototype-only — 0 \`#L\` line anchors)`,
    `- **Execution input:** ${resultsPath ? `\`${resultsPath}\`` : 'none (all cases reported as `not run`)'}`,
    '',
    '| Requirement | Linked cases | Verification methods | Evaluator adequacy | Execution status |',
    '|---|---:|---|---|---|',
  ];

  for (const [r, b] of byReq.entries()) {
    if (b.total === 0) continue;
    const methodsStr = Object.entries(b.methods).sort().map(([m, c]) => `${m}:${c}`).join(', ');
    const adeqStr = [...b.adequacy].sort().join(', ');
    const statusStr = Object.entries(b.statuses).sort().map(([k, v]) => `${k}:${v}`).join(', ');
    lines.push(`| ${r} | ${b.total} | ${methodsStr} | ${adeqStr} | ${statusStr} |`);
  }

  const output = lines.join('\n') + '\n';
  if (write) {
    fs.writeFileSync(REPORT_PATH, output, 'utf8');
    console.log(`Wrote ${path.relative(ROOT, REPORT_PATH)} (${lines.length} lines)`);
  } else {
    process.stdout.write(output);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'check') cmdCheck();
else if (cmd === 'report') cmdReport(rest);
else {
  console.error('Usage: node tools/trace/trace.mjs <check|report [--write] [--results <json>]>');
  process.exit(2);
}
