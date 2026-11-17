import type { Kinship } from '@qurba/kinship';
import { isDistant, relationWord } from '../persons/invite-send.service';

// D-121: messages between relatives name each other by their kinship, «والدك سعد», «ابن عمك فهد», never by the bare
// first name. Parents are named respectfully (والد، والدة). A relative too distant for a title is «ابن عمك» or «ابن
// خالك» when a line is shared, otherwise «قريبك».

const RESPECT_2: Record<string, string> = { 'أبوك': 'والدك', 'أمك': 'والدتك' };
const RESPECT_1: Record<string, string> = { 'أبي': 'والدي', 'أمي': 'والدتي' };

/** How the viewer is told about another relative: «ابن عمك فهد». */
export function titled(kin: Kinship | null | undefined, viewer: string | null | undefined, other: string, name: string): string {
  const fallback = kin?.has(other) && !kin.male(other) ? 'قريبتك' : 'قريبك';
  if (!kin || !viewer || !kin.has(viewer) || !kin.has(other) || viewer === other) return `${fallback} ${name}`.trim();
  const t = kin.title(viewer, other);
  // Owner's review: in messages, distant cousins on a shared line stay «ابن عمك» however far (#68-25 titles excepted).
  if (t && !isDistant(t)) return `${RESPECT_2[t] ?? t} ${name}`.trim();
  const w = relationWord(kin, viewer, other); // «ابن عمي» / «بنت خالي» for a shared line
  return `${w ? w.replace(/ي$/, 'ك') : fallback} ${name}`.trim();
}

/** How one relative calls another in his own message: «ابن عمي فهد»، «والدي سعد». */
export function calledBy(kin: Kinship | null | undefined, speaker: string, other: string, name: string): string {
  if (!kin || !kin.has(speaker) || !kin.has(other)) return name;
  const w = relationWord(kin, speaker, other);
  return w ? `${RESPECT_1[w] ?? w} ${name}` : name;
}
