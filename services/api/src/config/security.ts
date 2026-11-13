import type { NextFunction, Request, Response } from 'express';

// Defence in depth around the SameSite=Lax session cookie: a state-changing request that carries an Origin header must
// come from the app's own origin. Requests without Origin (same-origin fetch in some browsers, server-to-server tests)
// are left to SameSite. Plus basic security headers on every API response.
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function originGuard(allowed: string[]) {
  const ok = new Set(allowed.filter(Boolean).map(o => o.replace(/\/+$/, '')));
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    if (!SAFE.has(req.method) && origin && !ok.has(origin)) { res.status(403).json({ error: 'origin_refused' }); return; }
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
