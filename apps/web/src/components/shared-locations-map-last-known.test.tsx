import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { HttpTransport } from '@/lib/api/http';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createSharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';

import { SharedLocationsMap } from './shared-locations-map';
import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';

/**
 * **HORS LIGNE, L'ÉPINGLE DIT DEPUIS QUAND** (#22712, parité avec #22662 d'iOS) — hors ligne, l'appareil ne peut plus
 * rien apprendre de neuf : chaque épingle servie n'est que la dernière position connue. Elle porte sous elle son âge
 * (« il y a 12 min »), grisée, et son nom le dit au lecteur d'écran ; une position fraîche n'en porte aucune. Sans cela,
 * on lirait une position périmée comme une position vivante.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();
let restoreOnline: (() => void) | null = null;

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
  restoreOnline?.();
  restoreOnline = null;
});

const NOW = Date.parse('2026-12-07T12:00:00Z');
const VIEW = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 14, width: 400, height: 600 };

const located = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: 'u-leo',
  latitude: 48.851,
  longitude: 2.351,
  precision: 'exact',
  radiusMeters: 10,
  circle: 'FRIEND',
  updatedAt: new Date(NOW - 12 * 60_000 - 5_000).toISOString(),
  expiresAt: new Date(NOW + 3_600_000).toISOString(),
  ...overrides,
});

const person = (): SharedLocationPerson => ({ name: 'Léo', initials: 'L', avatar: undefined, presence: undefined });

const view = (props: { readonly offline: boolean; readonly location?: SharedLocation }) => (
  <SharedLocationsMapView
    language="fr"
    locations={[props.location ?? located()]}
    view={VIEW}
    personOf={person}
    formatTime={() => '13:00'}
    status="ready"
    onZoom={() => undefined}
    onPan={() => undefined}
    onSelect={() => undefined}
    offline={props.offline}
    now={NOW}
  />
);

const pin = (node: Element) => node.querySelector('[data-shared-location-pin="u-leo"]');
const stamp = (node: Element) => pin(node)?.querySelector('[data-kit-pin-caption]') ?? null;
const named = (node: Element) => pin(node)?.querySelector('[data-kit-map-pin]')?.getAttribute('aria-label') ?? '';

describe('l’épingle d’un ami, hors ligne (#22712)', () => {
  test('elle porte son âge sous elle, et elle est grisée', async () => {
    const node = await mount(view({ offline: true }));
    expect(stamp(node)?.textContent).toBe('il y a 12 min');
    expect(pin(node)?.querySelector('[data-kit-map-pin] [data-stale]')).not.toBeNull();
  });

  test('le lecteur d’écran dit « dernière position connue · il y a 12 min »', async () => {
    const node = await mount(view({ offline: true }));
    expect(named(node)).toMatch(/, dernière position connue · il y a 12 min$/);
  });

  test('sous la minute, « à l’instant » ; au-delà de l’heure, l’heure de la position', async () => {
    const fresh = await mount(view({ offline: true, location: located({ updatedAt: new Date(NOW - 20_000).toISOString() }) }));
    expect(stamp(fresh)?.textContent).toBe('à l’instant');
    unmountAll();
    const old = await mount(view({ offline: true, location: located({ updatedAt: new Date(NOW - 3 * 3_600_000).toISOString() }) }));
    expect(stamp(old)?.textContent).toMatch(/^à \d{2}:\d{2}$/);
  });

  test('en ligne et en direct, aucune étiquette d’âge, rien de « dernière position connue »', async () => {
    const node = await mount(view({ offline: false, location: located({ updatedAt: new Date(NOW - 30_000).toISOString() }) }));
    expect(stamp(node)).toBeNull();
    expect(named(node)).not.toContain('dernière position connue');
    expect(pin(node)?.querySelector('[data-kit-map-pin] [data-stale]')).toBeNull();
  });

  test('en ligne mais posée depuis 12 min (#25271) : son âge, sans « dernière position connue » ni grisé', async () => {
    const node = await mount(view({ offline: false }));
    expect(stamp(node)?.textContent).toBe('il y a 12 min');
    expect(named(node)).toMatch(/ · il y a 12 min$/);
    expect(named(node)).not.toContain('dernière position connue');
    expect(pin(node)?.querySelector('[data-kit-map-pin] [data-stale]')).toBeNull();
  });
});

const quietDeps = (items: readonly SharedLocation[]) => {
  const transport = (async () => ({ ok: true, data: { items } })) as unknown as HttpTransport;
  transport.request = (async () => ({ ok: true, status: 200, data: { items } })) as HttpTransport['request'];
  return { source: 'gateway' as const, transport };
};

describe('la carte hors ligne (#22712)', () => {
  test('quand le navigateur perd le réseau, l’hôte date chaque épingle servie', async () => {
    restoreOnline = stubOnline(false);
    const location = located({ updatedAt: new Date(Date.now() - 7 * 60_000 - 5_000).toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    const store = createSharedLocationsStore();
    store.getState().receive(location);
    const node = await mount(
      <SharedLocationsMap language="fr" store={store} deps={quietDeps([location])} watch={() => () => undefined} viewerId={null} sharing={null} locate={async () => null} initialView={VIEW} />,
    );
    await settle();
    expect(stamp(node)?.textContent).toBe('il y a 7 min');
  });
});
