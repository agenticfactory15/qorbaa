import { describe, expect, it } from 'vitest';
import { assessStandardRecognition, RECOGNITION_THRESHOLDS, type ContributionEvidence } from '../src/contributions/recognition';

const day = 24 * 60 * 60 * 1_000;
const asOf = Date.UTC(2026, 11, 6);
const event = (unitId: string, overrides: Partial<ContributionEvidence> = {}): ContributionEvidence => ({
  familyId: 'family-a',
  memberId: 'member-a',
  kind: 'invited_member_joined',
  unitId,
  verifiedAt: asOf - day,
  status: 'verified',
  ...overrides,
});

describe('standard private contribution eligibility', () => {
  it.each(Object.entries(RECOGNITION_THRESHOLDS) as [ContributionEvidence['kind'], number][])(
    'counts approved unique %s evidence and qualifies at %d',
    (kind, threshold) => {
      const entries = Array.from({ length: threshold }, (_, index) => event(String(index), { kind }));
      expect(assessStandardRecognition(entries.slice(1), 'family-a', 'member-a', asOf).qualifyingKinds).toEqual([]);
      expect(assessStandardRecognition(entries, 'family-a', 'member-a', asOf).qualifyingKinds).toEqual([kind]);
    },
  );

  it('excludes unverified, reverted, disputed, out-of-window and cross-family evidence', () => {
    const entries = [
      event('joined', { status: 'unverified' }),
      event('joined'),
      event('joined'),
      event('after start', { verifiedAt: asOf - 30 * day + 1 }),
      event('expired', { verifiedAt: asOf - 30 * day }),
      event('expired', { verifiedAt: asOf - day }),
      event('at cutoff', { verifiedAt: asOf }),
      event('future', { verifiedAt: asOf + day }),
      event('sent', { status: 'unverified' }),
      event('reversed'),
      event('reversed', { status: 'reversed' }),
      event('disputed'),
      event('disputed', { memberId: 'member-b' }),
      event('other family', { familyId: 'family-b' }),
    ];
    const result = assessStandardRecognition(entries, 'family-a', 'member-a', asOf);
    expect(result.counts.invited_member_joined).toBe(3);
    expect(result.qualifyingKinds).toEqual([]);
    expect(assessStandardRecognition([...entries].reverse(), 'family-a', 'member-a', asOf)).toEqual(result);
  });
});
