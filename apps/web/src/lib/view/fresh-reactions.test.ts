import { describe, expect, test } from 'bun:test';

import { nextFreshReactions } from './fresh-reactions';

const impactsOf = (memory: ReturnType<typeof nextFreshReactions>) => [...memory.impacts];

describe('l’impact d’une réaction', () => {
  const first = nextFreshReactions(null, 'm1', [['👍', 1]]);

  test('rien ne bouge au premier rendu : ouvrir ou faire défiler le fil ne rejoue rien', () => {
    expect(impactsOf(nextFreshReactions(null, 'm1', [['👍', 2], ['🔥', 1]]))).toEqual([]);
  });

  test('un emoji qui apparaît tombe et tremble, les autres non', () => {
    expect(impactsOf(nextFreshReactions(first, 'm1', [['👍', 1], ['🔥', 1]]))).toEqual([['🔥', 'land']]);
  });

  test('chaque réaction de plus sur une pastille posée rejoue l’impact', () => {
    const second = nextFreshReactions(first, 'm1', [['👍', 2]]);
    const third = nextFreshReactions(second, 'm1', [['👍', 3]]);
    expect(impactsOf(second)).toEqual([['👍', 'hit-a']]);
    expect(impactsOf(third)).toEqual([['👍', 'hit-b']]);
  });

  test('un compte qui baisse ne rejoue rien', () => {
    const more = nextFreshReactions(first, 'm1', [['👍', 2]]);
    expect(impactsOf(nextFreshReactions(more, 'm1', [['👍', 1]]))).toEqual([['👍', 'hit-a']]);
    const settled = nextFreshReactions(null, 'm1', [['👍', 2]]);
    expect(impactsOf(nextFreshReactions(settled, 'm1', [['👍', 1]]))).toEqual([]);
  });

  test('une rangée recyclée pour un autre message ne rejoue rien', () => {
    expect(impactsOf(nextFreshReactions(first, 'm2', [['👍', 1], ['🔥', 1]]))).toEqual([]);
  });

  test('un emoji retiré puis remis tombe de nouveau', () => {
    const added = nextFreshReactions(first, 'm1', [['👍', 1], ['🔥', 1]]);
    const removed = nextFreshReactions(added, 'm1', [['👍', 1]]);
    expect(impactsOf(removed)).toEqual([]);
    expect(impactsOf(nextFreshReactions(removed, 'm1', [['👍', 1], ['🔥', 1]]))).toEqual([['🔥', 'land']]);
  });

  test('l’écho du serveur, au même compte, garde la même mémoire', () => {
    expect(nextFreshReactions(first, 'm1', [['👍', 1]])).toBe(first);
  });
});
