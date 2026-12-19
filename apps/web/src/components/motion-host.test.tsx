import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { MotionState } from '@meeshy/shared/types/motion';
import { MOTION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/motion-event-names';

import type { ApiResult } from '@/lib/api/http';
import { motionStateOf } from '@/lib/motion/motion-states';
import type { SocketClient } from '@/lib/net/socket';
import { pillAnnouncementStore } from '@/lib/view/sync-pill-announcements';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MotionHost } from './motion-host';

/**
 * L'HÔTE DU MODE DE DÉPLACEMENT REÇU (#18742) — accroché à chaque socket, il range l'état servi dans le cache et
 * rattrape à chaque accroche. Rien à la pastille, rien émis, aucune notification : changer de mode n'est pas un
 * événement, et le web ne lit rien.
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

const served = (userId: string, mode: MotionState['mode']): MotionState => ({ userId, mode, since: new Date(Date.now() - 600_000).toISOString(), expiresAt: new Date(Date.now() + 1_200_000).toISOString() });

describe('l’hôte du mode de déplacement', () => {
  test('un état reçu se range, en silence ; l’effacement le retire', async () => {
    const client = new QueryClient();
    const { socket, fire, emitted } = fakeSocket();
    const pillBefore = pillAnnouncementStore.getState().queue.length;
    await mount(<MotionHost client={client} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} />);
    await act(async () => fire(MOTION_SERVER_EVENTS.MOTION_UPDATED, { userId: AWA, state: served(AWA, 'cycling') }));
    expect(motionStateOf(client, AWA, Date.now())?.mode).toBe('cycling');
    expect(pillAnnouncementStore.getState().queue.length).toBe(pillBefore);
    expect(emitted).toEqual([]);
    await act(async () => fire(MOTION_SERVER_EVENTS.MOTION_CLEARED, { userId: AWA }));
    expect(motionStateOf(client, AWA, Date.now())).toBeNull();
  });

  test('chaque accroche rattrape', async () => {
    const client = new QueryClient();
    const sockets = [fakeSocket(), fakeSocket()];
    const asked: number[] = [];
    const snapshot = async (): Promise<ApiResult<readonly MotionState[]>> => {
      asked.push(asked.length);
      return { ok: true, data: asked.length === 1 ? [served(AWA, 'walking')] : [served(AUTRE, 'stationary')] };
    };
    await mount(<MotionHost client={client} watch={(watcher) => { sockets.forEach(({ socket }) => watcher(socket)); return () => undefined; }} snapshot={snapshot} />);
    await settle();
    expect(asked.length).toBe(2);
    expect(motionStateOf(client, AUTRE, Date.now())?.mode).toBe('stationary');
  });
});
