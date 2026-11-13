import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { checkEnv, trustProxy } from '../src/config/env';
import { originGuard, securityHeaders } from '../src/config/security';

// Runtime settings and request guards (docs/operations/DEPLOYMENT-REQUIREMENTS.md).
describe('settings check', () => {
  const good = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x', APP_ORIGIN: 'https://qurba.example', NOTES_KEY: Buffer.alloc(32, 1).toString('base64') };
  it('production needs DATABASE_URL, an https APP_ORIGIN and a 32-byte NOTES_KEY', () => {
    expect(checkEnv(good).errors).toEqual([]);
    expect(checkEnv({ ...good, APP_ORIGIN: 'http://qurba.example' }).errors).toHaveLength(1);
    expect(checkEnv({ ...good, APP_ORIGIN: 'https://qurba.example/' }).errors).toHaveLength(1);
    expect(checkEnv({ ...good, NOTES_KEY: 'short' }).errors).toHaveLength(1);
    expect(checkEnv({ ...good, MAIL_TRANSPORT: 'dev-console' }).errors).toHaveLength(1);
    expect(checkEnv({ NODE_ENV: 'production' }).errors.length).toBe(3);
  });
  it('optional integrations only warn', () => {
    expect(checkEnv(good).warnings.join(' ')).toMatch(/Google sign-in is off.*Web Push is off.*No mail provider/);
    expect(checkEnv({ DATABASE_URL: 'x' })).toEqual({ errors: [], warnings: [] }); // development
  });
  it('trust proxy', () => {
    expect(trustProxy({})).toBe('loopback');
    expect(trustProxy({ TRUST_PROXY: '1' })).toBe(1);
    expect(trustProxy({ TRUST_PROXY: 'false' })).toBe(false);
    expect(trustProxy({ TRUST_PROXY: '10.0.0.0/8' })).toBe('10.0.0.0/8');
  });
});

describe('request guards', () => {
  const app = express();
  app.use(securityHeaders);
  app.use(originGuard(['https://qurba.example']));
  app.all('/x', (_req, res) => { res.json({ ok: true }); });
  it('refuses state-changing requests from another origin; allows same origin, no origin, and reads', async () => {
    expect((await request(app).post('/x').set('origin', 'https://evil.example')).status).toBe(403);
    expect((await request(app).delete('/x').set('origin', 'https://evil.example')).body).toEqual({ error: 'origin_refused' });
    expect((await request(app).post('/x').set('origin', 'https://qurba.example')).status).toBe(200);
    expect((await request(app).post('/x')).status).toBe(200);
    expect((await request(app).get('/x').set('origin', 'https://evil.example')).status).toBe(200);
  });
  it('sets security headers', async () => {
    const r = await request(app).get('/x');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['cache-control']).toBe('no-store');
  });
});
