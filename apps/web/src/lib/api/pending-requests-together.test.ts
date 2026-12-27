import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { friendRequestsQueryKey, friendRequestsQueryOptions, pendingRequestsOf, type FriendRequestsData } from './friend-requests';
import type { ApiResult, ApiSuccess, HttpRequest, HttpTransport } from './http';

/**
 * **LES DEMANDES EN ATTENTE, LUES EN UNE FOIS** (#26653) — reçues et envoyées partaient par paires, au premier affichage
 * de la liste, à chaque reprise du réseau, à chaque retour sur l'onglet. `direction=any&status=pending` les sert ensemble.
 */

const ME = '64f0c0ffee0000000000b001';
const row = (index: number, way: 'received' | 'sent') => {
  const other = `other-${index}`;
  const [senderId, receiverId] = way === 'received' ? [other, ME] : [ME, other];
  return { id: `request-${index}`, senderId, receiverId, status: 'pending', message: null, createdAt: '2026-12-20T10:00:00.000Z' };
};

function gateway({ answer, identity = `u:${ME}` }: { readonly answer: (path: string) => ApiResult<unknown> | Promise<ApiResult<unknown>>; readonly identity?: string | null }) {
  const asked: string[] = [];
  const transport = {
    identity: () => identity,
    request: async ({ path }: HttpRequest) => {
      const query = new URLSearchParams(path.split('?')[1]);
      asked.push(`${query.get('direction')} ${query.get('status')}${query.has('cursor') ? ` ${query.get('cursor')}` : ''}`);
      return answer(path);
    },
  } as unknown as HttpTransport;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = { source: 'gateway' as const, transport };
  return {
    asked,
    client,
    read: (bucket: 'received' | 'sent' | 'accepted') => client.fetchInfiniteQuery(friendRequestsQueryOptions(deps, bucket)) as Promise<FriendRequestsData>,
    held: (bucket: 'received' | 'sent') => client.getQueryData<FriendRequestsData>(friendRequestsQueryKey(bucket)),
  };
}

const page = (data: unknown, nextCursor: string | null = null): ApiResult<unknown> =>
  ({ ok: true, data, pagination: { total: 0, offset: 0, limit: 100, hasMore: nextCursor !== null, nextCursor } as ApiSuccess<unknown>['pagination'] }) as ApiResult<unknown>;
const idsOf = (data: FriendRequestsData | undefined) => data?.pages.flatMap(({ requests }) => requests.map(({ id }) => id));

describe('reçues et envoyées', () => {
  test('demandées ensemble : une lecture, chaque panier garde son sens', async () => {
    const g = gateway({ answer: () => page([row(1, 'received'), row(2, 'sent'), row(3, 'received')]) });
    const [received, sent] = await Promise.all([g.read('received'), g.read('sent')]);
    expect(g.asked).toEqual(['any pending']);
    expect(idsOf(received)).toEqual(['request-1', 'request-3']);
    expect(idsOf(sent)).toEqual(['request-2']);
  });

  test('les reçues demandées seules servent aussi les envoyées, demandées plus tard', async () => {
    const g = gateway({ answer: () => page([row(1, 'received'), row(2, 'sent')]) });
    await g.read('received');
    expect(idsOf(await g.read('sent'))).toEqual(['request-2']);
    expect(g.asked).toHaveLength(1);
  });

  test('un événement d’amitié relit les deux paniers en une lecture', async () => {
    const g = gateway({ answer: () => page([row(1, 'received')]) });
    await g.read('received');
    await g.client.invalidateQueries({ queryKey: ['friends'] });
    await Promise.all([g.read('received'), g.read('sent')]);
    expect(g.asked).toEqual(['any pending', 'any pending']);
  });

  test('une demande envoyée pendant la lecture n’est pas effacée par une réponse plus ancienne', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const g = gateway({ answer: async () => (await held, page([row(1, 'received')])) });
    const reading = g.read('received');
    await new Promise((resolve) => setTimeout(resolve, 5));
    g.client.setQueryData<FriendRequestsData>(friendRequestsQueryKey('sent'), { pages: [{ requests: [{ ...row(9, 'sent'), sender: null, receiver: null }], nextCursor: null }], pageParams: [null] });
    release();
    await reading;
    expect(idsOf(g.held('sent'))).toEqual(['request-9']);
  });
});

describe('le compte des reçues reste juste', () => {
  test('plus de cent demandes en attente : chaque sens se lit chez lui, la pastille ne sous-compte pas', async () => {
    const received = Array.from({ length: 40 }, (_, index) => row(index, 'received'));
    const g = gateway({ answer: (path) => (path.includes('direction=any') ? page([row(500, 'sent')], 'suite') : path.includes('direction=received') ? page(received) : page([])) });
    expect(pendingRequestsOf(await g.read('received'))).toEqual({ count: 40, more: false });
    await g.read('sent');
    await g.client.invalidateQueries({ queryKey: ['friends'] });
    await g.read('received');
    expect(g.asked).toEqual(['any pending', 'received pending', 'sent pending', 'received pending']);
  });

  test('un lecteur qu’on ne sait pas nommer, ou une passerelle qui refuse : les deux lectures d’avant', async () => {
    const nameless = gateway({ identity: null, answer: () => page([]) });
    await Promise.all([nameless.read('received'), nameless.read('sent')]);
    expect(nameless.asked).toEqual(['received pending', 'sent pending']);

    const refusing = gateway({ answer: (path) => (path.includes('direction=any') ? { ok: false, status: 400, error: 'refus' } : page([])) });
    await Promise.all([refusing.read('received'), refusing.read('sent')]);
    expect(refusing.asked).toEqual(['any pending', 'received pending', 'sent pending']);
  });

  test('une panne reste une panne : elle ne se double pas', async () => {
    const g = gateway({ answer: () => ({ ok: false, status: 503, error: 'down' }) });
    expect(await g.read('received').catch(() => 'panne')).toBe('panne');
    expect(g.asked).toEqual(['any pending']);
  });
});

test('les amitiés acceptées gardent leur lecture', async () => {
  const g = gateway({ answer: () => page([]) });
  await g.read('accepted');
  expect(g.asked).toEqual(['any accepted']);
});
