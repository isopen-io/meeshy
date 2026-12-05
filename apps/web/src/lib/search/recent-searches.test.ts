import { describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { RECENT_SEARCHES_KEY, forgetRecentSearch, parseRecentSearches, readRecentSearches, rememberRecentSearch, writeRecentSearches } from './recent-searches';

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

  test('la mémoire se relit depuis l’appareil, sous une clé versionnée, et ignore ce qui n’est pas une liste de chaînes', () => {
    const storage = memory();
    expect(RECENT_SEARCHES_KEY).toMatch(/\.v\d+$/);
    writeRecentSearches(['lina', 'deploiement'], storage);
    expect(readRecentSearches(storage)).toEqual(['lina', 'deploiement']);
    expect(parseRecentSearches('{"x":1}')).toEqual([]);
    expect(parseRecentSearches('pas du json')).toEqual([]);
    expect(parseRecentSearches('["ok", 3, "aussi"]')).toEqual(['ok', 'aussi']);
  });
});
