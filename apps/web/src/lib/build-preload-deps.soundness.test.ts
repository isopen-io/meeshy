import { describe, expect, test } from 'bun:test';

import { loadedPreloadDeps } from './build-preload-deps';

/**
 * CE QUE LA RÈGLE RETIRE D'UNE LISTE DE PRÉCHARGEMENT EST DÉJÀ CHARGÉ, SUR TOUS LES CHEMINS (#24828) — caractérisation
 * écrite par la QA contre `loadedPreloadDeps`, par sa seule API (`capture` + `resolveDependencies`). L'oracle ne lit
 * pas la règle : il énumère les chemins d'exécution d'un paquet (une entrée, puis des `import` statiques et des
 * `import()`), et tient pour chargé avant l'hôte ce qui l'est sur CHACUN d'eux. Une feuille `.css` n'est jamais
 * retirée : son retrait la ferait manquer, pas seulement arriver plus tard.
 */
type FakeChunk = { readonly type: 'chunk'; readonly imports: readonly string[]; readonly dynamicImports: readonly string[]; readonly isEntry: boolean };
type Bundle = Readonly<Record<string, FakeChunk>>;
type Reach = ReadonlySet<string> | 'unreachable';

const chunk = (imports: readonly string[] = [], dynamicImports: readonly string[] = []): FakeChunk => ({ type: 'chunk', imports, dynamicImports, isEntry: false });
const entry = (imports: readonly string[] = [], dynamicImports: readonly string[] = []): FakeChunk => ({ ...chunk(imports, dynamicImports), isEntry: true });

const resolveIn = (bundle: Bundle, host: string, deps: readonly string[], hostType: 'js' | 'html' = 'js') => {
  const preload = loadedPreloadDeps();
  preload.capture(bundle);
  return preload.resolveDependencies('assets/target.js', [...deps], { hostId: host, hostType });
};

const staticClosure = (bundle: Bundle, from: string): ReadonlySet<string> => {
  const walk = (pending: readonly string[], seen: ReadonlySet<string>): ReadonlySet<string> => {
    const [head, ...rest] = pending;
    if (head === undefined) return seen;
    if (seen.has(head)) return walk(rest, seen);
    return walk([...rest, ...(bundle[head]?.imports ?? [])], new Set([...seen, head]));
  };
  return walk([from], new Set());
};

/** Ce qui est chargé avant que `host` s'exécute, sur TOUS les chemins depuis une entrée (plus grand point fixe). */
const guaranteedBefore = (bundle: Bundle): ReadonlyMap<string, Reach> => {
  const names = Object.keys(bundle);
  const importersOf = (file: string) => names.filter((name) => [...bundle[name]!.imports, ...bundle[name]!.dynamicImports].includes(file));
  const step = (current: ReadonlyMap<string, Reach>) =>
    new Map(
      names.map((name): readonly [string, Reach] => {
        if (bundle[name]!.isEntry) return [name, staticClosure(bundle, name)];
        const known = importersOf(name)
          .map((importer) => current.get(importer))
          .filter((value): value is ReadonlySet<string> => value !== undefined && value !== 'unreachable');
        if (known.length === 0) return [name, 'unreachable'];
        const shared = [...known[0]!].filter((file) => known.every((set) => set.has(file)));
        return [name, new Set([...staticClosure(bundle, name), ...shared])];
      }),
    );
  const same = (a: ReadonlyMap<string, Reach>, b: ReadonlyMap<string, Reach>) =>
    names.every((name) => {
      const x = a.get(name);
      const y = b.get(name);
      if (x === 'unreachable' || y === 'unreachable') return x === y;
      return x !== undefined && y !== undefined && x.size === y.size && [...x].every((file) => y.has(file));
    });
  const settle = (current: ReadonlyMap<string, Reach>, rounds: number): ReadonlyMap<string, Reach> => {
    const next = step(current);
    return same(current, next) || rounds > 4 * names.length ? next : settle(next, rounds + 1);
  };
  return settle(new Map(names.map((name): readonly [string, Reach] => [name, 'unreachable'])), 0);
};

const randomStream = (seed: number, count: number): readonly number[] =>
  Array.from({ length: count }).reduce<{ readonly state: number; readonly out: readonly number[] }>(
    ({ state, out }) => {
      const next = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
      return { state: next, out: [...out, ((next ^ (next >>> 13)) >>> 0) / 4294967296] };
    },
    { state: seed >>> 0, out: [] },
  ).out;

/** Un paquet aléatoire : imports statiques vers l'aval (pas de cycle statique), `import()` n'importe où, 1 ou 2 entrées. */
const randomBundle = (seed: number): Bundle => {
  const size = 4 + Math.floor(randomStream(seed, 1)[0]! * 8);
  const draws = randomStream(seed * 7919 + 1, size * size * 2 + size);
  const names = Array.from({ length: size }, (_, index) => `assets/c${index}.js`);
  const at = (index: number) => draws[index % draws.length]!;
  return Object.fromEntries(
    names.map((name, i) => {
      const imports = names.filter((_, j) => j > i && at(i * size + j) < 0.22);
      const dynamicImports = names.filter((_, j) => j !== i && at(size * size + i * size + j) < 0.18);
      const isEntry = i === 0 || at(2 * size * size + i) < 0.08;
      return [name, { type: 'chunk', imports, dynamicImports, isEntry } as const];
    }),
  );
};

describe('loadedPreloadDeps — la règle ne retire que ce qui est chargé sur TOUS les chemins (QA #24828)', () => {
  test('un hôte importé statiquement par l’un et à la demande par l’autre ne retire que ce qu’ils ont en commun', () => {
    const bundle: Bundle = {
      'assets/index.js': entry(['assets/core.js'], ['assets/screen.js']),
      'assets/screen.js': chunk(['assets/core.js', 'assets/host.js', 'assets/router.js']),
      'assets/other.js': chunk(['assets/core.js'], ['assets/host.js']),
      'assets/host.js': chunk([], ['assets/target.js']),
      'assets/core.js': chunk(),
      'assets/router.js': chunk(),
      'assets/target.js': chunk(['assets/core.js', 'assets/router.js']),
    };
    expect(resolveIn(bundle, 'assets/host.js', ['assets/target.js', 'assets/core.js', 'assets/router.js'])).toEqual(['assets/target.js', 'assets/router.js']);
  });

  test('un hôte qu’aucun chunk n’importe (chargé par URL, travailleur) n’hérite de rien', () => {
    const bundle: Bundle = {
      'assets/index.js': entry(['assets/core.js']),
      'assets/core.js': chunk(),
      'assets/orphan.js': chunk([], ['assets/target.js']),
      'assets/target.js': chunk(['assets/core.js']),
    };
    expect(resolveIn(bundle, 'assets/orphan.js', ['assets/target.js', 'assets/core.js'])).toEqual(['assets/target.js', 'assets/core.js']);
  });

  test('dans un cycle d’import(), ce que le second chunk du cycle a chargé n’est pas acquis par le premier', () => {
    const bundle: Bundle = {
      'assets/index.js': entry(['assets/core.js'], ['assets/a.js']),
      'assets/a.js': chunk([], ['assets/b.js', 'assets/target.js']),
      'assets/b.js': chunk(['assets/extra.js'], ['assets/a.js']),
      'assets/core.js': chunk(),
      'assets/extra.js': chunk(),
      'assets/target.js': chunk(['assets/core.js', 'assets/extra.js']),
    };
    const kept = resolveIn(bundle, 'assets/a.js', ['assets/target.js', 'assets/core.js', 'assets/extra.js']);
    expect(kept.filter((dep) => dep !== 'assets/core.js')).toEqual(['assets/target.js', 'assets/extra.js']);
  });

  test('une feuille de style reste listée, même quand le chunk qui la porte est déjà chargé par l’importeur', () => {
    const bundle: Bundle = {
      'assets/index.js': entry(['assets/core.js'], ['assets/relay.js']),
      'assets/core.js': chunk(),
      'assets/relay.js': chunk([], ['assets/mode.js']),
      'assets/mode.js': chunk(['assets/core.js']),
    };
    expect(resolveIn(bundle, 'assets/relay.js', ['assets/mode.js', 'assets/core.js', 'assets/core.css', 'assets/mode.css'])).toEqual([
      'assets/mode.js',
      'assets/core.css',
      'assets/mode.css',
    ]);
  });

  test('une liste posée par le HTML n’est jamais filtrée', () => {
    const bundle: Bundle = {
      'assets/index.js': entry(['assets/core.js']),
      'assets/core.js': chunk(),
    };
    expect(resolveIn(bundle, 'assets/index.js', ['assets/index.js', 'assets/core.js'], 'html')).toEqual(['assets/index.js', 'assets/core.js']);
  });

  test('sur 400 paquets tirés au sort, rien de retiré n’est absent d’un chemin, et aucune feuille n’est retirée', () => {
    const seeds = Array.from({ length: 400 }, (_, index) => index + 1);
    const breaches = seeds.flatMap((seed) => {
      const bundle = randomBundle(seed);
      const before = guaranteedBefore(bundle);
      return Object.entries(bundle).flatMap(([host, hostChunk]) => {
        const loaded = before.get(host);
        if (loaded === undefined || loaded === 'unreachable') return [];
        return hostChunk.dynamicImports.flatMap((target) => {
          const deps = [...staticClosure(bundle, target), ...[...staticClosure(bundle, target)].map((file) => file.replace(/\.js$/, '.css'))];
          const kept = new Set(resolveIn(bundle, host, deps));
          const removed = deps.filter((dep) => !kept.has(dep));
          const unsafe = removed.filter((dep) => dep.endsWith('.css') || !loaded.has(dep));
          return unsafe.length === 0 ? [] : [{ seed, host, target, unsafe }];
        });
      });
    });
    expect(breaches).toEqual([]);
  });

  test('l’oracle n’est pas vide : sur ces mêmes paquets, la règle retire bel et bien des entrées héritées d’un importeur', () => {
    const inherited = Array.from({ length: 400 }, (_, index) => index + 1).filter((seed) => {
      const bundle = randomBundle(seed);
      return Object.entries(bundle).some(([host, hostChunk]) =>
        hostChunk.dynamicImports.some((target) => {
          const deps = [...staticClosure(bundle, target)];
          const own = staticClosure(bundle, host);
          return resolveIn(bundle, host, deps).length < deps.filter((dep) => !own.has(dep)).length;
        }),
      );
    });
    expect(inherited.length).toBeGreaterThan(20);
  });
});
