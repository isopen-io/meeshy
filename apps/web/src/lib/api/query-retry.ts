import type { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client';
import { reconnectionRelaunches } from './return-rereads';

/**
 * **QUAND UNE LECTURE SE REJOUE** (§7.2, README ; #26657) — quatre cas :
 *  - un `ApiError` 401/403/404 est un REFUS, jamais transitoire : retenter ne
 *    changera rien tant que l'identité ou le droit ne bougent pas ;
 *  - la passerelle ABSENTE ou débordée (429, 502, 503, 504) : elle se vide
 *    vingt secondes puis redémarre. Trois reculs de 5, 10 et 20 s couvrent
 *    cette fenêtre, avec une gigue pour que les appareils ne reviennent pas au
 *    même instant, et jamais avant le `Retry-After` qu'elle demande ;
 *  - un `503` SIGNÉ sans délai (`SOS_BUSY`, `KERNEL_UNAVAILABLE`) vient d'une
 *    passerelle debout : un verrou se libère en un instant, une fonction absente
 *    se dit vite. Deux rejeux, à 2 puis 4 s, comme `APIRetryPolicy` (iOS) ;
 *  - tout le reste (réseau, 500, `TIMEOUT`) : deux rejeux, à une puis deux
 *    secondes.
 */
const ABSENT_STATUSES: readonly number[] = [429, 502, 503, 504];
const RECOIL_SECONDS: readonly number[] = [5, 10, 20];
const SIGNED_REFUSAL_SECONDS: readonly number[] = [2, 4];
/** La passerelle qui se vide signe aussi, et son délai n'est pas lisible partout : son code suffit à la reconnaître. */
const DRAINING_CODE = 'SERVICE_SHUTTING_DOWN';
/** Au-delà, l'écran dit l'erreur plutôt que d'attendre. */
const LONGEST_WAIT_SECONDS = 60;

const absenceOf = (error: unknown): ApiError | null => (error instanceof ApiError && ABSENT_STATUSES.includes(error.status) ? error : null);

const recoilsOf = ({ status, code, retryAfter }: ApiError): readonly number[] =>
  status === 503 && code !== undefined && code !== DRAINING_CODE && retryAfter === undefined ? SIGNED_REFUSAL_SECONDS : RECOIL_SECONDS;

export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) return false;
  const absence = absenceOf(error);
  if (absence === null) return failureCount < 2;
  return failureCount < recoilsOf(absence).length && (absence.retryAfter ?? 0) <= LONGEST_WAIT_SECONDS;
}

export function retryDelay(failureCount: number, error: unknown): number {
  const absence = absenceOf(error);
  if (absence === null) return Math.min(1000 * 2 ** failureCount, 30_000);
  const recoil = recoilsOf(absence)[failureCount] ?? RECOIL_SECONDS.at(-1) ?? 0;
  return Math.max(recoil, absence.retryAfter ?? 0) * 1000 * (1 + Math.random() / 2);
}

/**
 * UN RATTRAPAGE DE FOND NE REJOUE PAS, LÀ OÙ LA RECONNEXION RELIT (#26657) —
 * l'écran montre déjà son cache, et la connexion coupée par la même absence
 * relira la liste, les fils et les familles de `CATCH_UP_FAMILIES` en revenant.
 * Tout le reste — commentaires, sondages, réglages d'un écran — garde ses
 * reculs : rien d'autre ne viendrait le relire. TanStack ne dit pas à `retry` de
 * quelle requête il s'agit, d'où la loi posée par requête.
 */
export function spareBackgroundRetries(queryClient: QueryClient): void {
  const defaulted = queryClient.defaultQueryOptions.bind(queryClient);
  const leftToReconnection = (queryHash: string | undefined): boolean => {
    const query = queryHash === undefined ? undefined : queryClient.getQueryCache().get(queryHash);
    return query !== undefined && query.state.data !== undefined && reconnectionRelaunches(queryClient, query);
  };
  queryClient.defaultQueryOptions = ((options: Parameters<typeof defaulted>[0]) => {
    const resolved = defaulted(options);
    if (resolved.retry !== shouldRetry) return resolved;
    return {
      ...resolved,
      retry: (failureCount: number, error: unknown) => shouldRetry(failureCount, error) && (absenceOf(error) === null || !leftToReconnection(resolved.queryHash)),
    };
  }) as typeof queryClient.defaultQueryOptions;
}
