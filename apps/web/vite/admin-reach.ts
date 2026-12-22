import { relative, resolve } from 'node:path';

import { parseSync, type Plugin } from 'vite';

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
 * Pour le socle (les entrées du document et ce que la table exécute à son
 * évaluation) et pour chaque route dont l'adresse n'est pas `/adm…`, la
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

const ADMIN_MODULE = [
  /^src\/routes\/admin[^/]*\.[cm]?[jt]sx?$/,
  /^src\/components\/admin\//,
  /^src\/lib\/interface-catalogs\/catalog-admin-[^/]+$/,
  /^src\/lib\/interface-catalogs\/admin\//,
];

export const isAdminModule = (path: string): boolean => ADMIN_MODULE.some((pattern) => pattern.test(path));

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

type BundleChunk = { readonly type: string; readonly fileName: string; readonly moduleIds?: readonly string[] };

export type AdminReachOptions = { readonly routeTable?: string };

export function adminReach(options: AdminReachOptions = {}): Plugin {
  const state: { root: string; table: ResolvedTable | null; failure: string | null } = { root: process.cwd(), table: null, failure: null };
  const toPath = (id: string): string => {
    const bare = id.split('?')[0] ?? id;
    return bare.startsWith('\0') ? bare : relative(state.root, bare).split('\\').join('/');
  };
  return {
    name: 'meeshy-admin-reach',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      state.root = config.root;
      state.table = null;
      state.failure = null;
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
      const ids = [...this.getModuleIds()];
      const modules = new Map(
        ids.flatMap((id): ReadonlyArray<readonly [string, ModuleNode]> => {
          const info = this.getModuleInfo(id);
          if (info === null) return [];
          return [[toPath(id), { imports: info.importedIds.map(toPath), dynamicImports: info.dynamicallyImportedIds.map(toPath) }]];
        }),
      );
      const chunks = Object.values(bundle as Readonly<Record<string, BundleChunk>>).filter((chunk) => chunk.type === 'chunk');
      const chunkModules = new Map(chunks.map((chunk) => [chunk.fileName, (chunk.moduleIds ?? []).map(toPath)]));
      const chunkOf = new Map(chunks.flatMap((chunk) => (chunk.moduleIds ?? []).map((id) => [toPath(id), chunk.fileName] as const)));
      const entries = ids.filter((id) => this.getModuleInfo(id)?.isEntry === true).map(toPath);
      const violations = adminReachViolations({ modules, chunkOf, chunkModules, entries }, state.table);
      state.failure =
        violations.length === 0
          ? null
          : `Une route publique atteint l'administration (#25657) — ${violations.length} manquement(s) :\n` +
            violations.map((line) => `  - ${line}`).join('\n');
      if (state.failure !== null) throw new Error(state.failure);
    },
    /* Rolldown appelle `closeBundle` même après un échec de `generateBundle`, sans lui passer l'erreur : le
       préchauffage qui suit échouerait faute d'actifs et masquerait ce verdict. Il est donc relevé ici, en tête. */
    closeBundle: {
      order: 'pre',
      sequential: true,
      handler() {
        if (state.failure !== null) throw new Error(state.failure);
      },
    },
  };
}
