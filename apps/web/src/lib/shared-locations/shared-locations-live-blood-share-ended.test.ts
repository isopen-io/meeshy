import { describe, expect, test } from 'bun:test';

import { SHARED_LOCATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/shared-location-event-names';

import type { SharedLocation } from '@/lib/api/shared-locations';
import type { SocketClient } from '@/lib/net/socket';

import { bindSharedLocationsLive, createSharedLocationsStore } from './shared-locations-live';

/**
 * #14685 — `blood:share-ended` efface, sur cet onglet, la DERNIÈRE POSITION
 * reçue d'une personne : retrait d'un consentement, expiration ou sortie du
 * Sang sont indiscernables, et l'effacement est idempotent.
 * `location:share-ended` continue de retirer les autres fins.
 */

const NOW = Date.parse('2026-11-08T10:30:00.000Z');

const position = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: 'sang',
  latitude: 48.85,
  longitude: 2.35,
  precision: 'neighborhood' as const,
  radiusMeters: 800,
  updatedAt: '2026-11-08T10:00:00.000Z',
  expiresAt: '2026-11-08T11:00:00.000Z',
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    on: (event: string, handler: (payload: unknown) => void) => {
      handlers.set(event, new Set([...(handlers.get(event) ?? []), handler]));
    },
    off: (event: string, handler: (payload: unknown) => void) => {
      handlers.get(event)?.delete(handler);
    },
  } as unknown as SocketClient;
  const fire = (event: string, payload: unknown) => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload));
  return { socket, fire };
}

describe('#14685 — `blood:share-ended` efface la dernière position reçue', () => {
  test('la personne disparaît, les autres gardent leur position', () => {
    const store = createSharedLocationsStore({ now: () => NOW });
    const { socket, fire } = fakeSocket();
    bindSharedLocationsLive({ socket, store });
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_CHANGED, position());
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_CHANGED, position({ userId: 'ami' }));
    expect(Object.keys(store.getState().byUser).sort()).toEqual(['ami', 'sang']);

    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: 'sang' });
    expect(Object.keys(store.getState().byUser)).toEqual(['ami']);
  });

  test('un doublon est inoffensif : la seconde fin ne change rien', () => {
    const store = createSharedLocationsStore({ now: () => NOW });
    const { socket, fire } = fakeSocket();
    bindSharedLocationsLive({ socket, store });
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_CHANGED, position());

    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: 'sang' });
    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: 'sang' });

    expect(store.getState().byUser).toEqual({});
  });

  test('`location:share-ended` retire encore les autres fins', () => {
    const store = createSharedLocationsStore({ now: () => NOW });
    const { socket, fire } = fakeSocket();
    bindSharedLocationsLive({ socket, store });
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_CHANGED, position());
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_CHANGED, position({ userId: 'ami' }));

    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: 'sang' });
    fire(SHARED_LOCATION_SERVER_EVENTS.SHARED_LOCATION_ENDED, { userId: 'ami' });

    expect(store.getState().byUser).toEqual({});
  });
});
