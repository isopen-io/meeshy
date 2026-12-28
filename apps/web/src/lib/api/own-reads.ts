import type { QueryClient } from '@tanstack/react-query';

/**
 * **CE QUE CETTE PAGE A LU ELLE-MÊME** (#26652) — l'instant de la dernière réponse du serveur, par requête. Ni la date
 * d'une donnée ni son compteur d'écritures ne le disent : la copie du disque les rapporte de la visite précédente, et un
 * geste les rafraîchit. Noté par le cache de l'application (`query-client.ts`), donc avant que le temps réel ne se charge.
 *
 * Hors ligne, la réponse est la copie du service worker (`api-cache-offline-only.ts`) : elle ne compte pas.
 */
type ReadQuery = { readonly state: { readonly dataUpdatedAt: number } };

const reads = new WeakMap<QueryClient, WeakMap<ReadQuery, number>>();

export function noteOwnRead(queryClient: QueryClient, query: ReadQuery): void {
  const own = reads.get(queryClient) ?? new WeakMap<ReadQuery, number>();
  if (globalThis.navigator?.onLine === false) own.delete(query);
  else own.set(query, query.state.dataUpdatedAt);
  reads.set(queryClient, own);
}

export const ownReadAt = (queryClient: QueryClient, query: ReadQuery): number | undefined => reads.get(queryClient)?.get(query);

/** Une connexion se coupe ou se ferme, ou le réseau revient : ce que la page avait lu ne dit rien de ce qu'elle a manqué depuis. */
export const forgetOwnReads = (queryClient: QueryClient): void => void reads.delete(queryClient);
