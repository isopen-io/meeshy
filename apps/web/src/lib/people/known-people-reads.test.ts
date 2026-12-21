import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { knownPersonByIdInConversations, knownPersonOrCached } from '@/lib/profile/known-people-cache';

import { knownPeople } from './known-people-instance';
import { knownRingOf } from './known-people-reads';

const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ring = { pack: 'meeshy-rings', item: 'aurore', origin: 'builtin' as const, contract: null };

afterEach(() => knownPeople.clear());

describe('une surface qui n’a qu’un identifiant lit le cache de personnes (#23240)', () => {
  test('par identifiant, quand la liste des conversations ne porte pas la personne', () => {
    knownPeople.remember([{ id: ADA, username: 'ada', displayName: 'Ada', avatar: 'ada.png', ring, identityVersion: 'v1' }]);
    expect(knownPersonByIdInConversations(new QueryClient(), ADA)).toEqual({ username: 'ada', displayName: 'Ada', avatar: 'ada.png', id: ADA });
  });

  test('par pseudo, pour l’amorce d’une fiche', () => {
    knownPeople.remember([{ id: ADA, username: 'ada', displayName: 'Ada', avatar: null, identityVersion: 'v1' }]);
    expect(knownPersonOrCached(new QueryClient(), 'ADA')?.id).toBe(ADA);
  });

  test('le contour d’un auteur que la charge ne porte pas', () => {
    knownPeople.remember([{ id: ADA, username: 'ada', ring, identityVersion: 'v1' }]);
    expect(knownRingOf(ADA)).toEqual(ring);
    expect(knownRingOf(undefined)).toBeNull();
    expect(knownRingOf('inconnu')).toBeNull();
  });
});
