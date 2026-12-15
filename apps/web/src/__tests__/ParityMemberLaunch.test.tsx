// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_NAME, FAMILY_NAME, FAMILY_PATH, PERSONAL_PATH, boot, eligibleFor, fill, heading, noHeading, tap, tappable, tearDown } from './parityMemberHarness';

vi.setConfig({ testTimeout: 30000 });

// P1 acceptance tests (D-273), prototype screens `launch` (branded splash + resume) and `lost-context`, written BEFORE
// the implementation. The implementer must not edit them.
// Assumed: the installed app opens in display-mode: standalone; the splash shows the family's icon and name (and «بدعم قُربى»
// when co-branded) for a moment, then goes to the first step that is not done yet. A completed step is never redone.
afterEach(tearDown);

describe('launch: the branded splash', () => {
  it('shows the family name and icon, then moves on to notifications for a first launch', async () => {
    boot({ installed: true }).render(FAMILY_PATH);
    expect(screen.getByText(APP_NAME)).toBeTruthy();
    expect(screen.getByRole('img', { name: `أيقونة ${FAMILY_NAME}` })).toBeTruthy();
    expect(screen.queryByText('بدعم قُربى')).toBeNull();
    // the splash is the whole screen: no join form behind it
    expect(screen.queryAllByRole('textbox').length).toBe(0);
    await heading('لا تفوّتك أخبار من تحب');
    expect(screen.queryByText(APP_NAME)).toBeNull();
  });

  it('co-branded: the splash says «بدعم قُربى»', async () => {
    boot({ installed: true, coBranded: true }).render(FAMILY_PATH);
    expect(screen.getByText('بدعم قُربى')).toBeTruthy();
  });

  it('is not shown in a normal browser tab', async () => {
    boot({ installed: false }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.queryByRole('img', { name: `أيقونة ${FAMILY_NAME}` })?.closest('[role=status]')).toBeFalsy();
  });
});

describe('launch: resume — completed steps are not redone', () => {
  it('notifications already allowed on this device: no second request, straight to «لنتعرف عليك»', async () => {
    const w = boot({ installed: true, pushDone: true });
    w.render(FAMILY_PATH);
    await heading('لنتعرف عليك');
    expect(noHeading('لا تفوّتك أخبار من تحب')).toBeNull();
    expect(w.push.requestPermission).not.toHaveBeenCalled();
  });

  it('personal invite + notifications done: straight to the personal screen', async () => {
    const w = boot({ installed: true, pushDone: true });
    w.on('GET /api/invites/inv-faisal', () => ({ kind: 'personal', state: 'open', inviteeName: 'فيصل بن عبدالرحمن', inviterName: 'عبدالرحمن', givenName: 'فيصل', familyName: 'المحمد', attemptsLeft: 3, checkWith: 'grandfather' }));
    w.render(PERSONAL_PATH);
    await heading('أهلًا فيصل بن عبدالرحمن');
    expect(await screen.findByRole('button', { name: 'تأكيد' })).toBeTruthy();
    expect(noHeading('لنتعرف عليك')).toBeNull();
  });

  it('a member already verified and eligible lands on the welcome screen, not on verification again', async () => {
    const w = boot({ installed: true, pushDone: true, signedIn: true });
    eligibleFor(w.app.id!)(w);
    w.render('/');
    await heading('حيّاك الله يا فيصل');
    expect(noHeading('لنتعرف عليك')).toBeNull();
    expect(noHeading('لا تفوّتك أخبار من تحب')).toBeNull();
  });
});

describe('lost-context: the installed iPhone app does not receive Safari\'s link', () => {
  const open = async () => {
    const w = boot({ device: 'iphone', installed: true });
    w.render('/');
    await heading('لم يبقَ سوى إكمال دعوتك');
    return w;
  };

  it('asks to open the invite again or paste it, naming the family', async () => {
    await open();
    expect(screen.getByText('افتح رابطها مرة أخرى أو الصقه هنا.')).toBeTruthy();
    expect(screen.getByText(APP_NAME)).toBeTruthy();
    expect(screen.getByLabelText('الصق رابط الدعوة')).toBeTruthy();
    expect(await tappable('افتح رابط الدعوة من واتساب')).toBeTruthy();
  });

  it('«متابعة» stays disabled until something is pasted', async () => {
    await open();
    expect((screen.getByRole('button', { name: 'متابعة' }) as HTMLButtonElement).disabled).toBe(true);
    await fill('الصق رابط الدعوة', 'x');
    expect((screen.getByRole('button', { name: 'متابعة' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ['plain text', 'مرحبا هذه دعوتي'],
    ['another host', 'https://evil.example/f/almhmd'],
    ['another family on the same domain', 'https://other.qorbaa.com/f/other'],
    ['a family link with extra path', 'https://almhmd.qorbaa.com/f/almhmd/../../admin'],
  ])('rejects %s and shows the invite-link alert', async (_n, pasted) => {
    await open();
    await fill('الصق رابط الدعوة', pasted);
    await tap('متابعة');
    expect((await screen.findByRole('alert')).textContent).toBe('هذا ليس رابط دعوة لتطبيق عائلة المحمد. انسخ الرابط كما وصلك في الرسالة.');
    expect(screen.getByRole('heading', { name: 'لم يبقَ سوى إكمال دعوتك' })).toBeTruthy();
  });

  it('accepts the family link of this app and continues to notifications without consuming the invite', async () => {
    const w = await open();
    await fill('الصق رابط الدعوة', 'https://almhmd.qorbaa.com/f/almhmd');
    await tap('متابعة');
    await heading('لا تفوّتك أخبار من تحب');
    expect(w.find('POST', /\/api\/(join|invites)\//).length).toBe(0);
  });

  it('accepts a personal invite link of this host', async () => {
    await open();
    await fill('الصق رابط الدعوة', 'https://almhmd.qorbaa.com/i/inv-faisal');
    await tap('متابعة');
    await heading('لا تفوّتك أخبار من تحب');
  });

  it('is only for the iPhone app opened without its link: Android and links opened inside the app do not need it', async () => {
    boot({ device: 'android', installed: true }).render('/');
    await heading('لا تفوّتك أخبار من تحب');
    expect(noHeading('لم يبقَ سوى إكمال دعوتك')).toBeNull();
    tearDown();
    boot({ device: 'iphone', installed: true }).render(FAMILY_PATH);
    await heading('لا تفوّتك أخبار من تحب');
    expect(noHeading('لم يبقَ سوى إكمال دعوتك')).toBeNull();
  });
});

// Owner report 2026-12-14: on iPhone, a family (public) invitation asked to paste the link; only a personal one should.
describe('lost-context: a family with a public invitation', () => {
  it('the installed iPhone app continues to notifications without asking to paste', async () => {
    boot({ device: 'iphone', installed: true, inviteSlug: 'almhmd' }).render('/');
    await heading('لا تفوّتك أخبار من تحب');
    expect(noHeading('لم يبقَ سوى إكمال دعوتك')).toBeNull();
  });
});
