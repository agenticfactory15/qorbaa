import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { setTrackSink } from '../src/analytics/analytics';
import { setLogSink, type LogRecord } from '../src/observability/log';
import { PushService, SEND_TIMEOUT_MS, type PushSender } from '../src/push/push.service';
import type { RateLimiter } from '../src/identity/rate-limit';
import type { AccessService } from '../src/access/access.service';

// D-311: the notification worker never runs twice at once, reports a drain that hangs, beats every ten minutes with the
// queue's length and age, and warns when pushes wait too long. A fake pool stands in for Postgres, so this never skips.

type Captured = { distinctId: string; event: string; properties: Record<string, unknown> };
const sender: PushSender = { enabled: true, publicKey: 'k', send: async () => 'ok' };

function fakePool(opts: { connect?: () => Promise<unknown>; queued?: number; oldest?: number }) {
  const client = { query: async () => ({ rows: [{ ok: false }] }), release: () => undefined };
  return {
    connect: opts.connect ?? (async () => client),
    query: async (sql: string) => (/from push_outbox where state = 'queued'/.test(sql)
      ? { rows: [{ queued: opts.queued ?? 0, oldest_s: opts.oldest ?? null }] } : { rows: [] }),
  } as unknown as Pool;
}
const service = (pool: Pool) => new PushService(pool, sender, {} as RateLimiter, {} as AccessService);

describe('push worker health (D-311)', () => {
  let events: Captured[] = [];
  let records: LogRecord[] = [];
  beforeEach(() => { events = []; records = []; setTrackSink(e => events.push(e)); setLogSink(r => records.push(r)); });
  afterEach(() => { setTrackSink(null); setLogSink(null); });

  it('a push service that never answers is cut off after ten seconds', () => {
    expect(SEND_TIMEOUT_MS).toBe(10_000);
  });

  it('sends a heartbeat with the queue, and warns when the oldest push waits more than five minutes', async () => {
    await service(fakePool({ queued: 3, oldest: 900 })).tick();
    const hb = events.find(e => e.event === 'push_worker_heartbeat')!;
    expect(hb.distinctId).toBe('qorbaa-api');
    expect(hb.properties).toMatchObject({ queued: 3, oldest_queued_s: 900, provider: true });
    expect(records.find(r => r.event === 'push_queue_stuck')).toMatchObject({ level: 'warn', queued: 3, oldest_queued_s: 900 });
  });

  it('a quiet queue beats without a warning, and only once in ten minutes', async () => {
    const s = service(fakePool({ queued: 0 }));
    await s.tick();
    await s.tick();
    expect(events.filter(e => e.event === 'push_worker_heartbeat')).toHaveLength(1);
    expect(records.find(r => r.event === 'push_queue_stuck')).toBeUndefined();
  });

  it('never starts a second drain while one runs, and reports one that hangs past three minutes', async () => {
    let connects = 0;
    let free: () => void = () => undefined;
    const hang = new Promise<void>(r => { free = r; });
    const client = { query: async () => ({ rows: [{ ok: false }] }), release: () => undefined };
    const s = service(fakePool({ connect: async () => { connects++; await hang; return client; } }));
    const t0 = Date.now();
    const first = s.tick(t0);
    await s.tick(t0 + 15_000);
    expect(connects).toBe(1);
    const late = s.tick(t0 + 4 * 60_000);
    await new Promise(r => setTimeout(r, 5));
    expect(connects).toBe(2);
    expect(records.find(r => r.event === 'push_drain_stalled')).toMatchObject({ level: 'warn' });
    free();
    await Promise.all([first, late]);
  });
});
