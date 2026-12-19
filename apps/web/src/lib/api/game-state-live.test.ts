import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import { ENGAGEMENT_PROGRESS_FIXTURE } from './engagement-fixture';
import type { EngagementWithGame } from './engagement';
import { gameBlockFixture } from './game-fixture';
import type { SocketClient, SocketHandler } from '../net/socket';

import { groupChallengeWeekQueryKey } from './game-group-challenge';
import { applyGameMissionsUpdated, applyGameUpdated, applyGroupChallengeProgressed, bindGameStateSync } from './game-state-live';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, keepNewerGameState } from './game-state-order';

const seeded = (gameRevision: number): { client: QueryClient; view: EngagementWithGame } => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryDefaults(ENGAGEMENT_PROGRESS_QUERY_KEY, { structuralSharing: keepNewerGameState });
  const view: EngagementWithGame = { ...resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE), game: gameBlockFixture(), gameRevision };
  client.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, view);
  return { client, view };
};

const read = (client: QueryClient) => client.getQueryData<EngagementWithGame>(ENGAGEMENT_PROGRESS_QUERY_KEY);

describe('game:updated (#10900) — l’état servi ailleurs se pose, jamais un plus ancien', () => {
  test('un état plus récent pose son bloc et sa révision', () => {
    const { client } = seeded(100);
    const game = gameBlockFixture({ score: 4_000 });
    applyGameUpdated(client, { gameRevision: 200, reason: 'mint', game });
    expect(read(client)?.gameRevision).toBe(200);
    expect(read(client)?.game?.level.score).toBe(4_000);
  });

  test('un état plus ancien est ignoré', () => {
    const { client, view } = seeded(300);
    applyGameUpdated(client, { gameRevision: 200, reason: 'credit', game: gameBlockFixture({ score: 4_000 }) });
    expect(read(client)).toEqual(view);
  });

  test('un événement sans révision lisible est ignoré', () => {
    const { client, view } = seeded(300);
    applyGameUpdated(client, { reason: 'mint', game: gameBlockFixture({ score: 4_000 }) });
    expect(read(client)).toEqual(view);
  });
});

describe('game:missions-updated (#16425, #17367) — un acte qui avance fait relire le bloc', () => {
  test('l’invalidation pure marque la progression à relire, sans toucher au cache', () => {
    const { client, view } = seeded(100);
    applyGameMissionsUpdated(client);
    expect(client.getQueryState(ENGAGEMENT_PROGRESS_QUERY_KEY)?.isInvalidated).toBe(true);
    expect(read(client)).toEqual(view);
  });
});

describe('group-challenge:progressed (#21222) — le groupe a avancé : la semaine ouverte se relit', () => {
  const week = { weekKey: '2026-11-30', eligible: true, proposals: [], chosen: null, progress: null };
  const seededWeeks = (): QueryClient => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    client.setQueryData(groupChallengeWeekQueryKey('c1'), week);
    client.setQueryData(groupChallengeWeekQueryKey('c2'), week);
    return client;
  };

  test('la semaine de CETTE conversation est à relire, celle d’une autre ne bouge pas, le cache reste peint', () => {
    const client = seededWeeks();
    applyGroupChallengeProgressed(client, { conversationId: 'c1', weekKey: '2026-11-30' });
    expect(client.getQueryState(groupChallengeWeekQueryKey('c1'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(groupChallengeWeekQueryKey('c2'))?.isInvalidated).toBe(false);
    expect(client.getQueryData(groupChallengeWeekQueryKey('c1'))).toEqual(week);
  });

  test('une charge sans conversation lisible ne fait rien relire', () => {
    const client = seededWeeks();
    for (const payload of [null, {}, { conversationId: '' }, { conversationId: 42 }]) applyGroupChallengeProgressed(client, payload);
    expect(client.getQueryState(groupChallengeWeekQueryKey('c1'))?.isInvalidated).toBe(false);
  });

  test('l’écouteur est branché sur le socket et se retire', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const socket: SocketClient = {
      connected: true,
      connect: () => undefined,
      disconnect: () => undefined,
      emit: () => undefined,
      on: <T,>(event: string, handler: SocketHandler<T>) => void handlers.set(event, (payload) => handler(payload as T)),
      off: (event: string) => void handlers.delete(event),
    };
    const client = seededWeeks();
    const unbind = bindGameStateSync({ socket, queryClient: client });

    handlers.get(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED)?.({ conversationId: 'c2', weekKey: '2026-11-30' });
    expect(client.getQueryState(groupChallengeWeekQueryKey('c2'))?.isInvalidated).toBe(true);

    unbind();
    expect(handlers.has(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED)).toBe(false);
  });
});
