import { describe, expect, test } from 'bun:test';
import { QueryClient, dehydrate, hydrate } from '@tanstack/react-query';

import type { LocalTimeState } from '@meeshy/shared/types/local-time';
import { LOCAL_TIME_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/local-time-event-names';

import type { ApiResult } from '@/lib/api/http';
import { persistableQuery } from '@/lib/api/query-client';
import type { SocketClient } from '@/lib/net/socket';

import { LOCAL_TIME_ZONES_QUERY_KEY, bindLocalTimeLive, localTimeZoneOf, localTimeZonesOf, receiveLocalTimeZone } from './local-time-live';

/**
 * L'HEURE LOCALE DE MES AMIS, REÇUE SUR CET ONGLET (#18739, TEL-03) — un dictionnaire `userId → fuseau` :
 * `local-time:updated` remplace ou ajoute l'entrée (annonce ou non), `local-time:cleared` la retire, le rattrapage
 * fait foi pour ce qui n'a pas bougé depuis la demande, l'annonce part à la pastille, jamais au fil, et mon propre
 * fuseau ne s'y range jamais.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const AUTRE = 'c'.repeat(24);

const zone = (userId: string, timeZone: string): LocalTimeState => ({ userId, timeZone });
const changed = { kind: 'changed', at: '2026-11-30T08:00:00.000Z' } as const;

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

const noSnapshot = async (): Promise<ApiResult<readonly LocalTimeState[]>> => ({ ok: true, data: [] });

function harness({ snapshot = noSnapshot, client = new QueryClient() }: { readonly snapshot?: () => Promise<ApiResult<readonly LocalTimeState[]>>; readonly client?: QueryClient } = {}) {
  const heard: { userId: string; kind: string; timeZone: string }[] = [];
  const { socket, fire, listeners } = fakeSocket();
  const unbind = bindLocalTimeLive({ socket, client, viewerId: () => ME, snapshot, announce: (userId, said, served) => heard.push({ userId, kind: said.kind, timeZone: served.timeZone }) });
  return { client, heard, fire, listeners, unbind };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('l’heure locale reçue', () => {
  test('les noms écoutés sont ceux du contrat', () => {
    expect(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_UPDATED).toBe('local-time:updated');
    expect(LOCAL_TIME_SERVER_EVENTS.LOCAL_TIME_CLEARED).toBe('local-time:cleared');
  });

  test('`updated` annoncé range le fuseau, et l’annonce part à la pastille', () => {
    const { client, heard, fire } = harness();
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo'), announcement: changed });
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
    expect(heard).toEqual([{ userId: AWA, kind: 'changed', timeZone: 'Asia/Tokyo' }]);
  });

  test('`updated` sans annonce REMPLACE en silence', () => {
    const { client, heard, fire } = harness();
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo') });
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'America/New_York') });
    expect(localTimeZoneOf(client, AWA)).toBe('America/New_York');
    expect(heard).toEqual([]);
  });

  test('une annonce d’un genre inconnu s’ignore, le fuseau se range quand même', () => {
    const { client, heard, fire } = harness();
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo'), announcement: { kind: 'teleported', at: changed.at } });
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
    expect(heard).toEqual([]);
  });

  test('`cleared` retire l’entrée, et elle seule', () => {
    const { client, fire } = harness();
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo') });
    fire('local-time:updated', { userId: AUTRE, state: zone(AUTRE, 'Europe/London') });
    fire('local-time:cleared', { userId: AWA });
    expect(localTimeZoneOf(client, AWA)).toBeNull();
    expect(localTimeZonesOf(client)).toEqual({ [AUTRE]: 'Europe/London' });
  });

  test('mon propre fuseau ne se range jamais ici', () => {
    const { client, heard, fire } = harness();
    fire('local-time:updated', { userId: ME, state: zone(ME, 'Asia/Tokyo'), announcement: changed });
    expect(localTimeZoneOf(client, ME)).toBeNull();
    expect(heard).toEqual([]);
  });

  test('une charge illisible ne touche à rien', () => {
    const { client, fire } = harness();
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo') });
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Mars/Olympus') });
    fire('local-time:cleared', { nope: true });
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
  });

  test('débrancher retire les écouteurs', () => {
    const { listeners, unbind } = harness();
    expect(listeners()).toBe(2);
    unbind();
    expect(listeners()).toBe(0);
  });
});

describe('le cache restauré au rechargement', () => {
  test('un fuseau n’est pas une position : il se persiste, et se peint au démarrage suivant sans attendre le réseau', () => {
    expect(persistableQuery({ state: { status: 'success' }, queryKey: LOCAL_TIME_ZONES_QUERY_KEY })).toBe(true);
    const before = new QueryClient();
    receiveLocalTimeZone(before, zone(AWA, 'Asia/Tokyo'));
    const restored = new QueryClient();
    hydrate(restored, JSON.parse(JSON.stringify(dehydrate(before))));
    expect(localTimeZoneOf(restored, AWA)).toBe('Asia/Tokyo');
  });
});

describe('le rattrapage à chaque socket accrochée', () => {
  test('ce qui n’est plus servi disparaît, ce qui l’est remplace ce qui est tenu, et mon fuseau reste dehors', async () => {
    const client = new QueryClient();
    receiveLocalTimeZone(client, zone(AWA, 'Asia/Tokyo'));
    receiveLocalTimeZone(client, zone(AUTRE, 'Europe/London'));
    harness({ client, snapshot: async () => ({ ok: true, data: [zone(AUTRE, 'America/New_York'), zone(ME, 'Asia/Tokyo')] }) });
    await flush();
    expect(localTimeZonesOf(client)).toEqual({ [AUTRE]: 'America/New_York' });
  });

  test('un événement arrivé APRÈS la demande n’est ni écrasé, ni effacé, ni ressuscité', async () => {
    const pending: { resolve: (value: ApiResult<readonly LocalTimeState[]>) => void } = { resolve: () => undefined };
    const client = new QueryClient();
    receiveLocalTimeZone(client, zone(AUTRE, 'Europe/London'));
    const { fire } = harness({ client, snapshot: () => new Promise((resolve) => (pending.resolve = resolve)) });
    fire('local-time:updated', { userId: AWA, state: zone(AWA, 'Asia/Tokyo') });
    fire('local-time:cleared', { userId: AUTRE });
    pending.resolve({ ok: true, data: [zone(AUTRE, 'Europe/London')] });
    await flush();
    expect(localTimeZonesOf(client)).toEqual({ [AWA]: 'Asia/Tokyo' });
  });

  test('un rattrapage en échec garde le cache : jamais vidé faute de réseau', async () => {
    const client = new QueryClient();
    receiveLocalTimeZone(client, zone(AWA, 'Asia/Tokyo'));
    harness({ client, snapshot: async () => ({ ok: false, status: 0, error: 'x' }) });
    await flush();
    expect(localTimeZoneOf(client, AWA)).toBe('Asia/Tokyo');
  });
});
