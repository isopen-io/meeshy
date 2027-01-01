import { describe, expect, test } from 'bun:test';

import { NOW_PLAYING_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/now-playing-event-names';
import { SHARED_LOCATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/shared-location-event-names';

import type { ApiResult } from '@/lib/api/http';
import type { NowPlayingChangedEventData } from '@meeshy/shared/types/now-playing';
import type { SocketClient } from '@/lib/net/socket';

import { bindListeningLive, createListeningStore } from './listening-live';

/**
 * #14685 — `blood:share-ended` efface, sur cet onglet, le DERNIER TITRE reçu
 * d'une personne : retrait d'un consentement, expiration ou sortie du Sang
 * sont indiscernables, et l'effacement est idempotent. `now-playing:cleared`
 * continue de faire la même chose pour les autres fins.
 */

const ME = 'me';
const PROCHE = 'proche';
const SANG = 'sang';

const changed = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  userId: PROCHE,
  category: 'music',
  updatedAt: '2026-11-07T10:00:00.000Z',
  expiresAt: '2026-11-07T10:15:00.000Z',
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
    },
    off: (event: string, handler: (payload: unknown) => void) => {
      handlers.get(event)?.delete(handler);
    },
  } as unknown as SocketClient;
  const fire = (event: string, payload: unknown): void => handlers.get(event)?.forEach((handler) => handler(payload));
  return { socket, fire };
}

const noSnapshot = async (): Promise<ApiResult<readonly NowPlayingChangedEventData[]>> => ({ ok: true, data: [] });

describe('#14685 — `blood:share-ended` efface le dernier titre reçu', () => {
  test('le Sang disparaît, le Proche garde le sien ; `cleared` efface encore le Proche', () => {
    const store = createListeningStore();
    const { socket, fire } = fakeSocket();
    bindListeningLive({ socket, store, viewerId: () => ME, snapshot: noSnapshot });
    fire(NOW_PLAYING_SERVER_EVENTS.NOW_PLAYING_CHANGED, changed());
    fire(NOW_PLAYING_SERVER_EVENTS.NOW_PLAYING_CHANGED, changed({ userId: SANG, title: 'Clair de lune', source: 'Spotify' }));
    expect(Object.keys(store.getState().byUser).sort()).toEqual([PROCHE, SANG]);

    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: SANG });
    expect(Object.keys(store.getState().byUser)).toEqual([PROCHE]);

    fire(NOW_PLAYING_SERVER_EVENTS.NOW_PLAYING_CLEARED, { userId: PROCHE });
    expect(store.getState().byUser).toEqual({});
  });

  test('un doublon est inoffensif : la seconde fin ne change rien', () => {
    const store = createListeningStore();
    const { socket, fire } = fakeSocket();
    bindListeningLive({ socket, store, viewerId: () => ME, snapshot: noSnapshot });
    fire(NOW_PLAYING_SERVER_EVENTS.NOW_PLAYING_CHANGED, changed({ userId: SANG, title: 'Clair de lune' }));

    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: SANG });
    fire(SHARED_LOCATION_SERVER_EVENTS.BLOOD_SHARE_ENDED, { userId: SANG });

    expect(store.getState().byUser).toEqual({});
  });
});
