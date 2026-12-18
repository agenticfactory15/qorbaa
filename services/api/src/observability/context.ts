import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomUUID } from 'node:crypto';
import { analyticsId } from '../analytics/analytics';

// What every log and error event knows about the work it belongs to (D-300): a request (its id, method, route
// template) or a background operation (its name), plus the account and family when known. Ids leave the server only
// as keyed hashes: the account as its analytics id (the same one the app and usage events carry, so one person's
// errors, logs and events join up), the family as a keyed hash of its id.

export interface WorkContext {
  requestId: string;
  method?: string;
  route?: string;
  operation?: string;
  startedAt: number;
  accountId?: string;
  familyId?: string;
  /** The `error` word of a refused request (`family_exists`), for the flow events (D-311). */
  errorCode?: string;
}

const store = new AsyncLocalStorage<WorkContext>();

export const currentWork = (): WorkContext | undefined => store.getStore();

/** Accept a caller's id only when it is a plain short token (the web app sends none; a proxy may). */
export function requestIdFrom(header: unknown): string {
  return typeof header === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(header) ? header : randomUUID();
}

export function runWithWork<T>(ctx: WorkContext, fn: () => T): T { return store.run(ctx, fn); }

/** Background jobs, imports and notification sends: one operation name, its own id, the same fields as a request. */
export function runOperation<T>(operation: string, fn: () => Promise<T>): Promise<T> {
  return store.run({ requestId: randomUUID(), operation, startedAt: Date.now() }, fn);
}

/** Called where the session is resolved, so later log lines of the same request know the account. */
export function noteAccount(accountId: string | null | undefined): void {
  const c = store.getStore();
  if (c && accountId) c.accountId = accountId;
}

export function noteFamily(familyId: string | null | undefined): void {
  const c = store.getStore();
  if (c && familyId) c.familyId = familyId;
}

export function familyRef(familyId: string): string {
  const salt = process.env.ANALYTICS_SALT || process.env.NOTES_KEY || 'qurba-dev';
  return createHmac('sha256', salt).update(`family:${familyId}`).digest('hex').slice(0, 32);
}

export const accountRef = (accountId: string): string => analyticsId(accountId);
