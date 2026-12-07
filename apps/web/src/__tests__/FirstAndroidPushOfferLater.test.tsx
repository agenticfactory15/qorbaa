import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FirstAndroidPushOffer } from '../notifications/PushPrompts';

const f = vi.hoisted(() => ({
  enable: vi.fn(), mark: vi.fn(), state: vi.fn(async () => 'off'),
  signal: new AbortController().signal,
}));
vi.mock('../platform/androidPush', () => ({ hasAndroidPushBridge: () => true }));
vi.mock('../platform/androidPushSession', () => ({ androidPushSignal: () => f.signal }));
vi.mock('../notifications/push', () => ({
  askPush: vi.fn(), enablePush: f.enable, isAndroid: () => true, isIos: () => false,
  markAsked: f.mark, mayAsk: () => true, pushState: f.state, takePending: () => null,
}));

it('lets the member postpone permission without native enable or a repeat first-open prompt', async () => {
  localStorage.clear();
  const settled = vi.fn();
  const first = render(<FirstAndroidPushOffer onPendingChange={settled} />);
  fireEvent.click(await screen.findByRole('button', { name: 'لاحقًا' }));
  expect(f.enable).not.toHaveBeenCalled();
  expect(f.mark).toHaveBeenLastCalledWith('later');
  expect(settled).toHaveBeenCalledWith(false);
  expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();

  first.unmount();
  settled.mockClear();
  render(<FirstAndroidPushOffer onPendingChange={settled} />);
  await waitFor(() => expect(settled).toHaveBeenCalledWith(false));
  expect(screen.queryByRole('button', { name: 'لاحقًا' })).toBeNull();
  expect(f.state).toHaveBeenCalledTimes(1);
  expect(f.enable).not.toHaveBeenCalled();
});
