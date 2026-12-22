import { describe, expect, test } from 'bun:test';

import { resolveRouteAccess } from '@/lib/session-guard';
import { ROUTES } from '@/routes/route-table';

import { isAdminRouteKey } from './admin-route-key';
import { ADMIN_ROUTE_KEYS } from './admin-routes';

/**
 * #25590 — la garde de session reconnaît une clé d'administration à son nom.
 * Ces témoins gardent l'accord entre la loi, la table des sections et le
 * routeur : aucune adresse `/adm…` ne lui échappe, aucune autre n'y tombe.
 */
describe("la loi d'une clé d'administration (#25590)", () => {
  test('chaque clé de la table des sections est reconnue', () => {
    expect(ADMIN_ROUTE_KEYS.length).toBeGreaterThan(40);
    for (const key of ADMIN_ROUTE_KEYS) expect(isAdminRouteKey(key)).toBe(true);
  });

  test('une route est reconnue si et seulement si son adresse est /adm, /admin ou sous l’un d’eux', () => {
    const routes = Object.entries(ROUTES);
    expect(routes.filter(([key]) => isAdminRouteKey(key)).length).toBeGreaterThan(40);
    for (const [key, route] of routes) expect([key, isAdminRouteKey(key)]).toEqual([key, /^\/adm(?:in)?(?:\/|$)/.test(route.pattern)]);
  });

  test("une section d'administration ajoutée demain est privée sans qu'on ait à y penser", () => {
    expect(resolveRouteAccess({ sessionStatus: 'anonymous', source: 'gateway', routeKey: 'admNouvelleSection' })).toBe('redirect-login');
    expect(resolveRouteAccess({ sessionStatus: 'guest', source: 'gateway', routeKey: 'adminNouvelleFiche' })).toBe('redirect-login');
    expect(resolveRouteAccess({ sessionStatus: 'authenticated', source: 'gateway', routeKey: 'admNouvelleSection' })).toBe('allow');
  });

  test('un mot qui commence par « adm » sans être une clé d’administration reste public', () => {
    expect(isAdminRouteKey('admission')).toBe(false);
    expect(isAdminRouteKey('administrer')).toBe(false);
  });
});
