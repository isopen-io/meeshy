import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { purgeAccountLocalData } from '@/lib/api/accounts';

import { forgetRecentSearch, parseRecentSearches, readRecentSearches, recentSearchesKey, rememberRecentSearch, writeRecentSearches } from './recent-searches';

const memory = (): SafeStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
};

describe('les recherches récentes, comme GlobalSearchView iOS', () => {
  test('la plus récente en tête, sans doublon, huit au plus', () => {
    const list = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'].reduce<readonly string[]>((acc, q) => rememberRecentSearch(acc, q), []);
    expect(list[0]).toBe('h8');
    expect(rememberRecentSearch(list, 'zz').length).toBe(8);
    expect(rememberRecentSearch(list, 'zz').includes('a1')).toBe(false);
    expect(rememberRecentSearch(list, 'c3')).toEqual(['c3', 'h8', 'g7', 'f6', 'e5', 'd4', 'b2', 'a1']);
  });

  test('une requête se mémorise rognée, et une requête de moins de deux caractères ne se mémorise pas', () => {
    expect(rememberRecentSearch([], '  lina  ')).toEqual(['lina']);
    expect(rememberRecentSearch(['lina'], ' x ')).toEqual(['lina']);
  });

  test('on en retire une', () => {
    expect(forgetRecentSearch(['a1', 'b2'], 'a1')).toEqual(['b2']);
  });

  test('la mémoire se relit depuis l’appareil et ignore ce qui n’est pas une liste de chaînes', () => {
    const storage = memory();
    writeRecentSearches('a1', ['lina', 'deploiement'], storage);
    expect(readRecentSearches('a1', storage)).toEqual(['lina', 'deploiement']);
    expect(parseRecentSearches('{"x":1}')).toEqual([]);
    expect(parseRecentSearches('pas du json')).toEqual([]);
    expect(parseRecentSearches('["ok", 3, "aussi"]')).toEqual(['ok', 'aussi']);
  });

  test('chaque compte a sa mémoire : B ne lit pas ce que A a cherché', () => {
    const storage = memory();
    writeRecentSearches('a1', ['projet secret'], storage);
    expect(recentSearchesKey('a1')).toBe('meeshy.search.recent.u_a1');
    expect(readRecentSearches('b2', storage)).toEqual([]);
  });

  test('sans compte, rien ne se lit ni ne s’écrit', () => {
    const storage = memory();
    writeRecentSearches(null, ['lina'], storage);
    writeRecentSearches('a1', ['kwame'], storage);
    expect(readRecentSearches(null, storage)).toEqual([]);
  });

  test('la déconnexion de A efface sa mémoire, jamais celle de B', () => {
    const values = new Map<string, string>([[recentSearchesKey('a1'), '["x1"]'], [recentSearchesKey('b2'), '["y2"]']]);
    purgeAccountLocalData({ storage: { removeItem: (key) => void values.delete(key) }, userId: 'a1', keys: [...values.keys()] });
    expect([...values.keys()]).toEqual([recentSearchesKey('b2')]);
  });
});
