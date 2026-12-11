import type { NextFunction, Request, Response } from 'express';

import type { Pool } from 'pg';
import { generalOrigin, publishedHost, requestOrigin } from '../family-apps/host';
import { appOrigin } from '../identity/mail';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const HEALTH = new Set(['/healthz', '/readyz']);

export function originGuard(allowed: string[], pool?: Pool) {
  const trustedOrigins = new Set(allowed);
  return async (req: Request, res: Response, next: NextFunction) => {
    if (HEALTH.has(req.path) && (req.method === 'GET' || req.method === 'HEAD')) return next();
    const supplied = req.get('origin');
    if (!pool) {
      if (!SAFE.has(req.method) && supplied && !trustedOrigins.has(supplied)) {
        res.status(403).json({ error: 'origin_refused' });
        return;
      }
      return next();
    }
    const requested = requestOrigin(req);
    if (!requested) { res.status(403).json({ error: 'origin_refused' }); return; }
    if (!SAFE.has(req.method) && supplied && supplied !== requested) {
      res.status(403).json({ error: 'origin_refused' });
      return;
    }
    if (generalOrigin(requested) || await publishedHost(pool, requested)) return next();
    res.status(404).json({ error: 'app_unavailable', generalOrigin: appOrigin() });
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', res.getHeader('Cache-Control') ?? 'no-store');
  next();
}
