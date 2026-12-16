// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ID, APP_NAME, CENTRAL, FAMILY_PATH, PERSONAL_PATH, PERSONAL_TOKEN, SLUG, WELCOME, boot, hasTappable, heading, installPromptEvent, noHeading, tap, tappable, tearDown, text } from './parityMemberHarness';

vi.setConfig({ testTimeout: 30000 });

// P1 acceptance tests (D-273), prototype member.tsx screens `invite`, `wa-open`, `inv-expired`, `inv-used`, `inv-notmine`,
// written BEFORE the implementation. The implementer must not edit them.
// Journey assumed: the WhatsApp link `https://almhmd.qorbaa.com/f/almhmd` (or `/i/<token>` for a personal invite) opens <Root>
// on the family's own host with the host branding applied; in a normal browser tab the first screen is the install invite.
// API shapes used: GET /api/join/link/family:<slug> {family,count,overview.stats.total}, GET /api/invites/<token> (InviteView),
// POST /api/invites/<token>/not-me, POST /api/family-apps/<id>/signal {signal:'install_accepted'}.
afterEach(tearDown);

describe('invite: «عائلتك على جوالك» (browser tab, Android)', () => {
  it('shows the family brand, the welcome line, the value list and one install action', async () => {
    boot({ device: 'android' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText(APP_NAME)).toBeTruthy();
    expect(screen.getByText(WELCOME)).toBeTruthy();
    const values = screen.getByRole('list', { name: 'ما يجمعك بأقاربك في التطبيق' });
    expect(within(values).getAllByRole('listitem').map(li => li.textContent)).toEqual([
      'تعرّف على أقاربك', 'اكتشف صلة القرابة بينكم', 'تابع أخبارهم ومناسباتهم', 'تواصل معهم', 'شارك في التحديات والألعاب', 'ساهم في استكمال شجرة العائلة وصلة الرحم',
    ]);
    expect(screen.getByRole('button', { name: 'ثبّت تطبيق عائلتك وانضم إليهم' })).toBeTruthy();
  });

  it('Android hint says where the install lives when the system dialog does not appear', async () => {
    boot({ device: 'android' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText(/إن لم تظهر نافذة التثبيت: من قائمة/)).toBeTruthy();
    expect(screen.getByText(/«تثبيت التطبيق»/)).toBeTruthy();
    expect(screen.queryByText(/في الآيفون: زر المشاركة/)).toBeNull();
  });

  it('says how big the family tree is (large tree) and never how many have joined', async () => {
    boot({ device: 'android', treeSize: 248 }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(await screen.findByText('٢٤٨ فردًا من عائلتك في شجرتها', undefined, { timeout: 4000 })).toBeTruthy();
    // join/link overview.stats.registered = 17 must never be shown as social proof.
    expect(screen.queryByText(/١٧/)).toBeNull();
  });

  it('says nothing about size when the tree is too small to say', async () => {
    boot({ device: 'android', treeSize: 3 }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    await waitFor(() => expect(screen.getByRole('list', { name: 'ما يجمعك بأقاربك في التطبيق' })).toBeTruthy());
    expect(screen.queryByText(/فردًا من عائلتك في شجرتها/)).toBeNull();
  });

  it('co-branded apps say «بدعم قُربى»; white-label apps do not', async () => {
    boot({ coBranded: true }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText('بدعم قُربى')).toBeTruthy();
  });

  it('white-label apps do not mention Qurba support', async () => {
    boot({ coBranded: false }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.queryByText('بدعم قُربى')).toBeNull();
  });
});

describe('invite: install button', () => {
  it('uses the browser install prompt and records install_accepted when accepted', async () => {
    const w = boot({ device: 'android' });
    w.render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    const { event, prompt } = installPromptEvent('accepted');
    await act(async () => { window.dispatchEvent(event); });
    await tap('ثبّت تطبيق عائلتك وانضم إليهم');
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(w.find('POST', `/api/family-apps/${APP_ID}/signal`).some(c => c.body?.signal === 'install_accepted')).toBe(true));
  });

  it('a dismissed prompt keeps the member here with a calm note and the button still works', async () => {
    const w = boot({ device: 'android' });
    w.render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    const { event } = installPromptEvent('dismissed');
    await act(async () => { window.dispatchEvent(event); });
    await tap('ثبّت تطبيق عائلتك وانضم إليهم');
    expect((await screen.findByRole('status')).textContent).toContain('لم يُثبّت التطبيق. تستطيع تثبيته متى شئت من هذه الصفحة.');
    expect(screen.getByRole('button', { name: 'ثبّت تطبيق عائلتك وانضم إليهم' })).toBeTruthy();
    expect(w.find('POST', `/api/family-apps/${APP_ID}/signal`).length).toBe(0);
  });
});

describe('invite: iPhone and desktop', () => {
  it('iPhone: the hint explains Share → Add to Home Screen, and the install button opens the steps', async () => {
    boot({ device: 'iphone' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText('في الآيفون: زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».')).toBeTruthy();
    expect(screen.queryByText(/إن لم تظهر نافذة التثبيت/)).toBeNull();
    await tap('ثبّت تطبيق عائلتك وانضم إليهم');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/إضافة إلى الشاشة الرئيسية/)).toBeTruthy();
    expect(within(dialog).getByText(/إضافة/, { selector: 'b' })).toBeTruthy();
  });

  it('desktop: no install button; the member continues in the browser and installs later from the phone', async () => {
    boot({ device: 'desktop' }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.getByText('على الحاسوب تتابع في المتصفح، وتثبّت التطبيق لاحقًا من جوالك.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ثبّت تطبيق عائلتك وانضم إليهم' })).toBeNull();
    await tap('تابع في المتصفح');
    await heading('لا تفوّتك أخبار من تحب');
  });
});

describe('invite: install policy', () => {
  it('optional: «أو تابع في المتصفح دون تثبيت» continues to notifications', async () => {
    boot({ mandatory: false }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    await tap('أو تابع في المتصفح دون تثبيت');
    await heading('لا تفوّتك أخبار من تحب');
  });

  it('mandatory: there is no continue-in-browser path, only the general Qorbaa link that keeps the invite', async () => {
    boot({ mandatory: true }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(hasTappable('أو تابع في المتصفح دون تثبيت')).toBe(false);
    // Lead, owner ruling 2026-12-15 (D-295 (2), item 26): softer words, and the general Qorbaa way is a visible secondary button.
    expect(screen.getByText('عائلتك تفضّل الانضمام من التطبيق لتصلك أخبارها.')).toBeTruthy();
    const general = await tappable('المتابعة عبر قُربى العام');
    expect(general.className).toMatch(/btn/);
    expect(general.tagName).toBe('A');
    const href = new URL(general.getAttribute('href')!, CENTRAL);
    expect(href.origin).toBe(CENTRAL);
    // The invite (family, path) travels with the member: the general screen needs it to explain what was kept.
    expect(decodeURIComponent(href.search + href.hash)).toContain(FAMILY_PATH);
  });

  it('mandatory: the page offers no other way around the app and notifications (no browser continue, no «لاحقًا»)', async () => {
    boot({ mandatory: true }).render(FAMILY_PATH);
    await heading('عائلتك على جوالك');
    expect(hasTappable('تابع في المتصفح')).toBe(false);
    expect(hasTappable('لاحقًا')).toBe(false);
  });
});

describe('wa-open: inside WhatsApp\'s own browser', () => {
  it('Android: the value first, then how to open the link in Chrome', async () => {
    boot({ device: 'whatsapp_android' }).render(FAMILY_PATH);
    expect(await text('لتثبيت التطبيق افتح الرابط في Chrome')).toBeTruthy();
    expect(screen.getByText(/اضغط/).textContent).toContain('⋮');
    expect(screen.getByText(/«فتح في Chrome»/)).toBeTruthy();
    expect(screen.getByText(/حيّاك الله في تطبيق عائلة المحمد/)).toBeTruthy();
    expect(noHeading('عائلتك على جوالك')).toBeNull();
  });

  it('iPhone: the same guidance names Safari and the ⋯ menu', async () => {
    boot({ device: 'whatsapp_iphone' }).render(FAMILY_PATH);
    expect(await text('لتثبيت التطبيق افتح الرابط في سفاري')).toBeTruthy();
    expect(screen.getByText(/«فتح في سفاري»/)).toBeTruthy();
    expect(screen.getByText(/اضغط/).textContent).toContain('⋯');
  });
});

describe('personal invite link /i/<token>', () => {
  const inviteView = (state: string) => ({ kind: 'personal', state, inviteeName: 'فيصل بن عبدالرحمن', inviterName: 'عبدالرحمن', givenName: 'فيصل', familyName: 'المحمد', attemptsLeft: 3, checkWith: 'grandfather' });

  it('an open personal invite shows the same install screen and does not reveal the invitee before verification', async () => {
    const w = boot({ device: 'android' });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => inviteView('open'));
    w.render(PERSONAL_PATH);
    await heading('عائلتك على جوالك');
    expect(screen.queryByText(/فيصل/)).toBeNull();
  });

  it('expired: «انتهت صلاحية هذه الدعوة», nothing of the member\'s data was used, and the general Qorbaa link', async () => {
    const w = boot({ device: 'android' });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => inviteView('expired'));
    w.render(PERSONAL_PATH);
    await heading('انتهت صلاحية هذه الدعوة');
    expect(screen.getByText('اطلب من قريبك رابطًا جديدًا. لم يُستعمل شيء من بياناتك.')).toBeTruthy();
    await tappable('تابع عبر قربى العام');
    expect(noHeading('عائلتك على جوالك')).toBeNull();
  });

  it('used: «استُعملت هذه الدعوة من قبل» with «ادخل بحسابك» first and the general link second', async () => {
    const w = boot({ device: 'android' });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => inviteView('used'));
    w.render(PERSONAL_PATH);
    await heading('استُعملت هذه الدعوة من قبل');
    expect(screen.getByText('إن كنت أنت من استعملها فادخل بحسابك، وإلا فاطلب من قريبك دعوة جديدة.')).toBeTruthy();
    const names = screen.getAllByRole('button').concat(screen.getAllByRole('link')).map(e => e.textContent);
    expect(names.indexOf('ادخل بحسابك')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('ادخل بحسابك')).toBeLessThan(names.indexOf('تابع عبر قربى العام'));
  });

  it('«هذه الدعوة ليست لي» tells the inviter and shows «شكرًا لإبلاغنا»', async () => {
    const w = boot({ installed: true, pushDone: true });
    w.on(`GET /api/invites/${PERSONAL_TOKEN}`, () => inviteView('open'));
    w.on(`POST /api/invites/${PERSONAL_TOKEN}/not-me`, () => inviteView('declined'));
    w.render(PERSONAL_PATH);
    await heading('أهلًا فيصل بن عبدالرحمن');
    await tap('هذه الدعوة ليست لي');
    await heading('شكرًا لإبلاغنا');
    expect(screen.getByText('أخبرنا صاحب الدعوة أنها وصلت إلى غير صاحبها. لم يُربط بك شيء.')).toBeTruthy();
    expect(w.find('POST', `/api/invites/${PERSONAL_TOKEN}/not-me`).length).toBe(1);
    await tappable('تابع عبر قربى العام');
  });
});

describe('invite: already installed', () => {
  it('opened from the home-screen icon, the install invite is not shown again', async () => {
    boot({ installed: true }).render(FAMILY_PATH);
    await heading('لا تفوّتك أخبار من تحب');
    expect(noHeading('عائلتك على جوالك')).toBeNull();
    expect(SLUG).toBe('almhmd');
  });
});
