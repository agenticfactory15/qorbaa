import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Owner's request: «في قُربى اليوم N فردًا في أشجار العائلات» on the landing page, the family invitation and the
// personal invitation. Hidden silently when the call fails or N is below 100.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const LINE = /في قُربى اليوم ‎١٢٣٤‎ فردًا في أشجار العائلات/;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

const stats = (people: number) => (url: string) => url.endsWith('/api/public/stats') ? reply({ people }) : null;

describe('people count on the public pages', () => {
  it('the landing page shows the line in Arabic-Indic digits, with the counted noun «فردًا»', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => stats(1234)(url) ?? reply({ error: 'signed_out' }, 401)));
    render(<Root path="/" search="" />);
    expect(await screen.findByText(LINE)).toBeTruthy();
  });

  it('the family invitation page shows it', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => stats(1234)(url) ?? reply({ family: 'الاصطناعي', count: 7 })));
    render(<Root path="/f/ExampleFamily" search="" />);
    expect(await screen.findByText(LINE)).toBeTruthy();
  });

  it('the personal invitation page shows it', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => stats(1234)(url) ?? reply({ error: 'not_found' }, 404)));
    render(<Root path="/i/AAAAAAAAAAAAAAAAAAAAAA" search="" />);
    expect(await screen.findByText(LINE)).toBeTruthy();
  });

  it('is hidden below one hundred people', async () => {
    const fetch = vi.fn((url: string) => stats(99)(url) ?? reply({ error: 'signed_out' }, 401));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/" search="" />);
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/api/public/stats'))).toBe(true));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(/في قُربى اليوم/)).toBeNull();
  });

  it('is hidden silently when the call fails, and the page still works', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/public/stats') ? Promise.reject(new TypeError('offline')) : reply({ error: 'signed_out' }, 401)));
    render(<Root path="/" search="" />);
    expect(await screen.findByRole('heading', { name: 'قُربى' })).toBeTruthy();
    expect(screen.queryByText(/في قُربى اليوم/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
