import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyInviteOption } from '../tree/FamilyInviteOption';

// D-291: the family link can be revoked after an explicit confirmation; the new link replaces it on screen.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const invite = (slug: string) => ({ slug, link: `https://qurba.test/f/${slug}`, text: `ندعوك https://qurba.test/f/${slug}`, preview: { title: 'عائلة الاصطناعي في قُربى', description: 'انضم إلى شجرة عائلتك ومجتمعها' } });
const settings = (canRevoke: boolean) => ({ suggestedSlug: 'Example', invite: invite('OldName'), canEdit: false, canRevoke, about: null, publishedAbout: false, aboutUpToDate: false });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('revoke the family link (D-291)', () => {
  it('asks first, then shows the new link and says the old one stopped', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/revoke') ? reply(invite('Example-a1b2c3')) : reply(settings(true)));
    vi.stubGlobal('fetch', fetch);
    render(<FamilyInviteOption autoOpen />);
    expect((await screen.findByText('عائلة الاصطناعي في قُربى'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أبطل الرابط الحالي وأنشئ غيره' }));
    const dialog = screen.getByRole('alertdialog', { name: 'إبطال رابط دعوة العائلة؟' });
    expect(dialog.textContent).toContain('أفراد العائلة المنضمون لا يتأثرون');
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/revoke'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'أبطل الرابط الحالي وأنشئ غيره' }));
    fireEvent.click(screen.getByRole('button', { name: 'أبطله وأنشئ رابطًا جديدًا' }));
    expect(await screen.findByText('رابط جديد. لم يعد الرابط السابق صالحًا.')).toBeTruthy();
    expect(fetch.mock.calls.find(c => String(c[0]).endsWith('/revoke'))![0]).toBe('/api/family/share/revoke');
    expect(screen.getByRole('link', { name: 'شارك دعوة العائلة عبر واتساب' }).getAttribute('href')).toContain(encodeURIComponent('https://qurba.test/f/Example-a1b2c3'));
  });

  it('is not offered to a relative who may not revoke', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(settings(false))));
    render(<FamilyInviteOption autoOpen />);
    await screen.findByText('عائلة الاصطناعي في قُربى');
    expect(screen.queryByRole('button', { name: 'أبطل الرابط الحالي وأنشئ غيره' })).toBeNull();
  });
});
