import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstAndroidPushOffer } from '../notifications/PushPrompts';

const f = vi.hoisted(() => ({ isAndroid: false, state: vi.fn(), enable: vi.fn(), mark: vi.fn(), mayAsk: vi.fn(), signal: new AbortController() }));
vi.mock('../platform/androidPush', () => ({ hasAndroidPushBridge: () => f.isAndroid }));
vi.mock('../platform/androidPushSession', () => ({ androidPushSignal: () => f.signal.signal }));
vi.mock('../notifications/push', () => ({
  askPush: vi.fn(), enablePush: f.enable, isAndroid: () => f.isAndroid, isIos: () => false,
  markAsked: f.mark, mayAsk: f.mayAsk, pushState: f.state, takePending: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  f.isAndroid = true;
  f.state.mockResolvedValue('off');
  f.enable.mockResolvedValue('on');
  f.mayAsk.mockReturnValue(true);
  f.signal = new AbortController();
});

describe('first eligible Android opening', () => {
  it('does not offer on web', () => {
    f.isAndroid = false;
    const settled = vi.fn();
    render(<FirstAndroidPushOffer onPendingChange={settled} />);
    expect(settled).toHaveBeenCalledWith(false);
    expect(f.state).not.toHaveBeenCalled();
  });
  it.each(['native_unavailable', 'on', 'denied'])('does not consume the first offer when state is %s', async state => {
    f.state.mockResolvedValue(state);
    const settled = vi.fn();
    render(<FirstAndroidPushOffer onPendingChange={settled} />);
    await waitFor(() => expect(settled).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();
    expect(f.mark).not.toHaveBeenCalled();
    expect(f.enable).not.toHaveBeenCalled();
  });
  it('ignores an availability result arriving after sign-out', async () => {
    let answer!: (value: string) => void;
    f.state.mockImplementationOnce(() => new Promise<string>(resolve => { answer = resolve; }));
    const settled = vi.fn();
    render(<FirstAndroidPushOffer onPendingChange={settled} />);
    await act(async () => { f.signal.abort(); answer('off'); });
    expect(settled).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();
    expect(f.mark).not.toHaveBeenCalled();
  });
  it('offers before an action, calls enable only after the tap, and does not reopen the offer', async () => {
    const settled = vi.fn();
    const first = render(<FirstAndroidPushOffer onPendingChange={settled} />);
    const button = await screen.findByRole('button', { name: 'فعّل التنبيهات' });
    expect(f.enable).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(settled).toHaveBeenCalledWith(false));
    expect(f.enable).toHaveBeenCalledTimes(1);
    expect(f.mark).toHaveBeenCalledWith('on');
    first.unmount();
    render(<FirstAndroidPushOffer onPendingChange={settled} />);
    expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();
  });
});
