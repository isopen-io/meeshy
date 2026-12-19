import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { SosOwnState } from '@meeshy/shared/types/sos';
import { SOS_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sos-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { OWN_SOS_QUERY_KEY, bindOwnSosLive, ownSosOf, receiveOwnSos } from './sos-own-live';

/**
 * MON PROPRE SOS, SUR CET ONGLET (#14148, #21115) — `GET /me/sos` le rattrape à chaque socket accrochée,
 * `sos:ack-received` dit qui a vu et qui arrive (et retire la proposition du numéro d'urgence), et
 * `sos:emergency-number-due` dit qu'il est temps de le proposer. Hors disque : les accusés nomment mes proches.
 */

const SANG = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);
const T0 = Date.parse('2026-12-05T10:05:00.000Z');

const own = (overrides: Partial<SosOwnState> = {}): SosOwnState => ({
  startedAt: '2026-12-05T10:00:00.000Z',
  expiresAt: '2026-12-05T11:00:00.000Z',
  discreet: false,
  acks: [],
  escalated: false,
  emergencyNumberDueAt: '2026-12-05T10:10:00.000Z',
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  const fire = (event: string, payload: unknown): void => handlers.get(event)?.forEach((handler) => handler(payload));
  const listeners = (): number => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { socket, fire, listeners };
}

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

function harness(snapshot: () => Promise<ApiResult<SosOwnState | null>> = async () => ({ ok: true, data: own() })) {
  const client = new QueryClient();
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindOwnSosLive({ socket, client, snapshot, now: () => T0 });
  return { client, fire, listeners, unbind };
}

describe('mon SOS', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(SOS_SERVER_EVENTS.SOS_ACK_RECEIVED).toBe('sos:ack-received');
    expect(SOS_SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE).toBe('sos:emergency-number-due');
  });

  test('le rattrapage le range ; le numéro d’urgence n’est pas encore dû', async () => {
    const { client } = harness();
    await settle();
    expect(ownSosOf(client, T0)).toMatchObject({ acks: [], emergencyNumberDue: false });
  });

  test('hors SOS, rien', async () => {
    const { client } = harness(async () => ({ ok: true, data: null }));
    await settle();
    expect(ownSosOf(client, T0)).toBeNull();
  });

  test('`sos:ack-received` dit qui a vu puis qui arrive, et retire la proposition du numéro', async () => {
    const { client, fire } = harness();
    await settle();
    fire('sos:ack-received', { userId: SANG, kind: 'seen', at: '2026-12-05T10:06:00.000Z' });
    fire('sos:ack-received', { userId: AUTRE, kind: 'coming', at: '2026-12-05T10:06:30.000Z' });
    fire('sos:ack-received', { userId: SANG, kind: 'coming', at: '2026-12-05T10:07:00.000Z' });
    fire('sos:ack-received', { userId: AUTRE, kind: 'seen', at: '2026-12-05T10:08:00.000Z' });
    expect(ownSosOf(client, T0)).toMatchObject({
      acks: [
        { userId: AUTRE, kind: 'coming', at: '2026-12-05T10:06:30.000Z' },
        { userId: SANG, kind: 'coming', at: '2026-12-05T10:07:00.000Z' },
      ],
      emergencyNumberDueAt: null,
      emergencyNumberDue: false,
    });
  });

  test('`sos:emergency-number-due` rend le numéro dû', async () => {
    const { client, fire } = harness();
    await settle();
    fire('sos:emergency-number-due', { at: '2026-12-05T10:05:00.000Z' });
    expect(ownSosOf(client, T0)?.emergencyNumberDue).toBe(true);
  });

  test('un instant dépassé rend le numéro dû même sans l’événement', () => {
    const client = new QueryClient();
    receiveOwnSos(client, own({ emergencyNumberDueAt: '2026-12-05T10:04:00.000Z' }));
    expect(ownSosOf(client, T0)?.emergencyNumberDue).toBe(true);
  });

  test('sans SOS gardé, les événements ne fabriquent rien', () => {
    const { client, fire } = harness(async () => ({ ok: false, status: 0, error: 'x' }));
    fire('sos:ack-received', { userId: SANG, kind: 'seen', at: '2026-12-05T10:06:00.000Z' });
    fire('sos:emergency-number-due', { at: '2026-12-05T10:05:00.000Z' });
    expect(ownSosOf(client, T0)).toBeNull();
  });

  test('un SOS expiré ne se sert plus', () => {
    const client = new QueryClient();
    receiveOwnSos(client, own());
    expect(ownSosOf(client, Date.parse('2026-12-05T11:00:00.000Z'))).toBeNull();
  });

  test('un rattrapage parti avant un accusé ne l’efface pas', async () => {
    const pending: { resolve: (value: ApiResult<SosOwnState | null>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveOwnSos(client, own());
    const { socket, fire } = fakeSocket();
    bindOwnSosLive({ socket, client, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)), now: () => T0 });
    fire('sos:ack-received', { userId: SANG, kind: 'seen', at: '2026-12-05T10:06:00.000Z' });
    pending.resolve({ ok: true, data: own() });
    await settle();
    expect(ownSosOf(client, T0)?.acks.map((ack) => ack.userId)).toEqual([SANG]);
  });

  test('débrancher retire les écouteurs ; le cache n’est pas persistable', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
    expect(persistableQuery({ state: { status: 'success' }, queryKey: OWN_SOS_QUERY_KEY })).toBe(false);
  });
});
