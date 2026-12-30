import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';


import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { receiveUnwellState } from '@/lib/unwell/unwell-live';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';

/**
 * L'ÉPINGLE DIT L'ÂGE DE SA POSITION, ET LE MALAISE AU-DESSUS DE L'AVATAR (#25271, iso `LocationMapPinsLayer.ageStamp`
 * et `LocationMapPinUnwellMark` d'iOS #25267) : dès qu'une position n'est plus en direct (deux minutes), son âge se
 * pose sous elle et s'entend dans son nom ; une personne qui ne se sent pas bien porte le cœur d'alerte — seulement
 * servi, seulement sous un cercle qui l'ouvre (Sang), seulement tant que l'état vit. Le cœur est muet : la plaque le
 * dit en entier.
 */

const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const NOW = Date.parse('2026-12-21T15:00:00Z');
const VIEW = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 12, width: 400, height: 600 };

const location = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: ADA,
  latitude: 48.85,
  longitude: 2.35,
  precision: 'exact',
  radiusMeters: 0,
  updatedAt: '2026-12-21T14:59:30Z',
  expiresAt: '2026-12-21T16:00:00Z',
  ...overrides,
});

const person = (): SharedLocationPerson => ({ name: 'Ada', initials: 'A', avatar: undefined, presence: undefined });

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const unmounts: Array<() => void> = [];

const pinOf = ({ client = new QueryClient(), at = location(), offline = false, selectedId = null }: { readonly client?: QueryClient; readonly at?: SharedLocation; readonly offline?: boolean; readonly selectedId?: string | null } = {}): HTMLElement => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <SharedLocationsMapView language="fr" locations={[at]} view={VIEW} personOf={person} formatTime={() => '16:00'} status="ready" onZoom={() => undefined} onPan={() => undefined} onSelect={() => undefined} client={client} offline={offline} selectedUserId={selectedId} now={NOW} />,
    ),
  );
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const pin = container.querySelector<HTMLElement>(`[data-shared-location-pin="${ADA}"]`);
  if (pin === null) throw new Error('aucune épingle');
  return pin;
};

const labelOf = (pin: HTMLElement): string => pin.querySelector('[aria-label]')?.getAttribute('aria-label') ?? '';

const unwellClient = (): QueryClient => {
  const client = new QueryClient();
  receiveUnwellState(client, { userId: ADA, since: '2026-12-21T14:10:00Z', expiresAt: '2026-12-21T20:00:00Z' }, NOW);
  return client;
};

const circled = (circle: NonNullable<SharedLocation['circle']>): SharedLocation => location({ circle });

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterEach(() => unmounts.splice(0).forEach((unmount) => unmount()));

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('l’âge de la position, dès qu’elle n’est plus en direct', () => {
  test('en direct : aucun âge', () => {
    const pin = pinOf();
    expect(pin.textContent).not.toContain('il y a');
    expect(labelOf(pin)).not.toContain('il y a');
  });

  test('posée depuis 12 minutes, en ligne : son âge sous elle, et dans son nom', () => {
    const pin = pinOf({ at: location({ updatedAt: '2026-12-21T14:48:00Z' }) });
    expect(pin.textContent).toContain('il y a 12 min');
    expect(labelOf(pin)).toContain('· il y a 12 min');
    expect(labelOf(pin)).not.toContain('dernière position connue');
  });
});

describe('la personne choisie', () => {
  test('sa plaque dit déjà l’âge : l’épingle ne le montre plus, son nom le garde', () => {
    const pin = pinOf({ at: location({ updatedAt: '2026-12-21T14:48:00Z' }), selectedId: ADA });
    expect(pin.textContent).not.toContain('il y a');
    expect(labelOf(pin)).toContain('· il y a 12 min');
  });

  test('hors ligne, l’épingle garde sa dernière position connue datée', () => {
    expect(pinOf({ at: location({ updatedAt: '2026-12-21T14:48:00Z' }), selectedId: ADA, offline: true }).textContent).toContain('il y a 12 min');
  });
});

describe('le cœur d’alerte au-dessus de l’avatar', () => {
  test('un Sang qui ne se sent pas bien : le cœur, muet', () => {
    const mark = pinOf({ client: unwellClient(), at: circled('BLOOD') }).querySelector<HTMLElement>('[data-pin-unwell]');
    expect(mark).not.toBeNull();
    expect(mark?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  test('un cercle qui ne l’ouvre pas : rien, même resté en cache', () => {
    expect(pinOf({ client: unwellClient(), at: circled('CLOSE') }).querySelector('[data-pin-unwell]')).toBeNull();
  });

  test('rien de servi : rien', () => {
    expect(pinOf({ at: circled('BLOOD') }).querySelector('[data-pin-unwell]')).toBeNull();
  });
});
