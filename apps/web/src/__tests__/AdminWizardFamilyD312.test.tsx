// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';

// D-312 (owner report 2026-12-18): the platform admin pressed «أنشئ تطبيق العائلة» in «العائلات» and the wizard said «العائلة»,
// not the family he chose. He is not a member, so the member family page refuses him; the name comes from the app route.
const GROUP = '22222222-2222-4222-8222-222222222222';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('D-312: the wizard names the family the admin chose', () => {
  it('shows the family and starts the app name and address from it when the member page refuses', async () => {
    const saved: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/family-apps/${GROUP}/draft`) && (init?.method ?? 'GET') === 'GET') return reply(null);
      if (url.endsWith(`/api/family-apps/${GROUP}/draft`)) { saved.push(url); return reply({ ok: true }); }
      if (url.endsWith(`/api/groups/${GROUP}`)) return reply({ error: 'forbidden' }, 403);
      if (url.endsWith(`/api/family-apps/${GROUP}/family`)) return reply({ id: GROUP, name: 'الوادي' });
      return reply({ error: 'not_found' }, 404);
    }));
    render(<AppWizard groupId={GROUP} />);
    const name = await screen.findByLabelText('اسم التطبيق') as HTMLInputElement;
    expect((await screen.findByTestId('fa-family')).textContent).toBe('العائلة: الوادي');
    expect(name.value).toBe('الوادي');
    expect((screen.getByLabelText(/عنوان التطبيق/) as HTMLInputElement).value).toContain('wad');
  });
});
