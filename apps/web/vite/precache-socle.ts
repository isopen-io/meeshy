import { relative } from 'node:path';

import type { Plugin } from 'vite';

import { isAdminModule } from './admin-modules.js';

/**
 * **LE PRÉCACHE NE PORTE QUE LE SOCLE HORS LIGNE** (#25664, ligne 1 ; D-269).
 *
 * `globPatterns` nomme `js` et `css` : sans ce filtre, Workbox inscrivait au
 * manifeste TOUT `dist/assets` — 2 019 des 2 027 scripts, dont les 61 chunks
 * d'administration, soit 16,3 Mo bruts (5,0 Mo gzip) téléchargés en arrière-plan
 * par tout visiteur dont le document inscrit le worker, anonyme compris.
 *
 * Le socle, c'est ce qu'il faut pour rouvrir l'application SANS RÉSEAU sur son
 * chemin nominal : le document (`index.html`, hors de ce filtre), son module
 * d'entrée et ce qu'il importe statiquement, les écrans de la liste, du fil et
 * des réglages. Chaque écran
 * emmène la FERMETURE STATIQUE de son chunk — ce que le navigateur doit avoir
 * pour l'exécuter — et ses feuilles. S'y ajoute ce que la déconnexion efface au geste. Le reste n'entre pas au précache : il se
 * range à l'usage, dans le seau `meeshy-code` (`vite/pwa.ts`), et s'y relit hors
 * ligne une fois vu — catalogue d'interface compris : un lecteur n'en lit
 * qu'un des sept, et le précacher pour toutes les langues coûtait ~240 Ko gzip
 * à chaque installation ; celui qu'il a chargé rejoint son seau
 * (`src/lib/net/code-cache-warmup.ts`).
 *
 * La sélection se lit sur le GRAPHE CONSTRUIT (les chunks que le bundler a
 * produits, leurs importations statiques, leurs feuilles), jamais sur des noms
 * de fichiers : un module déplacé d'un chunk à l'autre suit sa place réelle.
 * Un module du socle qu'aucun chunk ne contient fait ÉCHOUER la construction —
 * un précache qui perdrait la liste en silence rendrait l'application
 * inutilisable hors ligne sans qu'aucun témoin ne rougisse.
 */
export const SOCLE_MODULES: readonly string[] = [
  'src/routes/home.tsx',
  'src/routes/conversations.tsx',
  'src/lib/i18n-row-menu-catalog.ts',
  'src/routes/thread.tsx',
  'src/routes/settings.tsx',
  /* CE QUE LA DÉCONNEXION CHARGE AU GESTE POUR EFFACER UN COMPTE (#8682, `lib/api/account-caches.ts`, `device-accounts.ts`) :
     sans réseau, un de ces morceaux absent laisserait son contenu au suivant. */
  'src/lib/api/account-databases.ts',
  'src/lib/stories/studio-outbox-records.ts',
  'src/lib/send/send-queue-instance.ts',
  'src/lib/send/outbox-durability-instance.ts',
  'src/lib/send/draft-pieces-instance.ts',
];

/** Le nom de l'entrée du document dans `build.rollupOptions.input`. */
export const DOCUMENT_ENTRY = 'index';

export type BuiltChunk = {
  readonly fileName: string;
  readonly name: string;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly css: readonly string[];
  readonly modules: readonly string[];
};

export type SocleSelection = {
  readonly files: ReadonlySet<string>;
  readonly missing: readonly string[];
  readonly admin: readonly string[];
};

/**
 * LE CODE D'ADMINISTRATION, par module source : le critère du graphe construit
 * (`isAdminModule`, `vite/admin-modules.ts`), ÉLARGI aux feuilles des écrans
 * d'administration et à TOUS les clients de l'API d'administration — le
 * précache se télécharge sans qu'aucune route ne soit visitée, il ne doit
 * emporter aucun de ces modules, pas même un client qu'un écran public charge
 * à la demande. `lib/api/admin.ts` n'en est pas : il lit le rôle du LECTEUR
 * (`GET /me` et ses permissions), et la ligne de liste l'importe pour tout
 * membre. Les voisins de `lib/admin` que l'entrée et les réglages lisent sont
 * ouverts par `PUBLIC_ADMIN_NEIGHBOURS`.
 */
const PRECACHE_ADMIN_CODE = [/^src\/routes\/admin[^/]*$/, /^src\/lib\/api\/admin-[^/]+$/, /^src\/lib\/i18n-admin[^/]*$/];

export const isAdminCode = (module: string): boolean => isAdminModule(module) || PRECACHE_ADMIN_CODE.some((pattern) => pattern.test(module));

/**
 * JAMAIS À L'INSTALLATION, même atteints statiquement par le socle : le flou
 * d'arrière-plan par segmentation (#8471 — MediaPipe, au premier flou que la
 * caméra ne fait pas) et les noms de recherche des emojis (#10531 — sept
 * langues, lus seulement par qui CHERCHE un emoji). Ils sont désignés par le
 * NOM de leur chunk : leur URL n'en porte plus que l'empreinte (#25747), et
 * un motif `globIgnores` sur le nom ne les verrait plus.
 */
export const NEVER_PRECACHED_CHUNKS: readonly RegExp[] = [/^video-effects-segmentation$/, /^emoji-names-[a-z]{2}$/];

const neverPrecached = (chunk: BuiltChunk | undefined): boolean => chunk !== undefined && NEVER_PRECACHED_CHUNKS.some((pattern) => pattern.test(chunk.name));

/** Les fichiers du socle : l'entrée du document et les écrans nommés, avec leur fermeture statique et leurs feuilles. */
export function selectSocle(chunks: readonly BuiltChunk[], socleModules: readonly string[] = SOCLE_MODULES): SocleSelection {
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const entry = chunks.filter((chunk) => chunk.isEntry && chunk.name === DOCUMENT_ENTRY);
  const holders = socleModules.map((module) => ({ module, chunk: chunks.find((chunk) => chunk.modules.includes(module)) }));
  const missing = [
    ...(entry.length === 0 ? [`l'entrée « ${DOCUMENT_ENTRY} » du document`] : []),
    ...holders.filter(({ chunk }) => chunk === undefined).map(({ module }) => module),
  ];
  const starts = [...entry, ...holders.flatMap(({ chunk }) => (chunk === undefined ? [] : [chunk]))];
  const reached = new Set<string>();
  const queue = starts.map((chunk) => chunk.fileName);
  for (const file of queue) {
    if (reached.has(file)) continue;
    reached.add(file);
    queue.push(...(byFile.get(file)?.imports ?? []));
  }
  const css = [...reached].flatMap((file) => byFile.get(file)?.css ?? []);
  const admin = [...reached].flatMap((file) =>
    (byFile.get(file)?.modules ?? []).filter(isAdminCode).map((module) => `${module} (${file})`),
  );
  return { files: new Set([...reached, ...css].filter((file) => !neverPrecached(byFile.get(file)))), missing, admin };
}

/** Un script ou une feuille du bundle : la seule famille d'entrées que ce filtre tranche. */
export const isBundleCode = (url: string): boolean => /^assets\/[^/]+\.(?:js|css)$/.test(url);

/** Le manifeste de précache réduit au socle ; documents, images et manifeste passent tels quels. */
export const keepSocle = <Entry extends { readonly url: string }>(entries: readonly Entry[], socle: ReadonlySet<string>): Entry[] =>
  entries.filter((entry) => !isBundleCode(entry.url) || socle.has(entry.url));

type RollupChunkLike = {
  readonly type: 'chunk';
  readonly fileName: string;
  readonly name: string;
  readonly isEntry: boolean;
  readonly imports: readonly string[];
  readonly moduleIds: readonly string[];
  readonly viteMetadata?: { readonly importedCss: ReadonlySet<string> };
};

/** Les manquements du socle, un par ligne ; vides quand le précache peut s'écrire. */
export const socleViolations = (selection: SocleSelection): readonly string[] => [
  ...(selection.missing.length > 0 ? [`le socle hors ligne est introuvable dans le bundle : ${selection.missing.join(', ')}`] : []),
  ...(selection.admin.length > 0 ? [`le précache emporterait du code d'administration : ${selection.admin.join(', ')}`] : []),
];

/**
 * Le greffon qui lit le graphe construit et la fonction que Workbox appelle sur
 * son manifeste. Les deux partagent la sélection : `generateBundle` précède
 * l'écriture du worker, que `vite-plugin-pwa` fait à la fermeture du bundle.
 *
 * LE VERDICT TOMBE À LA FERMETURE, EN TÊTE (`order: 'pre'`), ET SEULEMENT SUR
 * UN BUNDLE ÉCRIT (#25664, ligne 4 ; troisième audit de #25662). Rolldown
 * appelle `closeBundle` même quand un greffon a levé avant lui : quand
 * `vite/admin-reach.ts` refuse une fuite en `generateBundle`, le précache, qui
 * lit le même graphe, la voit aussi sur les écrans du socle — et son message
 * remplaçait celui qui nomme le chemin. Il lit donc le marqueur de
 * `vite/build-outcome.ts`, comme les préchauffages : sur une construction déjà
 * en échec, sa fermeture se tait et son filtre rend un manifeste vide (le
 * worker de `vite-plugin-pwa` l'appelle à la fermeture, et une erreur levée là
 * reprenait la main de la même façon). Sur un bundle écrit, rien ne masque
 * son verdict.
 */
export function precacheSocle(root: string, written: () => boolean): { readonly plugin: Plugin; readonly filter: <Entry extends { readonly url: string }>(entries: readonly Entry[]) => Entry[] } {
  let socle: ReadonlySet<string> | null = null;
  let violations: readonly string[] = [];
  const plugin: Plugin = {
    name: 'meeshy-precache-socle',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle)
        .filter((output): output is typeof output & RollupChunkLike => output.type === 'chunk')
        .map((chunk) => ({
          fileName: chunk.fileName,
          name: chunk.name,
          isEntry: chunk.isEntry,
          imports: chunk.imports,
          css: [...(chunk.viteMetadata?.importedCss ?? [])],
          modules: chunk.moduleIds.map((id) => relative(root, id.split('?')[0] ?? id)),
        }));
      const selection = selectSocle(chunks);
      violations = socleViolations(selection);
      socle = violations.length === 0 ? selection.files : null;
    },
    closeBundle: {
      order: 'pre',
      handler() {
        if (written() && violations.length > 0) {
          throw new Error(`Le précache du service worker est refusé (vite/precache-socle.ts, #25664) :\n${violations.map((line) => `  - ${line}`).join('\n')}`);
        }
      },
    },
  };
  const filter = <Entry extends { readonly url: string }>(entries: readonly Entry[]): Entry[] => {
    if (!written()) return [];
    if (socle === null) throw new Error(`Le précache du service worker est refusé (vite/precache-socle.ts, #25664) : ${violations.join(' ; ') || 'le bundle n\'a pas été lu'}`);
    return keepSocle(entries, socle);
  };
  return { plugin, filter };
}
