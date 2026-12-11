import { describe, expect, test } from 'bun:test';

import { createKnownPeopleStore, type ObservedPerson } from './known-people-store';

const ring = (item: string) => ({ pack: 'meeshy-rings', item, origin: 'builtin' as const, contract: null });

const ada = (overrides: Partial<ObservedPerson> = {}): ObservedPerson => ({
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  username: 'ada',
  displayName: 'Ada',
  avatar: 'https://cdn.test/ada.png',
  ring: ring('aurore'),
  identityVersion: 'v1',
  ...overrides,
});

describe('le cache de personnes du web (#23240, loi de KnownPeopleCache)', () => {
  test('une personne vue se relit par son identifiant et par son pseudo, contour compris', () => {
    const store = createKnownPeopleStore();
    store.remember([ada()]);
    expect(store.person('aaaaaaaaaaaaaaaaaaaaaaaa')).toMatchObject({ username: 'ada', displayName: 'Ada', ring: ring('aurore'), identityVersion: 'v1' });
    expect(store.personByUsername(' ADA ')?.id).toBe('aaaaaaaaaaaaaaaaaaaaaaaa');
  });

  test('une version différente remplace l’entrée ENTIÈRE : un contour retiré disparaît', () => {
    const store = createKnownPeopleStore();
    store.remember([ada()]);
    store.remember([{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'ada', displayName: 'Ada L.', avatar: null, identityVersion: 'v2' }]);
    expect(store.person('aaaaaaaaaaaaaaaaaaaaaaaa')).toMatchObject({ displayName: 'Ada L.', avatar: null, ring: null, identityVersion: 'v2' });
  });

  test('une observation sans version garde ce qu’elle ne porte pas, et oublie la version si elle change l’identité', () => {
    const store = createKnownPeopleStore();
    store.remember([ada()]);
    store.remember([{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'ada' }]);
    expect(store.person('aaaaaaaaaaaaaaaaaaaaaaaa')).toMatchObject({ displayName: 'Ada', ring: ring('aurore'), identityVersion: 'v1' });
    store.remember([{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'ada', displayName: 'Ada Lovelace' }]);
    expect(store.person('aaaaaaaaaaaaaaaaaaaaaaaa')).toMatchObject({ displayName: 'Ada Lovelace', ring: ring('aurore'), identityVersion: null });
  });

  test('ne demande que les identités inconnues ou d’une autre version', () => {
    const store = createKnownPeopleStore();
    store.remember([ada()]);
    const refs = [
      { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', identityVersion: 'v1' },
      { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', identityVersion: 'v1' },
      { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', identityVersion: 'v1' },
    ];
    expect(store.idsNeedingIdentity(refs)).toEqual(['bbbbbbbbbbbbbbbbbbbbbbbb']);
    expect(store.idsNeedingIdentity([{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', identityVersion: 'v2' }])).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa']);
  });

  test('borné : la personne vue le moins récemment part la première', () => {
    const store = createKnownPeopleStore({ capacity: 2 });
    store.remember([ada({ id: 'a', username: 'a' }), ada({ id: 'b', username: 'b' })]);
    store.remember([ada({ id: 'a', username: 'a' })]);
    store.remember([ada({ id: 'c', username: 'c' })]);
    expect(store.person('b')).toBeNull();
    expect(store.person('a')).not.toBeNull();
    expect(store.person('c')).not.toBeNull();
  });

  test('restaurer ne remplace jamais ce qui a été vu depuis, et vider oublie tout', () => {
    const store = createKnownPeopleStore();
    store.remember([ada({ displayName: 'Ada fraîche', identityVersion: 'v2' })]);
    store.restore([{ ...ada(), ring: ring('aurore'), username: 'ada', displayName: 'Ada ancienne', avatar: null, identityVersion: 'v1' }, { id: 'z', username: 'zed', displayName: null, avatar: null, ring: null, identityVersion: null }]);
    expect(store.person('aaaaaaaaaaaaaaaaaaaaaaaa')?.displayName).toBe('Ada fraîche');
    expect(store.person('z')?.username).toBe('zed');
    store.clear();
    expect(store.entries()).toEqual([]);
  });

  test('prévient ses abonnés quand une identité change, pas quand elle est revue à l’identique', () => {
    const store = createKnownPeopleStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.remember([ada()]);
    store.remember([ada()]);
    expect(calls).toBe(1);
  });
});
