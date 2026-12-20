import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { confirmedMessageOf, localMessageOf } from '@/lib/send/local-message';
import { animatedArrival } from '@/lib/view/arrival-motion';
import { threadRowKeyOf } from '@/lib/view/use-arrival-motion';
import { settle } from '@/test-support/live-relecture';
import { liveQueryClient } from '@/test-support/live-query-client';
import { routedTransport } from '@/test-support/routed-transport';
import { localMessage } from '@/test-support/thread-cache';

import type { ApiResult, HttpRequest } from './http';
import { messagesInfiniteOptions, messagesQueryKey, upsertThreadMessage } from './messages';
import { flattenMessagePages, type MessagesInfiniteData, type MessagesPage } from './messages-pages';
import { withKnownRowKeys } from './messages-revalidation';
import type { Message } from './types';

/**
 * **UNE RANGÉE ENVOYÉE DANS LA SESSION GARDE SA CLÉ À TRAVERS LA RELECTURE**
 * (#25130). La clé de rangée du fil est `clientMessageId ?? id`
 * (`threadRowKeyOf`) : rangée React, virtualiseur et règle d'arrivée la
 * partagent. Une relecture qui rendrait le message sans son `clientMessageId`
 * ferait passer la clé de `cid_…` à l'id serveur — rangée démontée puis
 * remontée, entrée rejouée dans les trente secondes.
 *
 * La passerelle SERT la clé à son auteur (`servedClientMessageId`,
 * `messages-list-query.ts`) et la tait aux pairs (`null`) : le premier bloc
 * mesure cette forme-là, celle que le fil reçoit. Le second mesure une réponse
 * qui la tait à l'auteur lui-même (lecteur non résolu côté serveur, passerelle
 * antérieure à sa mise en service) : l'identité apprise à l'envoi ne dépend
 * pas de ce que la relecture veut bien redire.
 */

const PAGE = 50;
const CID = 'cid_11111111-1111-4111-8111-111111111111';
const SERVER_ID = 'm-900';
const SENT_AT = new Date(Date.UTC(2026, 10, 17, 9, 0, 0));
const at = (n: number): string => new Date(Date.UTC(2026, 10, 17, 8, 0, n)).toISOString();
const id = (n: number): string => `m-${String(n).padStart(3, '0')}`;
const peerRow = (n: number): Message =>
  ({ ...localMessage({ id: id(n), senderId: 'u-other', content: `n°${n}`, createdAt: new Date(at(n)) }), clientMessageId: null }) as unknown as Message;

type Served = 'to-its-author' | 'withheld' | 'absent' | 'another-key';

const OTHER_CID = 'cid_22222222-2222-4222-8222-222222222222';

const sentRowOf = (served: Served): Message => {
  const row = localMessage({ id: SERVER_ID, senderId: 'u-viewer', content: 'envoyé', createdAt: SENT_AT });
  if (served === 'absent') return row;
  const key = { 'to-its-author': CID, withheld: null, 'another-key': OTHER_CID }[served];
  return { ...row, clientMessageId: key } as unknown as Message;
};

function gateway(server: { newest: number; sent: Served | null }) {
  const { transport } = routedTransport((req: HttpRequest): ApiResult<unknown> | undefined => {
    if (req.method !== 'GET' || !req.path.includes('/messages')) return undefined;
    const before = new URL(req.path, 'https://gate.test').searchParams.get('before');
    const head = before === null && server.sent !== null ? [sentRowOf(server.sent)] : [];
    const ceiling = before === null ? server.newest + 1 : Number(before.slice(2));
    const from = Math.max(1, ceiling - (PAGE - head.length));
    const rows = [...head, ...Array.from({ length: Math.max(0, ceiling - from) }, (_, i) => peerRow(ceiling - 1 - i))];
    const hasMore = from > 1;
    return { ok: true, data: rows, cursorPagination: { limit: PAGE, hasMore, nextCursor: hasMore ? id(from) : null } } as ApiResult<unknown>;
  });
  return transport;
}

const windowOf = (queryClient: QueryClient): readonly Message[] =>
  flattenMessagePages(queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey('c-a')) ?? { pages: [] });

const keyOfSent = (queryClient: QueryClient): string | undefined => {
  const sent = windowOf(queryClient).find((m) => m.id === SERVER_ID || m.id === CID);
  return sent === undefined ? undefined : threadRowKeyOf(sent);
};

const local = localMessageOf({
  clientMessageId: CID,
  conversationId: 'c-a',
  viewerId: 'u-viewer',
  content: 'envoyé',
  originalLanguage: 'fr',
  now: SENT_AT,
});

/** Le fil ouvert sur `loaded` pages, puis mon envoi : la bulle optimiste, et son accusé. */
async function sentInSession(params: { readonly newest: number; readonly loaded: number }) {
  const server: { newest: number; sent: Served | null } = { newest: params.newest, sent: null };
  const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new InfiniteQueryObserver(queryClient, {
    ...messagesInfiniteOptions({ source: 'gateway', transport: gateway(server) }, 'c-a'),
    staleTime: 60_000,
  });
  const stop = observer.subscribe(() => undefined);
  await settle(queryClient);
  for (let page = 1; page < params.loaded; page += 1) await observer.fetchNextPage();
  await settle(queryClient);

  upsertThreadMessage(queryClient, 'c-a', local);
  const optimisticKey = keyOfSent(queryClient);
  upsertThreadMessage(queryClient, 'c-a', confirmedMessageOf(local, { id: SERVER_ID, clientMessageId: CID, conversationId: 'c-a', createdAt: SENT_AT.toISOString() }));
  const revalidate = async (served: Served): Promise<void> => {
    server.sent = served;
    await observer.refetch();
    await settle(queryClient);
  };
  return { queryClient, optimisticKey, revalidate, stop };
}

const REGIMES = [
  { name: 'recollée (3 pages chargées)', newest: 200, loaded: 3 },
  { name: 'complète (fil d’une seule page)', newest: 30, loaded: 1 },
] as const;

describe('la clé de rangée d’un envoi de la session survit à la relecture du fil (#25130)', () => {
  for (const regime of REGIMES) {
    test(`relecture ${regime.name}, la passerelle sert la clé à son auteur : même clé de l’optimiste à la relecture`, async () => {
      const thread = await sentInSession(regime);
      expect(thread.optimisticKey).toBe(CID);
      expect(keyOfSent(thread.queryClient)).toBe(CID);

      await thread.revalidate('to-its-author');

      expect(windowOf(thread.queryClient).filter((m) => m.id === SERVER_ID)).toHaveLength(1);
      expect(keyOfSent(thread.queryClient)).toBe(CID);
      thread.stop();
    });

    for (const served of ['withheld', 'absent', 'another-key'] as const) {
      test(`relecture ${regime.name}, la réponse tait la clé (${served}) : la rangée garde celle apprise à l’envoi`, async () => {
        const thread = await sentInSession(regime);

        await thread.revalidate(served);

        expect(windowOf(thread.queryClient).filter((m) => m.id === SERVER_ID)).toHaveLength(1);
        expect(keyOfSent(thread.queryClient)).toBe(CID);
        thread.stop();
      });

      test(`relecture ${regime.name}, la réponse tait la clé (${served}) : l’entrée ne rejoue pas`, async () => {
        const thread = await sentInSession(regime);
        const entries = () => windowOf(thread.queryClient).map((m) => ({ key: threadRowKeyOf(m), createdAt: new Date(m.createdAt).getTime() }));
        const previous = new Set(entries().map((entry) => entry.key));

        await thread.revalidate(served);

        expect(animatedArrival({ previous, next: entries(), now: SENT_AT.getTime() + 5_000, reduceMotion: false })).toBeNull();
        thread.stop();
      });
    }
  }

  test('la relecture ne prête la clé à aucune autre rangée : un message de pair reste sous son id', async () => {
    const thread = await sentInSession({ newest: 200, loaded: 3 });

    await thread.revalidate('withheld');

    const others = windowOf(thread.queryClient).filter((m) => m.id !== SERVER_ID);
    expect(others.length).toBeGreaterThan(100);
    expect(others.every((m) => threadRowKeyOf(m) === m.id)).toBe(true);
    thread.stop();
  });

  test('une page où aucune clé ne change est rendue telle quelle, sans copie', () => {
    const cached = { pages: [{ messages: [sentRowOf('to-its-author'), peerRow(1)], hasOlder: false, nextCursor: null }], pageParams: [undefined] } as MessagesInfiniteData;
    const served: MessagesPage = { messages: [peerRow(1), sentRowOf('to-its-author'), peerRow(2)], hasOlder: false, nextCursor: null };

    expect(withKnownRowKeys(cached, served)).toBe(served);
    expect(withKnownRowKeys(undefined, served)).toBe(served);
  });

  test('une bulle encore optimiste ne prête sa clé à aucune rangée servie', () => {
    const cached = { pages: [{ messages: [local], hasOlder: false, nextCursor: null }], pageParams: [undefined] } as MessagesInfiniteData;
    const served: MessagesPage = { messages: [peerRow(1), sentRowOf('withheld')], hasOlder: false, nextCursor: null };

    expect(withKnownRowKeys(cached, served)).toBe(served);
  });
});
