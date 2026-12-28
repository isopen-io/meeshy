import type { Query, QueryClient } from '@tanstack/react-query';

import { findCardPost } from './card-caches';
import type { CommentInfiniteData } from './publication-comments';
import { publicationRoomSpanOf, type PublicationRoomSpan } from './publication-rooms';
import { LIVE_NET_MS, realtimeHolds } from './return-rereads';
import { wholeReadOf } from './whole-reads';

/**
 * **QUAND ROUVRIR UNE PUBLICATION LA RELIT** (#26655) — la carte d'une liste ne suffit pas : ni ses mentions silencieuses,
 * ni les compteurs d'un auteur qu'on ne suit pas, ni son retrait ne s'y disent. La fiche et le fil de commentaires se
 * relisent donc à l'ouverture, SAUF s'ils viennent d'être lus par leur propre route. L'instant est celui de la LECTURE
 * (`noteWholeRead`) : `dataUpdatedAt` avance à chaque cœur posé sur la carte.
 */
export const REOPENED_POST_MS = 60_000;

/** Sans la salle de la publication, un commentaire peut arriver sans se dire : le délai de l'application. */
export const COMMENTS_STALE_MS = 30_000;

/** La fiche : fraîche une minute après SA lecture, tant que le temps réel est connecté. */
export const reopenedPostStaleTime =
  (queryClient: QueryClient, now: () => number = Date.now) =>
  (query: object): number =>
    realtimeHolds(queryClient) && now() - (wholeReadOf(query) ?? Number.NEGATIVE_INFINITY) < REOPENED_POST_MS ? Number.POSITIVE_INFINITY : 0;

const readUnder = new WeakMap<object, PublicationRoomSpan>();

/** Enrobe la lecture de la tête d'un fil de commentaires : la salle tenue AVANT la requête est celle qui la couvre. */
export function readsUnderItsRoom<TArgs extends readonly [unknown, unknown, Query], TPage>(postId: string, read: (...args: TArgs) => Promise<TPage>) {
  return async (...args: TArgs): Promise<TPage> => {
    const query = args[2];
    const span = publicationRoomSpanOf(postId);
    const isNextPage = query.state.fetchMeta?.fetchMore !== undefined;
    const data = await read(...args);
    if (isNextPage) return data;
    if (span === undefined) readUnder.delete(query);
    else readUnder.set(query, span);
    return data;
  };
}

/**
 * Le fil de commentaires : la salle tenue sans interruption depuis la lecture dit tout ce qui y arrive, et rien ne se relit
 * avant le filet. Jamais lu ici (une amorce de la carte, le stockage de l'appareil) : périmé d'office.
 */
export const commentsStaleTime =
  (queryClient: QueryClient, postId: string, now: () => number = Date.now) =>
  (query: object): number => {
    const readAt = wholeReadOf(query);
    if (readAt === undefined) return 0;
    const span = publicationRoomSpanOf(postId);
    const covered = span !== undefined && readUnder.get(query) === span && realtimeHolds(queryClient);
    return now() - readAt < (covered ? LIVE_NET_MS : COMMENTS_STALE_MS) ? Number.POSITIVE_INFINITY : 0;
  };

const instant = (at: string): number => Date.parse(at) || 0;

/**
 * LES COMMENTAIRES DE LA CARTE EN ATTENDANT LE FIL — trois racines au plus, dans l'ordre du fil. Une amorce, jamais une
 * lecture : elle ne porte pas de suite et le fil se lit toujours derrière elle.
 */
export function commentsSeedOf(queryClient: QueryClient, postId: string) {
  return {
    initialData: (): CommentInfiniteData | undefined => {
      const embedded = findCardPost(queryClient, postId)?.comments ?? [];
      if (embedded.length === 0) return undefined;
      const comments = [...embedded].sort((a, b) => instant(b.createdAt) - instant(a.createdAt));
      return { pages: [{ comments, pagination: { limit: comments.length, hasMore: false, nextCursor: null } }], pageParams: [undefined] };
    },
    initialDataUpdatedAt: 0,
  };
}
