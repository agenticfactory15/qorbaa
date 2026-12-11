import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { GOOGLE_LABEL, GoogleButton } from '../auth/GoogleButton';
import { endLaunch, launchHold } from '../frame/launch';

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.documentElement.classList.remove('launching'); document.body.innerHTML = ''; });

describe('Google sign-in button (owner, 2026-11-24: as Google designs it)', () => {
  it('is a link with the full-colour «G» and an approved Arabic label containing «Google»', () => {
    render(<GoogleButton href="/api/auth/google/start?mode=signin" kind="signin" />);
    const a = screen.getByRole('link', { name: 'تسجيل الدخول باستخدام Google' });
    expect(a.getAttribute('href')).toBe('/api/auth/google/start?mode=signin');
    expect(a.className).toBe('gsi-btn');
    const svg = a.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect([...svg.querySelectorAll('path')].map(p => p.getAttribute('fill'))).toEqual(['#EA4335', '#4285F4', '#FBBC05', '#34A853']);
    for (const l of Object.values(GOOGLE_LABEL)) expect(l).toMatch(/باستخدام Google$/);
  });

  it('the sign-in page uses it, and only when Google sign-in works on this server', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ google: true, password: true, mail: true })));
    render(<Root path="/sign-in" search="" />);
    const g = await screen.findByRole('link', { name: 'تسجيل الدخول باستخدام Google' });
    expect(g.getAttribute('href')).toBe('/api/auth/google/start?mode=signin');
    expect(g.querySelectorAll('svg path')).toHaveLength(4);
    expect(screen.queryByRole('link', { name: 'المتابعة مع Google' })).toBeNull(); // the old plain button is gone
  });

  it('Google’s colours appear only in the button’s two files (a narrow exception to the token rule)', () => {
    const src = join(__dirname, '..');
    const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === '__tests__' ? [] : walk(p)) : [p]; });
    const google = /#(EA4335|4285F4|FBBC05|34A853|747775|131314|8E918F|E3E3E3|1F1F1F)\b/i;
    const hits = walk(src).filter(f => /\.(tsx?|css)$/.test(f) && google.test(readFileSync(f, 'utf8'))).map(f => f.slice(src.length + 1).replace(/\\/g, '/'));
    expect(hits.sort()).toEqual(['auth/GoogleButton.tsx', 'auth/google-button.css']);
  });
});

describe('launch screen', () => {
  const setup = () => {
    document.body.innerHTML = '<div id="launch" aria-hidden="true"></div>';
    document.documentElement.classList.add('launching');
  };
  it('stays until the logo settles, fades, then is removed', () => {
    setup();
    const timers: [() => void, number][] = [];
    endLaunch(document, () => 200, (f, ms) => timers.push([f, ms]));
    expect(timers[0]![1]).toBe(launchHold(false) - 200);
    act(() => timers[0]![0]());
    expect(document.getElementById('launch')!.classList.contains('out')).toBe(true);
    act(() => timers[1]![0]());
    expect(document.getElementById('launch')).toBeNull();
    expect(document.documentElement.classList.contains('launching')).toBe(false);
  });
  it('does not wait when the page took longer than the hold, and does nothing on later pages', () => {
    setup();
    const waits: number[] = [];
    endLaunch(document, () => 5000, (f, ms) => { waits.push(ms); f(); });
    expect(waits[0]).toBe(0);
    document.body.innerHTML = '<div id="launch"></div>'; // not launching: removed at once, no timers
    const later = vi.fn();
    endLaunch(document, () => 0, later);
    expect(later).not.toHaveBeenCalled();
    expect(document.getElementById('launch')).toBeNull();
  });
  it('holds nothing when the phone asks for reduced motion', () => {
    expect(launchHold(true)).toBe(0);
  });
});
