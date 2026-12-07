import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpTransport } from '@/lib/api/http';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { geoAt, type MapView } from '@/lib/map/slippy';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMap } from './shared-locations-map';
import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';

/**
 * **AU-DELÀ DE 30 PERSONNES À L'ÉCRAN, LES VOISINES SE REGROUPENT** (#22713, parité avec #22664 d'iOS) — une pastille
 * comptée par case d'écran de 72 px remplace les épingles qui s'y serrent ; elle dit « N personnes ici » au lecteur
 * d'écran et se touche au clavier. La toucher rapproche la carte, ou ouvre la première personne quand le groupe tient
 * en un point. La personne choisie ne se regroupe jamais ; sous le seuil, rien ne change.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

/** La scène que l'hôte mesure sous happy-dom (`DEFAULT_SIZE`) : la vue pure prend la même. */
const VIEW: MapView = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 12, width: 360, height: 480 };

const at = (userId: string, point: { readonly x: number; readonly y: number }, overrides: Partial<SharedLocation> = {}): SharedLocation => {
  const geo = geoAt(point, VIEW);
  return {
    userId,
    latitude: geo.latitude,
    longitude: geo.longitude,
    precision: 'exact',
    radiusMeters: 10,
    circle: 'FRIEND',
    updatedAt: new Date(Date.now() - 20_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  };
};

/** `count` personnes, une par case de 72 px : aucune ne se serre contre une autre. */
const scattered = (count: number): readonly SharedLocation[] =>
  Array.from({ length: count }, (_, index) => at(`p${String(index).padStart(2, '0')}`, { x: 36 + 72 * (index % 5), y: 36 + 72 * Math.floor(index / 5) }));

/** Deux personnes dans la même case, à 25 px l'une de l'autre (≈ 1 km à ce zoom : un rapprochement les sépare). */
const pair = (): readonly SharedLocation[] => [at('zz-a', { x: 320, y: 455 }), at('zz-b', { x: 340, y: 470 })];

const person = (userId: string): SharedLocationPerson => ({ name: userId, initials: userId.slice(0, 1).toUpperCase(), avatar: undefined, presence: undefined });

const view = (props: { readonly locations: readonly SharedLocation[]; readonly selected?: string; readonly grouped?: string[][] }) => (
  <SharedLocationsMapView
    language="fr"
    locations={props.locations}
    view={VIEW}
    personOf={person}
    formatTime={() => '13:00'}
    status="ready"
    onZoom={() => undefined}
    onPan={() => undefined}
    onSelect={() => undefined}
    selectedUserId={props.selected ?? null}
    onGroup={(ids) => props.grouped?.push([...ids])}
  />
);

const groups = (node: Element) => [...node.querySelectorAll('[data-shared-location-group]')];
const pinOf = (node: Element, id: string) => node.querySelector(`[data-shared-location-pin="${id}"]`);

describe('le regroupement des épingles (#22713)', () => {
  test('jusqu’à 30 personnes à l’écran, aucune pastille : chaque épingle reste', async () => {
    const node = await mount(view({ locations: [...scattered(28), ...pair()] }));
    expect(groups(node)).toHaveLength(0);
    expect(pinOf(node, 'zz-a')).not.toBeNull();
  });

  test('au-delà, les deux voisines d’une même case deviennent UNE pastille qui dit « 2 personnes ici »', async () => {
    const node = await mount(view({ locations: [...scattered(29), ...pair()] }));
    expect(groups(node)).toHaveLength(1);
    const pastille = groups(node)[0]?.querySelector('button');
    expect(pastille?.getAttribute('aria-label')).toBe('2 personnes ici');
    expect(pastille?.textContent).toContain('Rapproche la carte');
    expect(pinOf(node, 'zz-a')).toBeNull();
    expect(pinOf(node, 'zz-b')).toBeNull();
    expect(pinOf(node, 'p00')).not.toBeNull();
  });

  test('la personne choisie ne se regroupe jamais', async () => {
    const node = await mount(view({ locations: [...scattered(29), ...pair()], selected: 'zz-a' }));
    expect(groups(node)).toHaveLength(0);
    expect(pinOf(node, 'zz-a')).not.toBeNull();
  });

  test('la pastille est un bouton : le clavier l’atteint, et la toucher remet ses membres à l’hôte', async () => {
    const grouped: string[][] = [];
    const node = await mount(view({ locations: [...scattered(29), ...pair()], grouped }));
    const pastille = groups(node)[0]?.querySelector('button');
    expect(pastille?.tabIndex).toBe(0);
    await act(async () => pastille?.click());
    expect(grouped).toEqual([['zz-a', 'zz-b']]);
  });
});

const quietDeps = (items: readonly SharedLocation[]) => {
  const transport = (async () => ({ ok: true, data: { items } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

const host = async (locations: readonly SharedLocation[]) => {
  const store = createSharedLocationsStore();
  locations.forEach((location) => store.getState().receive(location));
  const node = await mount(
    <SharedLocationsMap language="fr" store={store} deps={quietDeps(locations)} watch={() => () => undefined} viewerId={null} sharing={null} locate={async () => null} initialView={{ center: VIEW.center, zoom: VIEW.zoom }} />,
  );
  await settle();
  return node;
};

describe('toucher une pastille sur la carte (#22713)', () => {
  test('un groupe étalé : la carte s’en rapproche jusqu’à les montrer, et la pastille se défait', async () => {
    const node = await host([...scattered(29), ...pair()]);
    const before = node.querySelector('[data-shared-locations]')?.getAttribute('data-map-center');
    await act(async () => groups(node)[0]?.querySelector('button')?.click());
    await settle();
    expect(node.querySelector('[data-shared-locations]')?.getAttribute('data-map-center')).not.toBe(before);
    expect(groups(node)).toHaveLength(0);
    expect(pinOf(node, 'zz-a')).not.toBeNull();
    expect(pinOf(node, 'zz-b')).not.toBeNull();
  });

  test('un groupe qui tient en un point : sa première personne s’ouvre, sa fiche monte', async () => {
    const twins = [at('zz-a', { x: 320, y: 455 }), { ...at('zz-a', { x: 320, y: 455 }), userId: 'zz-b', latitude: at('zz-a', { x: 320, y: 455 }).latitude + 0.0001 }];
    const node = await host([...scattered(29), ...twins]);
    await act(async () => groups(node)[0]?.querySelector('button')?.click());
    await settle();
    expect(node.querySelector('[data-unified-map-card="zz-a"]')).not.toBeNull();
  });
});
