// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';
import { GROUP, stubServer } from './parityFounderMock';

// P2 defect 2: the logo section against the prototype (wizard.tsx «الشعار»): icon preview at 72px beside a phone home-screen
// mini preview (icon with the short name under it), three modes, symbol chips, upload hint, and the ready logo prompt.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open() {
  stubServer();
  render(<AppWizard groupId={GROUP} />);
  await screen.findByLabelText('اسم التطبيق');
  return screen.getByRole('heading', { name: /^الشعار/ }).closest('section') as HTMLElement;
}

describe('P2: logo section parity', () => {
  it('shows the icon at 72px next to a phone home-screen mini preview with the short name under the icon', async () => {
    const sec = await open();
    const icons = Array.from(sec.querySelectorAll('svg[role="img"], img'));
    expect(icons.some(i => i.getAttribute('width') === '72')).toBe(true);
    const mini = icons.filter(i => i.getAttribute('width') !== '72');
    expect(mini.length).toBeGreaterThan(0);
    // the mini preview: a small icon whose own container holds exactly the short name beneath it
    const cell = mini.map(i => i.parentElement!).find(p => p.textContent?.trim() === 'الوادي');
    expect(cell).toBeTruthy();
    expect(Number(mini[0]!.getAttribute('width'))).toBeLessThanOrEqual(52);
  });

  it('has the three modes, symbol chips under «الاسم مع رمز», and the upload hint', async () => {
    const sec = await open();
    const modes = within(within(sec).getByRole('radiogroup', { name: 'نوع الشعار' })).getAllByRole('radio').map(r => r.textContent);
    expect(modes).toEqual(['اسم العائلة فقط', 'الاسم مع رمز', 'شعار العائلة الخاص']);
    expect(sec.textContent).toMatch(/لا يلزم رمز/);
    fireEvent.click(within(sec).getByRole('radio', { name: 'الاسم مع رمز' }));
    for (const s of ['دوائر', 'نخلة', 'نجمة', 'بيت', 'هلال', 'الحرف الأول']) expect(within(sec).getByRole('button', { name: s })).toBeTruthy();
    fireEvent.click(within(sec).getByRole('radio', { name: 'شعار العائلة الخاص' }));
    expect(sec.textContent).toMatch(/يُفضّل مربعًا بمقاس ١٠٢٤×١٠٢٤ بخلفية غير شفافة/);
  });

  it('«ساعدني في تصميم شعار» reveals the ready prompt and «انسخ الوصف» copies it', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const sec = await open();
    expect(sec.querySelector('pre')).toBeNull();
    fireEvent.click(within(sec).getByRole('button', { name: 'ساعدني في تصميم شعار' }));
    expect(sec.textContent).toMatch(/لا نرسل شيئًا إلى أي أداة/);
    const prompt = sec.querySelector('pre')!.textContent!;
    expect(prompt).toContain('صمّم شعارًا لتطبيق عائلة سعودية اسمه «الوادي»');
    expect(prompt).toContain('1024×1024');
    expect(prompt).toMatch(/#[0-9A-Fa-f]{6}/);
    expect(prompt).toContain('48 بكسل');
    expect(prompt).toContain('دون صور أشخاص أو وجوه');
    await act(async () => { fireEvent.click(within(sec).getByRole('button', { name: 'انسخ الوصف' })); });
    expect(writeText).toHaveBeenCalledWith(prompt);
  });
});
