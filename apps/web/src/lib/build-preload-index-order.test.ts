import { describe, expect, test } from 'bun:test';

import { gzipSync } from 'node:zlib';

import {
  factoredPreloadDirectory,
  lighterPreloadIndexLists,
  preloadTableByCoOccurrence,
  rangedPreloadIndexLists,
  sortedPreloadIndexLists,
} from './build-preload-index-order';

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

/** Exécute le chunk : chaque `r<n>(…, deps)` rend les fichiers que l'appel `n` préchargerait. */
const executedLists = (code: string, calls: number): readonly (readonly string[])[] => {
  const seen: (readonly string[])[] = [];
  const hosts = Object.fromEntries(Array.from({ length: calls }, (_, at) => [`r${at}`, (_load: unknown, deps: readonly string[]) => seen.push([...deps])]));
  new Function(...Object.keys(hosts), code)(...Object.values(hosts));
  return seen;
};

describe('rangedPreloadIndexLists — une suite d’indices voisins s’écrit par ses deux bouts (#25658)', () => {
  const table = Array.from({ length: 12 }, (_, at) => `assets/f${at}.js`);
  const lists = [[0, 1, 2, 3, 4, 5, 9], [2, 3], [7], [], [0, 2, 4, 5, 6, 7, 8, 10, 11]];

  test('chaque appel précharge exactement les mêmes fichiers, dans le même ordre', () => {
    const code = chunkOf(table, lists);
    expect(executedLists(rangedPreloadIndexLists(code), lists.length)).toEqual(executedLists(code, lists.length));
  });

  test('une suite de trois indices voisins ou plus s’écrit « début-fin » ; une paire et un isolé restent tels quels', () => {
    const code = rangedPreloadIndexLists(chunkOf(table, lists));
    expect(code).toContain('__vite__mapDeps("0-5,9")');
    expect(code).toContain('__vite__mapDeps("2,3")');
    expect(code).toContain('__vite__mapDeps("7")');
    expect(code).toContain('__vite__mapDeps("")');
    expect(code).toContain('__vite__mapDeps("0,2,4-8,10,11")');
  });

  test('le chunk raccourcit, et un découpage voisin ne fait qu’allonger une suite', () => {
    const routes = Array.from({ length: 20 }, () => Array.from({ length: 100 }, (_, at) => at));
    const wide = Array.from({ length: 101 }, (_, at) => `assets/f${at}.js`);
    const before = chunkOf(wide, routes);
    const split = chunkOf(wide, routes.map(() => Array.from({ length: 101 }, (_, at) => at)));
    expect(rangedPreloadIndexLists(before).length).toBeLessThan(before.length);
    expect(rangedPreloadIndexLists(before)).toContain('__vite__mapDeps("0-99")');
    expect(split.length - before.length).toBe(routes.length * ',100'.length);
    expect(rangedPreloadIndexLists(split).length - rangedPreloadIndexLists(before).length).toBe(routes.length);
  });

  test('laisse intact un code sans liste', () => {
    expect(rangedPreloadIndexLists('export const x=1;')).toBe('export const x=1;');
  });

  test('refuse un chunk dont la table ne se lit pas comme Vite l’écrit : il préchargerait des indices', () => {
    expect(() => rangedPreloadIndexLists('const __vite__mapDeps=(i)=>i;f(__vite__mapDeps([1,2,3]))')).toThrow();
  });
});

describe('lighterPreloadIndexLists — un chunk aux listes courtes garde la forme de Vite (#25658)', () => {
  const gzipped = (code: string): number => gzipSync(code, { level: 9 }).length;

  test('un chunk à une liste courte n’embarque pas le décodeur', () => {
    const short = chunkOf(['assets/a.js', 'assets/b.js'], [[0, 1]]);
    expect(lighterPreloadIndexLists(short, gzipped)).toBe(short);
  });

  test('l’entrée, aux listes longues, prend les suites', () => {
    const wide = Array.from({ length: 300 }, (_, at) => `assets/f${at}.js`);
    const entry = chunkOf(wide, Array.from({ length: 40 }, (_, route) => Array.from({ length: 120 }, (_, at) => (route * 3 + at) % 300).sort((left, right) => left - right)));
    const lighter = lighterPreloadIndexLists(entry, gzipped);
    expect(lighter).not.toContain('__vite__mapDeps([');
    expect(lighter).toContain('__vite__mapDeps("');
    expect(gzipped(lighter)).toBeLessThan(gzipped(entry));
  });
});

describe('factoredPreloadDirectory — le dossier commun des noms s’écrit une fois (#25668)', () => {
  const table = Array.from({ length: 12 }, (_, at) => `assets/f${at}-AbC${at}x_9.js`);
  const lists = [[0, 1, 2, 3, 4, 5, 9], [2, 3], [7], [], [0, 2, 4, 5, 6, 7, 8, 10, 11]];

  test('chaque appel précharge exactement les mêmes fichiers, dans le même ordre, sous les deux formes de liste', () => {
    const code = chunkOf(table, lists);
    expect(executedLists(factoredPreloadDirectory(code), lists.length)).toEqual(executedLists(code, lists.length));
    expect(executedLists(factoredPreloadDirectory(rangedPreloadIndexLists(code)), lists.length)).toEqual(executedLists(code, lists.length));
  });

  test('la table ne porte plus le dossier ; il est rendu à chaque nom à la première lecture', () => {
    const code = factoredPreloadDirectory(chunkOf(['assets/a-1.js', 'assets/b-2.css'], [[0, 1]]));
    expect(code).toContain('m.f=["a-1.js","b-2.css"].map(f=>"assets/"+f)');
    expect(tableOf(code)).toEqual(['a-1.js', 'b-2.css']);
  });

  test('laisse intacte une table sans dossier commun à tous ses noms', () => {
    const mixed = chunkOf(['assets/a.js', 'fonts/b.woff2'], [[0, 1]]);
    expect(factoredPreloadDirectory(mixed)).toBe(mixed);
    const bare = chunkOf(['a.js', 'b.js'], [[0, 1]]);
    expect(factoredPreloadDirectory(bare)).toBe(bare);
  });

  test('laisse intact un code sans table', () => {
    expect(factoredPreloadDirectory('export const x=1;')).toBe('export const x=1;');
  });
});

describe('lighterPreloadIndexLists — le dossier commun se factorise quand gzip y gagne (#25668)', () => {
  const gzipped = (code: string): number => gzipSync(code, { level: 9 }).length;

  test('une table longue perd son dossier, et précharge les mêmes fichiers', () => {
    const wide = Array.from({ length: 300 }, (_, at) => `assets/f${at}-${(at * 7919).toString(36)}.js`);
    const lists = Array.from({ length: 40 }, (_, route) => Array.from({ length: 120 }, (_, at) => (route * 3 + at) % 300).sort((left, right) => left - right));
    const entry = chunkOf(wide, lists);
    const lighter = lighterPreloadIndexLists(entry, gzipped);
    expect(tableOf(lighter)[0]).toBe('f0-0.js');
    expect(gzipped(lighter)).toBeLessThan(gzipped(rangedPreloadIndexLists(entry)));
    expect(executedLists(lighter, lists.length)).toEqual(executedLists(entry, lists.length));
  });
});
