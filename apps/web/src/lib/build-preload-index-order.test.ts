import { describe, expect, test } from 'bun:test';

import { sortedPreloadIndexLists } from './build-preload-index-order';

describe('sortedPreloadIndexLists — une liste de préchargement est un ensemble, rangé dans l’ordre de la table (#25546)', () => {
  test('range chaque liste d’indices en ordre croissant', () => {
    expect(sortedPreloadIndexLists('a(()=>import("./x.js"),__vite__mapDeps([12,3,40,7]))')).toBe(
      'a(()=>import("./x.js"),__vite__mapDeps([3,7,12,40]))',
    );
  });

  test('compare les indices comme des nombres, jamais comme des chaînes', () => {
    expect(sortedPreloadIndexLists('__vite__mapDeps([100,9,20])')).toBe('__vite__mapDeps([9,20,100])');
  });

  test('traite chaque appel du chunk, sans fusionner leurs listes', () => {
    expect(sortedPreloadIndexLists('f(__vite__mapDeps([2,1]));g(__vite__mapDeps([5,4,0]))')).toBe(
      'f(__vite__mapDeps([1,2]));g(__vite__mapDeps([0,4,5]))',
    );
  });

  test('garde la longueur du code : seul l’ordre change, jamais le contenu', () => {
    const code = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/a.js","assets/b.js"])))=>i.map(i=>d[i]);h(__vite__mapDeps([1,0]))';
    const sorted = sortedPreloadIndexLists(code);
    expect(sorted.length).toBe(code.length);
    expect(sorted).toContain('m.f=["assets/a.js","assets/b.js"]');
    expect(sorted).toContain('h(__vite__mapDeps([0,1]))');
  });

  test('laisse intact un code sans liste, et une liste vide', () => {
    expect(sortedPreloadIndexLists('export const x=1;')).toBe('export const x=1;');
    expect(sortedPreloadIndexLists('__vite__mapDeps([])')).toBe('__vite__mapDeps([])');
  });
});
