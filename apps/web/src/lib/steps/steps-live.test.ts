import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { ActivityState } from '@meeshy/shared/types/activity';
import { ACTIVITY_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/activity-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import { STEPS_CONSENT_QUERY_KEY, stepsPersonSettingsQueryKey } from '@/lib/api/steps';
import type { SocketClient } from '@/lib/net/socket';

import { STEPS_STATES_QUERY_KEY, bindStepsLive, clearStepsState, receiveStepsState, stepsStateOf, stepsStatesOf } from './steps-live';

/**
 * MES SANGS ET LEURS PAS DU JOUR, REÇUS SUR CET ONGLET (#18750, SAN-04) — `activity:updated` REMPLACE l'état gardé,
 * `activity:cleared` l'efface, un état illisible retire celui qui est tenu, un état expiré ne s'affiche plus, le
 * rattrapage fait foi pour ce qui n'a pas bougé depuis la demande, mon propre état ne se range jamais comme celui d'un
 * autre, et rien ne touche le disque. Aucune annonce : ni pastille, ni notification.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-12-04T15:30:00.000Z');

const state = (overrides: Partial<ActivityState> = {}): ActivityState => ({
  userId: AWA,
  day: '2026-12-04',
  steps: 6400,
  distanceMeters: 4200,
  updatedAt: '2026-12-04T15:20:00.000Z',
  expiresAt: '2026-12-05T01:00:00.000Z',
  ...overrides,
});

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
  const fire = (event: string, payload: unknown): void => handlers.get(event)?.forEach((handler) => handler(payload));
  const listeners = (): number => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { socket, fire, listeners, emitted };
}

const noSnapshot = async (): Promise<ApiResult<readonly ActivityState[]>> => ({ ok: true, data: [] });

function harness({ snapshot = noSnapshot, client = new QueryClient() }: { readonly snapshot?: () => Promise<ApiResult<readonly ActivityState[]>>; readonly client?: QueryClient } = {}) {
  const { socket, fire, listeners, emitted } = fakeSocket();
  const unbind = bindStepsLive({ socket, client, viewerId: () => ME, snapshot, now: () => T0 });
  return { client, fire, listeners, emitted, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('l’état reçu', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED).toBe('activity:updated');
    expect(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED).toBe('activity:cleared');
  });

  test('`activity:updated` se range, et remplace le précédent, sans rien émettre', () => {
    const { client, fire, emitted } = harness();
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: state() });
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: state({ steps: 7100 }) });
    expect(stepsStateOf(client, AWA, T0)?.steps).toBe(7100);
    expect(emitted).toEqual([]);
  });

  test('un état illisible retire celui qui est tenu', () => {
    const { client, fire } = harness();
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: state() });
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: { steps: 'beaucoup' } });
    expect(stepsStateOf(client, AWA, T0)).toBeNull();
  });

  test('`activity:cleared` l’efface', () => {
    const { client, fire } = harness();
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: AWA, state: state() });
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED, { userId: AWA });
    expect(stepsStateOf(client, AWA, T0)).toBeNull();
  });

  test('un état expiré ne s’affiche plus, même sans effacement, et ne se range pas', () => {
    const client = new QueryClient();
    receiveStepsState(client, state({ expiresAt: '2026-12-04T15:31:00.000Z' }), T0);
    expect(stepsStateOf(client, AWA, T0)).not.toBeNull();
    expect(stepsStateOf(client, AWA, Date.parse('2026-12-04T15:31:00.000Z'))).toBeNull();
    receiveStepsState(client, state({ userId: AUTRE, expiresAt: '2026-12-04T15:00:00.000Z' }), T0);
    expect(Object.keys(stepsStatesOf(client, T0))).toEqual([AWA]);
  });

  test('mon propre état ne se range jamais comme celui d’un autre', () => {
    const { client, fire } = harness();
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_UPDATED, { userId: ME, state: state({ userId: ME }) });
    expect(stepsStateOf(client, ME, T0)).toBeNull();
  });

  test('se détacher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le disque', () => {
  test('ni les pas de mes Sangs, ni mon accord, ni mes réglages par personne (art. 9 par inférence) ne se persistent', () => {
    for (const queryKey of [STEPS_STATES_QUERY_KEY, STEPS_CONSENT_QUERY_KEY, stepsPersonSettingsQueryKey(AWA)]) {
      expect(persistableQuery({ state: { status: 'success' }, queryKey })).toBe(false);
    }
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est se range, et mon état reste dehors', async () => {
    const client = new QueryClient();
    receiveStepsState(client, state({ userId: AUTRE }), T0);
    harness({ client, snapshot: async () => ({ ok: true, data: [state(), state({ userId: ME })] }) });
    await flush();
    expect(Object.keys(stepsStatesOf(client, T0))).toEqual([AWA]);
  });

  test('un événement arrivé pendant la demande gagne sur la réponse partie avant lui', async () => {
    let answer: (result: ApiResult<readonly ActivityState[]>) => void = () => undefined;
    const snapshot = () => new Promise<ApiResult<readonly ActivityState[]>>((resolve) => (answer = resolve));
    const { client, fire } = harness({ snapshot });
    fire(ACTIVITY_SERVER_EVENTS.ACTIVITY_CLEARED, { userId: AWA });
    answer({ ok: true, data: [state()] });
    await flush();
    expect(stepsStateOf(client, AWA, T0)).toBeNull();
  });

  test('un rattrapage échoué ne touche à rien', async () => {
    const client = new QueryClient();
    receiveStepsState(client, state(), T0);
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'hors ligne' }) });
    await flush();
    expect(stepsStateOf(client, AWA, T0)).toEqual(state());
  });

  test('effacer une personne absente ne réécrit rien', () => {
    const client = new QueryClient();
    clearStepsState(client, AWA);
    expect(client.getQueryData(STEPS_STATES_QUERY_KEY)).toBeUndefined();
  });
});
