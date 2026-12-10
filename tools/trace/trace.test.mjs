import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkTraceability, generateReport, parseExecutionResults } from './trace.mjs';

function makeFixture(files, scenarios) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qorbaa-trace-test-'));
  fs.mkdirSync(path.join(dir, 'docs/product'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs/quality'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'docs/product/SPEC.md'),
    '| FR-001 | Sample req 1 |\n| FR-002 | Sample req 2 |\n',
    'utf8',
  );
  fs.writeFileSync(path.join(dir, 'docs/product/FAMILY-BRANDED-APPS.md'), '', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'docs/quality/REQUIREMENTS-TRACEABILITY.md'),
    '| <a name="fr-001-a"></a>FR-001.a | Clause |\n',
    'utf8',
  );
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  const mapPath = path.join(dir, 'docs/quality/trace-map.json');
  const declaredGaps = Object.fromEntries(['FR-001','FR-002']
    .filter(id => !scenarios.some(s => s.kind === 'functional' && s.requirements.includes(id)))
    .map(id => [id, {ticket:'#1',reason:'synthetic fixture has no direct assertion for this requirement'}]));
  fs.writeFileSync(mapPath, JSON.stringify({ $schemaVersion: 1, scenarios, declaredGaps }, null, 2), 'utf8');
  return { dir, mapPath };
}

describe('trace.mjs deterministic validation (F1.1)', () => {
  it('fails when a deleted test title remains only in a line or block comment', () => {
    const { dir, mapPath } = makeFixture(
      {
        'tests/sample.test.ts': [
          "// it('deleted line-comment test', () => {});",
          "/* test('deleted block-comment test', () => {}); */",
          "const note = 'deleted line-comment test';",
        ].join('\n'),
      },
      [
        {
          id: 'SC-00000001',
          file: 'tests/sample.test.ts',
          title: 'deleted line-comment test',
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
        {
          id: 'SC-00000002',
          file: 'tests/sample.test.ts',
          title: 'deleted block-comment test',
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const res = checkTraceability({ root: dir, mapPath });
    assert.equal(res.ok, false);
    assert.equal(res.confirmedCount, 0);
    assert.ok(res.errors.some(e => e.includes('SC-00000001')));
    assert.ok(res.errors.some(e => e.includes('SC-00000002')));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('detects a new unmapped test file in the repository', () => {
    const { dir, mapPath } = makeFixture(
      {
        'tests/mapped.test.ts': "it('mapped case', () => {});\n",
        'tests/brand-new.test.ts': "it('unmapped case', () => {});\n",
      },
      [
        {
          id: 'SC-00000010',
          file: 'tests/mapped.test.ts',
          title: 'mapped case',
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const res = checkTraceability({ root: dir, mapPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some(e => e.includes('Unmapped test file') && e.includes('tests/brand-new.test.ts')));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('handles duplicate test titles via distinct occurrences and catches unmapped duplicates', () => {
    const src = "it('same title', () => {});\nit('same title', () => {});\n";
    const { dir: dirOk, mapPath: mapOk } = makeFixture(
      { 'tests/dup.test.ts': src },
      [
        {
          id: 'SC-00000020',
          file: 'tests/dup.test.ts',
          title: 'same title',
          occurrence: 1,
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
        {
          id: 'SC-00000021',
          file: 'tests/dup.test.ts',
          title: 'same title',
          occurrence: 2,
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-002'],
          adequacy: 'partial',
        },
      ],
    );
    const okRes = checkTraceability({ root: dirOk, mapPath: mapOk });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.confirmedCount, 2);

    const { dir: dirBad, mapPath: mapBad } = makeFixture(
      { 'tests/dup.test.ts': src },
      [
        {
          id: 'SC-00000020',
          file: 'tests/dup.test.ts',
          title: 'same title',
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const badRes = checkTraceability({ root: dirBad, mapPath: mapBad });
    assert.equal(badRes.ok, false);
    assert.ok(badRes.errors.some(e => e.includes('Unmapped live test declaration')));
    fs.rmSync(dirOk, { recursive: true, force: true });
    fs.rmSync(dirBad, { recursive: true, force: true });
  });

  it('matches parameterized it.each declarations cleanly', () => {
    const { dir, mapPath } = makeFixture(
      {
        'tests/param.test.ts': "it.each([1, 2])('handles case $value cleanly', () => {});\n",
      },
      [
        {
          id: 'SC-00000030',
          file: 'tests/param.test.ts',
          title: 'handles case $value cleanly',
          parameterized: true,
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const res = checkTraceability({ root: dir, mapPath });
    assert.equal(res.ok, true);
    assert.equal(res.confirmedCount, 1);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('detects conflicting inline @req annotations against trace-map.json', () => {
    const { dir, mapPath } = makeFixture(
      {
        'tests/conflict.test.ts': "// @req FR-002\nit('checks auth boundary', () => {});\n",
      },
      [
        {
          id: 'SC-00000040',
          file: 'tests/conflict.test.ts',
          title: 'checks auth boundary',
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const res = checkTraceability({ root: dir, mapPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some(e => e.includes('conflicts with trace-map.json')));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('aggregates duplicate/parameterized execution results conservatively and rejects unsupported formats', () => {
    const { dir, mapPath } = makeFixture(
      {
        'tests/param.test.ts': "it.each(['a', 'b'])('checks mode $m', () => {});\n",
      },
      [
        {
          id: 'SC-00000050',
          file: 'tests/param.test.ts',
          title: 'checks mode $m',
          parameterized: true,
          profile: 'UNIT',
          method: 'unit',
          kind: 'functional',
          requirements: ['FR-001'],
          adequacy: 'partial',
        },
      ],
    );
    const goodResults = path.join(dir, 'results.json');
    fs.writeFileSync(
      goodResults,
      JSON.stringify({
        schema: 'qorbaa-results-v1',
        commit: 'abc1234',
        config: 'node22-pg16',
        results: [
          { file: 'tests/param.test.ts', title: 'checks mode a', status: 'passed' },
          { file: 'tests/param.test.ts', title: 'checks mode b', status: 'failed' },
        ],
      }),
      'utf8',
    );
    const rep = generateReport({ root: dir, mapPath, resultsPath: goodResults });
    assert.equal(rep.byReq.get('FR-001').worstStatus, 'failed');
    assert.ok(rep.output.includes('`abc1234`'));
    assert.ok(rep.output.includes('`node22-pg16`'));
    assert.ok(rep.output.includes('failed:1'));
    assert.ok(rep.output.includes('| partial |'));

    const badResults = path.join(dir, 'bad.json');
    fs.writeFileSync(badResults, JSON.stringify({ unknownFormat: true }), 'utf8');
    assert.throws(() => parseExecutionResults(dir, badResults), /Unsupported or unrecognized/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
