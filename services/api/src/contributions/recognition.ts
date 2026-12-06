/** Standard contribution criteria for #93. Call with authoritative, family-scoped evidence only. */
export const RECOGNITION_THRESHOLDS = {
  relative_added: 10,
  invited_member_joined: 5,
  substantive_correction: 5,
  source_approved: 3,
} as const;

export type ContributionKind = keyof typeof RECOGNITION_THRESHOLDS;

export interface ContributionEvidence {
  familyId: string;
  memberId: string;
  kind: ContributionKind;
  /** Stable identity of the underlying person, joined account, correction or source. */
  unitId: string;
  verifiedAt: number;
  status: 'verified' | 'unverified' | 'reversed';
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

export function assessStandardRecognition(
  evidence: readonly ContributionEvidence[],
  familyId: string,
  memberId: string,
  asOf: number,
): { counts: Record<ContributionKind, number>; qualifyingKinds: ContributionKind[] } {
  const counts = { relative_added: 0, invited_member_joined: 0, substantive_correction: 0, source_approved: 0 };
  // Resolve all observations for a unit before counting it, including reversals and disputed attribution.
  const units = new Map<string, ContributionEvidence | null>();
  for (const entry of evidence) {
    if (entry.familyId !== familyId || !entry.unitId || entry.status === 'unverified' || !Number.isFinite(entry.verifiedAt) || entry.verifiedAt > asOf) continue;
    const key = JSON.stringify([entry.kind, entry.unitId]);
    const previous = units.get(key);
    if (entry.status !== 'verified' || previous === null || (previous && previous.memberId !== entry.memberId)) {
      units.set(key, null);
    } else if (!previous || entry.verifiedAt < previous.verifiedAt) {
      units.set(key, entry);
    }
  }
  for (const entry of units.values()) {
    if (entry?.memberId === memberId && entry.verifiedAt > asOf - WINDOW_MS) counts[entry.kind] += 1;
  }
  const kinds = Object.keys(RECOGNITION_THRESHOLDS) as ContributionKind[];
  return { counts, qualifyingKinds: kinds.filter(kind => counts[kind] >= RECOGNITION_THRESHOLDS[kind]) };
}
