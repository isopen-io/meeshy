import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { ACTIVITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/activity-event-names';

import type { SocketClient } from '@/lib/net/socket';
import { stepsStateOf } from '@/lib/steps/steps-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StepsHost } from './steps-host';

/**
 * L'HÔTE DES PAS DU JOUR REÇUS (#18750) — accroché à la socket vivante, il range l'état servi dans le cache, le retire à
 * `activity:cleared`, rattrape à chaque accroche, et se détache au démontage. Il ne peint rien et n'émet rien.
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
  const listeners = (): number => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { socket, emitted, listeners, fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload)) };
}

const served = () => ({
  userId: AWA,
  day: '2026-12-04',
  steps: 6400,
  updatedAt: new Date(Date.now() - 600_000).toISOString(),
  expiresAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

describe('l’hôte des pas du jour', () => {
  test('`activity:updated` se range, `activity:cleared` le retire, sans rien émettre ; le démontage détache', async () => {
    const client = new QueryClient();
    const { socket, fire, emitted, listeners } = fakeSocket();
    const host = await mount(<StepsHost client={client} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [] })} />);
    await act(async () => fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: served() }));
    await settle();
    expect(stepsStateOf(client, AWA, Date.now())?.steps).toBe(6400);
    await act(async () => fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED, { userId: AWA }));
    await settle();
    expect(stepsStateOf(client, AWA, Date.now())).toBeNull();
    expect(emitted).toEqual([]);
    expect(host.innerHTML).toBe('');
    unmountAll();
    expect(listeners()).toBe(0);
  });

  test('le rattrapage de l’accroche range ce que la passerelle sert', async () => {
    const client = new QueryClient();
    const { socket } = fakeSocket();
    await mount(<StepsHost client={client} watch={(watcher) => watcher(socket)} snapshot={async () => ({ ok: true, data: [served()] })} />);
    await settle();
    expect(stepsStateOf(client, AWA, Date.now())?.steps).toBe(6400);
  });
});
