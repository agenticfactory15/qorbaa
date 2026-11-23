import type { Kinship } from '@qurba/kinship';

export const relativeGroups = [
  'parents', 'spouses', 'sons', 'daughters', 'brothers', 'sisters', 'grandparents',
  'paternalUncles', 'paternalAunts', 'maternalUncles', 'maternalAunts',
  'grandchildren', 'niecesNephews', 'cousins', 'inLaws', 'milkRelatives', 'otherRelatives',
] as const;

export type RelativeGroup = typeof relativeGroups[number];
export interface CircleEntry {
  group: RelativeGroup;
  title: string | null;
  half: 'لأب' | 'لأم' | null;
}

/** Group by the viewed person's confirmed relations, independent of who is viewing. */
export function relativeCircle(kin: Kinship, subject: string): Map<string, CircleEntry> {
  const circle = new Map<string, CircleEntry>();
  const parents = kin.parents(subject);
  const children = kin.children(subject);
  const spouses = (id: string) => kin.marriages(id).filter(link => !link.ended).map(link => link.spouse);
  const siblings = (id: string) => kin.parents(id).flatMap(parent => kin.children(parent)).filter(child => child !== id);
  const put = (group: RelativeGroup, ids: string[], siblingOf?: string) => {
    for (const id of ids) {
      if (subject === id || circle.has(id)) continue;
      let half: CircleEntry['half'] = null;
      if (siblingOf) {
        const a = kin.parents(siblingOf);
        const b = kin.parents(id);
        const shared = a.filter(parent => b.includes(parent));
        if (a.length >= 2 && b.length >= 2 && shared.length === 1) half = kin.male(shared[0]!) ? 'لأب' : 'لأم';
      }
      const relations = kin.relations(subject, id);
      const relation = group === 'inLaws'
        ? relations.find(r => r.type === 'in_law' && r.current) ?? relations.find(r => r.type === 'in_law_2')
        : relations.find(r => r.type === (group === 'spouses' ? 'spouse' : group === 'milkRelatives' ? 'milk' : 'blood'));
      circle.set(id, { group, title: relation?.title ?? null, half });
    }
  };
  const byGender = (ids: string[], male: RelativeGroup, female: RelativeGroup, siblingOf?: string) => {
    put(male, ids.filter(id => kin.male(id)), siblingOf);
    put(female, ids.filter(id => !kin.male(id)), siblingOf);
  };

  put('parents', parents);
  put('spouses', spouses(subject));
  byGender(children, 'sons', 'daughters');
  const ownSiblings = siblings(subject);
  byGender(ownSiblings, 'brothers', 'sisters', subject);
  put('grandparents', parents.flatMap(id => kin.parents(id)));
  put('grandchildren', children.flatMap(id => kin.children(id)));
  const parentsSiblings = parents.flatMap(parent => {
    const ids = siblings(parent);
    if (kin.male(parent)) byGender(ids, 'paternalUncles', 'paternalAunts', parent);
    else byGender(ids, 'maternalUncles', 'maternalAunts', parent);
    return ids;
  });
  put('niecesNephews', ownSiblings.flatMap(id => kin.children(id)));
  put('cousins', parentsSiblings.flatMap(id => kin.children(id)));

  const otherBlood = new Set<string>();
  const ancestors = (id: string, remaining: number) => {
    const walkDown = (root: string, depth: number) => {
      otherBlood.add(root);
      if (depth) for (const child of kin.children(root)) walkDown(child, depth - 1);
    };
    walkDown(id, remaining);
    if (remaining) for (const parent of kin.parents(id)) ancestors(parent, remaining - 1);
  };
  ancestors(subject, 4);
  put('otherRelatives', [...otherBlood]);
  put('milkRelatives', kin.milkMothers(subject));

  const spouseBlood = (id: string) => {
    const ps = kin.parents(id);
    return [...ps, ...kin.children(id), ...siblings(id), ...ps.flatMap(p => kin.parents(p))];
  };
  put('inLaws', [...otherBlood].flatMap(spouses).concat(spouses(subject).flatMap(spouseBlood)));
  return circle;
}
