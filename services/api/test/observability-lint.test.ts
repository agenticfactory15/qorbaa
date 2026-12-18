import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// D-300 / AGENT-OPS §3.1: the API logs only through observability/log.ts, whose records have fixed fields and scrub
// free text. A raw console call could print a name, a phone number or a token. Allowed: command-line tools run by an
// operator in a terminal (`*-cli.ts`, `dev/`), and a line that says why with `// console-ok: <reason>`.

const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
});
const allowedFile = (rel: string) => rel.endsWith('-cli.ts') || rel.startsWith('dev/');

describe('logger lint (D-300)', () => {
  it('no raw console calls in services/api/src', () => {
    const offenders: string[] = [];
    for (const f of files(SRC)) {
      const rel = relative(SRC, f).replace(/\\/g, '/');
      if (allowedFile(rel)) continue;
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/\bconsole\.(log|info|warn|error|debug|trace|dir)\s*\(/.test(line) && !/\/\/ console-ok: \S/.test(line)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders, 'use log.info / log.warn / log.error from observability/log.ts').toEqual([]);
  });

  it('the lint itself catches a console call', () => {
    expect(/\bconsole\.(log|info|warn|error|debug|trace|dir)\s*\(/.test("console.error('x')")).toBe(true);
  });
});
