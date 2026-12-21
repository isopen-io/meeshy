import { describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import type { RelationEligibility, RelationLink } from '@/lib/api/relations';

import { FRIENDS_DOOR_ROTATION_MS, friendsDoorSignalAt, friendsDoorSignals, type FriendsDoorRequest } from './friends-door-signals';

/**
 * CE QUI M'ATTEND DANS MES CERCLES, SUR LE BOUTON AMIS (#22738) — une liste de niveaux, du plus élevé au plus bas,
 * sans doublon ; la pastille en montre un à la fois et change toutes les trois secondes.
 */

const link = (effectiveLevel: RelationLevel, eligibleFor: RelationEligibility | null, canRaise?: boolean): RelationLink => ({
  userId: `u-${effectiveLevel}-${eligibleFor ?? 'none'}`,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor,
  ...(canRaise === undefined ? {} : { canRaise }),
});

const FRIEND_REQUEST: FriendsDoorRequest = {};
const none = { requests: [], links: [], unreadAcquaintances: 0 } as const;

describe('les niveaux que la porte « Amis » signale', () => {
  test('rien n’attend : aucune pastille', () => {
    expect(friendsDoorSignals(none)).toEqual([]);
  });

  test('une demande d’ami reçue, sans cran : Ami', () => {
    expect(friendsDoorSignals({ ...none, requests: [FRIEND_REQUEST] })).toEqual(['FRIEND']);
  });

  test('une demande de montée dit le cran qu’elle vise', () => {
    expect(friendsDoorSignals({ ...none, requests: [{ targetLevel: 'CLOSE' }] })).toEqual(['CLOSE']);
    expect(friendsDoorSignals({ ...none, requests: [{ targetLevel: 'BLOOD' }] })).toEqual(['BLOOD']);
    expect(friendsDoorSignals({ ...none, requests: [{ targetLevel: 'ACQUAINTANCE' }] })).toEqual(['ACQUAINTANCE']);
  });

  test('un lien éligible au Proche ou au Sang le signale', () => {
    expect(friendsDoorSignals({ ...none, links: [link('FRIEND', 'CLOSE')] })).toEqual(['CLOSE']);
    expect(friendsDoorSignals({ ...none, links: [link('CLOSE', 'BLOOD')] })).toEqual(['BLOOD']);
  });

  test('un lien sans éligibilité, ou dont la passerelle ferme la montée, ne signale rien', () => {
    expect(friendsDoorSignals({ ...none, links: [link('FRIEND', null), link('FRIEND', 'CLOSE', false)] })).toEqual([]);
    expect(friendsDoorSignals({ ...none, links: [link('FRIEND', 'CLOSE', true)] })).toEqual(['CLOSE']);
  });

  test('une éligibilité déjà atteinte ne signale rien', () => {
    expect(friendsDoorSignals({ ...none, links: [link('CLOSE', 'CLOSE'), link('BLOOD', 'BLOOD')] })).toEqual([]);
  });

  test('une promotion en Connaissance non lue : Connaissance ; lue, rien', () => {
    expect(friendsDoorSignals({ ...none, unreadAcquaintances: 2 })).toEqual(['ACQUAINTANCE']);
    expect(friendsDoorSignals({ ...none, unreadAcquaintances: 0 })).toEqual([]);
    expect(friendsDoorSignals({ ...none, unreadAcquaintances: Number.NaN })).toEqual([]);
  });

  test('du niveau le plus élevé au plus bas, une fois chacun, quel que soit l’ordre d’arrivée', () => {
    const signals = friendsDoorSignals({
      requests: [FRIEND_REQUEST, { targetLevel: 'CLOSE' }, FRIEND_REQUEST],
      links: [link('FRIEND', 'CLOSE'), link('CLOSE', 'BLOOD')],
      unreadAcquaintances: 1,
    });
    expect(signals).toEqual(['BLOOD', 'CLOSE', 'FRIEND', 'ACQUAINTANCE']);
  });
});

describe('la rotation de la pastille', () => {
  test('trois secondes par niveau', () => {
    expect(FRIENDS_DOOR_ROTATION_MS).toBe(3000);
  });

  test('aucun signal : rien à montrer', () => {
    expect(friendsDoorSignalAt([], 0)).toBeNull();
    expect(friendsDoorSignalAt([], 7)).toBeNull();
  });

  test('un seul signal : toujours lui', () => {
    expect([0, 1, 2, 9].map((turn) => friendsDoorSignalAt(['CLOSE'], turn))).toEqual(['CLOSE', 'CLOSE', 'CLOSE', 'CLOSE']);
  });

  test('plusieurs signaux : chacun son tour, du plus élevé au plus bas, puis on recommence', () => {
    const signals = ['BLOOD', 'FRIEND', 'ACQUAINTANCE'] as const;
    expect([0, 1, 2, 3, 4].map((turn) => friendsDoorSignalAt(signals, turn))).toEqual(['BLOOD', 'FRIEND', 'ACQUAINTANCE', 'BLOOD', 'FRIEND']);
  });

  test('la liste raccourcit en cours de route : le tour retombe dans la liste', () => {
    expect(friendsDoorSignalAt(['BLOOD', 'FRIEND'], 5)).toBe('FRIEND');
    expect(friendsDoorSignalAt(['BLOOD'], 5)).toBe('BLOOD');
    expect(friendsDoorSignalAt(['BLOOD', 'FRIEND'], -1)).toBe('BLOOD');
  });
});
