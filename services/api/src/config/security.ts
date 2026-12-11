import type { NextFunction, Request, Response } from 'express';

// Defence in depth around the SameSite=Lax session cookie: a state-changing request that carries an Origin header must
// come from the app's own origin. Requests without Origin (same-origin fetch in some browsers, server-to-server tests)
// are left to SameSite. Plus basic security headers on every API response.
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const RESERVED_SUBDOMAIN_LABELS = new Set(['www', 'api', 'app', 'admin', 'preview', 'staging', 'auth', 'mail']);

export function originGuard(allowed: string[], subdomainHost?: string) {
  const ok = new Set(allowed.filter(Boolean).map(o => o.replace(/\/+$/, '')));
  const subRe = subdomainHost ? new RegExp(`^https://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\\.${subdomainHost.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : null;
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    if (!SAFE.has(req.method) && origin && !ok.has(origin)) {
      const m = subRe?.exec(origin);
      if (!m || RESERVED_SUBDOMAIN_LABELS.has(m[1]!.toLowerCase())) {
        res.status(403).json({ error: 'origin_refused' });
        return;
      }
      try {
        const originHost = new URL(origin).hostname.toLowerCase();
        const reqHost = req.hostname?.toLowerCase();
        if (reqHost && reqHost !== originHost) {
          res.status(403).json({ error: 'origin_refused' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'origin_refused' });
        return;
      }
    }
    next();
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', res.getHeader('Cache-Control') ?? 'no-store');
  next();
}
