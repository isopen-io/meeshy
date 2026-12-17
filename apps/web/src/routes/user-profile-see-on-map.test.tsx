import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import type { SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadMotionCatalog } from '@/lib/i18n-motion-catalog';
import { receiveMotionState } from '@/lib/motion/motion-states';
import { sharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UserProfileView } from './user-profile';

/**
 * **« VOIR SUR LA CARTE », ACTION DE LA FACE ACTIONS** (#18881) — la rangée n'existe que si la personne
 * me partage SA position (rien n'est fabriqué hors de la charge servie), elle dit la précision et le temps
 * qui reste, et son geste ouvre la carte posée sur elle (`/positions?person=<id>`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const VIEWER = 'u-lecteur';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/u/kwame-mensah' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), loadMotionCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  resetFixtureFriendsForTests();
  sharedLocationsStore.getState().clear();
  sessionStore.getState().clearSession();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const sharing = (userId: string, expiresInMs = 42 * 60_000, extra: { readonly motion?: 'walking' | 'running' | 'cycling' | 'automotive' | 'stationary'; readonly updatedAt?: string } = {}) => ({
  userId,
  latitude: 38.711,
  longitude: -9.131,
  precision: 'neighborhood' as SharedLocationPrecision,
  radiusMeters: 800,
  updatedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  ...extra,
});

const KWAME = 'u-rich-kwame';

/** Le mode d'un Sang arrive comme le direct le pose, fiche ouverte (l'ouverture de session vide les caches du compte). */
const bloodMotion = async (mode: 'walking' | 'stationary' | 'automotive', minutesAgo: number) => {
  act(() =>
    receiveMotionState(
    appQueryClient,
    { userId: KWAME, mode, since: new Date(Date.now() - minutesAgo * 60_000).toISOString(), expiresAt: new Date(Date.now() + 20 * 60_000).toISOString() },
      Date.now(),
    ),
  );
  await settle();
};

/**
 * Les positions arrivent APRÈS l'ouverture de session (le magasin appartient au compte ouvert et se vide à chaque
 * changement d'identité) et APRÈS le rattrapage de la fiche : en démonstration il ne sert personne, et un
 * rattrapage fait foi sur ce qui était arrivé avant lui — la position vient donc du direct, fiche ouverte.
 */
async function mountActions(received: readonly ReturnType<typeof sharing>[] = []): Promise<HTMLDivElement> {
  sessionStore.getState().establish({ user: { id: VIEWER, username: 'lecteur', displayName: 'Lecteur' }, token: 't', sessionToken: 's', expiresIn: 3600 });
  await settle();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <UserProfileView username="kwame-mensah" />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
  act(() => container.querySelector<HTMLButtonElement>('[data-profile-face-tab="actions"]')?.click());
  await settle();
  act(() => received.forEach((location) => sharedLocationsStore.getState().receive(location)));
  await settle();
  return container;
}

describe('« Voir sur la carte » suit ce que la personne partage', () => {
  test('personne ne partage : aucune rangée, aucun bouton qui mène à une carte vide', async () => {
    const el = await mountActions();
    expect(el.querySelector('[data-see-on-map]')).toBeNull();
  });

  test('elle partage : la rangée dit la précision et le temps qui reste', async () => {
    const el = await mountActions([sharing('u-rich-kwame')]);
    const row = el.querySelector('[data-see-on-map]');
    expect(row).not.toBeNull();
    expect(row?.querySelector('[data-profile-where-hero]')?.getAttribute('aria-label')?.startsWith('Voir Kwame')).toBe(true);
    expect(row?.textContent).toContain('À un quartier près');
    expect(row?.textContent).toMatch(/4[12]\s?min/);
  });

  test('une position exacte ne s’écrit pas : le sablier et le temps restant suffisent, la précision reste dite (#24048)', async () => {
    const el = await mountActions([{ ...sharing('u-rich-kwame'), precision: 'exact', radiusMeters: 0 }]);
    const hero = el.querySelector('[data-see-on-map] [data-profile-where-hero]');
    expect(hero?.textContent).not.toContain('Position exacte');
    const remaining = hero?.querySelector('[data-profile-where-remaining]');
    expect(remaining?.querySelector('svg')).not.toBeNull();
    expect(remaining?.textContent).toMatch(/^encore 4[12]\s?min$/);
    expect(hero?.getAttribute('aria-label')).toMatch(/Position exacte, encore 4[12]\s?min$/);
  });

  test('une position floue garde son mot : « À un quartier près », à côté du temps restant', async () => {
    const el = await mountActions([sharing('u-rich-kwame')]);
    const hero = el.querySelector('[data-see-on-map] [data-profile-where-hero]');
    expect(hero?.querySelector('[data-profile-where-precision]')?.textContent).toBe('À un quartier près');
    expect(hero?.textContent).not.toContain(' · ');
    expect(hero?.getAttribute('aria-label')).toMatch(/À un quartier près, encore 4[12]\s?min$/);
  });

  test('le geste ouvre la carte posée sur la personne', async () => {
    const el = await mountActions([sharing('u-rich-kwame')]);
    act(() => el.querySelector<HTMLButtonElement>('[data-see-on-map] button')?.click());
    expect(window.location.pathname).toBe('/positions');
    expect(new URLSearchParams(window.location.search).get('person')).toBe('u-rich-kwame');
  });

  test('le partage d’une AUTRE personne ne se montre pas ici', async () => {
    const el = await mountActions([sharing('u-ada')]);
    expect(el.querySelector('[data-see-on-map]')).toBeNull();
  });
});

/**
 * **LA MINI-CARTE DE « NOTRE CERCLE » DIT COMMENT LA PERSONNE SE DÉPLACE** (#23521, iso #23520) — sur le web, « Voir
 * notre cercle » ouvre la face Actions, et la carte de sa position y est déjà : elle dit maintenant le mode de
 * déplacement SERVI (celui des Sangs, avec sa durée, sinon celui que le partage exact porte, frais), le visuel comme
 * le lecteur d'écran. Rien n'est servi : la mini-carte seule. Aucune position : aucune section, mode servi ou non.
 */
describe('la mini-carte dit comment la personne se déplace, seulement si c’est servi', () => {
  test('le partage exact porte « à pied », frais : la carte le dit, à l’œil et à l’oreille', async () => {
    const el = await mountActions([{ ...sharing(KWAME, 42 * 60_000, { motion: 'walking' }), precision: 'exact' as SharedLocationPrecision, radiusMeters: 0 }]);
    const hero = el.querySelector('[data-see-on-map] [data-profile-where-hero]');
    expect(hero?.querySelector('[data-profile-where-motion]')?.textContent).toBe('À pied');
    expect(hero?.getAttribute('aria-label')).toMatch(/^Voir Kwame[^,]* sur la carte, À pied, Dernière position/);
  });

  test('le mode d’un Sang, servi à part, dit aussi depuis quand', async () => {
    const el = await mountActions([sharing(KWAME)]);
    await bloodMotion('stationary', 12);
    const motion = el.querySelector('[data-see-on-map] [data-profile-where-motion]');
    expect(motion?.getAttribute('data-profile-where-motion')).toBe('stationary');
    expect(motion?.textContent).toBe('Immobile depuis 12 min');
    expect(el.querySelector('[data-see-on-map] [data-profile-where-hero]')?.getAttribute('aria-label')).toContain(', Immobile depuis 12 min, ');
  });

  test('le mode d’un Sang passe avant celui du partage', async () => {
    const el = await mountActions([{ ...sharing(KWAME, 42 * 60_000, { motion: 'walking' }), precision: 'exact' as SharedLocationPrecision, radiusMeters: 0 }]);
    await bloodMotion('automotive', 3);
    expect(el.querySelector('[data-see-on-map] [data-profile-where-motion]')?.textContent).toBe('En voiture depuis 3 min');
  });

  test('aucun mode servi : la mini-carte seule, sans ligne vide', async () => {
    const el = await mountActions([sharing(KWAME)]);
    expect(el.querySelector('[data-see-on-map] [data-profile-where-hero]')).not.toBeNull();
    expect(el.querySelector('[data-profile-where-motion]')).toBeNull();
    expect(el.querySelector('[data-see-on-map] [data-profile-where-hero]')?.getAttribute('aria-label')).toMatch(/^Voir Kwame[^,]* sur la carte, Dernière position/);
  });

  test('un mode de partage vieux de plus de cinq minutes ne se dit plus', async () => {
    const stale = new Date(Date.now() - 6 * 60_000).toISOString();
    const el = await mountActions([{ ...sharing(KWAME, 42 * 60_000, { motion: 'cycling', updatedAt: stale }), precision: 'exact' as SharedLocationPrecision, radiusMeters: 0 }]);
    expect(el.querySelector('[data-profile-where-motion]')).toBeNull();
  });

  test('un mode servi sans position : aucune section, jamais une carte vide', async () => {
    const el = await mountActions();
    await bloodMotion('walking', 4);
    expect(el.querySelector('[data-see-on-map]')).toBeNull();
    expect(el.querySelector('[data-profile-where-motion]')).toBeNull();
  });
});
