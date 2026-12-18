import { afterEach, describe, expect, it } from 'vitest';
import { redactCapture } from '../frame/analytics';
import { exceptionProps, recentFailedRequestId, resetErrorCaptureForTests, scrubStack, scrubText, watchApiFailures } from '../frame/error-capture';

// D-300: web errors reach PostHog with what is needed to troubleshoot and nothing personal. Synthetic data only (D-057).

const SECRETS = ['فهد', 'عبدالله', 'كريمة', '+966 50 123 4567', '0501234567', 'fahd.test@example.com', '482913', '192.0.2.44',
  '0f8fad5b-d9cb-469f-a165-70867728950e', 'alkhald5555', 'Zm9vYmFyYmF6cXV1eA', 'token=abc123'];
const dirty = 'Cannot add فهد بن عبدالله (كريمة) +966 50 123 4567 / 0501234567 fahd.test@example.com code 482913 from 192.0.2.44 ' +
  'for 0f8fad5b-d9cb-469f-a165-70867728950e at https://alkhald5555.qorbaa.com/i/Zm9vYmFyYmF6cXV1eA?token=abc123';
const leaks = (t: string) => SECRETS.filter(s => t.includes(s));

describe('web error capture (D-300)', () => {
  afterEach(() => resetErrorCaptureForTests());

  it('the message keeps its shape and loses every piece of personal data', () => {
    const out = scrubText(dirty, 2000);
    expect(leaks(out)).toEqual([]);
    expect(scrubText("Cannot read properties of undefined (reading 'kinGroupId')")).toBe("Cannot read properties of undefined (reading 'kinGroupId')");
  });

  it('only frames in the app bundle are kept, by path, without the family app host', () => {
    const stack = 'TypeError: x\n    at addRelative (https://alkhald5555.qorbaa.com/assets/index-Ab12Cd.js:1:2345)\n' +
      'render@https://qorbaa.com/assets/Tree-9f8e.js:3:44\n    at chrome-extension://abcdef/content.js:1:1\n    at https://qorbaa.com/i/Zm9vYmFyYmF6cXV1eA:1:1';
    expect(scrubStack(stack)).toEqual([
      { platform: 'web:javascript', function: 'addRelative', filename: '/assets/index-Ab12Cd.js', lineno: 1, colno: 2345, in_app: true },
      { platform: 'web:javascript', function: 'render', filename: '/assets/Tree-9f8e.js', lineno: 3, colno: 44, in_app: true },
    ]);
  });

  it('an $exception carries type, message, stack, route, release, environment and the failed request id, and passes the SDK hook clean', () => {
    const err = new TypeError(dirty);
    err.stack = `TypeError: ${dirty}\n    at addRelative (https://alkhald5555.qorbaa.com/assets/index-Ab12Cd.js:1:2345)`;
    const props = exceptionProps(err, '/tree/:id', 'req_synthetic_0001');
    const out = redactCapture({ event: '$exception', properties: { ...props, $current_url: 'https://alkhald5555.qorbaa.com/tree/0f8fad5b-d9cb-469f-a165-70867728950e', $host: 'alkhald5555.qorbaa.com', $browser: 'Mobile Safari', note: dirty } as Record<string, unknown> })!;
    const text = JSON.stringify(out);
    expect(leaks(text)).toEqual([]);
    expect(out.properties).toMatchObject({ route: '/tree/:id', request_id: 'req_synthetic_0001', service: 'qorbaa-web', $current_url: '/tree/:id', $browser: 'Mobile Safari' });
    expect(out.properties.release).toBeTruthy();
    expect(out.properties.environment).toBeTruthy();
    const ex = (out.properties.$exception_list as Array<{ type: string; stacktrace: { frames: unknown[] } }>)[0]!;
    expect(ex.type).toBe('TypeError');
    expect(ex.stacktrace.frames).toHaveLength(1);
    expect(out.properties.note).toBeUndefined();
  });

  it('remembers the request id of the last failed API call for one minute', async () => {
    const w = { fetch: (async () => new Response('{}', { status: 502, headers: { 'x-request-id': 'req_synthetic_0002' } })) as typeof fetch };
    watchApiFailures(w);
    await w.fetch('/api/tree');
    expect(recentFailedRequestId()).toBe('req_synthetic_0002');
    expect(recentFailedRequestId(Date.now() + 61_000)).toBeNull();
  });
});
