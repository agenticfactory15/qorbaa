import type { NextFunction, Request, Response } from 'express';
import { errorRef } from './error-ref';
import { noteFamily, requestIdFrom, runWithWork, type WorkContext } from './context';
import { trackFlow } from './flows';
import { log } from './log';

// One request id per request (D-300), echoed in the `x-request-id` response header so the web app can attach it to
// its own error reports, and one `request_completed` record per request with the route template (never the raw path,
// which can hold invitation tokens), method, status and duration. Query strings and bodies are never read.

const QUIET_ROUTES = new Set(['/healthz', '/readyz', '/manifest.webmanifest']);
const SLOW_MS = 3000;

/** The route as declared (`/api/tree/:id`), or `unmatched` when no handler took it. Also notes the family id when the
 *  route names one. */
export function noteRoute(req: Request, ctx: WorkContext | undefined): void {
  if (!ctx) return;
  const path = (req as Request & { route?: { path?: unknown } }).route?.path;
  if (typeof path === 'string') ctx.route = ((req.baseUrl || '') + path) || '/';
  const p = (req.params ?? {}) as Record<string, unknown>;
  const fam = p.groupId ?? p.family;
  if (typeof fam === 'string' && fam) noteFamily(fam);
}

export function requestLog(req: Request, res: Response, next: NextFunction): void {
  const ctx: WorkContext = { requestId: requestIdFrom(req.get('x-request-id')), method: req.method, startedAt: Date.now() };
  res.setHeader('x-request-id', ctx.requestId);
  res.setHeader('x-error-ref', errorRef(ctx.requestId));
  res.on('finish', () => runWithWork(ctx, () => {
    noteRoute(req, ctx);
    if (!ctx.route) ctx.route = 'unmatched';
    const status = res.statusCode;
    const duration_ms = Date.now() - ctx.startedAt;
    if (status < 400 && QUIET_ROUTES.has(ctx.route)) return;
    trackFlow(ctx, status);
    const fields = { status, duration_ms };
    if (status >= 500) log.error('request_completed', fields);
    else if (duration_ms >= SLOW_MS || status === 429) log.warn('request_completed', fields);
    else log.info('request_completed', fields);
  }));
  runWithWork(ctx, () => next());
}
