import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { formatDistance } from '@/lib/map/publications';
import { remainingWords } from '@/lib/shared-locations/position-card';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';
import { UnifiedMapPersonCard, type PersonCardModel } from './unified-map-person-card';

/**
 * « AWA ARRIVE DANS 12 MIN · 2,4 KM », SUR LA FICHE ET SUR L'ÉPINGLE (#24711) — seulement quand la passerelle sert
 * l'arrivée (lecteur exact, #24706) et que la position qui la porte est fraîche. Sans elle, ni la fiche ni l'épingle
 * ne disent rien de plus : aucun texte fabriqué, aucune notification simulée.
 */

const AWA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const iso = (minutesFromNow: number): string => new Date(NOW + minutesFromNow * 60_000).toISOString();
const ARRIVAL = { arrivesAt: iso(12), remainingMeters: 2400 };
const said = (): string => `Arrive dans ${remainingWords('fr', 12)} · ${formatDistance('fr', 2400)}`;

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();
const unmounts: Array<() => void> = [];

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterEach(() => {
  unmountAll();
  unmounts.splice(0).forEach((unmount) => unmount());
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const model = (overrides: Partial<PersonCardModel> = {}): PersonCardModel => ({
  id: AWA,
  name: 'Awa',
  avatar: undefined,
  presence: undefined,
  circle: 'CLOSE',
  precision: 'exact',
  updatedAt: iso(-1),
  expiresAt: iso(60),
  motion: undefined,
  distance: { kind: 'unknown' },
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.85%2C2.35',
  actions: ['call', 'write'],
  overflow: [],
  battery: undefined,
  listening: undefined,
  ...overrides,
});

const card = (value: PersonCardModel) => (
  <UnifiedMapPersonCard
    language="fr"
    model={value}
    now={NOW}
    handlers={{ onCall: () => undefined, onWrite: () => undefined, talkie: undefined, onBring: () => undefined, onOverflow: () => undefined, onAuthorizeLocation: () => undefined, onStep: () => undefined }}
  />
);

const location = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: AWA,
  latitude: 48.85,
  longitude: 2.35,
  precision: 'exact',
  radiusMeters: 0,
  updatedAt: iso(-1),
  expiresAt: iso(60),
  ...overrides,
});

const person = (): SharedLocationPerson => ({ name: 'Awa', initials: 'A', avatar: undefined, presence: undefined });

const pinOf = (served: SharedLocation): HTMLElement => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <SharedLocationsMapView
        language="fr"
        locations={[served]}
        view={{ center: { latitude: 48.85, longitude: 2.35 }, zoom: 12, width: 400, height: 600 }}
        personOf={person}
        formatTime={() => '11:00'}
        status="ready"
        onZoom={() => undefined}
        onPan={() => undefined}
        onSelect={() => undefined}
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        now={NOW}
      />,
    ),
  );
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const pin = container.querySelector<HTMLElement>(`[data-shared-location-pin="${AWA}"]`);
  if (pin === null) throw new Error('aucune épingle');
  return pin;
};

const labelOf = (pin: HTMLElement): string => pin.querySelector('[aria-label]')?.getAttribute('aria-label') ?? '';

describe('la fiche d’une personne dit son arrivée', () => {
  test('servie et fraîche : « Arrive dans 12 min · 2,4 km », lisible tel quel', async () => {
    const node = await mount(card(model({ arrival: ARRIVAL })));
    expect(node.querySelector('[data-unified-map-card-arrival]')?.textContent).toBe(said());
  });

  test('non servie : rien', async () => {
    const node = await mount(card(model()));
    expect(node.querySelector('[data-unified-map-card-arrival]')).toBeNull();
    expect(node.textContent).not.toContain('Arrive');
  });

  test('portée par une position vieille de six minutes : rien', async () => {
    const node = await mount(card(model({ arrival: ARRIVAL, updatedAt: iso(-6) })));
    expect(node.querySelector('[data-unified-map-card-arrival]')).toBeNull();
  });
});

describe('l’épingle d’une personne dit son arrivée', () => {
  test('servie : la pastille courte sous l’épingle, la phrase entière dans son nom', () => {
    const pin = pinOf(location({ arrival: ARRIVAL }));
    expect(pin.querySelector('[data-kit-pin-caption]')?.textContent).toBe(remainingWords('fr', 12));
    expect(labelOf(pin)).toContain(said());
  });

  test('non servie : l’épingle d’avant, sans pastille ni phrase de plus', () => {
    const pin = pinOf(location());
    expect(pin.querySelector('[data-kit-pin-caption]')).toBeNull();
    expect(labelOf(pin)).not.toContain('Arrive');
  });
});
