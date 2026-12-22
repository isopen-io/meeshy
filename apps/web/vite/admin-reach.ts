import { relative, resolve } from 'node:path';

import { parseSync, type Plugin } from 'vite';

import { isAdminRouteKey } from '../src/lib/admin/admin-route-key.js';
import { isAdminModule } from './admin-modules.js';
import { cssSpecifiers, urlSpecifiers, urlTarget } from './asset-url-reach.js';
import { builtinRewrites } from './builtin-rewrites.js';
import { ANY_HOLDER, holderAccesses, type HolderAccess } from './route-holder-access.js';
import { tableReach, type AstNode, type Reach, type RouteHolder, type TableReach } from './route-table-reach.js';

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
  readonly holders: readonly RouteHolder[];
  readonly holderEscapes: readonly string[];
};

const ADMIN_ADDRESS = /^\/adm(?:in)?(?:\/|$)/;

/**
 * UNE ROUTE D'ADMINISTRATION, au sens de la garde de session : son ADRESSE est `/adm`, `/admin` ou sous l'un
 * d'eux (une borne de segment : `/admissions` n'en est pas), et sa CLÉ est une clé d'administration
 * (`isAdminRouteKey`), la seule chose que `session-guard.ts` lit pour exiger une session. Une adresse `/adm/…`
 * sous une clé ordinaire serait servie sans session : sa route est jugée publique.
 */
export const isAdminRoute = (key: string, pattern: string | null): boolean =>
  pattern !== null && ADMIN_ADDRESS.test(pattern) && isAdminRouteKey(key);

type Step = { readonly module: string; readonly via: string | null };

/**
 * La fermeture d'un ensemble de modules, avec le chemin qui mène à chacun. La table ne se suit que par ses arêtes
 * statiques. `known` est une fermeture déjà calculée (le socle) : ce qui en part y est déjà, on ne le redescend pas.
 */
function closure(graph: BuiltGraph, table: string, starts: readonly string[], known: ReadonlySet<string> = new Set()): ReadonlyMap<string, Step> {
  const reached = new Map<string, Step>(starts.map((module) => [module, { module, via: null }]));
  const queue = [...starts];
  for (let index = 0; index < queue.length; index += 1) {
    const module = queue[index] as string;
    if (known.has(module)) continue;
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
const adminReached = (graph: BuiltGraph, table: string, starts: readonly string[], known: ReadonlySet<string> = new Set()): ReadonlyMap<string, string> => {
  const reached = closure(graph, table, starts, known);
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
 * publie, si un chunk PUBLIC le référence ou si aucun chunk ne dit qui le référence (fermé par défaut). Un écran
 * d'administration qui publie par `new URL` un module de `components/admin` use de ses propres actifs
 * (troisième audit de #25662). `originalFileNames` seul ne dit pas ce qui est copié : rolldown attribue la feuille
 * extraite d'un chunk à son module façade (`admin-users.tsx` pour `admin-users-….css`), d'où l'extension.
 */
export function adminAssetViolations(assets: readonly EmittedAsset[], chunks: readonly ChunkReference[], judged: (chunk: ChunkReference) => boolean): readonly string[] {
  const holders = new Map<string, ChunkReference[]>();
  chunks.forEach((chunk) => chunk.assets.forEach((asset) => holders.set(asset, [...(holders.get(asset) ?? []), chunk])));
  return assets
    .filter(({ fileName }) => (holders.get(fileName) ?? []).length === 0 || (holders.get(fileName) ?? []).some(judged))
    .flatMap(({ fileName, originals }) =>
      originals
        .filter((original) => isAdminModule(original) && sourceExtension(original) !== null && sourceExtension(original) === sourceExtension(fileName))
        .map((original) => `l'actif ${fileName} copie la source d'un module d'administration : ${original}`),
    );
}

/**
 * Un chunk PUBLIC qui référence un actif tiré de l'administration le publie : `url(…)` d'une feuille vers une
 * image ou un `.json` de `components/admin` n'est pas un import du graphe JS, et l'extension de l'actif ne dit
 * rien. Le bundler dit, lui, quel chunk le référence (`viteMetadata.importedAssets`). Un chunk est public quand
 * une route publique ou le socle le TÉLÉCHARGE (`judged`, lu sur la fermeture, pas sur son contenu : un module
 * de `lib/` que seuls deux écrans d'administration partagent sert l'administration). Un actif dont un original
 * au moins est public (deux fichiers de même contenu, que rolldown n'émet qu'une fois) ne publie rien.
 */
export type ChunkReference = { readonly fileName: string; readonly modules: readonly string[]; readonly assets: readonly string[] };

export type EmittedAsset = { readonly fileName: string; readonly originals: readonly string[] };

const adminOnlyOriginals = (assets: readonly EmittedAsset[]): ReadonlyMap<string, readonly string[]> =>
  new Map(assets.map(({ fileName, originals }) => [fileName, originals.length > 0 && originals.every(isAdminModule) ? originals : []]));

export function publicChunkAssetViolations(chunks: readonly ChunkReference[], assets: readonly EmittedAsset[], judged: (chunk: ChunkReference) => boolean): readonly string[] {
  const originals = adminOnlyOriginals(assets);
  return chunks.filter(judged).flatMap(({ fileName, assets: referenced }) =>
    referenced.flatMap((asset) =>
      (originals.get(asset) ?? []).map((original) => `le chunk public ${fileName} référence l'actif ${asset}, tiré de l'administration : ${original}`),
    ),
  );
}

/**
 * Le juge des chunks : public s'il contient un module que le socle ou une route publique atteint, ou s'il n'est
 * à personne — ni module d'administration, ni module qu'une route d'administration atteint. Fermé par défaut.
 */
export const chunkJudge = (publicModules: ReadonlySet<string>, adminRouteModules: ReadonlySet<string>) => (chunk: ChunkReference): boolean =>
  chunk.modules.some((module) => publicModules.has(module)) ||
  !chunk.modules.some((module) => isAdminModule(module) || adminRouteModules.has(module));

/** Ce que le socle et les routes publiques téléchargent, et ce que les routes d'administration téléchargent. */
export type RouteSets = { readonly publicModules: ReadonlySet<string>; readonly adminRouteModules: ReadonlySet<string> };

export function routeSets(graph: BuiltGraph, table: ResolvedTable): RouteSets {
  const reach = (admin: boolean): readonly string[] =>
    table.routes.filter(({ key, pattern }) => isAdminRoute(key, pattern) === admin).flatMap(({ reach: own }) => own.modules);
  return {
    publicModules: new Set(closure(graph, table.id, [...graph.entries, ...table.moduleLevel.modules, ...reach(false)]).keys()),
    adminRouteModules: new Set(closure(graph, table.id, reach(true)).keys()),
  };
}

/** Les trois premières clés, et le compte des autres : un porteur réel en a des dizaines. */
const named = (keys: readonly string[]): string =>
  keys.slice(0, 3).map((k) => `« ${k} »`).join(', ') + (keys.length > 3 ? ` et ${keys.length - 3} autre(s)` : '');

/**
 * Un module PUBLIC qui prend dans un porteur de la table la route d'une adresse d'administration
 * (`ROUTES.adminUsers.screen()`) en appelle le chargeur sans arête : la lecture est refusée, l'adresse
 * (`ROUTES.adminUsers.pattern`, sous toute écriture) ne l'est pas. Le porteur pris EN ENTIER (`key: null`) — ou
 * l'espace de noms de la table (`holder: '*'`) — donne toutes ses routes : refusé s'il en porte une d'administration.
 */
export function holderAccessViolations(table: ResolvedTable, accesses: readonly HolderAccess[], publicModules: ReadonlySet<string>): readonly string[] {
  const adminKeys = new Map(table.holders.map(({ name, routes }) => [name, routes.filter(({ key, pattern }) => isAdminRoute(key, pattern)).map(({ key }) => key)]));
  const holdersOf = (holder: string): readonly string[] => (holder === ANY_HOLDER ? [...adminKeys.keys()] : [holder]);
  const lines = accesses
    .filter(({ importer }) => publicModules.has(importer) && !isAdminModule(importer))
    .flatMap(({ importer, holder, key }) =>
      holdersOf(holder).flatMap((name) => {
        const admin = adminKeys.get(name) ?? [];
        if (key !== null) return admin.includes(key) ? [`${importer} prend la route d'administration « ${key} » dans ${name} : son chargeur part avec ce module public`] : [];
        return admin.length === 0 ? [] : [`${importer} prend le porteur ${name} en entier : les chargeurs de ses routes d'administration (${named(admin)}) partent avec ce module public`];
      }),
    );
  return [...new Set(lines)];
}

/** La liaison de la table qui verse un porteur entier au socle : sans elle, la fuite du socle se devine (#25732). */
const escapedBy = (escapes: readonly string[]): string =>
  escapes.length === 0 ? '' : ` — porteur de routes nommé en entier au niveau module de la table, hors de createRouter : ${escapes.join(' ; ')}`;

/** Les manquements, un par ligne ; vide quand aucune route publique n'atteint l'administration. */
export function adminReachViolations(graph: BuiltGraph, table: ResolvedTable | null): readonly string[] {
  if (table === null || !graph.modules.has(table.id)) {
    return ["la table des routes n'a pas été lue : sans elle, aucune route ne serait vérifiée"];
  }
  const adminRoutes = table.routes.filter(({ key, pattern }) => isAdminRoute(key, pattern));
  const relayed = adminRoutes.filter(({ reach }) => adminReached(graph, table.id, reach.modules).size > 0);
  const blind =
    relayed.length === 0 ? ["aucune route /adm… n'atteint l'administration : la lecture de la table est aveugle"] : [];
  const unresolved = (label: string, reach: ResolvedReach): readonly string[] =>
    reach.unresolved.map((specifier) => `${label} : import() non résolu (${specifier}) — un spécificateur doit être un littéral`);
  const base = closure(graph, table.id, [...graph.entries, ...table.moduleLevel.modules]);
  const baseAdmin = new Map([...base.keys()].filter(isAdminModule).map((module) => [module, pathTo(base, module)]));
  const known = new Set(base.keys());
  const socle = [
    ...unresolved('le niveau module de la table', table.moduleLevel),
    ...leakReport(baseAdmin).map((path) => `le socle atteint l'administration : ${path}${escapedBy(table.holderEscapes)}`),
  ];
  /* Une fuite du socle est celle de toutes les routes : chacune ne dit que ce qu'elle atteint EN PLUS. */
  const routes = table.routes
    .filter(({ key, pattern }) => !isAdminRoute(key, pattern))
    .flatMap(({ key, pattern, reach }) => {
      const label = `la route publique « ${key} » (${pattern ?? 'adresse non littérale'})`;
      const own = new Map([...adminReached(graph, table.id, reach.modules, known)].filter(([module]) => !baseAdmin.has(module)));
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

/** Ce que les modules désignent hors du graphe JS, relevé sur leur texte écrit. */
type Scan = {
  readonly targets: Array<{ readonly importer: string; readonly target: string }>;
  readonly cssEdges: Array<{ readonly importer: string; readonly target: string }>;
  readonly accesses: HolderAccess[];
  readonly rewrites: Array<{ readonly importer: string; readonly target: string }>;
};

const emptyScan = (): Scan => ({ targets: [], cssEdges: [], accesses: [], rewrites: [] });

const resetScan = (scan: Scan): void => {
  scan.targets.length = 0;
  scan.cssEdges.length = 0;
  scan.accesses.length = 0;
  scan.rewrites.length = 0;
};

/** Un module de l'application qui réécrit ce que le juge de l'adresse tient pour le langage rend son exemption fausse (#25746). */
export const builtinRewriteViolations = (rewrites: ReadonlyArray<{ readonly importer: string; readonly target: string }>): readonly string[] =>
  rewrites.map(({ importer, target }) => `${importer} réécrit ${target}`);

/**
 * Le refus d'une réécriture du langage, sous son propre titre : aucune route publique n'atteint l'administration, c'est
 * l'exemption du juge de l'adresse qui ne tiendrait plus (audit de #25793).
 */
const rewriteFailureOf = (rewrites: ReadonlyArray<{ readonly importer: string; readonly target: string }>): string | null =>
  rewrites.length === 0
    ? null
    : `Un module réécrit ce que le juge de l'adresse tient pour le langage (#25746) — ${rewrites.length} écriture(s) :\n` +
      builtinRewriteViolations(rewrites).map((line) => `  - ${line}`).join('\n') +
      "\nLe juge de l'adresse lit Object, Array, Object.keys, Object.values, Array.prototype et ses parcours (map, flatMap, forEach, some, every), Symbol et Symbol.for comme ceux du langage. " +
      "Un polyfill pose un autre nom et construit ; un Object ou un Array de l'application se renomme. " +
      "Une clé que le relevé ne lit pas est tenue pour Object ou Array (window[cb] = …, Object.assign(window, api)) : nommez-la par un littéral " +
      "ou par une constante du niveau module (const K = '__meeshyHold'), ou rangez-la sous un espace de noms (window.__meeshy[cb] = …). D-268 de apps/web/decisions.md.";

const failureFrom = (...failures: ReadonlyArray<string | null>): string | null => {
  const present = failures.filter((failure): failure is string => failure !== null);
  return present.length === 0 ? null : present.join('\n\n');
};

/**
 * Le graphe que le bundler a construit, les chunks du bundle, et ses actifs. Ce qu'une feuille désigne par
 * `@import` ou `url(…)` y entre comme une importation : la feuille INLINE ses `@import` et ses petits actifs
 * (`data:`), et le chunk CSS pur d'un `import('./p.css')` quitte le bundle avant ce verdict — seule l'arête dit
 * alors que l'image d'administration part avec la route publique (quatrième audit de #25662).
 */
function builtOutput(context: GraphContext, bundle: unknown, toPath: (id: string) => string, cssEdges: Scan['cssEdges']) {
  const ids = [...context.getModuleIds()];
  const cssOf = (module: string): readonly string[] => cssEdges.filter(({ importer }) => importer === module).map(({ target }) => target);
  const modules = new Map(
    ids.flatMap((id): ReadonlyArray<readonly [string, ModuleNode]> => {
      const info = context.getModuleInfo(id);
      if (info === null) return [];
      const path = toPath(id);
      return [[path, { imports: [...info.importedIds.map(toPath), ...cssOf(path)], dynamicImports: info.dynamicallyImportedIds.map(toPath) }]];
    }),
  );
  const items = Object.values(bundle as Readonly<Record<string, BundleItem>>);
  const chunks = items.filter((item) => item.type === 'chunk');
  const chunkModules = new Map(chunks.map((chunk) => [chunk.fileName, (chunk.moduleIds ?? []).map(toPath)]));
  const chunkOf = new Map(chunks.flatMap((chunk) => (chunk.moduleIds ?? []).map((id) => [toPath(id), chunk.fileName] as const)));
  const entries = ids.filter((id) => context.getModuleInfo(id)?.isEntry === true).map(toPath);
  const assets: readonly EmittedAsset[] = items
    .filter((item) => item.type === 'asset')
    .map((item) => ({ fileName: item.fileName, originals: (item.originalFileNames ?? []).map(toPath) }));
  const references: readonly ChunkReference[] = chunks.map((chunk) => ({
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

/**
 * Relève, sur le texte ÉCRIT de chaque module (avant que Vite ne le réécrive en actif ou en `data:`), les
 * fichiers qu'il désigne par `new URL(…, import.meta.url)`, ceux qu'une feuille désigne par `@import` ou
 * `url(…)`, et les routes qu'il prend dans un porteur de la table (`route-holder-access.ts`).
 */
function urlScan(scan: Scan, toPath: (id: string) => string, table: () => string | null): Plugin {
  return {
    name: 'meeshy-admin-reach-url',
    apply: 'build',
    enforce: 'pre',
    async transform(code, id) {
      const resolveId: ResolveFn = (s, i) => this.resolve(s, i);
      const into = (list: Scan['targets'], specifiers: readonly string[]) =>
        Promise.all(specifiers.map((specifier) => urlTarget({ importer: id, specifier }, resolveId))).then((found) =>
          found.forEach((target) => {
            if (target !== null) list.push({ importer: toPath(id), target: toPath(target) });
          }),
        );
      await into(scan.targets, urlSpecifiers(code, id));
      await into(scan.cssEdges, cssSpecifiers(code, id));
      const tableId = table();
      if (tableId !== null) {
        const found = await holderAccesses(code, id, tableId, resolveId);
        found.forEach(({ holder, key }) => scan.accesses.push({ importer: toPath(id), holder, key }));
        builtinRewrites(code, id).forEach((target) => scan.rewrites.push({ importer: toPath(id), target }));
      }
      return null;
    },
  };
}

/**
 * La SOUS-CONSTRUCTION d'un worker (`new Worker(new URL(…), …)`) est un bundle à part, que le graphe
 * principal ne contient pas : le même verdict y est rendu, et son échec arrête la construction principale.
 * Tout ce qu'un worker public télécharge est public.
 */
function adminReachInWorker(): Plugin[] {
  const state = { root: process.cwd() };
  const toPath = pathsFrom(() => state.root);
  const scan = emptyScan();
  return [urlScan(scan, toPath, () => null), {
    name: 'meeshy-admin-reach-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      state.root = config.root;
    },
    generateBundle(_options, bundle) {
      const { graph, assets, references } = builtOutput(this, bundle, toPath, scan.cssEdges);
      const publicModules = new Set(closure(graph, '', graph.entries.filter((entry) => !isAdminModule(entry))).keys());
      const judged = chunkJudge(publicModules, new Set());
      const failure = failureOf([
        ...workerAdminViolations(graph),
        ...adminAssetViolations(assets, references, judged),
        ...publicChunkAssetViolations(references, assets, judged),
        ...adminUrlViolations(scan.targets),
      ]);
      if (failure !== null) throw new Error(failure);
    },
  }];
}

export type AdminReachOptions = { readonly routeTable?: string };

export function adminReach(options: AdminReachOptions = {}): Plugin[] {
  const state: { root: string; table: ResolvedTable | null } = { root: process.cwd(), table: null };
  const toPath = pathsFrom(() => state.root);
  const tablePath = (): string => resolve(state.root, options.routeTable ?? 'src/routes/route-table.tsx');
  const scan = emptyScan();
  return [urlScan(scan, toPath, tablePath), {
    name: 'meeshy-admin-reach',
    apply: 'build',
    enforce: 'post',
    config() {
      return { worker: { plugins: () => [adminReachInWorker()] } };
    },
    configResolved(config) {
      state.root = config.root;
      state.table = null;
      resetScan(scan);
    },
    async transform(code, id) {
      if ((id.split('?')[0] ?? id) !== tablePath()) return null;
      const parsed = parseSync(id, code, { sourceType: 'module', lang: 'js' });
      if (parsed.errors.length > 0) throw new Error(`la table des routes ne se lit pas : ${parsed.errors.map((e) => e.message).join(' ; ')}`);
      const reach: TableReach = tableReach(parsed.program as unknown as AstNode, code);
      const resolveId: ResolveFn = (specifier, importer) => this.resolve(specifier, importer);
      state.table = {
        id: toPath(id),
        moduleLevel: await resolveReach(reach.moduleLevel, id, resolveId, toPath),
        routes: await Promise.all(reach.routes.map(async ({ key, pattern, reach: own }) => ({ key, pattern, reach: await resolveReach(own, id, resolveId, toPath) }))),
        holders: reach.holders,
        holderEscapes: reach.holderEscapes,
      };
      return null;
    },
    generateBundle(_options, bundle) {
      const { graph, assets, references } = builtOutput(this, bundle, toPath, scan.cssEdges);
      const table = state.table;
      const sets = table === null || !graph.modules.has(table.id) ? null : routeSets(graph, table);
      const judged = sets === null ? () => true : chunkJudge(sets.publicModules, sets.adminRouteModules);
      const failure = failureFrom(
        rewriteFailureOf(scan.rewrites),
        failureOf([
          ...adminReachViolations(graph, table),
          ...(table === null || sets === null ? [] : holderAccessViolations(table, scan.accesses, sets.publicModules)),
          ...adminAssetViolations(assets, references, judged),
          ...publicChunkAssetViolations(references, assets, judged),
          ...adminUrlViolations(scan.targets),
        ]),
      );
      if (failure !== null) throw new Error(failure);
    },
  }];
}
