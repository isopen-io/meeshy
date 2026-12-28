import type { QueryClient } from '@tanstack/react-query';

/**
 * **LA PÉRIODE PENDANT LAQUELLE RIEN N'A PU ÊTRE MANQUÉ** (#26651) — de l'authentification du socket à sa coupure. Une
 * réponse lue pendant une période ne se revalide que dans la MÊME : un accusé perdu pendant une coupure ne se dit
 * plus, et seule une lecture entière le ramène.
 */
export type LiveSpan = { readonly live: true };

const spans = new WeakMap<QueryClient, LiveSpan>();

export const openLiveSpan = (queryClient: QueryClient): void => void spans.set(queryClient, { live: true });
export const closeLiveSpan = (queryClient: QueryClient): void => void spans.delete(queryClient);
export const liveSpanOf = (queryClient: QueryClient): LiveSpan | undefined => spans.get(queryClient);
