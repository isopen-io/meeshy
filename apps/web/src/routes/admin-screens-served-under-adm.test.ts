import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { resolveRouteAccess } from '@/lib/session-guard';

import { ADMIN_SCREEN_NAMES, loadAdminScreen } from './admin-screens';
import { ROUTES } from './route-table';

/**
 * **UN ÉCRAN D'ADMINISTRATION N'EST SERVI QUE SOUS UNE ADRESSE `/adm…`** (#25642).
 *
 * La garde de session rend privée toute clé d'administration (`isAdminRouteKey`,
 * #25590), et une clé l'est si et seulement si son adresse commence par `/adm`.
 * Un écran d'administration servi sous une autre adresse échapperait donc à la
 * garde : son code et ses libellés partiraient chez un visiteur anonyme.
 *
 * Le témoin précédent lisait le TEXTE de la table : il ne voyait qu'un chargeur
 * écrit `const x = () => adminRelay(…)`, et ni `screen: () => adminRelay(…)` en
 * ligne, ni `import('@/routes/admin-…')` direct. Celui-ci interroge la table
 * RÉSOLUE : il appelle chaque chargeur, relais compris, et compare l'écran
 * obtenu à tout ce qu'exportent les modules `routes/admin*.tsx`. L'écriture de
 * la route ne compte plus, seul compte ce qu'elle charge. Et il demande à la
 * garde de session elle-même ce qu'elle décide pour la clé de cette route :
 * une adresse `/adm…` sous une clé que la garde ne reconnaît pas serait aussi
 * publique.
 */
type Loader = () => Promise<{ readonly default: unknown }>;
type ServedRoute = { readonly key: string; readonly pattern: string; readonly screen: unknown };

const ROUTES_DIR = fileURLToPath(new URL('.', import.meta.url));

const ADMIN_MODULE_FILES = readdirSync(ROUTES_DIR)
  .filter((file) => /^admin[\w-]*\.tsx$/.test(file) && !file.includes('.test.'))
  .sort();

async function adminExports(): Promise<ReadonlySet<unknown>> {
  const modules = await Promise.all(ADMIN_MODULE_FILES.map((file) => import(`./${file}`) as Promise<Record<string, unknown>>));
  const relayed = await Promise.all(ADMIN_SCREEN_NAMES.map((name) => loadAdminScreen(name)));
  return new Set([
    ...modules.flatMap((module) => Object.values(module)).filter((value) => typeof value === 'function' || (typeof value === 'object' && value !== null)),
    ...relayed.map((module) => module.default),
  ]);
}

async function servedRoutes(): Promise<ReadonlyArray<ServedRoute>> {
  const entries: ReadonlyArray<readonly [string, { readonly pattern: string; readonly screen: Loader }]> = Object.entries(ROUTES);
  return Promise.all(entries.map(async ([key, route]) => ({ key, pattern: route.pattern, screen: (await route.screen()).default })));
}

const isAdminAddress = (pattern: string): boolean => /^\/adm(?:in)?(?:\/|$)/.test(pattern);

const isPrivateToVisitors = (routeKey: string): boolean =>
  (['anonymous', 'guest'] as const).every(
    (sessionStatus) => resolveRouteAccess({ sessionStatus, source: 'gateway', routeKey }) === 'redirect-login',
  );

describe('un écran d’administration n’est servi que sous une adresse /adm… (#25642)', () => {
  test('la résolution voit toute la table et tous les écrans — sinon zéro écran ressemblerait à un succès', async () => {
    const [admin, served] = await Promise.all([adminExports(), servedRoutes()]);

    expect(ADMIN_MODULE_FILES.length).toBeGreaterThan(30);
    expect(served.length).toBe(Object.keys(ROUTES).length);
    expect(served.filter(({ screen }) => typeof screen !== 'function').map(({ key }) => key)).toEqual([]);
    expect(served.filter(({ screen }) => admin.has(screen)).length).toBeGreaterThan(40);
  }, 60_000);

  test('chaque route qui charge un écran d’administration a une adresse /adm…', async () => {
    const [admin, served] = await Promise.all([adminExports(), servedRoutes()]);

    const exposed = served.filter(({ screen, pattern }) => admin.has(screen) && !isAdminAddress(pattern));
    expect(exposed.map(({ key, pattern }) => `${key} (${pattern})`)).toEqual([]);
  }, 60_000);

  test('la garde de session refuse au visiteur anonyme et à l’invité chaque route qui charge un écran d’administration', async () => {
    const [admin, served] = await Promise.all([adminExports(), servedRoutes()]);

    const open = served.filter(({ screen, key }) => admin.has(screen) && !isPrivateToVisitors(key));
    expect(open.map(({ key, pattern }) => `${key} (${pattern})`)).toEqual([]);
  }, 60_000);

  test('chaque écran du relais est servi, et seulement sous /adm…', async () => {
    const [relayed, served] = await Promise.all([Promise.all(ADMIN_SCREEN_NAMES.map((name) => loadAdminScreen(name))), servedRoutes()]);

    const addresses = relayed.map((module, index) => ({
      name: ADMIN_SCREEN_NAMES[index],
      patterns: served.filter(({ screen }) => screen === module.default).map(({ pattern }) => pattern),
    }));
    expect(addresses.filter(({ patterns }) => patterns.length === 0).map(({ name }) => name)).toEqual([]);
    expect(addresses.filter(({ patterns }) => !patterns.every(isAdminAddress)).map(({ name, patterns }) => `${name}: ${patterns.join(', ')}`)).toEqual([]);
  }, 60_000);
});
