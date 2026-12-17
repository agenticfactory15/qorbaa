import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignIn } from '../auth/AuthScreens';

// D-305 (owner report 2026-12-17): signing in opens the app's home, or the invitation it started from, never «حسابي»
// (the sign-in-methods page, whose email fields read as an «send an email» page after a Google sign-in).

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => json(String(url).includes('/methods') ? { google: true, password: true, mail: true } : { ok: true })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function signIn() {
  fireEvent.change(screen.getByLabelText('بريدك الإلكتروني'), { target: { value: 'member@example.test' } });
  fireEvent.change(screen.getByLabelText('كلمة المرور'), { target: { value: 'synthetic password' } });
  fireEvent.click(screen.getByRole('button', { name: 'ادخل' }));
}

describe('sign-in lands on the app, not on «حسابي» (D-305)', () => {
  it('email and password open the home screen', async () => {
    render(<SignIn />);
    await signIn();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
  });

  it('a sign-in that started from an invitation returns to it, by password and by Google', async () => {
    render(<SignIn search="?returnTo=%2Fi%2Fsynthetic" />);
    const google = await screen.findByRole('link', { name: /Google/ });
    expect(google.getAttribute('href')).toBe('/api/auth/google/start?mode=signin&returnTo=%2Fi%2Fsynthetic');
    await signIn();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/i/synthetic'));
  });
});
