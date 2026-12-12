// @vitest-environment jsdom
import { afterEach, describe, it } from 'vitest';
import { SLUG, boot, heading, noHeading, tearDown } from './parityMemberHarness';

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
});
