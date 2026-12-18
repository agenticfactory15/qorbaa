import { afterEach, describe, expect, it } from 'vitest';
import { runWithWork, noteAccount, noteFamily } from '../src/observability/context';
import { buildRecord, exceptionEvent, otlpBody } from '../src/observability/log';
import { cleanAttributes, scrubStack, scrubText } from '../src/observability/scrub';

// D-300 / AGENT-OPS §3.1: synthetic personal data goes in, nothing of it may come out of what leaves the server.
// All values below are made up (D-057): reserved example domains, documentation IP ranges, invented names and numbers.

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const FAMILY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SECRETS = [
  'فهد', 'عبدالله', 'نورة', 'الخالد', 'كريمة', 'عمتي مريضة', '٠٥٠١٢٣٤٥٦٧', // Arabic names, a note, Arabic-Indic digits
  '+966 50 123 4567', '0501234567', '00966501234567', '966501234567', // phone numbers
  'fahd.test@example.com', // e-mail
  '482913', // a one-time code
  'qurba_sess_9f8e7d6c5b4a39281706f5e4d3c2b1a0', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJl', // tokens
  '192.0.2.44', '2001:db8::1234:5678', // IP addresses
  ACCOUNT, FAMILY, // raw ids
  'token=abc123', '/i/Zm9vYmFyYmF6cXV1eA', // query strings and invitation paths
];

const dirty = [
  `invalid input syntax for type uuid: "${ACCOUNT}"`,
  'Person فهد بن عبدالله الخالد not found in family الخالد',
  'duplicate phone +966 50 123 4567 (0501234567) for fahd.test@example.com',
  'code 482913 rejected; note: «عمتي مريضة»; city ٠٥٠١٢٣٤٥٦٧',
  'fetch https://api.example.com/i/Zm9vYmFyYmF6cXV1eA?token=abc123 failed from 192.0.2.44 and 2001:db8::1234:5678',
  'bad session qurba_sess_9f8e7d6c5b4a39281706f5e4d3c2b1a0 / eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJl',
  `family ${FAMILY} has 00966501234567 and 966501234567 and كريمة`,
].join(' | ');

const leaks = (text: string) => SECRETS.filter(s => text.includes(s));

describe('scrubber (D-300)', () => {
  afterEach(() => { delete process.env.QURBA_RELEASE; });

  it('removes every kind of synthetic personal data from free text', () => {
    const out = scrubText(dirty, 5000);
    expect(leaks(out)).toEqual([]);
    expect(out).not.toMatch(/[؀-ۿ]/);
  });

  it('keeps what helps debugging: code identifiers, words, small numbers', () => {
    expect(scrubText('relation "family_link_request" does not exist')).toBe('relation "family_link_request" does not exist');
    expect(scrubText("Cannot read properties of undefined (reading 'kinGroupId')")).toBe("Cannot read properties of undefined (reading 'kinGroupId')");
    expect(scrubText('timeout after 5000 ms on attempt 3')).toBe('timeout after 5000 ms on attempt 3');
  });

  it('keeps only code locations from a stack, never the message line', () => {
    const err = new Error(dirty);
    err.stack = `Error: ${dirty}\n    at RelativesService.add (/app/services/api/dist/persons/relatives.service.js:812:15)\n` +
      `    at async Promise.all (index 0)\n    at /home/fahd.test@example.com/0501234567/x.js:1:1\n` +
      '    at Layer.handle (/app/services/api/node_modules/router/lib/layer.js:152:17)';
    const frames = scrubStack(err.stack);
    expect(frames).toEqual([
      { function: 'RelativesService.add', filename: 'dist/persons/relatives.service.js', lineno: 812, colno: 15, in_app: true },
      { function: 'Layer.handle', filename: 'node_modules/router/lib/layer.js', lineno: 152, colno: 17, in_app: false },
    ]);
  });

  it('drops attributes that are not fixed words, counts or flags', () => {
    expect(cleanAttributes({ kind: 'family_link_request', count: 3, ok: true, name: 'فهد', phone: '0501234567', email: 'fahd.test@example.com', Bad: 'x', note: 'two words' }))
      .toEqual({ kind: 'family_link_request', count: 3, ok: true });
  });

  it('a whole error record, its $exception event and its OTLP log line carry none of it', () => {
    process.env.QURBA_RELEASE = 'b263793';
    const err = Object.assign(new Error(dirty), { code: '23505' });
    const record = runWithWork({ requestId: 'req_synthetic_0001', method: 'POST', route: '/api/persons/:id/relatives', startedAt: Date.now() }, () => {
      noteAccount(ACCOUNT);
      noteFamily(FAMILY);
      return buildRecord('error', 'unhandled_error', { status: 500, name: 'فهد', phone: '+966 50 123 4567', msg: dirty }, err);
    });
    for (const shipped of [record, exceptionEvent(record), otlpBody([record])]) {
      const text = JSON.stringify(shipped);
      expect(leaks(text)).toEqual([]);
      expect(text).not.toMatch(/[؀-ۿ]/);
    }
    expect(record.account_ref).toMatch(/^[0-9a-f]{32}$/);
    expect(record.family_ref).toMatch(/^[0-9a-f]{32}$/);
    expect(record.error_code).toBe('23505');
  });
});
