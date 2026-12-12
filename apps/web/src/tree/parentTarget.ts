import type { FocusView, RelationKind } from './api';

/** The target of an add dialog opened for one of the member's parents (prototype `addFor('father'|'mother', …)`). */
export interface AddTarget { id: string; name: string; gender: 'm' | 'f'; hasFather: boolean; hasMother: boolean; spouses?: { id: string; name: string }[] }

/**
 * The member's father or mother as the person a relative is added to: a paternal aunt or uncle is a sister or brother of the
 * father, a maternal one of the mother. Null when that parent is not recorded or hidden from him (nothing is guessed).
 * The parent's own parents are not known here, so the dialog offers both; the server decides what is allowed (D-101).
 */
export function parentTarget(focus: Pick<FocusView, 'fatherId' | 'fatherGeneration' | 'person'> | null | undefined, parent: 'father' | 'mother'): AddTarget | null {
  if (!focus) return null;
  if (parent === 'father') {
    const id = focus.fatherId;
    const node = id ? focus.fatherGeneration?.find(n => n.id === id) ?? focus.person.nasab?.find(n => n.id === id) : null;
    return id && node && !node.restricted ? { id, name: node.name, gender: 'm', hasFather: true, hasMother: true } : null;
  }
  const mother = focus.person.mother;
  return mother && !mother.restricted ? { id: mother.id, name: mother.name, gender: 'f', hasFather: true, hasMother: true } : null;
}

/** «أضف عمة / عمًّا / خالًا / خالة»: the relation to add to the parent. */
export const parentRelation = (key: 'paternal_uncles' | 'paternal_aunts' | 'maternal_uncles' | 'maternal_aunts'): RelationKind =>
  key === 'paternal_uncles' || key === 'maternal_uncles' ? 'brother' : 'sister';
