import { relative, resolve } from 'node:path';

import { parseSync, type Plugin } from 'vite';

import { isAdminModule } from './admin-modules.js';
import { urlSpecifiers, urlTarget } from './asset-url-reach.js';
import { tableReach, type AstNode, type Reach, type TableReach } from './route-table-reach.js';

/**
 * **UNE ROUTE PUBLIQUE N'ATTEINT AUCUN MODULE D'ADMINISTRATION — mesuré sur le
 * GRAPHE CONSTRUIT** (#25657, famille M3 de l'audit de #25646).
 *
 * Les deux témoins de #25646 lisent la TABLE : résolue
 * (`routes/admin-screens-served-under-adm.test.ts`) ou par son texte
 * (`lib/admin-catalog-reach.test.ts`). Aucun ne voit un écran public qui importe
 * lui-même un module d'administration, et le témoin textuel ne lit qu'une
 * écriture de chargeur. Élargir son expression aurait fermé une forme par
 * lot ; ce greffon ferme la famille en lisant ce que le BUNDLER a construit :
 *
 * - le graphe des modules (importations statiques ET dynamiques, résolues par
 *   le bundler lui-même : alias, chemins relatifs, gabarits) ;
 * - le découpage en chunks : un module d'administration rangé dans un chunk
 *   qu'une route publique télécharge est atteint, même si aucune arête ne le
 *   nomme ;
 * - ce que chaque route de la table atteint (`route-table-reach.ts`) — la
 *   table importe le relais `admin-screens` pour toutes ses routes, ses
 *   importations dynamiques ne se suivent donc que route par route.
 *
 * - la sous-construction de chaque WORKER, bundle à part que le graphe
 *   principal ne contient pas : rien de ce qu'un worker atteint ne relève de
 *   l'administration ;
 * - ce qu'un module PUBLIC publie sans l'importer : `new URL('…', import.meta.url)`
 *   vers un module d'administration (copié en actif ou inliné en `data:`),
 *   tout actif émis qui copie la source d'un module d'administration, et tout
 *   actif tiré de l'administration qu'un chunk public référence (`url(…)` d'une
 *   feuille publique vers une image ou des données de `components/admin`).
 *
 * Pour le socle (les entrées du document, ce que la table exécute à son
 * évaluation, ce qu'elle EXPORTE hors porteurs de routes, et tout `import()`
 * qu'aucune route ne revendique) et pour chaque route dont l'adresse n'est pas
 * `/adm…`, la
 * fermeture statique + dynamique ne contient aucun module de `routes/admin*`,
 * `components/admin/*`, ni du catalogue d'administration. Sinon la
 * construction ÉCHOUE, en nommant le chemin : aucun `dist` ne sort avec la
 * fuite, et `bun run build` (gate, image Docker) la refuse.
 */
export type ModuleNode = { readonly imports: readonly string[]; readonly dynamicImports: readonly string[] };

export type BuiltGraph = {
  readonly modules: ReadonlyMap<string, ModuleNode>;
  readonly chunkOf: ReadonlyMap<string, string>;
  readonly chunkModules: ReadonlyMap<string, readonly string[]>;
  readonly entries: readonly string[];
};

export type ResolvedReach = { readonly modules: readonly string[]; readonly unresolved: readonly string[] };

export type ResolvedTable = {
  readonly id: string;
  readonly moduleLevel: ResolvedReach;
  readonly routes: ReadonlyArray<{ readonly key: string; readonly pattern: string | null; readonly reach: ResolvedReach }>;
};


export const isAdminAddress = (pattern: string | null): boolean => pattern !== null && pattern.startsWith('/adm');

type Step = { readonly module: string; readonly via: string | null };

/** La fermeture d'un ensemble de modules, avec le chemin qui mène à chacun. La table ne se suit que par ses arêtes statiques. */
function closure(graph: BuiltGraph, table: string, starts: readonly string[]): ReadonlyMap<string, Step> {
  const reached = new Map<string, Step>(starts.map((module) => [module, { module, via: null }]));
  const queue = [...starts];
  for (let module = queue.shift(); module !== undefined; module = queue.shift()) {
    const node = graph.modules.get(module);
    const chunk = graph.chunkOf.get(module);
    const next = [
      ...(node?.imports ?? []),
      ...(module === table ? [] : (node?.dynamicImports ?? [])),
      ...(chunk === undefined ? [] : (graph.chunkModules.get(chunk) ?? [])),
    ];
    next
      .filter((target) => !reached.has(target))
      .forEach((target) => {
        reached.set(target, { module: target, via: module });
        queue.push(target);
      });
  }
  return reached;
}

const pathTo = (reached: ReadonlyMap<string, Step>, module: string): string => {
  const chain = (current: string | null, acc: readonly string[]): readonly string[] =>
    current === null ? acc : chain(reached.get(current)?.via ?? null, [current, ...acc]);
  return chain(module, []).join(' → ');
};

/** Les modules d'administration atteints, chacun avec son chemin. */
const adminReached = (graph: BuiltGraph, table: string, starts: readonly string[]): ReadonlyMap<string, string> => {
  const reached = closure(graph, table, starts);
  return new Map([...reached.keys()].filter(isAdminModule).map((module) => [module, pathTo(reached, module)]));
};

/** Le constat d'une fuite : combien de modules d'administration, et le chemin le plus court vers l'un d'eux. */
const leakReport = (admin: ReadonlyMap<string, string>): readonly string[] => {
  const shortest = [...admin.values()].sort((a, b) => a.split(' → ').length - b.split(' → ').length || a.localeCompare(b))[0];
  return shortest === undefined ? [] : [`${admin.size} module(s), dont ${shortest}`];
};

/**
 * Un worker n'est lancé par aucune route d'administration en particulier : rien de ce qu'il atteint ne relève de
 * l'administration — sauf s'il EST un module d'administration. Celui-là ne se lance que par `new URL(…)` ou
 * `?worker`, que le bundle qui le lance juge avec son importeur (`adminUrlViolations`, le graphe).
 */
export function workerAdminViolations(graph: BuiltGraph): readonly string[] {
  const publicEntries = graph.entries.filter((entry) => !isAdminModule(entry));
  return leakReport(adminReached(graph, '', publicEntries)).map((path) => `un worker atteint l'administration : ${path}`);
}

/** Un module PUBLIC qui désigne un module d'administration par `new URL(…, import.meta.url)` en publie la source, émise ou inlinée. */
export function adminUrlViolations(references: ReadonlyArray<{ readonly importer: string; readonly target: string }>): readonly string[] {
  return references
    .filter(({ importer, target }) => isAdminModule(target) && !isAdminModule(importer))
    .map(({ importer, target }) => `${importer} publie la source d'un module d'administration par new URL(…, import.meta.url) : ${target}`);
}

const SOURCE_EXTENSION = /\.[cm]?[jt]sx?$/;

const sourceExtension = (path: string): string | null => SOURCE_EXTENSION.exec(path)?.[0] ?? null;

/**
 * Un actif émis qui COPIE la source d'un module d'administration — même extension de source que l'original — la
 * publie. `url(…)` d'une feuille de style en est la voie que `urlScan` ne lit pas. L'importeur de l'actif n'est pas
 * connu ici, d'où l'extension : `originalFileNames` ne dit pas ce qui est copié — rolldown attribue la feuille
 * extraite d'un chunk à son module façade (`admin-users.tsx` pour `admin-users-….css`), et une image de
 * `components/admin` est un original légitime d'écran d'administration. Ce qu'un module public importe de
 * l'administration, feuille ou image comprise, est un module du graphe, et la fermeture le juge ; ce qu'une
 * feuille publique désigne par `url(…)` hors des sources (image, `.json`) n'en est pas un, et
 * `publicChunkAssetViolations` le juge par le chunk qui le référence.
 */
export function adminAssetViolations(assets: ReadonlyArray<{ readonly fileName: string; readonly originals: readonly string[] }>): readonly string[] {
  return assets.flatMap(({ fileName, originals }) =>
    originals
      .filter((original) => isAdminModule(original) && sourceExtension(original) !== null && sourceExtension(original) === sourceExtension(fileName))
      .map((original) => `l'actif ${fileName} copie la source d'un module d'administration : ${original}`),
  );
}

/**
 * Un chunk PUBLIC — aucun module d'administration — qui référence un actif tiré de l'administration le publie :
 * `url(…)` d'une feuille publique vers une image ou un `.json` de `components/admin` n'est pas un import, la
 * fermeture ne le voit pas, et l'extension de l'actif ne dit rien. Le bundler dit, lui, quel chunk le référence
 * (`viteMetadata.importedAssets`). Un chunk qui contient un module d'administration n'est pas jugé ici : s'il est
 * téléchargé par une route publique, la fermeture le refuse déjà ; sinon il sert l'administration, qui use de
 * ses propres actifs.
 */
export function publicChunkAssetViolations(
  chunks: ReadonlyArray<{ readonly fileName: string; readonly modules: readonly string[]; readonly assets: readonly string[] }>,
  assets: ReadonlyArray<{ readonly fileName: string; readonly originals: readonly string[] }>,
): readonly string[] {
  const originals = new Map(assets.map(({ fileName, originals: names }) => [fileName, names.filter(isAdminModule)]));
  return chunks
    .filter(({ modules }) => !modules.some(isAdminModule))
    .flatMap(({ fileName, assets: referenced }) =>
      referenced.flatMap((asset) =>
        (originals.get(asset) ?? []).map((original) => `le chunk public ${fileName} référence l'actif ${asset}, tiré de l'administration : ${original}`),
      ),
    );
}

/** Les manquements, un par ligne ; vide quand aucune route publique n'atteint l'administration. */
export function adminReachViolations(graph: BuiltGraph, table: ResolvedTable | null): readonly string[] {
  if (table === null || !graph.modules.has(table.id)) {
    return ["la table des routes n'a pas été lue : sans elle, aucune route ne serait vérifiée"];
  }
  const adminRoutes = table.routes.filter(({ pattern }) => isAdminAddress(pattern));
  const relayed = adminRoutes.filter(({ reach }) => adminReached(graph, table.id, reach.modules).size > 0);
  const blind =
    relayed.length === 0 ? ["aucune route /adm… n'atteint l'administration : la lecture de la table est aveugle"] : [];
  const unresolved = (label: string, reach: ResolvedReach): readonly string[] =>
    reach.unresolved.map((specifier) => `${label} : import() non résolu (${specifier}) — un spécificateur doit être un littéral`);
  const baseAdmin = adminReached(graph, table.id, [...graph.entries, ...table.moduleLevel.modules]);
  const socle = [
    ...unresolved('le niveau module de la table', table.moduleLevel),
    ...leakReport(baseAdmin).map((path) => `le socle atteint l'administration : ${path}`),
  ];
  /* Une fuite du socle est celle de toutes les routes : chacune ne dit que ce qu'elle atteint EN PLUS. */
  const routes = table.routes
    .filter(({ pattern }) => !isAdminAddress(pattern))
    .flatMap(({ key, pattern, reach }) => {
      const label = `la route publique « ${key} » (${pattern ?? 'adresse non littérale'})`;
      const own = new Map([...adminReached(graph, table.id, reach.modules)].filter(([module]) => !baseAdmin.has(module)));
      return [...unresolved(label, reach), ...leakReport(own).map((path) => `${label} atteint l'administration : ${path}`)];
    });
  return [...blind, ...socle, ...routes];
}

type ResolveFn = (specifier: string, importer: string) => Promise<{ readonly id: string } | null>;

const resolveReach = async (reach: Reach, importer: string, resolveId: ResolveFn, toPath: (id: string) => string): Promise<ResolvedReach> => {
  const resolved = await Promise.all(reach.specifiers.map(async (specifier) => ({ specifier, id: (await resolveId(specifier, importer))?.id ?? null })));
  return {
    modules: resolved.flatMap(({ id }) => (id === null ? [] : [toPath(id)])),
    unresolved: [...reach.unresolved, ...resolved.filter(({ id }) => id === null).map(({ specifier }) => specifier)],
  };
};

type BundleItem = {
  readonly type: string;
  readonly fileName: string;
  readonly moduleIds?: readonly string[];
  readonly originalFileNames?: readonly string[];
  readonly viteMetadata?: { readonly importedAssets?: ReadonlySet<string> };
};

type GraphContext = {
  readonly getModuleIds: () => IterableIterator<string>;
  readonly getModuleInfo: (id: string) => { readonly importedIds: readonly string[]; readonly dynamicallyImportedIds: readonly string[]; readonly isEntry: boolean } | null;
};

const failureOf = (violations: readonly string[]): string | null =>
  violations.length === 0
    ? null
    : `Une route publique atteint l'administration (#25657) — ${violations.length} manquement(s) :\n` + violations.map((line) => `  - ${line}`).join('\n');

/** Le graphe que le bundler a construit, les chunks du bundle, et ses actifs. */
function builtOutput(context: GraphContext, bundle: unknown, toPath: (id: string) => string) {
  const ids = [...context.getModuleIds()];
  const modules = new Map(
    ids.flatMap((id): ReadonlyArray<readonly [string, ModuleNode]> => {
      const info = context.getModuleInfo(id);
      if (info === null) return [];
      return [[toPath(id), { imports: info.importedIds.map(toPath), dynamicImports: info.dynamicallyImportedIds.map(toPath) }]];
    }),
  );
  const items = Object.values(bundle as Readonly<Record<string, BundleItem>>);
  const chunks = items.filter((item) => item.type === 'chunk');
  const chunkModules = new Map(chunks.map((chunk) => [chunk.fileName, (chunk.moduleIds ?? []).map(toPath)]));
  const chunkOf = new Map(chunks.flatMap((chunk) => (chunk.moduleIds ?? []).map((id) => [toPath(id), chunk.fileName] as const)));
  const entries = ids.filter((id) => context.getModuleInfo(id)?.isEntry === true).map(toPath);
  const assets = items
    .filter((item) => item.type === 'asset')
    .map((item) => ({ fileName: item.fileName, originals: (item.originalFileNames ?? []).map(toPath) }));
  const references = chunks.map((chunk) => ({
    fileName: chunk.fileName,
    modules: chunkModules.get(chunk.fileName) ?? [],
    assets: [...(chunk.viteMetadata?.importedAssets ?? [])],
  }));
  return { graph: { modules, chunkOf, chunkModules, entries } satisfies BuiltGraph, assets, references };
}

const pathsFrom = (root: () => string) => (id: string): string => {
  const bare = id.split('?')[0] ?? id;
  return bare.startsWith('\0') ? bare : relative(root(), resolve(root(), bare)).split('\\').join('/');
};

type UrlTargets = Array<{ readonly importer: string; readonly target: string }>;

/**
 * Relève, sur le texte ÉCRIT de chaque module (avant que Vite ne le réécrive en actif ou en `data:`),
 * les fichiers qu'il désigne par `new URL(…, import.meta.url)`.
 */
function urlScan(targets: UrlTargets, toPath: (id: string) => string): Plugin {
  return {
    name: 'meeshy-admin-reach-url',
    apply: 'build',
    enforce: 'pre',
    async transform(code, id) {
      const specifiers = urlSpecifiers(code, id);
      const found = await Promise.all(specifiers.map((specifier) => urlTarget({ importer: id, specifier }, (s, i) => this.resolve(s, i))));
      found.forEach((target) => {
        if (target !== null) targets.push({ importer: toPath(id), target: toPath(target) });
      });
      return null;
    },
  };
}

/**
 * La SOUS-CONSTRUCTION d'un worker (`new Worker(new URL(…), …)`) est un bundle à part, que le graphe
 * principal ne contient pas : le même verdict y est rendu, et son échec arrête la construction principale.
 */
function adminReachInWorker(): Plugin[] {
  const state = { root: process.cwd() };
  const toPath = pathsFrom(() => state.root);
  const targets: UrlTargets = [];
  return [urlScan(targets, toPath), {
    name: 'meeshy-admin-reach-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      state.root = config.root;
    },
    generateBundle(_options, bundle) {
      const { graph, assets, references } = builtOutput(this, bundle, toPath);
      const failure = failureOf([
        ...workerAdminViolations(graph),
        ...adminAssetViolations(assets),
        ...publicChunkAssetViolations(references, assets),
        ...adminUrlViolations(targets),
      ]);
      if (failure !== null) throw new Error(failure);
    },
  }];
}

export type AdminReachOptions = { readonly routeTable?: string };

export function adminReach(options: AdminReachOptions = {}): Plugin[] {
  const state: { root: string; table: ResolvedTable | null } = { root: process.cwd(), table: null };
  const toPath = pathsFrom(() => state.root);
  const targets: UrlTargets = [];
  return [urlScan(targets, toPath), {
    name: 'meeshy-admin-reach',
    apply: 'build',
    enforce: 'post',
    config() {
      return { worker: { plugins: () => [adminReachInWorker()] } };
    },
    configResolved(config) {
      state.root = config.root;
      state.table = null;
      targets.length = 0;
    },
    async transform(code, id) {
      const tablePath = resolve(state.root, options.routeTable ?? 'src/routes/route-table.tsx');
      if ((id.split('?')[0] ?? id) !== tablePath) return null;
      const parsed = parseSync(id, code, { sourceType: 'module', lang: 'js' });
      if (parsed.errors.length > 0) throw new Error(`la table des routes ne se lit pas : ${parsed.errors.map((e) => e.message).join(' ; ')}`);
      const reach: TableReach = tableReach(parsed.program as unknown as AstNode, code);
      const resolveId: ResolveFn = (specifier, importer) => this.resolve(specifier, importer);
      state.table = {
        id: toPath(id),
        moduleLevel: await resolveReach(reach.moduleLevel, id, resolveId, toPath),
        routes: await Promise.all(reach.routes.map(async ({ key, pattern, reach: own }) => ({ key, pattern, reach: await resolveReach(own, id, resolveId, toPath) }))),
      };
      return null;
    },
    generateBundle(_options, bundle) {
      const { graph, assets, references } = builtOutput(this, bundle, toPath);
      const failure = failureOf([
        ...adminReachViolations(graph, state.table),
        ...adminAssetViolations(assets),
        ...publicChunkAssetViolations(references, assets),
        ...adminUrlViolations(targets),
      ]);
      if (failure !== null) throw new Error(failure);
    },
  }];
}
