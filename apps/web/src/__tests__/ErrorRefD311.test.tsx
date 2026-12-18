import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorRefBar } from '../frame/ErrorRefBar';
import { ERROR_REF_PATTERN, currentErrorRef, dismissErrorRef, newErrorRef, showErrorRef } from '../frame/error-ref';
import { exceptionProps, isOwnError, recentFailedErrorRef, redactException, resetErrorCaptureForTests, watchApiFailures } from '../frame/error-capture';
import { PushHealth, testPathText } from '../moderation/PushHealth';

// D-311: the error number a member can give whoever helps, and the admin's push health. Synthetic data only (D-057).

afterEach(() => { cleanup(); dismissErrorRef(); resetErrorCaptureForTests(); vi.unstubAllGlobals(); });

describe('error number (D-311)', () => {
  it('a new number is «Q-» and six letters and digits easy to read', () => {
    for (let i = 0; i < 50; i++) expect(newErrorRef()).toMatch(ERROR_REF_PATTERN);
    expect(newErrorRef(() => 0)).toBe('Q-222222');
  });

  it('the bar shows the number with a copy button and closes', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ErrorRefBar />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => showErrorRef('Q-7K3M9P'));
    expect(screen.getByRole('status').textContent).toContain('Q-7K3M9P');
    fireEvent.click(screen.getByRole('button', { name: 'انسخ الرقم' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'نُسخ الرقم' })).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith('Q-7K3M9P');
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('anything that is not a number of ours is never shown', () => {
    showErrorRef('فهد 0501234567');
    expect(currentErrorRef()).toBeNull();
  });

  it('a server error shows the number the server sent, and an app error it causes carries the same number', async () => {
    const w = { fetch: (async () => new Response('{}', { status: 503, headers: { 'x-request-id': 'req_synthetic_0003', 'x-error-ref': 'Q-ABC234' } })) as typeof fetch };
    watchApiFailures(w);
    await w.fetch('/api/tree/1');
    expect(currentErrorRef()).toBe('Q-ABC234');
    expect(recentFailedErrorRef()).toBe('Q-ABC234');
    const props = exceptionProps(new Error('boom'), '/tree/:id', 'req_synthetic_0003', false, 'Q-ABC234');
    expect(props.error_ref).toBe('Q-ABC234');
    expect(redactException(props).error_ref).toBe('Q-ABC234');
  });

  it('a refused request (4xx) shows no number', async () => {
    const w = { fetch: (async () => new Response('{}', { status: 409, headers: { 'x-request-id': 'req_synthetic_0004', 'x-error-ref': 'Q-ABC235' } })) as typeof fetch };
    watchApiFailures(w);
    await w.fetch('/api/join/start');
    expect(currentErrorRef()).toBeNull();
  });

  it('only an error from our own files counts as ours', () => {
    const own = new Error('x'); own.stack = 'Error: x\n    at f (https://qorbaa.com/assets/index-Ab12.js:1:2)';
    const ext = new Error('y'); ext.stack = 'Error: y\n    at chrome-extension://abc/content.js:1:1';
    expect(isOwnError(own)).toBe(true);
    expect(isOwnError(ext)).toBe(false);
    expect(isOwnError('ResizeObserver loop limit exceeded')).toBe(false);
  });
});

describe('admin push health (D-311)', () => {
  it('says plainly what the real-path test found', () => {
    expect(testPathText({ state: 'sent', reason: 'ok', waitedS: 7, messagesOn: true }, false)).toContain('وصل التنبيه إلى جهازك');
    expect(testPathText({ state: 'queued', reason: null, waitedS: 60, messagesOn: true }, true)).toContain('مهمة الإرسال لا تعمل');
    expect(testPathText({ state: 'skipped', reason: 'no_device', waitedS: 3, messagesOn: false }, false))
      .toBe('لم يُرسل التنبيه: لا يوجد جهاز مفعّل. تنبيه الرسائل موقوف في «التنبيهات» لحسابك.');
  });

  it('shows messages by reason, the queue and a stopped worker', async () => {
    const body = { outcomes7: [{ state: 'sent', reason: 'ok', n: 12 }], messages7: [{ state: 'skipped', reason: 'pref_off', n: 3 }], queued: 4, oldestQueuedS: 900, worker: { on: false, lastRun: null, provider: true } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })));
    render(<PushHealth />);
    expect(await screen.findByText(/مهمة الإرسال متوقفة/)).toBeTruthy();
    expect(screen.getByText(/أوقفها صاحبها لهذا النوع/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'جرّب مسار الرسائل على جهازي' })).toBeTruthy();
  });
});
