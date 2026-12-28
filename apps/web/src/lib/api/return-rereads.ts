import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * **QUI RELIT AU RETOUR — UN SEUL DÉCLENCHEUR PAR FAMILLE** (#26647). Le retour
 * au premier plan, le retour du réseau et la réauthentification du socket
 * relisaient chacun les mêmes familles. Ce que le temps réel tient, c'est lui
 * qui le rattrape (`live-coverage.ts`) : il s'inscrit ici, et les relectures
 * automatiques de TanStack s'effacent devant lui. Sans connexion, ou pour une
 * famille qu'il ne tient pas, elles partent comme avant.
 *
 * Module du SOCLE : `query-client.ts` et la liste le lisent avant que le temps
 * réel ne soit chargé.
 */
/** Ce que le temps réel tient se relit tout de même passé ce délai : une expiration, une purge ne s'annoncent pas. */
export const LIVE_NET_MS = 5 * 60_000;

export type ReturningQuery = {
  readonly queryKey: QueryKey;
  readonly queryHash: string;
  readonly state: { readonly dataUpdatedAt: number; readonly isInvalidated: boolean };
};

export type ReturnAuthority = {
  readonly queryClient: QueryClient;
  /** La connexion est tenue : ce que ses évènements disent est à jour. */
  readonly holds: () => boolean;
  /** `undefined` : cette requête ne relève pas de cette autorité. */
  readonly rereads: (query: ReturningQuery) => boolean | undefined;
  /** La connexion est coupée et son retour relira cette requête (#26657). Absent : elle ne s'y engage pour aucune. */
  readonly relaunches?: (query: ReturningQuery) => boolean;
};

const authorities = new Set<ReturnAuthority>();

export function installReturnAuthority(authority: ReturnAuthority): () => void {
  authorities.add(authority);
  return () => void authorities.delete(authority);
}

export function rereadsOnReturn(query: ReturningQuery): boolean {
  for (const authority of authorities) {
    const verdict = authority.rereads(query);
    if (verdict !== undefined) return verdict;
  }
  return true;
}

/** Le temps réel qui écrit dans ce cache est connecté : ce qu'il pousse n'a pas à se sonder. */
export const realtimeHolds = (queryClient: QueryClient): boolean =>
  [...authorities].some((authority) => authority.queryClient === queryClient && authority.holds());

/** La connexion qui écrit dans ce cache est coupée, et la rouvrir relira cette requête : la rejouer d'ici là la demanderait deux fois. */
export const reconnectionRelaunches = (queryClient: QueryClient, query: ReturningQuery): boolean =>
  [...authorities].some((authority) => authority.queryClient === queryClient && authority.relaunches?.(query) === true);

/** Une connexion laissée ouverte par un autre témoin tiendrait encore le cache de l'application. */
export const resetReturnAuthoritiesForTests = (): void => authorities.clear();
