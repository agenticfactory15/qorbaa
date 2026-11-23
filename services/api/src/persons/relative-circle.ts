import type { Kinship } from '@qurba/kinship';

export const relativeGroups = [
  'parents', 'spouses', 'sons', 'daughters', 'brothers', 'sisters', 'grandparents',
  'paternalUncles', 'paternalAunts', 'maternalUncles', 'maternalAunts',
  'grandchildren', 'niecesNephews', 'cousins', 'inLaws', 'milkRelatives',
] as const;

export type RelativeGroup = typeof relativeGroups[number];
export interface CircleEntry {
  group: RelativeGroup;
  title: string | null;
  half: 'لأب' | 'لأم' | null;
  paternalGrandfather?: true;
}

/** Group by the viewed person's confirmed relations, independent of who is viewing. */
export function relativeCircle(kin: Kinship, subject: string): Map<string, CircleEntry> {
  const circle = new Map<string, CircleEntry>();
  const parents = kin.parents(subject);
  const children = kin.children(subject);
  const spouses = (id: string) => kin.marriages(id).filter(link => !link.ended).map(link => link.spouse);
  const siblings = (id: string) => kin.parents(id).flatMap(parent => kin.children(parent)).filter(child => child !== id);
  const put = (group: RelativeGroup, ids: string[], siblingOf?: string, title?: (id: string) => string) => {
    for (const id of ids) {
      if (subject === id || circle.has(id)) continue;
      let half: CircleEntry['half'] = null;
      if (siblingOf) {
        const a = kin.parents(siblingOf);
        const b = kin.parents(id);
        const shared = a.filter(parent => b.includes(parent));
        if (a.length >= 2 && b.length >= 2 && shared.length === 1) half = kin.male(shared[0]!) ? 'لأب' : 'لأم';
      }
      const relation = title ? null : kin.relations(subject, id).find(r =>
        group === 'spouses' ? r.type === 'spouse' && r.current : r.type === (group === 'milkRelatives' ? 'milk' : 'blood'));
      circle.set(id, { group, title: title?.(id) ?? relation?.title ?? null, half });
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
  const paternalGrandfather = parents.filter(id => kin.male(id)).flatMap(id => kin.parents(id)).find(id => kin.male(id));
  const grandfatherEntry = paternalGrandfather ? circle.get(paternalGrandfather) : null;
  if (grandfatherEntry?.group === 'grandparents') grandfatherEntry.paternalGrandfather = true;
  put('grandchildren', children.flatMap(id => kin.children(id)));
  const parentsSiblings = parents.flatMap(parent => {
    const ids = siblings(parent);
    if (kin.male(parent)) byGender(ids, 'paternalUncles', 'paternalAunts', parent);
    else byGender(ids, 'maternalUncles', 'maternalAunts', parent);
    return ids;
  });
  put('niecesNephews', ownSiblings.flatMap(id => kin.children(id)));
  put('cousins', parentsSiblings.flatMap(id => kin.children(id)));

  put('milkRelatives', kin.milkMothers(subject));

  for (const spouse of spouses(subject)) {
    const label = kin.male(spouse) ? 'زوجك' : 'زوجتك';
    put('inLaws', kin.parents(spouse), undefined, id => `${kin.male(id) ? 'والد' : 'والدة'} ${label}`);
    put('inLaws', siblings(spouse), undefined, id => `${kin.male(id) ? 'أخو' : 'أخت'} ${label}`);
  }
  for (const relative of [...ownSiblings, ...children]) {
    const child = children.includes(relative);
    const label = child ? (kin.male(relative) ? 'ابنك' : 'ابنتك') : (kin.male(relative) ? 'أخيك' : 'أختك');
    put('inLaws', spouses(relative), undefined, id => `${kin.male(id) ? 'زوج' : 'زوجة'} ${label}`);
  }
  return circle;
}
