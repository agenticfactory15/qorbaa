import type { Kinship } from '@qurba/kinship';
import type { Pool, PoolClient } from 'pg';

export const prompts = {
  mother: 'ما الاسم الأول لوالدتك؟',
  brother: 'ما الاسم الأول لأحد إخوتك؟',
  sister: 'ما الاسم الأول لإحدى أخواتك؟',
  uncle: 'ما الاسم الأول لأحد أعمامك؟',
  aunt: 'ما الاسم الأول لإحدى عمّاتك؟',
  maternalUncle: 'ما الاسم الأول لأحد أخوالك؟',
  maternalAunt: 'ما الاسم الأول لإحدى خالاتك؟',
  son: 'ما الاسم الأول لأحد أبنائك؟',
  daughter: 'ما الاسم الأول لإحدى بناتك؟',
  grandmother: 'ما الاسم الأول لإحدى جدّاتك؟',
} as const;

export type Question = keyof typeof prompts;
export type InviteGuide = { name: string; relation: string };
export type JoinChallenge =
  | { state: 'question'; token: string; attempt: number; question: number; total: number; prompt: string; /** D-296: right answers so far. */ passed?: number }
  | { state: 'invite'; guide: InviteGuide | null }
  | { state: 'verified' }
  | { state: 'sign_in'; google: boolean; password: boolean }
  | { state: 'reopened' }
  | { state: 'pending_confirm' };

export function questionRelatives(kin: Kinship, target: string, asChild: boolean): Record<Question, string[]> {
  const parents = asChild ? [target] : kin.parents(target);
  const fathers = parents.filter(id => kin.male(id));
  const mothers = parents.filter(id => !kin.male(id));
  const grandfathers = parents.flatMap(id => kin.parents(id)).filter(id => kin.male(id));
  const excluded = new Set([target, ...fathers, ...grandfathers]);
  const siblings = (ids: string[]) => ids.flatMap(id => kin.parents(id).flatMap(parent => kin.children(parent))).filter(id => !ids.includes(id));
  const ofGender = (ids: string[], male: boolean) => [...new Set(ids)].filter(id => !excluded.has(id) && kin.male(id) === male);
  const brothersAndSisters = parents.flatMap(id => kin.children(id));
  const children = asChild ? [] : kin.children(target);
  return {
    mother: ofGender(mothers, false),
    brother: ofGender(brothersAndSisters, true),
    sister: ofGender(brothersAndSisters, false),
    uncle: ofGender(siblings(fathers), true),
    aunt: ofGender(siblings(fathers), false),
    maternalUncle: ofGender(siblings(mothers), true),
    maternalAunt: ofGender(siblings(mothers), false),
    son: ofGender(children, true),
    daughter: ofGender(children, false),
    grandmother: ofGender(parents.flatMap(id => kin.parents(id)), false),
  };
}

export async function inviteGuide(db: Pool | PoolClient, kin: Kinship, target: string, asChild: boolean, excludedId?: string): Promise<InviteGuide | null> {
  // Before verification disclose only the first name of one eligible inviter.
  // Women's tree names follow D-101, so the public hint uses a male relative.
  const nearby = new Set([target]);
  let frontier = [target];
  for (let depth = 0; depth < (asChild ? 3 : 4); depth++) {
    frontier = [...new Set(frontier.flatMap(id => [...kin.parents(id), ...kin.children(id)]))].filter(id => !nearby.has(id));
    for (const id of frontier) nearby.add(id);
  }
  if (!asChild) nearby.delete(target);
  if (excludedId) nearby.delete(excludedId);
  const { rows } = await db.query<{ id: string; name: string }>(
    `select p.id, n.given as name from person p
       join account a on a.id = p.account_id and a.status = 'active'
       join person_name n on n.person_id = p.id
      where p.id = any($1::uuid[]) and p.gender = 'm' and p.life_status <> 'deceased' and p.removed_at is null
      order by p.id`, [[...nearby]]);
  const ranks = rows.flatMap(row => {
    if (!asChild) {
      const blood = kin.relations(target, row.id).find(r => r.type === 'blood');
      return blood ? [{ ...row, relation: blood.title, degree: blood.degree ?? 4 }] : [];
    }
    if (row.id === target) return [{ ...row, relation: 'والدك', degree: 1 }];
    if (kin.children(target).includes(row.id)) return [{ ...row, relation: 'أخوك', degree: 2 }];
    const blood = kin.relations(target, row.id).find(r => r.type === 'blood');
    // The applicant has no node yet. Translate only relationships proven through the father.
    const relation = blood?.title.startsWith('أخ') ? 'عمك'
      : blood?.title.startsWith('ابن أخ') ? 'ابن عمك'
      : blood?.title.startsWith('ابن أخت') ? 'ابن عمتك'
      : kin.parents(target).includes(row.id) ? 'جدك لأبيك' : null;
    return relation ? [{ ...row, relation, degree: (blood?.degree ?? 1) + 1 }] : [];
  });
  const first = ranks.sort((a, b) => a.degree - b.degree)[0];
  return first ? { name: first.name, relation: first.relation } : null;
}
