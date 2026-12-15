import { describe, expect, it } from 'vitest';
import { count, NOUNS } from '../ui/count';

describe('Arabic counted nouns', () => {
  it('agrees with the number', () => {
    expect(count(0, NOUNS.name)).toBe('لا أسماء');
    expect(count(1, NOUNS.name)).toBe('اسم واحد');
    expect(count(2, NOUNS.name)).toBe('اسمان');
    expect(count(5, NOUNS.result)).toBe('٥ نتائج');
    expect(count(3, NOUNS.person)).toBe('٣ أشخاص');
    expect(count(149, NOUNS.name)).toBe('١٤٩ اسمًا');
    expect(count(100, NOUNS.name)).toBe('١٠٠ اسم');
    expect(count(110, NOUNS.person)).toBe('١١٠ أشخاص');
    expect(count(0, NOUNS.name, 'لا أحد')).toBe('لا أحد');
  });
});
