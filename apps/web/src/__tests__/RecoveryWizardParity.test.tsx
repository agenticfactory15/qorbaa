// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';

// Recovery #260 REC-06: the first-time wizard against the approved prototype (prototype/family-apps-r1/src/wizard.tsx at 2add22d):
// summary (name, address, theme), preview tabs and the «معاينة فقط» note, eight theme miniatures, the segmented logo choice with its
// hint, the address defaulting from the family name, and the two-step lock path with its warning. Written against the visual walk.
const GROUP = '11111111-1111-4111-8111-111111111111';
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/family-apps/${GROUP}/draft`)) return reply(null);
    if (url.endsWith('/draft') || url.endsWith('/publish')) return reply({ ok: true });
    if (url.endsWith(`/api/groups/${GROUP}`)) return reply({ id: GROUP, kind: 'family', name: 'الوادي' });
    if (url.endsWith(`/api/governance/families/${GROUP}`)) return reply({ family: GROUP, name: 'الوادي', rules: {}, templates: {} });
    return reply({ error: 'not_found' }, 404);
  }));
  render(<AppWizard groupId={GROUP} />);
  await screen.findByLabelText('اسم التطبيق');
}

describe('recovery #260 REC-06: wizard parity with the prototype', () => {
  it('summarises name, address and theme at the top', async () => {
    await open();
    const top = screen.getByRole('heading', { level: 1 }).closest('.card') as HTMLElement;
    // Lead, owner ruling 2026-12-15 (D-295): the app's default name is the family name alone (item 10).
    expect(top.textContent).toMatch(/الوادي/);
    expect(top.textContent).not.toMatch(/تطبيق الوادي/);
    expect(top.textContent).toMatch(/\.qorbaa\.com/);
    expect(top.textContent).toMatch(/السمة: الأخضر الأصيل/);
  });

  it('defaults the address from the family name, not one shared value', async () => {
    await open();
    const slug = (screen.getByLabelText(/عنوان التطبيق/) as HTMLInputElement).value;
    expect(slug).not.toBe('myfamily');
    expect(slug).toMatch(/^[a-z][a-z0-9-]+$/);
    expect(slug).toContain('wad');
  });

  it('shows the preview-only note, eight theme miniatures and the segmented logo choice', async () => {
    await open();
    // Lead, owner ruling 2026-12-14: the small previews and their «معاينة فقط» note are removed; «معاينة التطبيق» shows the app.
    expect(screen.getByRole('link', { name: /معاينة التطبيق/ })).toBeTruthy();
    expect(within(screen.getByRole('radiogroup', { name: 'السمات الجاهزة' })).getAllByRole('radio')).toHaveLength(8);
    expect(within(screen.getByRole('radiogroup', { name: 'نوع الشعار' })).getAllByRole('radio')).toHaveLength(3);
    expect(document.body.textContent).toMatch(/لا يلزم رمز/);
  });

  it('shows the address lock path with the unlocked step current, and the warning', async () => {
    await open();
    const steps = within(screen.getByRole('list', { name: 'متى يُقفل العنوان' })).getAllByRole('listitem');
    expect(steps.map(s => s.textContent?.trim())).toEqual(['🔓 قبل أول تثبيت: يمكن تغييره', '🔒 بعد أول تثبيت: ثابت نهائيًا']);
    expect(steps[0]!.className).toContain('on');
    expect(document.body.textContent).toMatch(/اختر عنوان تطبيق عائلتكم بعناية/);
  });

  it('after the first publication shows the celebration with the invite step first', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تأكيد النشر' })); });
    expect(await screen.findByRole('heading', { name: 'مبروك! أصبح لعائلتكم تطبيقها الخاص' })).toBeTruthy();
    const links = screen.getAllByRole('link').map(a => a.textContent);
    // Lead, owner ruling 2026-12-14: the tree comes first (import), then the invitation.
    expect(links.slice(0, 3)).toEqual(['التالي: أضف شجرة العائلة', 'ادعُ أفراد العائلة', 'ادخل إلى تطبيق عائلتكم']);
    expect(screen.getByRole('link', { name: 'التالي: أضف شجرة العائلة' }).getAttribute('href')).toBe('/import?intent=app');
    expect(screen.getByRole('status').textContent).toBe('نُشر التطبيق وحُفظت نسخته بنجاح.');
  });
});
