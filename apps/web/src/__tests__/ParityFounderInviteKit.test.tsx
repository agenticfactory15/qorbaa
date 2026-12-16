// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';
import { GROUP, stubServer } from './parityFounderMock';

// P2 defect 3: after the first publish the next step is the APP invite kit (prototype founder.tsx InviteKit, published app),
// not the generic family setup. The celebration's «التالي: ادعُ أفراد العائلة» opens it (in the same flow, no /family-setup).
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function publishAndOpenKit(writeText = vi.fn(async () => undefined)) {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  stubServer();
  render(<AppWizard groupId={GROUP} />);
  await screen.findByLabelText('اسم التطبيق');
  const slug = (screen.getByLabelText(/عنوان التطبيق/) as HTMLInputElement).value;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر التطبيق' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تأكيد النشر' })); });
  await screen.findByRole('heading', { name: 'مبروك! أصبح لعائلتكم تطبيقها الخاص' });
  // Lead, owner ruling 2026-12-14: the invitation follows «التالي: أضف شجرة العائلة» as its own action.
  const next = screen.getByText('ادعُ أفراد العائلة');
  expect(next.closest('a')?.getAttribute('href') ?? '').not.toBe('/family-setup');
  await act(async () => { fireEvent.click(next); });
  await screen.findByRole('heading', { name: 'ادعُ أفراد العائلة' });
  return { slug, writeText };
}

describe('P2: app invite kit after the first publish', () => {
  it('opens from the celebration with the editable invite text and the app link', async () => {
    const { slug } = await publishAndOpenKit();
    const text = screen.getByLabelText(/نص الدعوة/) as HTMLTextAreaElement;
    expect(text.value).toContain('أصبح لعائلتنا تطبيق خاص باسمها');
    expect(document.body.textContent).toContain(`https://${slug}.qorbaa.com/`);
    expect(document.body.textContent).not.toMatch(/qorbaa\.com\/j\//);
  });

  it('previews the link in WhatsApp with the app name and logo, and only that', async () => {
    const { slug } = await publishAndOpenKit();
    const card = screen.getByText('كيف يظهر الرابط في واتساب').nextElementSibling as HTMLElement;
    // Lead, owner ruling 2026-12-15 (D-295): the app's default name is the family name alone (item 10).
    expect(card.textContent).toContain('الوادي');
    expect(card.textContent).not.toContain('تطبيق الوادي');
    expect(card.textContent).toContain(`${slug}.qorbaa.com`);
    expect(card.querySelector('svg[role="img"], img')).toBeTruthy();
    expect(document.body.textContent).toMatch(/اسم التطبيق وشعاره فقط، دون أي اسم أو بيانات شخصية/);
  });

  it('shares via a wa.me link carrying the edited text, and copies text with link', async () => {
    const { slug, writeText } = await publishAndOpenKit();
    fireEvent.change(screen.getByLabelText(/نص الدعوة/), { target: { value: 'حياكم الله، هذا تطبيقنا' } });
    const share = screen.getByRole('link', { name: 'شارك عبر واتساب' }) as HTMLAnchorElement;
    expect(share.href.startsWith('https://wa.me/')).toBe(true);
    const sent = decodeURIComponent(new URL(share.href).searchParams.get('text') ?? '');
    expect(sent).toContain('حياكم الله، هذا تطبيقنا');
    expect(sent).toContain(`https://${slug}.qorbaa.com/`);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انسخ النص والرابط' })); });
    const copied = String((writeText.mock.calls as unknown[][])[0]?.[0] ?? '');
    expect(copied).toContain('حياكم الله، هذا تطبيقنا');
    expect(copied).toContain(`https://${slug}.qorbaa.com/`);
  });

  it('offers the QR download, the relative view and personal invitations', async () => {
    await publishAndOpenKit();
    expect(screen.getByRole('img', { name: /رمز QR/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'نزّل رمز QR للطباعة' })).toBeTruthy();
    expect(screen.getByText('افتح الرابط كما يراه القريب')).toBeTruthy();
    expect(screen.getByText('دعوات شخصية لأقارب محددين')).toBeTruthy();
  });

  it('D-295 item 27: personal invitations are a secondary button, right after the WhatsApp one', async () => {
    await publishAndOpenKit();
    const personal = screen.getByRole('link', { name: 'دعوات شخصية لأقارب محددين' });
    expect(personal.className).toMatch(/\bbtn\b/);
    expect(personal.className).not.toMatch(/primary/);
    const wa = [...screen.getAllByRole('link'), ...screen.getAllByRole('button')].find(e => /واتساب/.test(e.textContent ?? ''))!;
    expect(wa.compareDocumentPosition(personal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
