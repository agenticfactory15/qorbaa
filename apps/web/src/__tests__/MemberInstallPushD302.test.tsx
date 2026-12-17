// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ID, FAMILY_PATH, SLUG, boot, eligibleFor, heading, noHeading, tap, tearDown } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// Owner report 2026-12-17 (D-302), synthetic data only:
// (1) a family that asks for the app and its notifications always shows the install screen in the browser, also to a
//     member welcomed before (removing the app on Android keeps Chrome's memory of the welcome);
// (2) «فعّلتها، أعد المحاولة» asks the phone for the permission again every time;
// (3) on Android in the browser the help names Chrome's site settings, where a blocked address stays.
afterEach(tearDown);

describe('D-302 mandatory family: the link always shows the install screen in the browser', () => {
  for (const path of ['/', FAMILY_PATH]) {
    it(`a welcomed, verified member who removed the app sees the install screen at ${path}`, async () => {
      localStorage.setItem('qurba.member.welcomed', APP_ID);
      const w = boot({ mandatory: true, signedIn: true, inviteSlug: SLUG });
      eligibleFor(APP_ID)(w);
      w.render(path);
      await heading('عائلتك على جوالك');
    });
  }

  it('an optional family keeps sending a welcomed member in the browser to the home page as before', async () => {
    localStorage.setItem('qurba.member.welcomed', APP_ID);
    const w = boot({ mandatory: false, signedIn: true, inviteSlug: SLUG });
    eligibleFor(APP_ID)(w);
    w.render('/');
    await new Promise(r => setTimeout(r, 400));
    expect(noHeading('عائلتك على جوالك')).toBeNull();
  });
});

describe('D-302 push-denied: the retry asks again', () => {
  it('each «فعّلتها، أعد المحاولة» calls the permission request again, and goes on once it is allowed', async () => {
    const w = boot({ installed: true, mandatory: true, permissionAnswer: 'denied' });
    w.render(FAMILY_PATH);
    await heading('لا تفوّتك أخبار من تحب');
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    expect(w.push.requestPermission).toHaveBeenCalledTimes(1);
    await tap('فعّلتها، أعد المحاولة');
    await waitFor(() => expect(w.push.requestPermission).toHaveBeenCalledTimes(2));
    await heading('لم يتم تفعيل إشعارات العائلة');
    w.opts.permissionAnswer = 'granted';
    await tap('فعّلتها، أعد المحاولة');
    await waitFor(() => expect(w.push.requestPermission).toHaveBeenCalledTimes(3));
    await heading('لنتعرف عليك');
  });

  it('mandatory: «كيف أفعّلها؟» leads, and general Qorbaa is a quiet link', async () => {
    const w = boot({ installed: true, mandatory: true, permissionAnswer: 'denied' });
    w.render(FAMILY_PATH);
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    expect(screen.getByRole('button', { name: 'كيف أفعّلها؟' }).className).not.toMatch(/quiet/);
    expect(screen.getByRole('link', { name: 'تابع عبر قربى العام' }).className).toMatch(/quiet/);
  });

  it('installed on Android: the help also names Chrome\'s site settings', async () => {
    const w = boot({ installed: true, mandatory: true, permissionAnswer: 'denied' });
    w.render(FAMILY_PATH);
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    await tap('كيف أفعّلها؟');
    const help = await screen.findByRole('dialog');
    expect(within(help).getByText(/معلومات التطبيق/)).toBeTruthy();
    expect(within(help).getByText(/إعدادات المواقع/)).toBeTruthy();
  });

  it('in the Android browser: the help names only Chrome\'s site settings', async () => {
    const w = boot({ installed: false, mandatory: false, permissionAnswer: 'denied' });
    w.render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    await tap('أو تابع في المتصفح دون تثبيت');
    await heading('لا تفوّتك أخبار من تحب');
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    await tap('كيف أفعّلها؟');
    const help = await screen.findByRole('dialog');
    expect(within(help).getByText(/إعدادات المواقع/)).toBeTruthy();
    expect(within(help).queryByText(/معلومات التطبيق/)).toBeNull();
  });
});
