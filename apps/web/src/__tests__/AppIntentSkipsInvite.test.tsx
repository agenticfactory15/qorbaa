import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Owner report 2026-12-13: creating the family app, the way went through the family setup list with its invite link and
// message. With intent=app the moderator goes straight to the app wizard (relatives are invited by the app, D-292).
vi.mock('../auth/api', () => ({ getMe: async () => ({ signedIn: true, password: null, google: true }) }));
vi.mock('../tree/api', () => ({ getFocus: async () => ({ person: { familyId: 'g-1' } }) }));
vi.mock('../pages/api', () => ({ getFamily: async () => ({ id: 'g-1', stats: { total: 5 }, about: null }) }));
vi.mock('../join/api', () => ({ familyInvite: async () => null }));
vi.mock('../tree/FamilyInviteOption', () => ({ FamilyInviteOption: () => null }));
vi.mock('../governance/api', () => ({ getSettings: async () => ({ canEdit: true, version: 0, mode: 'flexible' }), MODE_TEXT: { flexible: { title: 'مرنة' } } }));
import { FamilySetupPage } from '../governance/FamilySetup';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('family setup with intent=app', () => {
  it('goes straight to the app wizard', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, search: '?intent=app', replace });
    render(<FamilySetupPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/family-app/wizard?groupId=g-1'));
  });
  it('shows the setup list otherwise', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, search: '', replace });
    const { findByText } = render(<FamilySetupPage />);
    await findByText('رابط دعوة العائلة');
    expect(replace).not.toHaveBeenCalled();
  });
});
