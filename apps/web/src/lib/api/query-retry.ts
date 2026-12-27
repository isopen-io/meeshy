import type { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client';
import { realtimeHolds } from './return-rereads';

/**
 * **QUAND UNE LECTURE SE REJOUE** (§7.2, README ; #26657) — trois cas :
 *  - un `ApiError` 401/403/404 est un REFUS, jamais transitoire : retenter ne
 *    changera rien tant que l'identité ou le droit ne bougent pas ;
 *  - la passerelle ABSENTE ou débordée (429, 502, 503, 504) : elle se vide
 *    vingt secondes puis redémarre. Trois reculs de 5, 10 et 20 s couvrent
 *    cette fenêtre, avec une gigue pour que les appareils ne reviennent pas au
 *    même instant, et jamais avant le `Retry-After` qu'elle demande ;
 *  - tout le reste (réseau, 500, `TIMEOUT`) : deux rejeux, à une puis deux
 *    secondes.
 */
const ABSENT_STATUSES: readonly number[] = [429, 502, 503, 504];
const RECOIL_SECONDS: readonly number[] = [5, 10, 20];
/** Au-delà, l'écran dit l'erreur plutôt que d'attendre. */
const LONGEST_WAIT_SECONDS = 60;

const absenceOf = (error: unknown): ApiError | null => (error instanceof ApiError && ABSENT_STATUSES.includes(error.status) ? error : null);

export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) return false;
  const absence = absenceOf(error);
  if (absence === null) return failureCount < 2;
  return failureCount < RECOIL_SECONDS.length && (absence.retryAfter ?? 0) <= LONGEST_WAIT_SECONDS;
}

export function retryDelay(failureCount: number, error: unknown): number {
  const absence = absenceOf(error);
  if (absence === null) return Math.min(1000 * 2 ** failureCount, 30_000);
  const recoil = RECOIL_SECONDS[Math.min(failureCount, RECOIL_SECONDS.length - 1)] ?? 0;
  return Math.max(recoil, absence.retryAfter ?? 0) * 1000 * (1 + Math.random() / 2);
}

/**
 * UN RATTRAPAGE DE FOND NE REJOUE PAS (#26657) — l'écran montre déjà son cache,
 * et la connexion coupée par la même absence relancera ces lectures en revenant.
 * Connecté, rien ne les relancerait : elles gardent leurs reculs. TanStack ne
 * dit pas à `retry` de quelle requête il s'agit, d'où la loi posée par requête.
 */
export function spareBackgroundRetries(queryClient: QueryClient): void {
  const defaulted = queryClient.defaultQueryOptions.bind(queryClient);
  const relaunchedByReconnection = (queryHash: string | undefined): boolean =>
    queryHash !== undefined && queryClient.getQueryCache().get(queryHash)?.state.data !== undefined && !realtimeHolds(queryClient);
  queryClient.defaultQueryOptions = ((options: Parameters<typeof defaulted>[0]) => {
    const resolved = defaulted(options);
    if (resolved.retry !== shouldRetry) return resolved;
    return {
      ...resolved,
      retry: (failureCount: number, error: unknown) => shouldRetry(failureCount, error) && (absenceOf(error) === null || !relaunchedByReconnection(resolved.queryHash)),
    };
  }) as typeof queryClient.defaultQueryOptions;
}
