// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FAMILY_PATH, boot, heading, installPromptEvent, noHeading, tap, tearDown } from './parityMemberHarness';

// Owner report 2026-12-13: after installing, the screen must change and say clearly: installed, open the app to finish joining.
afterEach(tearDown);

describe('after the app is installed', () => {
  it('an accepted install prompt replaces the invite with «تم تثبيت التطبيق» and what to do next', async () => {
    boot({ device: 'android' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    const { event } = installPromptEvent('accepted');
    await act(async () => { window.dispatchEvent(event); });
    await tap('ثبّت تطبيق عائلتك وانضم إليهم');
    await heading('تم تثبيت التطبيق');
    expect(screen.getByRole('status').textContent).toMatch(/من شاشتك الرئيسية لتكمل انضمامك لعائلتك/);
    expect(screen.queryByRole('button', { name: 'ثبّت تطبيق عائلتك وانضم إليهم' })).toBeNull();
  });
  it('installing from the browser menu (appinstalled) shows the same screen', async () => {
    boot({ device: 'android' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    await act(async () => { window.dispatchEvent(new Event('appinstalled')); });
    await heading('تم تثبيت التطبيق');
    await noHeading('عائلتك على جوالك');
  });
});
