#!/usr/bin/env node
/** The generated inventory is a change detector. Adequacy remains an independent review decision. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ACCESS_MARKERS = /\b(?:component_id|componentOf|connected|limited_family_link|AccessService|verifiedLineage|familyServiceAccess|appEligibility)\b/;

export function discoverAccessInventory(root) {
  const controllers = [];
  const componentConsumers = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes:true })) {
      const file = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(file);
      else if (ent.isFile() && /\.[cm]?tsx?$/.test(ent.name)) {
        const rel = path.relative(root, file).replaceAll('\\','/');
        const source = fs.readFileSync(file,'utf8');
        if (ent.name.endsWith('.controller.ts') || /@\s*Controller\b/.test(source)) controllers.push(rel);
        if (ACCESS_MARKERS.test(source)) componentConsumers.push(rel);
      }
    }
  }
  const src = path.join(root,'services/api/src');
  if (fs.existsSync(src)) walk(src);
  return { controllers:controllers.sort(), componentConsumers:componentConsumers.sort() };
}
export const discoverSensitiveControllers = root => discoverAccessInventory(root).controllers;

export function checkPermissionMatrix({ root = DEFAULT_ROOT, mapPath = path.join(root,'docs/quality/trace-map.json') } = {}) {
  const map = JSON.parse(fs.readFileSync(mapPath,'utf8'));
  const pm = map.permissionMatrix;
  const errors = [], warnings = [];
  if (!Array.isArray(pm?.cells)) return { ok:false, errors:['permissionMatrix missing'], warnings, cells:[] };
  const live = discoverAccessInventory(root);
  const fields = [
    [live.controllers, pm.monitoredControllers, 'sensitive controller'],
    [live.componentConsumers, pm.componentConsumers, 'component/access consumer'],
  ];
  for (const [scanned, recorded = [], kind] of fields) {
    if (!Array.isArray(recorded) || new Set(recorded).size !== recorded.length) {
      errors.push('Invalid inventory: ' + kind);
      continue;
    }
    for (const file of scanned) if (!recorded.includes(file)) errors.push('Unregistered ' + kind + ': ' + file);
    for (const file of recorded) if (!scanned.includes(file)) errors.push('Stale ' + kind + ': ' + file);
  }
  const scenarios = new Map((map.scenarios || []).map(s => [s.id,s]));
  const ids = new Set();
  for (const cell of pm.cells) {
    if (ids.has(cell.id)) errors.push('Duplicate matrix cell: ' + cell.id);
    ids.add(cell.id);
    if (!cell.expectedOutcome || !Array.isArray(cell.evidence)) errors.push(cell.id + ': missing outcome or evidence list');
    for (const row of cell.evidence || []) {
      const s = scenarios.get(row.id);
      if (!s || !row.asserts || !fs.existsSync(path.join(root,s.file))) errors.push(cell.id + ': invalid assertion ' + row.id);
      if (s?.kind !== 'functional') errors.push(cell.id + ': only functional assertions can be linked as direct evidence');
    }
    if (cell.coverageState === 'covered') {
      if (!cell.evidence?.length || !/^[a-f0-9]{40}$/.test(cell.independentReview?.commit || '') ||
          !/^https:\/\/github\.com\/agenticfactory15\/qorbaa\/pull\/\d+#pullrequestreview-\d+$/.test(cell.independentReview?.url || '')) {
        errors.push(cell.id + ': covered requires independently reviewed exact-commit assertions');
      }
    } else if (!/^#\d+/.test(cell.gapTicket || '')) {
      errors.push(cell.id + ': open cell needs a tracked gap');
    } else warnings.push(cell.id + ': ' + cell.coverageState + ' (' + cell.gapTicket + ')');
  }
  if (root === DEFAULT_ROOT || pm.cells.length) {
    for (let n=1;n<=7;n++) if (!ids.has('PERM-0'+n)) errors.push('Missing required security family PERM-0'+n);
  }
  return { ok:!errors.length, monitoredCount:pm.monitoredControllers?.length || 0, liveSensitiveCount:live.controllers.length,
    componentCount:live.componentConsumers.length, cells:pm.cells, errors, warnings };
}

export function generatePermissionMatrixReport({ root = DEFAULT_ROOT, write = false } = {}) {
  const res = checkPermissionMatrix({ root });
  const lines = [
    '# Generated critical permission matrix',
    '',
    '> Generated from the [trace map](trace-map.json). Static discovery detects inventory drift. Only independent review establishes adequacy.',
    '',
    '- API controllers: ' + res.monitoredCount + '/' + res.liveSensitiveCount + '. Component/access consumers: ' + res.componentCount + '.',
    '- GAP-R5 uses the six separate C0 predicates under D-275. A linked test proves only the named assertion.',
    '',
    '| Cell | Actor / scope | Expected outcomes | Exact scenario evidence and limit | Independent adequacy | Gap |',
    '|---|---|---|---|---|---|',
    ...res.cells.map(c => ['|', c.id, c.actor + ' / ' + c.verificationState, c.expectedOutcome,
      c.evidence.map(r => r.id + ' — ' + r.asserts).join('; ') || '—', c.coverageState, c.gapTicket || '—', '|'].join(' | ').replace(/^\| \| /,'| ').replace(/ \| \|$/,' |')),
  ];
  const output = lines.join('\n')+'\n';
  if (write && res.ok) fs.writeFileSync(path.join(root,'docs/quality/PERMISSION-MATRIX-GENERATED.md'),output,'utf8');
  return { ...res, output };
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [command, ...args] = process.argv.slice(2);
  if (!['check','report'].includes(command)) {
    console.error('Usage: node tools/trace/matrix.mjs <check|report [--write]>');
    process.exit(2);
  }
  const res = command === 'report' ? generatePermissionMatrixReport({ write:args.includes('--write') }) : checkPermissionMatrix();
  if (command === 'report' && !args.includes('--write')) process.stdout.write(res.output);
  console.log('matrix: ' + res.liveSensitiveCount + ' controllers, ' + res.componentCount + ' consumers, ' + res.errors.length + ' errors, ' + res.warnings.length + ' open cells');
  for (const error of res.errors) console.error(error);
  process.exitCode = res.ok ? 0 : 1;
}
