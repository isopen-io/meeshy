import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import type { PollViewerResults } from '@meeshy/shared/types/poll';

import { pollQueryKey } from '@/lib/api/polls';
import type { SocketClient } from '@/lib/net/socket';

import { bindPollLive } from './poll-live';

/**
 * #12639 — `poll:voted` et `poll:closed`, reçus sur la room de la
 * conversation, mettent à jour le sondage en cache ; se détacher les retire.
 */

const results = (overrides: Partial<PollViewerResults> = {}): PollViewerResults => ({
  pollId: 'p-1',
  messageId: 'm-1',
  conversationId: 'c-a',
  question: 'On dîne où ?',
  multipleChoice: false,
  anonymous: true,
  closesAt: null,
  closedAt: null,
  totalVoters: 1,
  options: [
    { id: 'o1', text: 'Ici', votes: 1 },
    { id: 'o2', text: 'Là', votes: 0 },
  ],
  myOptionIds: ['o1'],
  ...overrides,
});

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    emit: () => undefined,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, new Set([...(handlers.get(event) ?? []), handler])),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  const push = (event: string, payload: unknown) => handlers.get(event)?.forEach((handler) => handler(payload));
  const count = () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0);
  return { socket, push, count };
}

describe('bindPollLive', () => {
  test('poll:voted puis poll:closed : les décomptes suivent, le choix du lecteur reste', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(pollQueryKey('c-a', 'm-1'), results());
    const { socket, push } = fakeSocket();
    bindPollLive({ socket, queryClient });
    const { myOptionIds: _a, ...voted } = results({ totalVoters: 2, options: [{ id: 'o1', text: 'Ici', votes: 1 }, { id: 'o2', text: 'Là', votes: 1 }] });
    push('poll:voted', voted);
    expect(queryClient.getQueryData<PollViewerResults>(pollQueryKey('c-a', 'm-1'))?.totalVoters).toBe(2);
    const { myOptionIds: _b, ...closed } = results({ totalVoters: 2, closedAt: '2026-11-30T12:00:00.000Z' });
    push('poll:closed', closed);
    const now = queryClient.getQueryData<PollViewerResults>(pollQueryKey('c-a', 'm-1'));
    expect(now?.closedAt).toBe('2026-11-30T12:00:00.000Z');
    expect(now?.myOptionIds).toEqual(['o1']);
  });

  test('se détacher retire les deux écoutes', () => {
    const { socket, count } = fakeSocket();
    const detach = bindPollLive({ socket, queryClient: new QueryClient() });
    expect(count()).toBe(2);
    detach();
    expect(count()).toBe(0);
  });
});
