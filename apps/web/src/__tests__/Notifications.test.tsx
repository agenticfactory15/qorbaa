import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Notifications settings (FR-036, FR-100): honest about what push carries and when it is off.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const prefs = { joins: true, news: true, comments: true, corrections: true, aid: true };

describe('notifications page', () => {
  it('without a push provider it says so, and the category switches still save', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('push/config') ? reply({ enabled: false, publicKey: null }) : reply(init?.method === 'PUT' ? { ...prefs, comments: false } : prefs));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/notifications" search="" />);
    expect(await screen.findByText(/التنبيهات على الأجهزة غير مفعّلة في قُربى بعد/)).toBeTruthy();
    expect(screen.getByText(/دون أسماء أو تفاصيل/)).toBeTruthy();
    const sw = await screen.findByRole('switch', { name: 'التعليقات والتفاعل' });
    await act(async () => { fireEvent.click(sw); });
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'PUT')! as unknown[];
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ category: 'comments', push: false });
    expect((screen.getByRole('switch', { name: 'التعليقات والتفاعل' }) as HTMLInputElement).checked).toBe(false);
  });
});
