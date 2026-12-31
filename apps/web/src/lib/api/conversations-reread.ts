import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * **QUI RELIT LA LISTE EN ENTIER, QUI SE CONTENTE DU DELTA** (#26643).
 *
 * Le delta (`conversations-delta.ts`) ne rapporte que ce qui a bougé
 * `Conversation.updatedAt`. Une appartenance retrouvée, une langue du Prisme
 * changée, une participation close ne le bougent pas : la relecture qu'elles
 * réclament est COMPLÈTE, et passe par `relistConversations`. Seuls les
 * RATTRAPAGES — reconnexion, réveil, message d'une conversation hors page —
 * invalident la liste sans la réclamer entière. Le cliquet
 * `conversations-reread.test.ts` refuse toute autre invalidation nue.
 *
 * La demande reste DUE jusqu'à la réussite d'une lecture entière partie après
 * elle : une relecture annulée, en échec ou partie avant ne la consomme pas.
 *
 * Une lecture entière vaut pour la liste qu'elle a rendue : retirée du cache (un
 * autre compte arrive avec la sienne, rangée depuis des jours), elle ne vaut plus.
 */
export const CONVERSATIONS_QUERY_KEY = ['conversations'] as const;

type FullRead = { readonly due: number; readonly at: number };

const due = new WeakMap<QueryClient, number>();
const reading = new WeakMap<QueryClient, FullRead>();
const lastFullReadAt = new WeakMap<QueryClient, number>();
const watched = new WeakSet<QueryClient>();

const isList = (key: QueryKey): boolean => key.length === 1 && key[0] === CONVERSATIONS_QUERY_KEY[0];

const dueReads = (queryClient: QueryClient): number => due.get(queryClient) ?? 0;

/** La prochaine relecture de la liste sera complète (#18914) — un tirer, ou un changement que `updatedAt` ne porte pas. */
export function requestFullConversationRead(queryClient: QueryClient): void {
  due.set(queryClient, dueReads(queryClient) + 1);
}

/** Un GESTE a changé ce que la liste doit montrer : elle se relit en entier, et avec elle les fiches et les fils ouverts. */
export function relistConversations(queryClient: QueryClient, scope: { readonly exact?: boolean } = {}): void {
  requestFullConversationRead(queryClient);
  void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY, ...scope }).catch(() => undefined);
}

/** L'instant de la dernière lecture entière — `undefined` quand il n'y en a pas, ou qu'une autre est due. */
export const settledFullReadAt = (queryClient: QueryClient): number | undefined =>
  dueReads(queryClient) > 0 ? undefined : lastFullReadAt.get(queryClient);

/**
 * Une lecture entière commence. Elle ne vaut qu'une fois la requête RÉUSSIE,
 * toutes ses pages reçues : c'est le cache de requêtes qui le dit.
 */
export function beginFullRead(queryClient: QueryClient, at: number): void {
  watchConversationList(queryClient);
  reading.set(queryClient, { due: dueReads(queryClient), at });
}

/** Un delta commence : il ne vaut pas une lecture entière. */
export function beginDeltaRead(queryClient: QueryClient): void {
  reading.delete(queryClient);
}

function watchConversationList(queryClient: QueryClient): void {
  if (watched.has(queryClient)) return;
  watched.add(queryClient);
  queryClient.getQueryCache().subscribe((event) => {
    if (!isList(event.query.queryKey)) return;
    if (event.type === 'removed') {
      reading.delete(queryClient);
      lastFullReadAt.delete(queryClient);
    }
    if (event.type !== 'updated') return;
    const { action } = event;
    if (action.type === 'fetch' || action.type === 'error') reading.delete(queryClient);
    if (action.type !== 'success' || action.manual === true) return;
    const read = reading.get(queryClient);
    if (read === undefined) return;
    reading.delete(queryClient);
    lastFullReadAt.set(queryClient, read.at);
    if (dueReads(queryClient) === read.due) due.delete(queryClient);
  });
}
