import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { KIT_ROUTES, ROUTES } from '@/routes/route-table';

/**
 * **LE CATALOGUE D'ADMINISTRATION NE SE CHARGE QUE PAR L'ADMINISTRATION**
 * (décision porteur 2026-10-23, `decisions.md` D-225) — contrepartie de son
 * plafond porté à 500 Ko (`budgets.json › on_demand_chunks.interface_catalogs_admin`) :
 * ce poids n'est acceptable que parce qu'aucun lecteur ne le paie hors de
 * `/adm`. `admin-catalog-loading.test.ts` garde un sens (toute route `/adm…`
 * le charge) ; ce témoin garde l'autre : RIEN d'autre ne le charge.
 *
 * Trois portes, lues dans la SOURCE (même raison que son voisin : à l'exécution,
 * le catalogue est déjà en mémoire, partagé par tous les témoins du processus) :
 * - les fichiers `interface-catalogs/catalog-admin-<langue>` ne sont atteints
 *   que par un `import()` de `lib/i18n-admin-catalog.ts` — aucune importation
 *   statique ailleurs, ni depuis la coque, ni depuis le routeur, ni depuis les
 *   catalogues communs (un `import type` n'émet rien et reste permis) ;
 * - `loadAdminInterfaceCatalog` / `suspendForAdminInterfaceCatalog` ne sont
 *   appelés que par le relais des écrans d'administration
 *   (`routes/admin-screens.ts`, #25590) et les écrans `routes/admin*.tsx` ;
 * - dans la table (`ROUTES` comme `KIT_ROUTES`), une route dont le chargeur
 *   ATTEINT l'administration — `adminRelay(`, un module `@/routes/admin…` ou
 *   `@/components/admin…`, écrit en ligne ou par un chargeur nommé qui y mène —
 *   n'a qu'une adresse `/adm…` (ou le pont `/admin…`).
 * Cette troisième porte lit le TEXTE, et c'est ce qui la rend nécessaire à côté
 * de `routes/admin-screens-served-under-adm.test.ts` (#25642), qui interroge la
 * table RÉSOLUE : ce dernier compare l'écran OBTENU aux écrans d'administration,
 * donc ne voit pas une route publique qui passe par le relais puis rend un
 * écran public (`adminRelay(…).then(() => import('@/routes/home'))`) — un
 * visiteur anonyme y télécharge pourtant le relais, l'écran et le catalogue
 * d'administration. Ni la branche `__SHELL__ = true` qu'il ne résout pas, ni un
 * écran d'administration enveloppé ou rangé sous `components/admin` (#25654).
 * Le graphe CONSTRUIT est gardé en plus par `measure-weight.mjs`
 * (`dynamic_only: true`) : un import statique du chunk y est rouge ; et, pour
 * toute la famille que ce texte ne lit pas (chargeur `function`/`let`/annoté,
 * `$x`, spécificateur relatif ou en gabarit, alias importé, écran public qui
 * importe lui-même l'administration), par `vite/admin-reach.ts` (#25657) : la
 * construction échoue.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const LOADER_FILE = 'lib/i18n-admin-catalog.ts';
const ROUTE_TABLE = 'routes/route-table.tsx';
/* Le relais des écrans d'administration (#25590) : la table y renvoie, c'est lui qui charge le catalogue. */
const ADMIN_RELAY = 'routes/admin-screens.ts';

const isProductionSource = (path: string): boolean =>
  /\.(ts|tsx)$/.test(path) && !path.includes('.test.') && !path.startsWith('test-support/') && !path.includes('/__tests__/');

const SOURCES: ReadonlyArray<{ readonly path: string; readonly text: string }> = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((path) => path.split('\\').join('/'))
  .filter(isProductionSource)
  .map((path) => ({ path, text: readFileSync(`${SRC}/${path}`, 'utf8') }));

const withoutTypeImports = (text: string): string => text.replace(/import\s+type\s[^;]*;/g, '');

const ADMIN_CATALOG_SPECIFIER = /['"][^'"]*interface-catalogs\/catalog-admin-[a-z]+(?:\.ts)?['"]/g;
const LOADER_CALL = /\b(?:loadAdminInterfaceCatalog|suspendForAdminInterfaceCatalog)\(/;

const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ADMIN_REACH = /\badminRelay\(|['"]@\/(?:routes|components)\/admin/;

/** Les chargeurs NOMMÉS de la table qui atteignent l'administration, directement ou par un autre chargeur nommé. */
function adminReachingLoaders(table: string): ReadonlySet<string> {
  const loaders = [...table.matchAll(/^const\s+(\w+)\s*=\s*([\s\S]*?);\s*\n(?=\S)/gm)].map(([, name, body]) => ({
    name: String(name),
    body: String(body),
  }));
  const reach = (names: ReadonlySet<string>): ReadonlySet<string> => {
    const byName = names.size === 0 ? null : new RegExp(`\\b(?:${[...names].map(escapeRegExp).join('|')})\\b`);
    const next = new Set(loaders.filter(({ body }) => ADMIN_REACH.test(body) || byName?.test(body) === true).map(({ name }) => name));
    return next.size === names.size ? next : reach(next);
  };
  return reach(new Set());
}

/** Le corps d'un littéral d'objet `export const <nom> = { … }`, lu à la profondeur d'accolades. */
function objectLiteralBody(table: string, name: string): string {
  const start = table.indexOf(`export const ${name} = {`);
  if (start < 0) return '';
  const open = table.indexOf('{', start);
  const close = matchingBrace(table, open);
  return table.slice(open + 1, close);
}

type BraceScan = { readonly depth: number; readonly quote: string | null; readonly escaped: boolean; readonly close: number };

function matchingBrace(text: string, open: number): number {
  const scan = [...text.slice(open)].reduce<BraceScan>(
    (state, char, offset) => {
      if (state.close >= 0) return state;
      if (state.quote !== null) {
        if (state.escaped) return { ...state, escaped: false };
        if (char === '\\') return { ...state, escaped: true };
        return char === state.quote ? { ...state, quote: null } : state;
      }
      if (char === "'" || char === '"' || char === '`') return { ...state, quote: char };
      if (char === '{') return { ...state, depth: state.depth + 1 };
      if (char !== '}') return state;
      return state.depth === 1 ? { ...state, close: open + offset } : { ...state, depth: state.depth - 1 };
    },
    { depth: 0, quote: null, escaped: false, close: -1 },
  );
  return scan.close >= 0 ? scan.close : text.length;
}

/** Les entrées `clé: { … }` de premier niveau d'un corps de littéral. */
function routeEntries(body: string): ReadonlyArray<{ readonly key: string; readonly pattern: string; readonly text: string }> {
  const entry = /(\w+):\s*\{/y;
  const collect = (from: number, acc: ReadonlyArray<{ key: string; pattern: string; text: string }>): ReadonlyArray<{ key: string; pattern: string; text: string }> => {
    const next = body.slice(from).search(/\w+:\s*\{/);
    if (next < 0) return acc;
    entry.lastIndex = from + next;
    const match = entry.exec(body);
    if (match === null) return acc;
    const open = entry.lastIndex - 1;
    const close = matchingBrace(body, open);
    const text = body.slice(open, close + 1);
    const pattern = /pattern:\s*'([^']*)'/.exec(text)?.[1] ?? '';
    return collect(close + 1, [...acc, { key: String(match[1]), pattern, text }]);
  };
  return collect(0, []);
}

describe('le catalogue d’administration n’est chargé que par l’administration', () => {
  test('la lecture des sources voit l’application — sinon zéro fichier ressemblerait à un succès', () => {
    expect(SOURCES.length).toBeGreaterThan(500);
    expect(SOURCES.some(({ path }) => path === LOADER_FILE)).toBe(true);
    expect(SOURCES.some(({ path }) => path === ROUTE_TABLE)).toBe(true);
  });

  test('seul i18n-admin-catalog.ts désigne les fichiers catalog-admin-*, et seulement par import()', () => {
    const referencing = SOURCES.filter(({ text }) => withoutTypeImports(text).match(ADMIN_CATALOG_SPECIFIER) !== null).map(({ path }) => path);
    expect(referencing).toEqual([LOADER_FILE]);

    const loader = withoutTypeImports(SOURCES.find(({ path }) => path === LOADER_FILE)?.text ?? '');
    const references = loader.match(ADMIN_CATALOG_SPECIFIER) ?? [];
    const dynamic = loader.match(/import\(\s*['"][^'"]*interface-catalogs\/catalog-admin-[a-z]+(?:\.ts)?['"]\s*\)/g) ?? [];
    expect(references.length).toBeGreaterThanOrEqual(4);
    expect(dynamic.length).toBe(references.length);
  });

  test('seuls le relais et les écrans d’administration déclenchent son chargement', () => {
    const callers = SOURCES.filter(({ path, text }) => path !== LOADER_FILE && LOADER_CALL.test(text)).map(({ path }) => path);
    expect(callers).toContain(ADMIN_RELAY);
    expect(callers.filter((path) => path !== ADMIN_RELAY && !/^routes\/admin[\w-]*\.tsx$/.test(path))).toEqual([]);
  });

  test('dans la table, une route qui atteint l’administration — relais, module admin, chargeur qui y mène — n’a qu’une adresse /adm…', () => {
    const table = withoutComments(SOURCES.find(({ path }) => path === ROUTE_TABLE)?.text ?? '');
    const loaders = adminReachingLoaders(table);
    const byLoader = new RegExp(`\\b(?:${[...loaders].map(escapeRegExp).join('|')})\\b`);
    const entries = ['ROUTES', 'KIT_ROUTES'].flatMap((name) => routeEntries(objectLiteralBody(table, name)));
    const reaching = entries.filter(({ text }) => ADMIN_REACH.test(text) || byLoader.test(text));

    expect(entries.map(({ key }) => key).sort()).toEqual([...Object.keys(ROUTES), ...Object.keys(KIT_ROUTES)].sort());
    expect(entries.filter(({ pattern }) => pattern === '').map(({ key }) => key)).toEqual([]);
    expect(loaders.size).toBeGreaterThanOrEqual(20);
    expect(reaching.length).toBeGreaterThanOrEqual(40);
    expect(reaching.filter(({ pattern }) => !pattern.startsWith('/adm')).map(({ key, pattern }) => `${key} (${pattern})`)).toEqual([]);
  });
});
