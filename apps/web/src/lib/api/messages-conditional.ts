import type { Query, QueryClient } from '@tanstack/react-query';
import { LIVE_RECEIPT_FIELDS, LIVE_RECEIPTS_CAPABILITY } from '@meeshy/shared/types/live-receipts';

import { mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';

import { CAPABILITIES_HEADER } from './capabilities';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { liveSpanOf, type LiveSpan } from './live-span';
import type { MessagesInfiniteData, MessagesPage } from './messages-pages';
import type { Message } from './types';

/**
 * **ROUVRIR UN FIL DONT SEULS LES ACCUSÉS ONT BOUGÉ NE LE RETÉLÉCHARGE PAS** (#26651).
 *
 * Le client annonce `live-receipts` : la passerelle rend alors un ETag que les compteurs de lecture ne changent pas, et
 * le socket tient ces compteurs. Le contrat (`@meeshy/shared/types/live-receipts`) interdit de laisser le cache HTTP du
 * navigateur resservir l'ancien corps, donc :
 *  - la lecture entière part en `reload` : elle contourne ce cache à l'aller, et le service worker en garde sa copie ;
 *  - la revalidation porte SON `If-None-Match` ; sur un 304, la page tenue ici ressert, avec les accusés du fil.
 *
 * La passerelle résume parfois un lot par son SEUL dernier message (« remis » d'un coup, plus de 200 lus) : mes messages
 * plus anciens gardent leur compte d'avant et un 304 le figerait. La fenêtre se relit alors entière, une fois
 * (`lacksReceipts`, miroir de `HeldMessageWindows.lacksReceipts` iOS).
 *
 * L'ETag vit avec la requête TanStack, en mémoire : ni un lancement, ni une reconnexion, ni une autre adresse ne
 * revalident (`live-span.ts`). Un fil chiffré n'annonce rien et garde sa lecture d'avant : sa seule copie hors ligne est
 * celle du service worker. Un invité non plus : ses accusés ne sont pas promis par le socket.
 */
type HeldPage = { readonly path: string; readonly etag: string; readonly span: LiveSpan; readonly page: MessagesPage };

const heldPages = new WeakMap<Query, HeldPage>();

export type ThreadRevalidation = {
  readonly request: (path: string) => Pick<HttpRequest, 'headers' | 'cache'>;
  readonly answered: (path: string, etag: string | undefined) => void;
  /** La page entière qui vient d'arriver, une fois mise en forme. */
  readonly keep: (page: MessagesPage) => void;
  /** Ce que vaut un 304 : la page tenue, sous les accusés du fil ; `undefined` si rien n'était tenu. */
  readonly unchanged: (result: ApiResult<unknown>) => MessagesPage | undefined;
};

const liveById = (cached: MessagesInfiniteData | undefined): ReadonlyMap<string, Message> =>
  new Map((cached?.pages ?? []).flatMap((held) => held.messages.map((message) => [message.id, message] as const)));

const writtenBy = (message: Message, userId: string): boolean => (message.sender?.userId ?? message.senderId) === userId;

/** Qui a reçu ou lu `later` a reçu ou lu `mine`, plus ancien. Le lecteur ne compte que sur les messages des autres. */
const trails = (mine: Message, later: Message, readerId: string): boolean => {
  if (new Date(mine.createdAt).getTime() >= new Date(later.createdAt).getTime()) return false;
  const own = writtenBy(later, readerId) ? 0 : 1;
  return (mine.readCount ?? 0) < (later.readCount ?? 0) - own || (mine.deliveredCount ?? 0) < (later.deliveredCount ?? 0) - own;
};

/** Un accusé arrivé depuis la lecture de la page dit plus que ce que porte un de mes messages plus anciens. */
const lacksReceipts = (page: MessagesPage, cached: MessagesInfiniteData | undefined, readerId: string): boolean => {
  const live = liveById(cached);
  const now = page.messages.map((message) => ({ before: message, message: live.get(message.id) ?? message }));
  const heard = now.filter(({ before, message }) => message.readCount !== before.readCount || message.deliveredCount !== before.deliveredCount);
  return heard.length > 0 && now.some(({ message }) => writtenBy(message, readerId) && heard.some((later) => trails(message, later.message, readerId)));
};

const withLiveReceipts = (page: MessagesPage, cached: MessagesInfiniteData | undefined): MessagesPage => {
  const live = liveById(cached);
  return {
    ...page,
    messages: page.messages.map((message) => {
      const current = live.get(message.id);
      if (current === undefined) return message;
      /* Une vue unique ouverte depuis est purgée dans le fil : la page tenue ne lui rend pas son contenu. */
      if (message.isViewOnce === true) return current;
      const receipts = Object.fromEntries(LIVE_RECEIPT_FIELDS.flatMap((field) => (field in current ? [[field, (current as unknown as Record<string, unknown>)[field]]] : [])));
      return { ...message, ...receipts } as Message;
    }),
  };
};

export function threadRevalidation(params: {
  readonly client: QueryClient | undefined;
  readonly transport: HttpTransport;
  readonly conversationId: string;
  readonly queryKey: readonly unknown[];
  readonly cached: MessagesInfiniteData | undefined;
  readonly whole: boolean;
}): ThreadRevalidation | undefined {
  const { client, transport, conversationId, queryKey, cached } = params;
  const query = client?.getQueryCache().find({ queryKey, exact: true });
  if (client === undefined || query === undefined) return undefined;
  const identity = transport.identity?.();
  if (!mayPersistConversationContent(conversationId) || identity?.startsWith('u:') !== true) {
    heldPages.delete(query);
    return undefined;
  }
  const span = liveSpanOf(client);
  const held = heldPages.get(query);
  const revalidates = !params.whole && cached !== undefined && span !== undefined && held?.span === span && !lacksReceipts(held.page, cached, identity.slice(2)) ? held : undefined;
  let answer: { readonly path: string; readonly etag: string } | undefined;
  return {
    request: (path) => {
      const announced = { [CAPABILITIES_HEADER]: LIVE_RECEIPTS_CAPABILITY };
      return revalidates?.path === path ? { headers: { ...announced, 'If-None-Match': revalidates.etag } } : { headers: announced, cache: 'reload' };
    },
    answered: (path, etag) => {
      answer = etag === undefined ? undefined : { path, etag };
    },
    keep: (page) => {
      if (answer === undefined || span === undefined || liveSpanOf(client) !== span) heldPages.delete(query);
      else heldPages.set(query, { ...answer, span, page });
    },
    unchanged: (result) =>
      !result.ok && result.status === 304 && revalidates !== undefined
        ? withLiveReceipts(revalidates.page, client.getQueryData<MessagesInfiniteData>(queryKey) ?? cached)
        : undefined,
  };
}
