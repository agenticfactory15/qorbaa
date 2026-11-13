import { describe, expect, it } from 'vitest';
import { firstPerson } from '../src/persons/invite-send.service';

describe('invitation relation in the first person', () => {
  it('turns the engine’s titles around', () => {
    expect(['ابنك', 'بنتك', 'أبوك', 'أخوك', 'أختك', 'ابن عمك', 'بنت خالك', 'زوجتك', 'جدك', 'حموك'].map(firstPerson))
      .toEqual(['ابني', 'بنتي', 'أبي', 'أخي', 'أختي', 'ابن عمي', 'بنت خالي', 'زوجتي', 'جدي', 'حماي']);
  });
});
