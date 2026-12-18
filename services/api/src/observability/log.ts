import { randomUUID } from 'node:crypto';
import { errorRef } from './error-ref';
import { analyticsClient } from '../analytics/analytics';
import { accountRef, currentWork, familyRef } from './context';
import { cleanAttributes, scrubStack, scrubText, type Frame } from './scrub';

// The API's one logger (D-300). Every line is a JSON record with the same required fields, written to stdout and,
// when POSTHOG_KEY is set, sent to PostHog: every record to PostHog Logs (OTLP over HTTP), and every error with an
// exception also to PostHog Error tracking as `$exception`. No personal data by design: records are built from fixed
// fields, extra attributes must be fixed words or numbers, and an error's message and stack go through the scrubber.
// Raw console calls are not allowed in services/api/src outside command-line tools (test/observability-lint.test.ts).

export type Level = 'info' | 'warn' | 'error';

export interface LogRecord {
  ts: string;
  level: Level;
  event: string;
  service: 'qorbaa-api';
  release: string;
  environment: string;
  request_id: string;
  /** The number shown to the member (D-311), derived from request_id. */
  error_ref: string;
  method?: string;
  route?: string;
  operation?: string;
  status?: number;
  duration_ms?: number;
  account_ref?: string;
  family_ref?: string;
  error_class?: string;
  error_message?: string;
  error_code?: string;
  error_stack?: Frame[];
  [attr: string]: unknown;
}

/** Fields every record must carry, and the ones a request record or an error record must add (checked in CI). */
export const REQUIRED_FIELDS = ['ts', 'level', 'event', 'service', 'release', 'environment', 'request_id'] as const;
export const REQUEST_FIELDS = ['method', 'route', 'status', 'duration_ms'] as const;
export const ERROR_FIELDS = ['error_class', 'error_message', 'error_stack'] as const;

export const release = (): string => process.env.QURBA_RELEASE || 'dev';
export const environment = (): string => process.env.QURBA_ENV || process.env.NODE_ENV || 'development';

const RESERVED = new Set<string>(['ts', 'level', 'event', 'service', 'release', 'environment', 'request_id', 'error_ref', 'method', 'route',
  'operation', 'status', 'duration_ms', 'account_ref', 'family_ref', 'error_class', 'error_message', 'error_code', 'error_stack', 'msg']);

export interface LogFields {
  status?: number;
  duration_ms?: number;
  operation?: string;
  /** Free text (Nest's own messages): always scrubbed. Prefer fixed fields. */
  msg?: string;
  [attr: string]: unknown;
}

export function buildRecord(level: Level, event: string, fields: LogFields = {}, err?: unknown): LogRecord {
  const w = currentWork();
  const attrs = cleanAttributes(Object.fromEntries(Object.entries(fields).filter(([k]) => !RESERVED.has(k))));
  const requestId = w?.requestId ?? randomUUID();
  const r: LogRecord = {
    ts: new Date().toISOString(),
    level,
    event: /^[a-z][a-z0-9_.]{0,63}$/.test(event) ? event : 'invalid_event_name',
    service: 'qorbaa-api',
    release: release(),
    environment: environment(),
    request_id: requestId,
    error_ref: errorRef(requestId),
    ...attrs,
  };
  if (w?.method) r.method = w.method;
  if (w?.route) r.route = w.route;
  const op = typeof fields.operation === 'string' ? cleanAttributes({ operation: fields.operation }).operation : w?.operation;
  if (op) r.operation = String(op);
  else if (!w?.route) r.operation = 'process';
  if (typeof fields.status === 'number') r.status = fields.status;
  if (typeof fields.duration_ms === 'number') r.duration_ms = Math.round(fields.duration_ms);
  else if (w && !w.route) r.duration_ms = Date.now() - w.startedAt;
  if (fields.msg !== undefined) r.msg = scrubText(fields.msg, 200);
  if (w?.accountId) r.account_ref = accountRef(w.accountId);
  if (w?.familyId) r.family_ref = familyRef(w.familyId);
  if (err !== undefined) Object.assign(r, errorFields(err));
  return r;
}

export function errorFields(err: unknown): Pick<LogRecord, 'error_class' | 'error_message' | 'error_code' | 'error_stack'> {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'non_error_thrown');
  const code = (e as { code?: unknown }).code;
  return {
    error_class: /^[A-Za-z_$][\w$]{0,60}$/.test(e.name) ? e.name : 'Error',
    error_message: scrubText(e.message),
    ...(typeof code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(code) ? { error_code: code } : {}),
    error_stack: scrubStack(e.stack),
  };
}

type Sink = (r: LogRecord) => void;
let testSink: Sink | null = null;
/** Tests read records here instead of stdout. */
export function setLogSink(s: Sink | null): void { testSink = s; }

// Only the unit-test runner is quiet. A real server started with NODE_ENV=test (browser acceptance) still logs.
const quiet = () => !!process.env.VITEST;

function emit(level: Level, event: string, fields?: LogFields, err?: unknown): void {
  let r: LogRecord;
  try { r = buildRecord(level, event, fields, err); } catch { return; }
  if (testSink) { testSink(r); return; }
  if (quiet()) return;
  process.stdout.write(JSON.stringify(r) + '\n');
  shipLog(r);
  if (level === 'error' && err !== undefined) shipException(r);
}

export const log = {
  info: (event: string, fields?: LogFields) => emit('info', event, fields),
  warn: (event: string, fields?: LogFields, err?: unknown) => emit('warn', event, fields, err),
  error: (event: string, fields?: LogFields, err?: unknown) => emit('error', event, fields, err),
};

// ---------- PostHog Error tracking: $exception events through the existing posthog-node client ----------

export function exceptionEvent(r: LogRecord): { distinctId: string; event: '$exception'; properties: Record<string, unknown> } {
  const { error_class, error_message, error_stack, ...rest } = r;
  return {
    distinctId: r.account_ref ?? 'qorbaa-api',
    event: '$exception',
    properties: {
      $exception_list: [{
        type: error_class ?? 'Error',
        value: error_message ?? '',
        mechanism: { handled: true, synthetic: false, type: 'generic' },
        stacktrace: { type: 'raw', frames: (error_stack ?? []).map(f => ({ platform: 'node:javascript', ...f })).reverse() },
      }],
      $exception_level: r.level,
      $process_person_profile: false,
      ...rest,
    },
  };
}

function shipException(r: LogRecord): void {
  const client = analyticsClient();
  if (!client) return;
  try { client.capture(exceptionEvent(r)); } catch { /* never let telemetry break a request */ }
}

// ---------- PostHog Logs: OTLP/HTTP JSON, batched, never blocking, never throwing ----------

const SEVERITY: Record<Level, number> = { info: 9, warn: 13, error: 17 };
const queue: LogRecord[] = [];
let dropped = 0;
let timer: NodeJS.Timeout | null = null;

const attr = (key: string, v: unknown) =>
  typeof v === 'number' ? { key, value: Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } }
    : typeof v === 'boolean' ? { key, value: { boolValue: v } }
      : { key, value: { stringValue: typeof v === 'string' ? v : JSON.stringify(v) } };

/** The OTLP body PostHog Logs receives. Exported for the CI test that checks the fields. */
export function otlpBody(records: LogRecord[]): unknown {
  return {
    resourceLogs: [{
      resource: { attributes: [attr('service.name', 'qorbaa-api'), attr('service.version', release()), attr('deployment.environment', environment())] },
      scopeLogs: [{
        scope: { name: 'qorbaa' },
        logRecords: records.map(r => ({
          timeUnixNano: String(Date.parse(r.ts) * 1_000_000),
          severityNumber: SEVERITY[r.level],
          severityText: r.level.toUpperCase(),
          body: { stringValue: r.error_message ? `${r.event}: ${r.error_class}: ${r.error_message}` : r.event },
          attributes: [
            ...Object.entries(r).filter(([k, v]) => k !== 'ts' && v !== undefined).map(([k, v]) => attr(k, v)),
            ...(r.account_ref ? [attr('posthogDistinctId', r.account_ref)] : []),
          ],
        })),
      }],
    }],
  };
}

function logsEndpoint(): string | null {
  const key = process.env.POSTHOG_KEY;
  if (!key) return null;
  return (process.env.POSTHOG_HOST || 'https://us.i.posthog.com').replace(/\/+$/, '') + '/i/v1/logs';
}

function shipLog(r: LogRecord): void {
  if (!logsEndpoint()) return;
  if (queue.length >= 2000) { queue.shift(); dropped++; }
  queue.push(r);
  if (queue.length >= 100) void flushLogs();
  else if (!timer) { timer = setTimeout(() => { timer = null; void flushLogs(); }, 5000); timer.unref(); }
}

export async function flushLogs(): Promise<void> {
  const url = logsEndpoint();
  if (!url || !queue.length) return;
  const batch = queue.splice(0, queue.length);
  if (dropped) { batch.push(buildRecord('warn', 'log_records_dropped', { count: dropped })); dropped = 0; }
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.POSTHOG_KEY}` },
      body: JSON.stringify(otlpBody(batch)),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* PostHog unreachable: the records are still in stdout */ }
}
