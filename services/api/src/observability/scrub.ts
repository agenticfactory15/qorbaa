// Scrubber for everything that leaves the server in a log or error event (AGENT-OPS §3.1, D-300).
// Log records are built from fixed fields by design; this is the second line of defence for the free text that an
// error carries (its message and stack). It removes Arabic text (names are written in Arabic), e-mail addresses,
// phone numbers and other long digit runs, ids, tokens, IP addresses, URLs with their query strings, and quoted
// values that are not plain code identifiers. A CI test feeds synthetic personal data through it and fails if
// anything survives (test/observability-scrub.test.ts).

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+(?:[\s‌‏؜]+[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+)*/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>)]+/gi;
const UUID = /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const TOKEN = /\b(?:phc_|phx_|sk_|pk_)?[A-Za-z0-9_\-+/=]{24,}\b/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b[0-9a-f]{1,4}(?::{1,2}[0-9a-f]{1,4}){2,7}\b|::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}\b/gi;
// Phone numbers (+966 5x xxx xxxx, 05xxxxxxxx, 00966…) and any other run of six or more digits with separators.
const DIGITS = /\+?\d(?:[\d\s().-]{4,}\d)/g;
const QUOTED = /(["'`«])([^"'`»\n]{0,200})(["'`»])/g;
const IDENTIFIER = /^[a-z_$][\w$.]{0,62}$/; // code names: snake_case, camelCase, table.column

const MAX = 300;

/** Scrub one free-text value (an error message, a stack line). Returns text safe to send outside the server. */
export function scrubText(input: unknown, max = MAX): string {
  let s = typeof input === 'string' ? input : input == null ? '' : String(input);
  s = s.slice(0, 4 * max);
  s = s.replace(URL_RE, m => { try { const u = new URL(m); return `${u.protocol}//${u.host}‹path›`; } catch { return '‹url›'; } });
  s = s.replace(EMAIL, '‹email›');
  s = s.replace(JWT, '‹token›');
  s = s.replace(UUID, '‹id›');
  s = s.replace(IPV4, '‹ip›');
  s = s.replace(IPV6, m => (/^\d{1,2}(?::\d{1,2})+$/.test(m) ? m : '‹ip›')); // keep clock times (12:30:05)
  s = s.replace(ARABIC, '‹ar›');
  s = s.replace(QUOTED, (_m, a: string, body: string, b: string) => (IDENTIFIER.test(body) ? `${a}${body}${b}` : `${a}‹q›${b}`));
  s = s.replace(TOKEN, m => (/^[a-z_]+$/i.test(m) && !/\d/.test(m) ? m : '‹token›'));
  s = s.replace(DIGITS, m => (m.replace(/\D/g, '').length >= 6 ? '‹num›' : m));
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export interface Frame { function: string; filename: string; lineno: number; colno: number; in_app: boolean }

const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;

/** Keep only code locations from a V8 stack: function name, file inside the app, line and column. Everything else
 *  (the message line, data that some libraries print into the stack) is dropped. */
export function scrubStack(stack: unknown, limit = 30): Frame[] {
  if (typeof stack !== 'string') return [];
  const frames: Frame[] = [];
  for (const line of stack.split('\n')) {
    const m = V8_FRAME.exec(line);
    if (!m) continue;
    const file = codePath(m[2]!);
    if (!file) continue;
    const fn = (m[1] ?? '').replace(/^async /, '');
    frames.push({
      function: /^[\w$.<>\[\] ]{0,120}$/.test(fn) ? fn || '<anonymous>' : '<anonymous>',
      filename: file,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !file.includes('node_modules') && !file.startsWith('node:'),
    });
    if (frames.length >= limit) break;
  }
  return frames;
}

/** A source location relative to the app (dist/…, node_modules/…, node:…). Anything else becomes null. */
function codePath(raw: string): string | null {
  let p = raw.replace(/^file:\/\//, '');
  if (p.startsWith('node:')) return /^node:[\w/]+$/.test(p) ? p : null;
  const nm = p.lastIndexOf('node_modules/');
  if (nm >= 0) p = p.slice(nm);
  else {
    const i = Math.max(p.lastIndexOf('/dist/'), p.lastIndexOf('/src/'), p.lastIndexOf('/test/'));
    if (i < 0) return null; // outside the app: an absolute path could name a person's folder
    p = p.slice(i + 1);
  }
  return /^[\w@.\-/]{1,200}$/.test(p) && !/\d{6,}/.test(p) ? p : null;
}

/** Fixed words, counts and flags only. Free text, long values and anything not matching the pattern are dropped. */
export function cleanAttributes(input: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!input) return out;
  for (const [k, v] of Object.entries(input)) {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && /^[a-z0-9_:.\-/]{1,64}$/.test(v) && !/\d{6,}/.test(v)) out[k] = v;
  }
  return out;
}
