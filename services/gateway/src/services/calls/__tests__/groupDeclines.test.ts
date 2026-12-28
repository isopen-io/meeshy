import { describe, expect, it } from '@jest/globals';
import { GROUP_DECLINE_TTL_MS, GroupDeclines, leaveIsRefusal } from '../groupDeclines';

describe('GroupDeclines — le refus d’un appel de groupe, retenu le temps de sa sonnerie (#26465)', () => {
  const clock = () => {
    const time = { now: 1_000 };
    return { time, read: () => time.now };
  };

  it('retient qui a refusé quel appel, et personne d’autre', () => {
    const declines = new GroupDeclines();
    declines.note('appel-1', 'marie');

    expect(declines.has('appel-1', 'marie')).toBe(true);
    expect(declines.has('appel-1', 'paul')).toBe(false);
    expect(declines.has('appel-2', 'marie')).toBe(false);
  });

  it('l’oublie à l’échéance, sans attendre un autre refus', () => {
    const { time, read } = clock();
    const declines = new GroupDeclines(read);
    declines.note('appel-1', 'marie');

    time.now += GROUP_DECLINE_TTL_MS - 1;
    expect(declines.has('appel-1', 'marie')).toBe(true);
    time.now += 1;
    expect(declines.has('appel-1', 'marie')).toBe(false);
  });

  it('libère la mémoire des refus échus au refus suivant', () => {
    const { time, read } = clock();
    const declines = new GroupDeclines(read);
    Array.from({ length: 50 }, (_, i) => declines.note(`appel-${i}`, 'marie'));
    time.now += GROUP_DECLINE_TTL_MS;

    declines.note('appel-neuf', 'marie');

    expect(declines.size).toBe(1);
  });

  it('ne dépasse jamais sa capacité : les plus anciens cèdent, et répéter un refus n’en prend pas une seconde place', () => {
    const declines = new GroupDeclines(Date.now, 3);
    ['a', 'b', 'c', 'a', 'd', 'd'].forEach((callId) => declines.note(callId, 'marie'));

    expect(declines.size).toBe(3);
    expect(['a', 'b', 'c', 'd'].filter((callId) => declines.has(callId, 'marie'))).toEqual(['a', 'c', 'd']);
  });

  it('l’oublie quand on fait sonner la personne de nouveau', () => {
    const declines = new GroupDeclines();
    declines.note('appel-1', 'marie');

    declines.forget('appel-1', 'marie');

    expect(declines.has('appel-1', 'marie')).toBe(false);
  });
});

describe('leaveIsRefusal', () => {
  it.each([
    ['un refus depuis une ligne qui sonne', 'rejected', { role: 'participant', answeredAt: null }, true],
    ['un départ sans raison', undefined, { role: 'participant', answeredAt: null }, false],
    ['une ligne qui a décroché', 'rejected', { role: 'participant', answeredAt: new Date() }, false],
    ['l’initiateur de l’appel', 'rejected', { role: 'initiator', answeredAt: null }, false],
    ['aucune ligne', 'rejected', null, false],
  ] as const)('%s', (_label, reason, line, expected) => {
    expect(leaveIsRefusal(reason, line)).toBe(expected);
  });
});
