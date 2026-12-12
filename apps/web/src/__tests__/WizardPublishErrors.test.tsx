// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';

// Production report 2026-12-12: publishing showed only «تعذّر النشر الآن، لم يتغير شيء.» for every server refusal, so neither
// the moderator nor support could tell why. Each refusal now says what happened and what to do, and an unknown one shows its code.
const GROUP = '11111111-1111-4111-8111-111111111111';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function publishRefusedWith(status: number, error: string) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`)) return init?.method === 'PUT' ? reply({ error }, status) : reply(null);
    if (url.endsWith(`/api/groups/${GROUP}`)) return reply({ id: GROUP, kind: 'family', name: 'الوادي' });
    if (url.endsWith(`/api/governance/families/${GROUP}`)) return reply({ family: GROUP, name: 'الوادي', rules: {}, templates: {} });
    return reply({ error: 'not_found' }, 404);
  }));
  render(<AppWizard groupId={GROUP} />);
  await screen.findByLabelText('اسم التطبيق');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تأكيد النشر' })); });
  return document.body.textContent ?? '';
}

describe('publishing refusals say why', () => {
  it.each([
    [401, 'signed_out', /انتهت جلستك/],
    [403, 'not_moderator', /لمشرف هذه العائلة/],
    [409, 'app_unavailable', /موقوف أو انتهت فترته/],
    [404, 'group_not_found', /لم نعد نجد هذه العائلة/],
    [404, 'feature_disabled', /غير متاحة حاليًا/],
  ])('%i %s', async (status, code, text) => {
    const page = await publishRefusedWith(status, code);
    expect(page).toMatch(text);
    expect(page).not.toMatch(/تعذّر النشر الآن، لم يتغير شيء\.$/m);
  });

  it('an unknown refusal shows its code for support', async () => {
    const page = await publishRefusedWith(400, 'something_new');
    expect(page).toMatch(/تعذّر النشر الآن، لم يتغير شيء/);
    expect(page).toContain('something_new');
  });
});
