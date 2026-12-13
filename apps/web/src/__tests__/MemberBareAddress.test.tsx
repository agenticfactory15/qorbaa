// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ID, SLUG, boot, heading, noHeading, tearDown } from './parityMemberHarness';

// Owner report 2026-12-13: opening the family app's bare address in a browser showed the home page instead of the journey.
// With the family's invite known to the host, the bare address starts the same journey as the family link.
afterEach(tearDown);

describe('the app bare address in a browser', () => {
  it('starts the install journey when the family has an invite', async () => {
    boot({ device: 'android', inviteSlug: SLUG }).render('/');
    await heading('عائلتك على جوالك');
  });
  it('keeps the previous behaviour when the family has no invite', async () => {
    boot({ device: 'android', inviteSlug: null }).render('/');
    await noHeading('عائلتك على جوالك');
  });
  // Owner report 2026-12-13: every tap on «الرئيسية» replayed the app's journey (splash, checks), so the app felt slow.
  it('a signed-in member goes straight to the home page and is not routed through the journey again', async () => {
    boot({ device: 'android', inviteSlug: SLUG, signedIn: true }).render('/');
    await noHeading('عائلتك على جوالك');

    await vi.waitFor(() => expect(localStorage.getItem('qurba.member.welcomed')).toBe(APP_ID));
  });
});
