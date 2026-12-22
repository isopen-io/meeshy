import { describe, expect, test } from 'bun:test';

import { preloadTableByCoOccurrence, sortedPreloadIndexLists } from './build-preload-index-order';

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

const chunkOf = (table: readonly string[], lists: readonly (readonly number[])[]): string =>
  `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=[${table.map((name) => `"${name}"`).join(',')}])))=>i.map(i=>d[i]);` +
  lists.map((list, at) => `r${at}(()=>import("./s${at}.js"),__vite__mapDeps([${list.join(',')}]));`).join('');

const tableOf = (code: string): readonly string[] => [...(/m\.f=\[([^\]]*)\]/.exec(code)?.[1] ?? '').matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? '');

const resolvedLists = (code: string): readonly (readonly string[])[] => {
  const table = tableOf(code);
  return [...code.matchAll(/__vite__mapDeps\(\[([\d,]*)\]\)/g)].map((match) =>
    (match[1] === '' ? [] : (match[1] ?? '').split(',').map(Number)).map((index) => table[index] ?? '?').sort(),
  );
};

describe('preloadTableByCoOccurrence — la table range ensemble les noms que les mêmes routes préchargent (#21663)', () => {
  const table = ['assets/a.js', 'assets/b.js', 'assets/c.js', 'assets/d.js', 'assets/e.js'];
  const lists = [[4, 0, 2], [0, 4], [3, 1]];

  test('chaque appel précharge exactement les mêmes fichiers qu’avant', () => {
    const code = chunkOf(table, lists);
    expect(resolvedLists(preloadTableByCoOccurrence(code))).toEqual(resolvedLists(code));
  });

  test('la table garde les mêmes noms, chacun une fois', () => {
    expect([...tableOf(preloadTableByCoOccurrence(chunkOf(table, lists)))].sort()).toEqual(table);
  });

  test('la table part du nom le plus préchargé et enchaîne ceux qui partagent le plus de listes ; chaque liste reste croissante', () => {
    const code = preloadTableByCoOccurrence(chunkOf(table, lists));
    const indexLists = [...code.matchAll(/__vite__mapDeps\(\[([\d,]*)\]\)/g)].map((match) => match[1]);
    expect(indexLists).toEqual(['0,1,2', '0,1', '3,4']);
    expect(tableOf(code)).toEqual(['assets/a.js', 'assets/e.js', 'assets/c.js', 'assets/b.js', 'assets/d.js']);
  });

  test('un nom qu’aucune liste ne cite passe en fin de table', () => {
    expect(tableOf(preloadTableByCoOccurrence(chunkOf(['assets/z.js', 'assets/y.js'], [[1]])))).toEqual(['assets/y.js', 'assets/z.js']);
  });

  test('laisse intact un code sans table', () => {
    expect(preloadTableByCoOccurrence('export const x=1;')).toBe('export const x=1;');
  });

  test('refuse un appel qu’il ne sait pas relire, plutôt que de désaccorder la table et les indices', () => {
    const code = `${chunkOf(table, lists)}q(__vite__mapDeps(dyn));`;
    expect(() => preloadTableByCoOccurrence(code)).toThrow();
  });
});
