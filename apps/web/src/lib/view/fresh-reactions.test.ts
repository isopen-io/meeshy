import { describe, expect, test } from 'bun:test';

import { nextFreshReactions } from './fresh-reactions';

describe('la capsule de réaction nouvelle', () => {
  test('rien n’est nouveau au premier rendu', () => {
    expect([...nextFreshReactions(null, 'm1', ['👍', '🔥']).fresh]).toEqual([]);
  });

  test('un emoji qui apparaît ensuite est nouveau, les autres non', () => {
    const first = nextFreshReactions(null, 'm1', ['👍']);
    expect([...nextFreshReactions(first, 'm1', ['👍', '🔥']).fresh]).toEqual(['🔥']);
  });

  test('une rangée recyclée pour un autre message ne rejoue rien', () => {
    const first = nextFreshReactions(null, 'm1', ['👍']);
    expect([...nextFreshReactions(first, 'm2', ['👍', '🔥']).fresh]).toEqual([]);
  });

  test('un emoji retiré cesse d’être nouveau, et redevient nouveau s’il revient', () => {
    const first = nextFreshReactions(null, 'm1', ['👍']);
    const added = nextFreshReactions(first, 'm1', ['👍', '🔥']);
    const removed = nextFreshReactions(added, 'm1', ['👍']);
    expect([...removed.fresh]).toEqual([]);
    expect([...nextFreshReactions(removed, 'm1', ['👍', '🔥']).fresh]).toEqual(['🔥']);
  });

  test('un compte qui change sans emoji nouveau garde la même mémoire', () => {
    const first = nextFreshReactions(null, 'm1', ['👍']);
    expect(nextFreshReactions(first, 'm1', ['👍'])).toBe(first);
  });
});
