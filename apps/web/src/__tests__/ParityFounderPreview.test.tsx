// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppWizard } from '../family-apps/AppWizard';
import { AppFrame } from '../frame/AppFrame';
import { GROUP, stubServer } from './parityFounderMock';

// P2 defect 1 (owner): «معاينة التطبيق» then «رجوع إلى التخصيص» lost every unpublished setting. Returning must restore exactly what
// was being edited: name, short name, theme, logo mode and symbol, address, push policy and hidden modules.
beforeEach(() => { sessionStorage.clear(); localStorage.setItem('qurba.signed', '1'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); });

const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('P2: preview round trip keeps the unpublished wizard settings', () => {
  it('restores name, theme, logo, address, push policy and hidden modules after «رجوع إلى التخصيص»', async () => {
    stubServer();
    const first = render(<AppWizard groupId={GROUP} />);
    await screen.findByLabelText('اسم التطبيق');

    change(screen.getByLabelText('اسم التطبيق'), 'تطبيق وادي الخير');
    change(screen.getByLabelText(/الاسم المختصر/), 'وادي الخير');
    change(screen.getByLabelText(/عنوان التطبيق/), 'wadi-khair');
    const themes = screen.getAllByRole('radio').filter(r => r.closest('[aria-label="السمات الجاهزة"]'));
    fireEvent.click(themes[2]!);
    fireEvent.click(screen.getByRole('radio', { name: 'الاسم مع رمز' }));
    fireEvent.click(screen.getByRole('button', { name: 'نخلة' }));
    fireEvent.click(screen.getByLabelText('اختيارية'));
    fireEvent.click(screen.getByLabelText(/الألعاب والتحديات/));

    // The preview link opens the real screens; stop jsdom from trying to navigate.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('click', stop);
    fireEvent.click(screen.getByRole('link', { name: 'معاينة التطبيق' }));
    first.unmount();

    // On the real screen the bar offers the way back.
    render(<AppFrame current="home"><p>الرئيسية</p></AppFrame>);
    fireEvent.click(await screen.findByRole('link', { name: 'رجوع إلى التخصيص' }));
    cleanup();
    document.removeEventListener('click', stop);

    // Back in the wizard: the server still holds no draft, so the values can only come from the preview round trip.
    render(<AppWizard groupId={GROUP} />);
    await screen.findByLabelText('اسم التطبيق');
    expect((screen.getByLabelText('اسم التطبيق') as HTMLInputElement).value).toBe('تطبيق وادي الخير');
    expect((screen.getByLabelText(/الاسم المختصر/) as HTMLInputElement).value).toBe('وادي الخير');
    expect((screen.getByLabelText(/عنوان التطبيق/) as HTMLInputElement).value).toBe('wadi-khair');
    const themesBack = screen.getAllByRole('radio').filter(r => r.closest('[aria-label="السمات الجاهزة"]'));
    expect(themesBack.map(r => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false', 'false', 'false', 'false', 'false']);
    expect(screen.getByRole('radio', { name: 'الاسم مع رمز' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'نخلة' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByLabelText('اختيارية') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/الألعاب والتحديات/) as HTMLInputElement).checked).toBe(false);
  });

  it('a fresh visit to the wizard (no preview) still starts from the defaults', async () => {
    stubServer();
    render(<AppWizard groupId={GROUP} />);
    await screen.findByLabelText('اسم التطبيق');
    // Lead, owner ruling 2026-12-15 (D-295): the app's default name is the family name alone (item 10).
    expect((screen.getByLabelText('اسم التطبيق') as HTMLInputElement).value).toBe('الوادي');
    expect((screen.getByLabelText('اختيارية') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText(/الألعاب والتحديات/) as HTMLInputElement).checked).toBe(true);
    await act(async () => undefined);
  });
});
