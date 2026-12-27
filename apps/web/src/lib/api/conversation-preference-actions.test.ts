import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { createConversationStore, withPreferenceOverrides } from '@/lib/conversation-store';

import { performPreferenceAction } from './conversation-actions';
import { CONVERSATIONS_QUERY_KEY, conversationQueryKey, findCachedConversation } from './conversations';
import { createHttpTransport } from './http';
import { categoryIdOf, customNameOf, reactionOf } from './preferences';
import type { Conversation } from './types';

/**
 * FAVORI, CATÉGORIE, NOM PERSONNEL — OPTIMISTES ET DÉFAITS SUR REFUS (#10593).
 * Même loi que les drapeaux (`performRowAction`) : la correction se lit à
 * l'instant du geste, un 2xx la remplace par la valeur servie, un 4xx la
 * retire et le cache reste intact.
 */
const conversation = (partial: Partial<Conversation>): Conversation =>
  ({
    id: 'c1',
    type: 'group',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 3,
    participants: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...partial,
  }) as Conversation;

function seededClient(conversations: readonly Conversation[]): QueryClient {
  const queryClient = new QueryClient();
  queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, {
    pages: [
      {
        conversations,
        pagination: { limit: 30, offset: 0, total: conversations.length, hasMore: false },
        cursorPagination: { limit: 30, hasMore: false, nextCursor: null },
      },
    ],
    pageParams: [undefined],
  });
  return queryClient;
}

type Sent = { readonly method: string; readonly url: string; readonly body: unknown };

function recordingTransport(response: { readonly status: number; readonly body?: unknown }) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ method: init?.method ?? 'GET', url: String(input), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(response.body === undefined ? null : JSON.stringify(response.body), { status: response.status });
  }) as typeof fetch;
  return { sent, transport: createHttpTransport({ base: '', fetchImpl }) };
}

const effective = (queryClient: QueryClient, overrides: ReturnType<ReturnType<typeof createConversationStore>['getState']>['overrides']) => {
  const cached = findCachedConversation(queryClient, 'c1');
  return cached === undefined ? undefined : withPreferenceOverrides([cached], overrides)[0];
};

describe('performPreferenceAction', () => {
  test('le favori se lit à l’instant du geste, part en PUT partiel, et le cache prend la valeur servie', async () => {
    const queryClient = seededClient([conversation({ userPreferences: [{ isPinned: true }] })]);
    queryClient.setQueryData(conversationQueryKey('c1'), conversation({ userPreferences: [{ isPinned: true }] }));
    const store = createConversationStore();
    const { sent, transport } = recordingTransport({ status: 200, body: { success: true, data: { isPinned: true, reaction: '🔥' } } });

    const pending = performPreferenceAction({ conversationId: 'c1', patch: { reaction: '🔥' }, deps: { source: 'gateway', transport, store, queryClient } });
    const optimistic = effective(queryClient, store.getState().overrides);
    expect(optimistic === undefined ? undefined : reactionOf(optimistic)).toBe('🔥');
    await pending;

    expect(sent).toEqual([{ method: 'PUT', url: '/api/v1/user-preferences/conversations/c1', body: { reaction: '🔥' } }]);
    expect(store.getState().overrides['c1']).toBeUndefined();
    const cached = findCachedConversation(queryClient, 'c1');
    expect(cached === undefined ? undefined : reactionOf(cached)).toBe('🔥');
    const detail = queryClient.getQueryData<Conversation>(conversationQueryKey('c1'));
    expect(detail === undefined ? undefined : reactionOf(detail)).toBe('🔥');
  });

  test('un refus (4xx) défait la correction : la catégorie d’avant revient, le cache est intact', async () => {
    const queryClient = seededClient([conversation({ userPreferences: [{ categoryId: 'cat-a' }] })]);
    const store = createConversationStore();
    const { transport } = recordingTransport({ status: 404, body: { success: false, error: 'Category not found' } });

    const pending = performPreferenceAction({ conversationId: 'c1', patch: { categoryId: 'cat-b' }, deps: { source: 'gateway', transport, store, queryClient } });
    const optimistic = effective(queryClient, store.getState().overrides);
    expect(optimistic === undefined ? undefined : categoryIdOf(optimistic)).toBe('cat-b');
    await pending;

    const after = effective(queryClient, store.getState().overrides);
    expect(after === undefined ? undefined : categoryIdOf(after)).toBe('cat-a');
    expect(store.getState().overrides['c1']).toBeUndefined();
  });

  test('renommer à vide rend le nom d’origine : `customName: null` part sur le fil', async () => {
    const queryClient = seededClient([conversation({ title: 'Équipe', userPreferences: [{ customName: 'Les copains' }] })]);
    const store = createConversationStore();
    const { sent, transport } = recordingTransport({ status: 200, body: { success: true, data: { customName: null } } });

    await performPreferenceAction({ conversationId: 'c1', patch: { customName: null }, deps: { source: 'gateway', transport, store, queryClient } });

    expect(sent.map((s) => s.body)).toEqual([{ customName: null }]);
    const cached = findCachedConversation(queryClient, 'c1');
    expect(cached === undefined ? 'absent' : customNameOf(cached)).toBeUndefined();
  });

  test('en source fixtures, la correction reste et rien ne part', async () => {
    const queryClient = seededClient([conversation({})]);
    const store = createConversationStore();
    const { sent, transport } = recordingTransport({ status: 200 });

    await performPreferenceAction({ conversationId: 'c1', patch: { reaction: '✨' }, deps: { source: 'fixtures', transport, store, queryClient } });

    expect(sent).toEqual([]);
    const after = effective(queryClient, store.getState().overrides);
    expect(after === undefined ? undefined : reactionOf(after)).toBe('✨');
  });
});

/** Une passerelle dont chaque réponse se donne à la main, dans l'ordre voulu. */
function heldTransport() {
  const sent: { readonly body: unknown; readonly answer: (status: number, body?: unknown) => void }[] = [];
  const fetchImpl = ((_: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      sent.push({
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        answer: (status, body) => resolve(new Response(JSON.stringify(body ?? { success: status < 400 }), { status })),
      });
    })) as typeof fetch;
  return { sent, transport: createHttpTransport({ base: '', fetchImpl }) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('le même réglage basculé deux fois vite (#26428)', () => {
  const bench = () => {
    const { sent, transport } = heldTransport();
    const store = createConversationStore();
    const queryClient = seededClient([conversation({ userPreferences: [{ translationDisplay: 'inherit' }] } as never)]);
    const write = (translationDisplay: 'translated' | 'original' | 'inherit') => performPreferenceAction({ conversationId: 'c1', patch: { translationDisplay }, deps: { source: 'gateway', transport, store, queryClient } });
    const shown = () => (effective(queryClient, store.getState().overrides)?.userPreferences as readonly { readonly translationDisplay?: string }[])[0]?.translationDisplay;
    const served = (translationDisplay: string) => ({ success: true, data: { translationDisplay } });
    return { sent, write, shown, served };
  };

  test('la réponse du premier geste ne remontre pas l’état que le second vient de quitter', async () => {
    const { sent, write, shown, served } = bench();
    const first = write('translated');
    const second = write('inherit');
    expect(shown()).toBe('inherit');
    await settle();
    sent[0]?.answer(200, served('translated'));
    await first;
    expect(shown()).toBe('inherit');
    await settle();
    sent[1]?.answer(200, served('inherit'));
    expect(await second).toBe('applied');
    expect(shown()).toBe('inherit');
  });

  test('un geste dépassé pendant son envoi le dit, même quand la passerelle l’a accepté', async () => {
    const { sent, write, served } = bench();
    const first = write('translated');
    await settle();
    const second = write('inherit');
    sent[0]?.answer(200, served('translated'));
    expect(await first).toBe('superseded');
    await settle();
    sent[1]?.answer(200, served('inherit'));
    expect(await second).toBe('applied');
  });

  test('le second ne part qu’une fois le premier répondu : la passerelle finit sur le dernier choix', async () => {
    const { sent, write, served } = bench();
    void write('translated');
    void write('original');
    const last = write('inherit');
    await settle();
    expect(sent.map(({ body }) => body)).toEqual([{ translationDisplay: 'translated' }]);
    sent[0]?.answer(200, served('translated'));
    await settle();
    expect(sent.map(({ body }) => body)).toEqual([{ translationDisplay: 'translated' }, { translationDisplay: 'inherit' }]);
    sent[1]?.answer(200, served('inherit'));
    expect(await last).toBe('applied');
  });

  test('le second refusé : ce que la passerelle a gardé du premier se remontre', async () => {
    const { sent, write, shown, served } = bench();
    void write('translated');
    const second = write('original');
    await settle();
    sent[0]?.answer(200, served('translated'));
    await settle();
    sent[1]?.answer(403);
    expect(await second).toBe('refused');
    expect(shown()).toBe('translated');
  });
});
