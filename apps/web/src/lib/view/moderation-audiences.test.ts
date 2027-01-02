import { describe, expect, test } from 'bun:test';

import { moderationAudiences } from './moderation-audiences';

/** #26974 — les niveaux offerts à la modération depuis l'audience SERVIE : jamais plus larges, jamais le niveau courant. */
describe('moderationAudiences', () => {
  const cases = [
    ['PUBLIC', ['ACQUAINTANCES', 'FRIENDS', 'CLOSE', 'BLOOD', 'COMMUNITY', 'PRIVATE']],
    ['ACQUAINTANCES', ['CLOSE', 'BLOOD', 'PRIVATE']],
    ['FRIENDS', ['CLOSE', 'BLOOD', 'PRIVATE']],
    ['CLOSE', ['BLOOD', 'PRIVATE']],
    ['BLOOD', ['PRIVATE']],
    ['COMMUNITY', ['PRIVATE']],
    ['EXCEPT', ['PRIVATE']],
    ['ONLY', ['PRIVATE']],
    ['PRIVATE', []],
    ['INCONNUE', []],
    [null, []],
    [undefined, []],
  ] as const;
  for (const [served, offered] of cases) {
    test(String(served), () => expect(moderationAudiences(served)).toEqual([...offered]));
  }
});
