import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import {
  bannedMembersQueryKey,
  decodeBannedMembers,
  liftConversationBan,
  loadBannedMembers,
  type BannedMember,
} from './conversation-banned-members';
import { conversationMembersQueryKey } from './conversation-members';
import type { ConversationsDeps } from './conversations';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * #23697 — LE WEB LÈVE UN BANNISSEMENT, et dit pourquoi l'appartenance n'est
 * pas rendue quand une règle la retient. La liste vient de
 * `GET …/participants/banned` ; la levée part sur `PATCH …/unban`, et la
 * personne quitte la liste AVANT la réponse.
 */

const wire = (over: Record<string, unknown> = {}) => ({
  participantId: 'p-bob',
  userId: 'u-bob',
  username: 'bob',
  displayName: 'Bob',
  avatar: null,
  role: 'member',
  bannedAt: '2026-12-01T10:00:00.000Z',
  canLift: true,
  ...over,
});

const banned = (id: string, canLift = true): BannedMember => ({
  participantId: `p-${id}`,
  userId: `u-${id}`,
  username: id,
  displayName: id,
  avatar: undefined,
  role: 'member',
  bannedAt: '2026-12-01T10:00:00.000Z',
  canLift,
});

const transportReplying = (reply: (req: HttpRequest) => Promise<ApiResult<unknown>>) => {
  const calls: HttpRequest[] = [];
  const transport = (async () => ({ ok: false, status: 0, error: 'jamais' })) as unknown as HttpTransport;
  transport.request = ((req: HttpRequest) => {
    calls.push(req);
    return reply(req);
  }) as HttpTransport['request'];
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { deps, calls };
};

const deferred = () => {
  let resolve: (value: ApiResult<unknown>) => void = () => undefined;
  const net = transportReplying(() => new Promise((done) => { resolve = done; }));
  return { ...net, reply: (value: ApiResult<unknown>) => resolve(value) };
};

const seeded = (list: readonly BannedMember[]) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(bannedMembersQueryKey('c-1'), list);
  return queryClient;
};

const settle = () => new Promise((done) => setTimeout(done, 0));

const listOf = (queryClient: QueryClient) => queryClient.getQueryData<readonly BannedMember[]>(bannedMembersQueryKey('c-1'));

describe('la liste des bannis', () => {
  test('se lit sur la route des bannis de la conversation', async () => {
    const net = transportReplying(async () => ({ ok: true, data: [wire()] }));
    const result = await loadBannedMembers({ ...net.deps, conversationId: 'c-1' });
    expect(net.calls[0]).toMatchObject({ method: 'GET', path: '/api/v1/conversations/c-1/participants/banned' });
    expect(result).toEqual({ ok: true, data: [banned('bob')].map((b) => ({ ...b, username: 'bob', displayName: 'Bob', participantId: 'p-bob', userId: 'u-bob' })) });
  });

  test('une ligne illisible est écartée, les autres restent', () => {
    expect(decodeBannedMembers([wire(), { participantId: 3 }, wire({ participantId: 'p-ann', displayName: 'Ann' })]).map((b) => b.participantId)).toEqual(['p-bob', 'p-ann']);
  });

  test('canLift absent (passerelle plus ancienne) vaut non levable : aucun bouton qui serait refusé', () => {
    const { canLift: _drop, ...older } = wire();
    expect(decodeBannedMembers([older])[0]?.canLift).toBe(false);
  });

  test('une charge qui n’est pas une liste rend une liste vide', () => {
    expect(decodeBannedMembers({ banned: [] })).toEqual([]);
  });

  test('un refus de la route est rendu tel quel', async () => {
    const net = transportReplying(async () => ({ ok: false, status: 403, error: 'Vous n’avez pas les droits' }));
    expect(await loadBannedMembers({ ...net.deps, conversationId: 'c-1' })).toEqual({ ok: false, status: 403, error: 'Vous n’avez pas les droits' });
  });
});

describe('lever un bannissement', () => {
  test('la personne quitte la liste avant la réponse, la levée vise sa clé de participant', async () => {
    const queryClient = seeded([banned('bob'), banned('ann')]);
    const net = deferred();
    const pending = liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    await settle();
    expect(listOf(queryClient)?.map((b) => b.participantId)).toEqual(['p-ann']);
    expect(net.calls[0]).toMatchObject({ method: 'PATCH', path: '/api/v1/conversations/c-1/participants/p-bob/unban' });
    net.reply({ ok: true, data: { participantId: 'p-bob', userId: 'u-bob', membershipRestored: true } });
    expect(await pending).toEqual({ ok: true, restored: true, withheld: null });
  });

  test('une appartenance rendue rafraîchit la liste des membres', async () => {
    const queryClient = seeded([banned('bob')]);
    queryClient.setQueryData(conversationMembersQueryKey('c-1'), { pages: [], pageParams: [] });
    const net = transportReplying(async () => ({ ok: true, data: { membershipRestored: true } }));
    await liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    expect(queryClient.getQueryState(conversationMembersQueryKey('c-1'))?.isInvalidated).toBe(true);
  });

  test('une appartenance retenue rend sa cause, son délai et la conversation à ouvrir', async () => {
    const queryClient = seeded([banned('bob')]);
    const net = transportReplying(async () => ({
      ok: true,
      data: {
        membershipRestored: false,
        membershipWithheld: { code: 'DIRECT_READABLE_RETURN_SUPERSEDED', message: 'newer', existingConversationId: 'c-9', retryAfter: 120 },
      },
    }));
    const outcome = await liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    expect(outcome).toEqual({
      ok: true,
      restored: false,
      withheld: { code: 'DIRECT_READABLE_RETURN_SUPERSEDED', message: 'newer', existingConversationId: 'c-9', retryAfter: 120 },
    });
    expect(listOf(queryClient)).toEqual([]);
  });

  test('une cause illisible n’est pas inventée : la levée reste dite, sans cause', async () => {
    const net = transportReplying(async () => ({ ok: true, data: { membershipRestored: false, membershipWithheld: { code: 7 } } }));
    expect(await liftConversationBan({ deps: { ...net.deps, queryClient: seeded([banned('bob')]) }, conversationId: 'c-1', member: banned('bob') }))
      .toEqual({ ok: true, restored: false, withheld: null });
  });

  test('un identifiant de conversation vide n’offre rien à ouvrir', async () => {
    const net = transportReplying(async () => ({ ok: true, data: { membershipWithheld: { code: 'X', message: 'm', existingConversationId: '' } } }));
    const outcome = await liftConversationBan({ deps: { ...net.deps, queryClient: seeded([banned('bob')]) }, conversationId: 'c-1', member: banned('bob') });
    expect(outcome).toEqual({ ok: true, restored: false, withheld: { code: 'X', message: 'm' } });
  });

  test('un refus remet la personne dans la liste, à sa place', async () => {
    const queryClient = seeded([banned('ann'), banned('bob'), banned('cid')]);
    const net = deferred();
    const pending = liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    await settle();
    net.reply({ ok: false, status: 403, error: 'refusé' });
    expect(await pending).toEqual({ ok: false, reason: 'refused', error: 'refusé' });
    expect(listOf(queryClient)?.map((b) => b.participantId)).toEqual(['p-ann', 'p-bob', 'p-cid']);
  });

  test('une lecture plus fraîche arrivée pendant la levée n’est pas écrasée, et la liste se relit', async () => {
    const queryClient = seeded([banned('bob'), banned('ann')]);
    const net = deferred();
    const pending = liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    await settle();
    queryClient.setQueryData(bannedMembersQueryKey('c-1'), [banned('dan')]);
    net.reply({ ok: false, status: 500, error: 'panne' });
    await pending;
    expect(listOf(queryClient)?.map((b) => b.participantId)).toEqual(['p-bob', 'p-dan']);
    expect(queryClient.getQueryState(bannedMembersQueryKey('c-1'))?.isInvalidated).toBe(true);
  });

  test('une levée réussie relit aussi la liste des bannis', async () => {
    const queryClient = seeded([banned('bob')]);
    const net = transportReplying(async () => ({ ok: true, data: { membershipRestored: true } }));
    await liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') });
    expect(listOf(queryClient)).toEqual([]);
    expect(queryClient.getQueryState(bannedMembersQueryKey('c-1'))?.isInvalidated).toBe(true);
  });

  test('une panne réseau remet aussi la personne, et se dit panne', async () => {
    const queryClient = seeded([banned('bob')]);
    const net = transportReplying(async () => { throw new Error('offline'); });
    expect(await liftConversationBan({ deps: { ...net.deps, queryClient }, conversationId: 'c-1', member: banned('bob') }))
      .toEqual({ ok: false, reason: 'failed', error: 'offline' });
    expect(listOf(queryClient)?.map((b) => b.participantId)).toEqual(['p-bob']);
  });
});
