// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ID, FAMILY_PATH, NOTIF_NAME, boot, hasTappable, heading, noHeading, tap, tappable, tearDown, type Opts } from './parityMemberHarness';

vi.setConfig({ testTimeout: 40000 });

// P1 acceptance tests (D-273), prototype screens `push`, `push-denied`, `push-fail`, `push-revoked`, written BEFORE the
// implementation. The implementer must not edit them.
// Rules under test (SA1, SA8, D-262): permission is asked only from the member's tap; the local subscription created before
// verification is never sent to the server (no POST /api/push/subscribe) until the member is verified and eligible; a denied
// permission under a mandatory policy blocks the family app path (general Qorbaa only) while optional continues; a provider
// failure gets two bounded retries, then a documented exception POST /api/push/onboarding-exception {appId, reason}.
afterEach(tearDown);

async function atPush(o: Opts = {}) {
  const w = boot({ installed: true, ...o });
  w.render(FAMILY_PATH);
  await heading('لا تفوّتك أخبار من تحب');
  return w;
}

describe('push: «لا تفوّتك أخبار من تحب»', () => {
  it('explains the benefit and previews the lock-screen notification (no names, no details)', async () => {
    await atPush();
    expect(screen.getByText('كن قريبًا من أهلك، وشاركهم أفراحهم ومناسباتهم، واطمئن عليهم.')).toBeTruthy();
    const lock = screen.getByLabelText('مثال لإشعار على شاشة القفل');
    expect(within(lock).getByText(NOTIF_NAME)).toBeTruthy();
    expect(within(lock).getByText('لديك إشعار جديد')).toBeTruthy();
    expect(within(lock).getByText('هكذا يظهر على شاشة القفل: لا اسم ولا تفاصيل.')).toBeTruthy();
  });

  it('never asks for permission on load, only from the tap', async () => {
    const w = await atPush();
    expect(w.push.requestPermission).not.toHaveBeenCalled();
    await tap('فعّل الإشعارات');
    await waitFor(() => expect(w.push.requestPermission).toHaveBeenCalledTimes(1));
  });

  it('optional policy: «لاحقًا» is offered, there is no mandatory note, and it continues without asking', async () => {
    const w = await atPush({ mandatory: false });
    expect(screen.queryByText('اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها.')).toBeNull();
    await tap('لاحقًا');
    await heading('لنتعرف عليك');
    expect(w.push.requestPermission).not.toHaveBeenCalled();
  });

  it('mandatory policy: says the family chose it and offers no «لاحقًا»', async () => {
    await atPush({ mandatory: true });
    expect(screen.getByText('اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها.')).toBeTruthy();
    expect(hasTappable('لاحقًا')).toBe(false);
    expect(hasTappable('فعّل الإشعارات')).toBe(true);
  });

  it('allowed: a local subscription is created, nothing is sent to the server before verification (SA1), and the journey goes to verification', async () => {
    const w = await atPush();
    await tap('فعّل الإشعارات');
    await heading('لنتعرف عليك');
    expect(w.push.subscribe).toHaveBeenCalledTimes(1);
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });

  it('a personal invite goes to the personal screen after notifications, a public link to «لنتعرف عليك»', async () => {
    const w = boot({ installed: true });
    w.on('GET /api/invites/inv-faisal', () => ({ kind: 'personal', state: 'open', inviteeName: 'فيصل بن عبدالرحمن', inviterName: 'عبدالرحمن', givenName: 'فيصل', familyName: 'المحمد', attemptsLeft: 3, checkWith: 'grandfather' }));
    w.render('/i/inv-faisal');
    await heading('لا تفوّتك أخبار من تحب');
    await tap('لاحقًا');
    await heading('أهلًا فيصل بن عبدالرحمن');
  });

  it('iPhone in a browser tab: notifications need the home-screen app, so the step explains that and offers «أضفه إلى الشاشة الرئيسية»', async () => {
    const w = boot({ device: 'iphone', installed: false });
    w.render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    await tap('أو تابع في المتصفح دون تثبيت');
    await heading('لا تفوّتك أخبار من تحب');
    expect(screen.getByText('في الآيفون تعمل الإشعارات بعد إضافة التطبيق إلى الشاشة الرئيسية وفتحه منها.')).toBeTruthy();
    expect(hasTappable('أضفه إلى الشاشة الرئيسية')).toBe(true);
    expect(hasTappable('فعّل الإشعارات')).toBe(false);
  });

  it('iPhone older than iOS 16.4: «الإشعارات غير مدعومة على جهازك», a documented technical exception, then verification', async () => {
    const w = boot({ device: 'iphone_old', installed: true });
    w.render(FAMILY_PATH);
    await heading('الإشعارات غير مدعومة على جهازك');
    expect(screen.getByText('إشعارات التطبيقات المثبّتة من الويب تتطلب iOS 16.4 أو أحدث. التطبيق مثبّت ويعمل، وتصلك الأخبار داخله.')).toBeTruthy();
    expect(screen.getByText('سجّلنا ذلك استثناءً تقنيًا موثّقًا، ونعرض التفعيل حين تحدّث جهازك.')).toBeTruthy();
    await tap('متابعة');
    await heading('لنتعرف عليك');
    const sent = w.find('POST', '/api/push/onboarding-exception');
    expect(sent.length).toBe(1);
    expect(sent[0]!.body).toMatchObject({ appId: APP_ID, reason: 'unsupported' });
  });
});

describe('push-denied: «لم يتم تفعيل إشعارات العائلة»', () => {
  it('optional: calm copy, «تابع دون إشعارات» goes on to verification and «كيف أفعّلها؟» shows the phone settings steps', async () => {
    const w = await atPush({ mandatory: false, permissionAnswer: 'denied' });
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    expect(screen.getByText('تستطيع تفعيلها لاحقًا من إعدادات جوالك.')).toBeTruthy();
    await tap('كيف أفعّلها؟');
    const help = await screen.findByRole('dialog');
    expect(within(help).getByText('فعّل الإشعارات من إعدادات جوالك')).toBeTruthy();
    expect(within(help).getByText(/معلومات التطبيق/)).toBeTruthy();
    fireEvent.click(within(help).getByRole('button', { name: 'فهمت' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await tap('تابع دون إشعارات');
    await heading('لنتعرف عليك');
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });

  it('mandatory: the family app path is closed; the way out is general Qorbaa, with the invite kept', async () => {
    await atPush({ mandatory: true, permissionAnswer: 'denied' });
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    expect(screen.getByText('اختارت عائلتك تفعيل الإشعارات عند الانضمام إلى تطبيقها. تستطيع تفعيلها من إعدادات جوالك، أو المتابعة عبر قُربى العام.')).toBeTruthy();
    expect(hasTappable('تابع دون إشعارات')).toBe(false);
    const general = await tappable('تابع عبر قربى العام');
    expect(decodeURIComponent(new URL(general.getAttribute('href')!, 'https://qorbaa.com').search)).toContain(FAMILY_PATH);
    expect(hasTappable('كيف أفعّلها؟')).toBe(true);
  });

  it('mandatory: «فعّلتها، أعد المحاولة» continues only once the permission really is granted', async () => {
    const w = await atPush({ mandatory: true, permissionAnswer: 'denied' });
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    // still denied in the phone's settings: stays here
    await tap('فعّلتها، أعد المحاولة');
    await heading('لم يتم تفعيل إشعارات العائلة');
    expect(noHeading('لنتعرف عليك')).toBeNull();
    // now allowed in settings
    w.push.notification.permission = 'granted';
    await tap('فعّلتها، أعد المحاولة');
    await heading('لنتعرف عليك');
  });

  it('mandatory: «لدي عائق يمنعني من تفعيلها» files a review request, never an automatic exception', async () => {
    const w = await atPush({ mandatory: true, permissionAnswer: 'denied' });
    await tap('فعّل الإشعارات');
    await heading('لم يتم تفعيل إشعارات العائلة');
    await tap('لدي عائق يمنعني من تفعيلها');
    expect((await screen.findByRole('status')).textContent).toContain('سجّلنا طلبك للمراجعة. الرفض لا يمنح استثناءً تلقائيًا، وقُربى العام متاح لك في الأثناء.');
    const sent = w.find('POST', '/api/push/onboarding-exception');
    expect(sent.length).toBe(1);
    expect(sent[0]!.body).toMatchObject({ appId: APP_ID, reason: 'accessibility_barrier' });
    expect(noHeading('لنتعرف عليك')).toBeNull();
  });
});

describe('push-fail: the push provider failed after the member allowed', () => {
  it('shows «تعذّر تفعيل الإشعارات الآن» without blaming the member', async () => {
    await atPush({ subscribeFailures: 9 });
    await tap('فعّل الإشعارات');
    await heading('تعذّر تفعيل الإشعارات الآن');
    expect(screen.getByText('المشكلة مؤقتة من جهة خدمة الإشعارات، وليست منك.')).toBeTruthy();
    expect(screen.getByText('بعد محاولتين تكمل الانضمام، ويُسجَّل ذلك استثناءً تقنيًا ونطلب التفعيل عند فتح التطبيق مرة أخرى.')).toBeTruthy();
  });

  it('a retry that works continues to verification with no exception recorded', async () => {
    const w = await atPush({ subscribeFailures: 1 });
    await tap('فعّل الإشعارات');
    await heading('تعذّر تفعيل الإشعارات الآن');
    await tap('أعد المحاولة');
    await heading('لنتعرف عليك');
    expect(w.find('POST', '/api/push/onboarding-exception').length).toBe(0);
  });

  it('after two failed retries the member may go on, and a provider_error exception is recorded for the app', async () => {
    const w = await atPush({ subscribeFailures: 99, mandatory: true });
    await tap('فعّل الإشعارات');
    await heading('تعذّر تفعيل الإشعارات الآن');
    await tap('أعد المحاولة');
    await waitFor(() => expect(w.push.subscribe.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(hasTappable('تابع الآن، ونعيد التفعيل لاحقًا')).toBe(false);
    await tap('أعد المحاولة');
    await tap('تابع الآن، ونعيد التفعيل لاحقًا');
    await heading('لنتعرف عليك');
    const sent = w.find('POST', '/api/push/onboarding-exception');
    expect(sent.length).toBe(1);
    expect(sent[0]!.body).toMatchObject({ appId: APP_ID, reason: 'provider_error' });
    expect(w.find('POST', '/api/push/subscribe').length).toBe(0);
  });
});

describe('push-revoked: notifications turned off later in the phone settings', () => {
  const REVOKED: Opts = { installed: true, signedIn: true, permission: 'denied' };
  async function openFeed(o: Opts, enabledBefore = true) {
    (globalThis as { __frameFetch?: boolean }).__frameFetch = true;
    if (enabledBefore) localStorage.setItem('qurba.push.ask', JSON.stringify({ at: 1, later: 0, done: true }));
    localStorage.setItem('qurba.signed', '1');
    const w = boot(o);
    w.render('/feed');
    return w;
  }

  it('says membership and data are intact and how to turn them back on', async () => {
    await openFeed(REVOKED);
    await heading('توقفت إشعارات العائلة على هذا الجوال');
    expect(screen.getByText('أُوقف الإذن من إعدادات الجوال. عضويتك وبياناتك كما هي، لكن لن تصلك أخبار العائلة ومناسباتها حتى تعيد تفعيلها.')).toBeTruthy();
    expect(hasTappable('كيف أعيد تفعيلها؟')).toBe(true);
    expect(hasTappable('فعّلتها')).toBe(true);
    expect(hasTappable('لاحقًا')).toBe(true);
  });

  it('mandatory policy adds the family\'s note; optional does not', async () => {
    await openFeed({ ...REVOKED, mandatory: true });
    await heading('توقفت إشعارات العائلة على هذا الجوال');
    expect(screen.getByText('اختارت عائلتك أن تكون الإشعارات جزءًا من الانضمام إلى تطبيقها.')).toBeTruthy();
  });

  it('«لاحقًا» goes on to the family feed without blocking the member', async () => {
    await openFeed(REVOKED);
    await heading('توقفت إشعارات العائلة على هذا الجوال');
    await tap('لاحقًا');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'توقفت إشعارات العائلة على هذا الجوال' })).toBeNull());
  });

  it('is not shown to someone who never enabled notifications', async () => {
    await openFeed(REVOKED, false);
    await new Promise(r => setTimeout(r, 400));
    expect(noHeading('توقفت إشعارات العائلة على هذا الجوال')).toBeNull();
  });
});
