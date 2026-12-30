import { QueryClient } from '@tanstack/react-query';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

import type { SafeStorage } from '@/lib/storage';

import { messagesQueryKey } from './messages';
import { reactionStore } from './reaction-store';
import { performReaction, REACTION_PENDING_MESSAGE, type PerformReactionDeps } from './reactions';
import { parsePendingReaction, reactionReplayQueueFor, replayPendingReactions } from './reaction-replay';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import type { Message } from './types';

/**
 * LA FILE DE REPRISE DES RÉACTIONS (#5868, suivi de #5814 § 3) — une réaction
 * posée hors ligne ou devant un 5xx (`kept`, D-26 F4) ne doit plus être un
 * fantôme local : elle entre dans une file persistée par compte, symétrique à
 * l'outbox des envois, et se rejoue à la reconnexion, une fois, sans
 * double-compte côté serveur (l'idempotence de la passerelle fait foi :
 * POST déjà posé ⇒ 200, DELETE déjà absent ⇒ 200/404).
 */

const mineBefore = reactionStore.getState().mine;
afterAll(() => reactionStore.setState({ mine: mineBefore }));
beforeEach(() => {
  reactionStore.setState({ mine: {} });
});

const message = (overrides: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    content: 'salut',
    reactionSummary: {},
    ...overrides,
  }) as unknown as Message;

const threadPages = (messages: readonly Message[]) => ({
  pages: [{ messages, hasOlder: false, nextCursor: null }],
  pageParams: [undefined],
});

const threadOf = (client: QueryClient, conversationId: string): readonly Message[] => {
  const data = client.getQueryData<{ readonly pages: readonly { readonly messages: readonly Message[] }[] }>(
    messagesQueryKey(conversationId),
  );
  return data === undefined ? [] : data.pages.flatMap((p) => [...p.messages]);
};

const countOf = (client: QueryClient, messageId: string, emoji: string): number =>
  threadOf(client, 'c1').find((m) => m.id === messageId)?.reactionSummary?.[emoji] ?? 0;

function memoryStorage(): SafeStorage & { readonly raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (key) => raw.get(key) ?? null,
    setItem: (key, value) => {
      raw.set(key, value);
    },
    removeItem: (key) => {
      raw.delete(key);
    },
  };
}

/** La passerelle : hors ligne tant que `online` est faux (le transport lève), puis elle répond `reply`. */
function gateway(reply: (req: HttpRequest) => ApiResult<unknown> = (req) =>
  req.method === 'POST'
    ? { ok: true, data: {}, status: 201 }
    : { ok: true, data: { message: 'Réaction retirée' }, status: 200 },
): { readonly transport: HttpTransport; readonly state: { online: boolean }; readonly sent: HttpRequest[] } {
  const state = { online: false };
  const sent: HttpRequest[] = [];
  const transport = {
    request: (async (req: HttpRequest): Promise<ApiResult<unknown>> => {
      if (!state.online) throw new TypeError('Failed to fetch');
      sent.push(req);
      return reply(req);
    }) as HttpTransport['request'],
  } as unknown as HttpTransport;
  return { transport, state, sent };
}

const setup = (reply?: (req: HttpRequest) => ApiResult<unknown>) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message(), message({ id: 'm2' }), message({ id: 'm3' })]));
  const storage = memoryStorage();
  const queue = reactionReplayQueueFor(storage, 'u-ada');
  const api = gateway(reply);
  const deps: PerformReactionDeps = { source: 'gateway', transport: api.transport, queryClient, replay: queue };
  return { queryClient, storage, queue, api, deps };
};

describe('rejeu — add hors ligne puis reconnexion (#5868, a)', () => {
  test('une seule entrée `add` en file, un seul POST rejoué, compte inchangé', async () => {
    const { queryClient, queue, api, deps } = setup();

    const result = await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(result).toEqual({ ok: true, notice: REACTION_PENDING_MESSAGE });
    expect(api.sent).toHaveLength(0);
    expect(queue.pending()).toEqual([{ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' }]);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);

    api.state.online = true;
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]?.method).toBe('POST');
    expect(api.sent[0]?.path).toBe('/api/v1/reactions');
    expect(api.sent[0]?.body).toEqual({ messageId: 'm1', emoji: '👍' });
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(reactionStore.getState().mine.m1).toEqual(['👍']);

    await replayPendingReactions(deps);
    expect(api.sent).toHaveLength(1);
  });
});

describe('rejeu — idempotence D-26 F4 (#5868, b)', () => {
  test('5xx puis rejeu en 200 (déjà posée) : entrée retirée, aucun double-compte, « mien » réaffirmé', async () => {
    let calls = 0;
    const { queryClient, queue, api, deps } = setup(() => {
      calls += 1;
      return calls === 1 ? { ok: false, status: 503, error: 'indisponible' } : { ok: true, data: {}, status: 200 };
    });
    api.state.online = true;

    const result = await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(result).toEqual({ ok: true, notice: REACTION_PENDING_MESSAGE });
    expect(queue.size()).toBe(1);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);

    // Une page servie après rechargement a pu écraser « mien » : le rejeu le réaffirme.
    reactionStore.setState({ mine: {} });
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(2);
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(reactionStore.getState().mine.m1).toEqual(['👍']);
  });

  test('rejeu confirmé (201) : « mien » réaffirmé sans second delta', async () => {
    const { queryClient, queue, api, deps } = setup();
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    reactionStore.setState({ mine: {} });

    api.state.online = true;
    await replayPendingReactions(deps);

    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(reactionStore.getState().mine.m1).toEqual(['👍']);
  });
});

describe('rejeu — remove (#5868, c)', () => {
  test('un DELETE rejoué une fois, le second flush est silencieux', async () => {
    const { queryClient, queue, api, deps } = setup();
    reactionStore.setState({ mine: { m1: ['👍'] } });
    queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message({ reactionSummary: { '👍': 1 } })]));

    const result = await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(result).toEqual({ ok: true, notice: REACTION_PENDING_MESSAGE });
    expect(queue.pending()).toEqual([{ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'remove' }]);
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);

    api.state.online = true;
    await replayPendingReactions(deps);
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]?.method).toBe('DELETE');
    expect(api.sent[0]?.path).toBe(`/api/v1/reactions/m1/${encodeURIComponent('👍')}`);
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);
    expect(reactionStore.getState().mine.m1 ?? []).toEqual([]);
  });
});

describe('rejeu — FIFO et arrêt au premier kept (#5868, d)', () => {
  test('premier rejeu en 503 : arrêt immédiat, les deux entrées restent ; second rejeu : les deux, dans l’ordre', async () => {
    let calls = 0;
    const { queryClient, queue, api, deps } = setup(() => {
      calls += 1;
      return calls === 1 ? { ok: false, status: 503, error: 'indisponible' } : { ok: true, data: {}, status: 201 };
    });

    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    await performReaction({ conversationId: 'c1', messageId: 'm2', emoji: '❤️', deps });
    expect(queue.pending()).toEqual([
      { conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' },
      { conversationId: 'c1', messageId: 'm2', emoji: '❤️', plan: 'add' },
    ]);

    api.state.online = true;
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(2);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(countOf(queryClient, 'm2', '❤️')).toBe(1);

    await replayPendingReactions(deps);

    expect(api.sent.map((req) => (req.body as { readonly messageId: string }).messageId)).toEqual(['m1', 'm1', 'm2']);
    expect(queue.size()).toBe(0);
  });

  test('transport qui rejette encore au rejeu : entrée gardée, optimiste intact', async () => {
    const { queryClient, queue, api, deps } = setup();
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    await replayPendingReactions(deps);
    expect(api.sent).toHaveLength(0);
    expect(queue.size()).toBe(1);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);

    api.state.online = true;
    await replayPendingReactions(deps);
    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(0);
  });

  test('429 au rejeu : entrée gardée (transitoire), puis drainée au rejeu suivant', async () => {
    let calls = 0;
    const { queryClient, queue, api, deps } = setup(() => {
      calls += 1;
      return calls === 1 ? { ok: false, status: 429, error: 'rate limit' } : { ok: true, data: {}, status: 201 };
    });
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    api.state.online = true;
    await replayPendingReactions(deps);
    expect(queue.size()).toBe(1);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(reactionStore.getState().mine.m1).toEqual(['👍']);

    await replayPendingReactions(deps);
    expect(queue.size()).toBe(0);
  });
});

describe('rejeu — add puis remove hors ligne : une seule entrée (#5868, e)', () => {
  test('seul le dernier plan part : un DELETE, la file se vide', async () => {
    const { queryClient, queue, api, deps } = setup();

    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    expect(queue.size()).toBe(1);
    expect(queue.pending()).toEqual([{ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'remove' }]);
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);

    api.state.online = true;
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]?.method).toBe('DELETE');
    expect(queue.size()).toBe(0);
  });

  test('la position FIFO de la clé est conservée quand le plan s’inverse', async () => {
    const { queue, api, deps } = setup();

    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    await performReaction({ conversationId: 'c1', messageId: 'm2', emoji: '❤️', deps });
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    expect(queue.pending()).toEqual([
      { conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'remove' },
      { conversationId: 'c1', messageId: 'm2', emoji: '❤️', plan: 'add' },
    ]);

    api.state.online = true;
    await replayPendingReactions(deps);

    expect(api.sent.map((req) => req.method)).toEqual(['DELETE', 'POST']);
    expect(queue.size()).toBe(0);
  });
});

describe('rejeu — 4xx permanent : défait une fois, remove 404 conservé (#5868, f)', () => {
  test('add refusé en 409 au rejeu : delta et « mien » défait une seule fois', async () => {
    const { queryClient, queue, api, deps } = setup(() => ({ ok: false, status: 409, error: 'conflit' }));
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    api.state.online = true;
    await replayPendingReactions(deps);
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);
    expect(reactionStore.getState().mine.m1 ?? []).toEqual([]);
  });

  test('remove refusé en 409 au rejeu : la réaction est restaurée une seule fois', async () => {
    const { queryClient, queue, api, deps } = setup(() => ({ ok: false, status: 409, error: 'conflit' }));
    reactionStore.setState({ mine: { m1: ['👍'] } });
    queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message({ reactionSummary: { '👍': 1 } })]));
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);

    api.state.online = true;
    await replayPendingReactions(deps);
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(1);
    expect(reactionStore.getState().mine.m1).toEqual(['👍']);
  });

  test('remove en 404 au rejeu : réconciliation — le retrait est conservé, rien n’est restauré', async () => {
    const { queryClient, queue, api, deps } = setup(() => ({ ok: false, status: 404, error: 'introuvable' }));
    reactionStore.setState({ mine: { m1: ['👍'] } });
    queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message({ reactionSummary: { '👍': 1 } })]));
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });

    api.state.online = true;
    await replayPendingReactions(deps);
    await replayPendingReactions(deps);

    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(0);
    expect(countOf(queryClient, 'm1', '👍')).toBe(0);
    expect(reactionStore.getState().mine.m1 ?? []).toEqual([]);
  });
});

describe('file — persistance par compte et entrées illisibles (#5868, g)', () => {
  test('la file survit au rechargement sous le même compte, jamais sous un autre', async () => {
    const { storage, queue, api, deps } = setup();
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(queue.size()).toBe(1);
    expect(storage.raw.has('meeshy.reaction-replay.u_u-ada')).toBe(true);

    const reloaded = reactionReplayQueueFor(storage, 'u-ada');
    expect(reloaded.pending()).toEqual([{ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' }]);
    expect(reactionReplayQueueFor(storage, 'u-bob').size()).toBe(0);

    api.state.online = true;
    await replayPendingReactions({ ...deps, replay: reloaded });
    expect(api.sent).toHaveLength(1);
    expect(reloaded.size()).toBe(0);
  });

  test('une entrée illisible au rechargement est écartée sans bloquer les autres', async () => {
    const storage = memoryStorage();
    storage.raw.set(
      'meeshy.reaction-replay.u_u-ada',
      JSON.stringify([
        ['m1:👍', { conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' }],
        ['m2:❤️', { conversationId: 'c1', messageId: 'm2', emoji: '❤️', plan: 'inconnu' }],
        ['m3:🎉', { conversationId: 'c1', messageId: 'm3', emoji: '🎉', plan: 'remove' }],
      ]),
    );
    const queue = reactionReplayQueueFor(storage, 'u-ada');
    expect(queue.pending()).toEqual([
      { conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' },
      { conversationId: 'c1', messageId: 'm3', emoji: '🎉', plan: 'remove' },
    ]);

    const queryClient = new QueryClient();
    queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message(), message({ id: 'm3' })]));
    const api = gateway();
    api.state.online = true;
    await replayPendingReactions({ source: 'gateway', transport: api.transport, queryClient, replay: queue });

    expect(api.sent.map((req) => req.method)).toEqual(['POST', 'DELETE']);
    expect(queue.size()).toBe(0);
  });

  test('stockage refusé : la file reste en mémoire pour la durée de l’onglet', async () => {
    const refusing: SafeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    const queue = reactionReplayQueueFor(refusing, 'u-ada');
    const queryClient = new QueryClient();
    queryClient.setQueryData(messagesQueryKey('c1'), threadPages([message()]));
    const api = gateway();
    const deps: PerformReactionDeps = { source: 'gateway', transport: api.transport, queryClient, replay: queue };

    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    expect(queue.pending()).toEqual([{ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' }]);

    api.state.online = true;
    await replayPendingReactions(deps);
    expect(api.sent).toHaveLength(1);
    expect(queue.size()).toBe(0);
  });

  test('rejeu sur une file vide : aucun appel', async () => {
    const { api, deps } = setup();
    api.state.online = true;
    await replayPendingReactions(deps);
    expect(api.sent).toHaveLength(0);
  });
});

describe('parsePendingReaction — forme stricte, frontière de confiance', () => {
  test('add et remove valides sont acceptés tels quels', () => {
    expect(parsePendingReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'add' })).toEqual({
      conversationId: 'c1',
      messageId: 'm1',
      emoji: '👍',
      plan: 'add',
    });
    expect(parsePendingReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'remove' })).toEqual({
      conversationId: 'c1',
      messageId: 'm1',
      emoji: '👍',
      plan: 'remove',
    });
  });

  test('plan refusé, champ manquant ou vide, non-objet : écarté', () => {
    expect(parsePendingReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'refused' })).toBeNull();
    expect(parsePendingReaction({ conversationId: 'c1', messageId: 'm1', plan: 'add' })).toBeNull();
    expect(parsePendingReaction({ conversationId: '', messageId: 'm1', emoji: '👍', plan: 'add' })).toBeNull();
    expect(parsePendingReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', plan: 'ADD' })).toBeNull();
    expect(parsePendingReaction(null)).toBeNull();
    expect(parsePendingReaction('m1:👍')).toBeNull();
    expect(parsePendingReaction(['c1', 'm1', '👍', 'add'])).toBeNull();
  });
});

describe('rejeu — le compte change (#5868, #8682)', () => {
  test('passée à Bob avant que la réaction d’Ada ne parte : rien ne part sous Bob, la file d’Ada la garde', async () => {
    const { queue, api, deps } = setup();
    await performReaction({ conversationId: 'c1', messageId: 'm1', emoji: '👍', deps });
    let who = 'u:ada';
    const transport = Object.assign(Object.create(api.transport) as HttpTransport, { request: api.transport.request, identity: () => who });
    api.state.online = true;
    const replaying = replayPendingReactions({ ...deps, transport });
    who = 'u:bob';
    await replaying;
    expect(api.sent).toHaveLength(0);
    expect(queue.size()).toBe(1);
  });
});
