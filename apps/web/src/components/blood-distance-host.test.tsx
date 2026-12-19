import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { BLOOD_DISTANCE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/blood-distance-event-names';

import type { ApiResult } from '@/lib/api/http';
import { bloodDistanceOf } from '@/lib/blood-distance/distance-states';
import type { SocketClient } from '@/lib/net/socket';
import { pillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BloodDistanceHost } from './blood-distance-host';

/**
 * L'HÔTE DE LA DISTANCE DE MES SANGS (#18752) — accroché à chaque socket, il range l'état servi dans le cache et
 * rattrape à chaque accroche. Rien à la pastille, rien émis, aucune notification : une distance n'est pas un
 * événement.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const emitted: string[] = [];
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: (event: string) => void emitted.push(event),
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  return { socket, emitted, fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload)) };
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

const served = (userId: string, meters: number): BloodDistanceState => ({
  userId,
  distance: { meters, bucket: meters < 1000 ? 'meters' : 'km' },
  measuredAt: new Date(Date.now() - 600_000).toISOString(),
  expiresAt: new Date(Date.now() + 1_200_000).toISOString(),
});

describe('l’hôte de la distance', () => {
  test('un état reçu se range, en silence ; l’effacement le retire', async () => {
    const client = new QueryClient();
    const { socket, fire, emitted } = fakeSocket();
    const pillBefore = pillAnnouncementStore.getState().queue.length;
    await mount(<BloodDistanceHost client={client} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} />);
    await act(async () => fire(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_UPDATED, { userId: AWA, state: served(AWA, 3200) }));
    expect(bloodDistanceOf(client, AWA, Date.now())?.distance.meters).toBe(3200);
    expect(pillAnnouncementStore.getState().queue.length).toBe(pillBefore);
    expect(emitted).toEqual([]);
    await act(async () => fire(BLOOD_DISTANCE_SERVER_EVENTS.BLOOD_DISTANCE_CLEARED, { userId: AWA }));
    expect(bloodDistanceOf(client, AWA, Date.now())).toBeNull();
  });

  test('chaque accroche rattrape', async () => {
    const client = new QueryClient();
    const sockets = [fakeSocket(), fakeSocket()];
    const asked: number[] = [];
    const snapshot = async (): Promise<ApiResult<readonly BloodDistanceState[]>> => {
      asked.push(asked.length);
      return { ok: true, data: asked.length === 1 ? [served(AWA, 400)] : [served(AUTRE, 12_000)] };
    };
    await mount(<BloodDistanceHost client={client} watch={(watcher) => { sockets.forEach(({ socket }) => watcher(socket)); return () => undefined; }} snapshot={snapshot} />);
    await settle();
    expect(asked.length).toBe(2);
    expect(bloodDistanceOf(client, AUTRE, Date.now())?.distance.meters).toBe(12_000);
  });
});
